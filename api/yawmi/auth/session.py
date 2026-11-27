"""What pairing, refresh and the Supabase session exchange share: the token pair they answer
with, the web refresh cookie, and the in-memory guard that counts failed attempts.

Native devices (`iphone`, `watch`) keep the refresh token themselves. A `web` device never sees
it: it lives in the `yawmi_rt` cookie (HttpOnly, Strict, scoped to `/v1/auth`) and the response
body carries `refresh_token: null`.
"""

import time
from collections import OrderedDict, deque
from collections.abc import Callable
from uuid import UUID

from fastapi import Request, Response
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


MAX_TRACKED_ADDRESSES = 4096


class AddressGuard:
    """Failed attempts of the last `window` seconds per client address, in memory.

    One address over `limit` is throttled; no other address is affected. At most
    `max_addresses` addresses are tracked: a new one evicts the least recently seen, so a flood
    of distinct addresses cannot grow the map (it can only make the guard forget, never block).
    """

    def __init__(
        self,
        *,
        limit: int = MAX_PAIRING_FAILURES,
        window: float = PAIRING_FAILURE_WINDOW,
        max_addresses: int = MAX_TRACKED_ADDRESSES,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.limit = limit
        self.window = window
        self.max_addresses = max_addresses
        self.clock = clock
        self._failures: OrderedDict[str, deque[float]] = OrderedDict()

    def _recent(self, address: str, now: float) -> deque[float] | None:
        failures = self._failures.get(address)
        if failures is None:
            return None
        while failures and failures[0] <= now - self.window:
            failures.popleft()
        if not failures:
            del self._failures[address]
            return None
        return failures

    def record_failure(self, address: str) -> bool:
        """Count one failure of `address`; `True` when it is now over the limit."""
        now = self.clock()
        failures = self._recent(address, now)
        if failures is None:
            while len(self._failures) >= self.max_addresses:
                self._failures.popitem(last=False)
            failures = self._failures[address] = deque()
        else:
            self._failures.move_to_end(address)
        failures.append(now)
        if len(failures) > self.limit + 1:  # enough to know it is over: no unbounded deque
            failures.popleft()
        return len(failures) > self.limit

    def blocked(self, address: str) -> bool:
        failures = self._recent(address, self.clock())
        return failures is not None and len(failures) > self.limit

    def tracked(self) -> int:
        return len(self._failures)


def client_address(request: Request) -> str:
    """The address the limiters key on: the ASGI client, as uvicorn reports it. No forwarded
    header is read here; uvicorn applies `X-Forwarded-For` only from the proxies it is told to
    trust (`--forwarded-allow-ips`, by default 127.0.0.1)."""
    return request.client.host if request.client is not None else "unknown"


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
