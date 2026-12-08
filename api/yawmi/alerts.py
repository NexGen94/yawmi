"""The alert hook (W16, F.3): `alert(kind)` says that something needs a human, with no user data.

An alert is an ERROR log line tagged `alert=<kind>`, and, when `YAWMI_ALERT_WEBHOOK_FILE` names a
file holding an https URL (a webhook URL carries a token, so it lives in a file, like every
secret), a POST of `{"kind", "time"}` and nothing else. The URL is never logged. Each kind fires at
most once per five minutes per process; the producers are `GET /v1/health/ready` (`ready_failed`)
and the unhandled-exception counter (`error_rate`); the backup job (`deploy/backup/`) raises the
other three the same way, from the shell. A producer inside a request calls `fire_soon`, so a
receiver that hangs delays no answer.
"""

import asyncio
import logging
import time
from collections import deque
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path

import httpx
from fastapi import FastAPI

KINDS = (
    "backup_failed",
    "offsite_missing",
    "restore_check_failed",
    "ready_failed",
    "error_rate",
)
ALERT_WINDOW = 300.0  # seconds: one alert of a kind per window
POST_TIMEOUT = 5.0

log = logging.getLogger("yawmi.alert")

Sender = Callable[[str, dict[str, str]], Awaitable[None]]


async def post_json(url: str, payload: dict[str, str]) -> None:
    async with httpx.AsyncClient(timeout=POST_TIMEOUT) as client:
        await client.post(url, json=payload)


class Alerts:
    def __init__(
        self,
        *,
        url_file: Path | None,
        sender: Sender = post_json,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.url_file = url_file
        self.sender = sender
        self.clock = clock
        self._last: dict[str, float] = {}
        self._pending: set[asyncio.Task[bool]] = set()

    def _url(self) -> str | None:
        if self.url_file is None:
            return None
        try:
            url = self.url_file.read_text(encoding="utf-8").strip()
        except OSError:
            url = ""
        if not url.startswith("https://"):
            # the path and the content stay out of the log: it may hold a token
            log.error(
                "alert webhook not used: the file is unreadable or does not hold an https URL"
            )
            return None
        return url

    async def fire(self, kind: str) -> bool:
        """Raise `kind`; `False` when it already fired in the last five minutes (nothing happens)."""
        if kind not in KINDS:
            raise ValueError(f"unknown alert kind {kind!r}")
        now = self.clock()
        last = self._last.get(kind)
        if last is not None and now - last < ALERT_WINDOW:
            return False
        self._last[kind] = now
        log.error("alert=%s", kind)
        url = self._url()
        if url is not None:
            payload = {"kind": kind, "time": datetime.now(UTC).isoformat()}
            try:
                await self.sender(url, payload)
            except Exception as exc:  # noqa: BLE001  # the class only: a message may quote the URL
                log.error("alert=%s delivery failed (%s)", kind, type(exc).__name__)
        return True

    def fire_soon(self, kind: str) -> None:
        """`fire` without waiting for the receiver (a request must not wait out `POST_TIMEOUT`).
        The task starts at once, so the window and the `alert=<kind>` line are settled before this
        returns; only the POST is left running, and `_pending` keeps the task until it ends."""
        if kind not in KINDS:
            raise ValueError(f"unknown alert kind {kind!r}")
        task = asyncio.Task(self.fire(kind), loop=asyncio.get_running_loop(), eager_start=True)
        self._pending.add(task)
        task.add_done_callback(self._pending.discard)


def alerts_for(app: FastAPI) -> Alerts:
    """The app's alert hook, built on first use from its settings (tests assign `app.state.alerts`)."""
    existing: Alerts | None = getattr(app.state, "alerts", None)
    if existing is None:
        from yawmi.settings import settings as load_settings

        config = app.state.settings or load_settings()
        existing = app.state.alerts = Alerts(url_file=config.alert_webhook_file)
    return existing


class ErrorRate:
    """Unhandled exceptions of the last five minutes; `record()` raises `error_rate` when they
    reach the limit."""

    def __init__(self, limit: int, clock: Callable[[], float] = time.monotonic) -> None:
        self.limit = limit
        self.clock = clock
        self._times: deque[float] = deque()

    def add(self) -> bool:
        """Count one error; `True` when the rolling count has reached the limit."""
        now = self.clock()
        self._times.append(now)
        while self._times and self._times[0] <= now - ALERT_WINDOW:
            self._times.popleft()
        return len(self._times) >= self.limit


def error_rate_for(app: FastAPI) -> ErrorRate:
    existing: ErrorRate | None = getattr(app.state, "error_rate", None)
    if existing is None:
        from yawmi.settings import settings as load_settings

        config = app.state.settings or load_settings()
        clock = getattr(app.state, "error_clock", time.monotonic)
        existing = app.state.error_rate = ErrorRate(config.alert_errors_per_5min, clock)
    return existing
