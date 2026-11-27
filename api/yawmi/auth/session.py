"""What pairing, refresh and the Supabase session exchange share: the token pair they answer
with, the web refresh cookie, and the in-memory guard that counts failed attempts.

Native devices (`iphone`, `watch`) keep the refresh token themselves. A `web` device never sees
it: it lives in the `yawmi_rt` cookie (HttpOnly, Strict, scoped to `/v1/auth`) and the response
body carries `refresh_token: null`.
"""

import time
from collections import deque
from collections.abc import Callable
from uuid import UUID

from fastapi import Response
from pydantic import BaseModel

from yawmi.auth.tokens import issue_access
from yawmi.settings import Settings

COOKIE_NAME = "yawmi_rt"
COOKIE_PATH = "/v1/auth"

MAX_PAIRING_FAILURES = 20
PAIRING_FAILURE_WINDOW = 600.0  # seconds


class PairingGuard:
    """Failed pairings of the last `window` seconds, in memory (one process, one count)."""

    def __init__(
        self,
        *,
        limit: int = MAX_PAIRING_FAILURES,
        window: float = PAIRING_FAILURE_WINDOW,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.limit = limit
        self.window = window
        self.clock = clock
        self._failures: deque[float] = deque()

    def record_failure(self) -> bool:
        """Count one failure; `True` when the failures in the window now exceed the limit."""
        now = self.clock()
        self._failures.append(now)
        while self._failures and self._failures[0] <= now - self.window:
            self._failures.popleft()
        return len(self._failures) > self.limit

    def reset(self) -> None:
        """Forget the counted failures: called once the codes they threatened are expired."""
        self._failures.clear()

    def blocked(self) -> bool:
        """Whether the failures of the window are over the limit, without counting one more."""
        now = self.clock()
        while self._failures and self._failures[0] <= now - self.window:
            self._failures.popleft()
        return len(self._failures) > self.limit


class TokenPair(BaseModel):
    device_id: UUID
    access_token: str
    refresh_token: str | None  # `null` for `web`: the token is in the cookie


def refresh_cookie(device_id: UUID, raw: str, *, secure: bool, max_age: int) -> str:
    """`Set-Cookie` value for the web refresh token (`<device_id>.<raw>`)."""
    parts = [f"{COOKIE_NAME}={device_id}.{raw}", "HttpOnly"]
    if secure:
        parts.append("Secure")
    parts += ["SameSite=Strict", f"Path={COOKIE_PATH}", f"Max-Age={max_age}"]
    return "; ".join(parts)


def clear_refresh_cookie(*, secure: bool) -> str:
    """`Set-Cookie` value that clears the web refresh token cookie."""
    parts = [f"{COOKIE_NAME}=", "HttpOnly"]
    if secure:
        parts.append("Secure")
    parts += ["SameSite=Strict", f"Path={COOKIE_PATH}", "Max-Age=0"]
    return "; ".join(parts)


def token_pair(
    response: Response,
    settings: Settings,
    device_id: UUID,
    kind: str,
    raw_refresh: str,
    user_id: UUID,
) -> TokenPair:
    """The access/refresh answer of pairing, refresh and the session exchange: the access token
    names the device and its user (`uid`); a web device gets its refresh token as a cookie."""
    access = issue_access(
        device_id,
        kind,
        settings.jwt_secret.get_secret_value(),
        settings.jwt_ttl_seconds,
        user_id=user_id,
    )
    response.headers["Cache-Control"] = "no-store"
    if kind == "web":
        cookie = refresh_cookie(
            device_id,
            raw_refresh,
            secure=settings.cookie_secure,
            max_age=settings.refresh_ttl_days * 86400,
        )
        response.headers.append("set-cookie", cookie)
        return TokenPair(device_id=device_id, access_token=access, refresh_token=None)
    return TokenPair(device_id=device_id, access_token=access, refresh_token=raw_refresh)
