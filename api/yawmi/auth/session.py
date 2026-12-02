"""What pairing, refresh and the Supabase session exchange share: the token pair they answer
with, the web refresh cookie, and the in-memory guard that counts failed attempts.

Native devices (`iphone`, `watch`) keep the refresh token themselves. A `web` device never sees
it: it lives in the `yawmi_rt` cookie (HttpOnly, Strict, scoped to `/v1/auth`) and the response
body carries `refresh_token: null`.
"""

import ipaddress
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from datetime import timedelta
from uuid import UUID

from fastapi import Request, Response
from pydantic import BaseModel

from yawmi.auth.deps import HeldSession
from yawmi.auth.tokens import hash_refresh, issue_access
from yawmi.errors import ErrorDetail
from yawmi.limits import (
    IPV6_PREFIX,
    MAX_PAIRING_FAILURES,
    MAX_TRACKED_ADDRESSES,
    PAIRING_FAILURE_WINDOW,
)
from yawmi.settings import Settings

COOKIE_NAME = "yawmi_rt"
COOKIE_PATH = "/v1/auth"
NO_DEVICE = UUID(int=0)  # no device has it: an unreadable cookie is checked all the same

TOO_MANY_ATTEMPTS = "محاولات كثيرة؛ يُرجى المحاولة لاحقاً"
TOO_MANY: dict[int | str, dict] = {429: {"model": ErrorDetail, "description": TOO_MANY_ATTEMPTS}}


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


class KeyedGuard:
    """Attempts of the last `window` seconds per key (a client address, a user id), in memory.

    One key over `limit` is throttled; no other key is affected. At most `max_addresses` keys
    are tracked: a new one evicts the least recently seen, so a flood of distinct keys cannot
    grow the map (it can only make the guard forget, never block).

    Two ways to count. `record_failure` counts after the fact (a failed token: nothing to guess,
    so a few in flight at once do not matter). `try_acquire` reserves an attempt before it is
    made, with no `await` between the check and the count, so concurrent requests cannot all
    pass the check before any is counted; `refund` gives the reservation back when the attempt
    turned out not to be a guess.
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

    def try_acquire(self, key: str) -> bool:
        """Reserve one attempt for `key`: `False` (nothing counted) once `limit` attempts of the
        window are reserved. Synchronous on purpose: atomic under asyncio."""
        now = self.clock()
        attempts = self._recent(key, now)
        if attempts is not None and len(attempts) >= self.limit:
            self._failures.move_to_end(key)
            return False
        if attempts is None:
            while len(self._failures) >= self.max_addresses:
                self._failures.popitem(last=False)
            attempts = self._failures[key] = deque()
        else:
            self._failures.move_to_end(key)
        attempts.append(now)
        return True

    def refund(self, key: str) -> None:
        """Give back the latest reservation of `key`."""
        attempts = self._failures.get(key)
        if attempts:
            attempts.pop()
            if not attempts:
                del self._failures[key]

    def count(self, key: str) -> int:
        attempts = self._recent(key, self.clock())
        return 0 if attempts is None else len(attempts)

    def tracked(self) -> int:
        return len(self._failures)


def client_address(request: Request, *, ipv6_prefix: int = IPV6_PREFIX) -> str:
    """The address the limiters key on: the ASGI client, as uvicorn reports it, with an IPv6
    address reduced to its /`ipv6_prefix` (/64 unless the caller says otherwise; an IPv4-mapped
    one to its IPv4 address). No forwarded header is
    read here; uvicorn applies `X-Forwarded-For` only from the proxies it is told to trust
    (`--forwarded-allow-ips`, loopback by default)."""
    host = request.client.host if request.client is not None else "unknown"
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host  # not an address (a test client's label, a unix socket)
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        return str(ipaddress.IPv6Network((address, ipv6_prefix), strict=False))
    return str(address)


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


def held_session(request: Request, settings: Settings) -> HeldSession | None:
    """The `yawmi_rt` cookie of a request for a new session, as the device it would replace.

    Read from the request, not declared as a parameter, so the routes' OpenAPI does not change.
    A browser sends it only under `Path=/v1/auth` (`/v1/auth/pair`, `/v1/auth/session`).
    A cookie that cannot be read is still handed on (under `NO_DEVICE`), so that whether it
    verifies is decided by the same store call, the same first statement, for every cookie, and
    the answer is the same either way. The timing is not: a match costs two more statements
    (`HeldSession` says why that exposes nothing). No cookie at all: `None`, nothing to replace."""
    cookie = request.cookies.get(COOKIE_NAME)
    if cookie is None:
        return None
    raw_id, _, raw = cookie.partition(".")
    try:
        device_id = UUID(raw_id)
    except ValueError:
        device_id = NO_DEVICE
    return HeldSession(
        device_id=device_id,
        refresh_hash=hash_refresh(raw),
        max_age=timedelta(days=settings.refresh_ttl_days),
    )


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
