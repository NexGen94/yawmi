"""The per-user meter of AI provider calls (SEC-6, F5; D-118 amendment 2).

Every provider call a non-owner can cause is either counted against a daily quota or held under a
fixed cap, and the count is reserved BEFORE the call, in Postgres, in one short transaction that
commits before the provider is called (never an `await` of a provider inside a connection).

* `AiUsageStore` keeps the counts in `yawmi.ai_usage` (migration 0019). Bucket `user` is the
  daily quota, keyed by the user's local date of the window and carrying the instant the window
  ends; buckets `closure` and `insight` are the free first closing summary and the free first
  morning insight of a target day. Each reservation is one conditional `UPDATE` (never a read
  followed by a write), so concurrent requests cannot pass a cap together.
* `ai_caps_for(user)` is the one place the caps are read: a later plan changes this function.
* `AiMeter` is the request dependency the five AI routes use: it picks the bucket, applies the
  in-memory minute guard, reserves, and answers a 429 (`ai_quota_exceeded`, `ai_rate_limited`)
  when refused. The route's `_generate` settles the reservation after the provider call.
* SEC-9 adds two service-wide controls in front of those: the kill switch (`ai_enabled`: 503
  `ai_disabled` for every caller, the owner too) and `GlobalCeiling`, the provider calls of all
  non-owner users together in one UTC day (503 `ai_global_limit`).

The window of a `user` row ends only when it has run out AND the user's local date has passed it,
so changing the time zone never grants a fresh allowance early (`AiUsageStore.reserve_user`).
The values live in `yawmi.limits` and are read at call time (`limits.NAME`).
"""

import asyncio
import logging
import math
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal, Protocol
from zoneinfo import ZoneInfo

import asyncpg
from fastapi import Depends, Request
from fastapi.responses import JSONResponse

from yawmi import limits
from yawmi.ai.consent import problem
from yawmi.auth.deps import ERROR_HEADER, SettingsDep
from yawmi.auth.session import KeyedGuard
from yawmi.auth.tenant import TenantDep
from yawmi.auth.users import UsersDep
from yawmi.db.tenant import Tenant, scoped, tenant_db
from yawmi.domain.calendar import UserCalendar
from yawmi.domain.days import day_key, is_valid_tz
from yawmi.events import models as event_models
from yawmi.prefs.deps import CalendarDep

logger = logging.getLogger("yawmi.ai")

AI_QUOTA_EXCEEDED = "ai_quota_exceeded"
AI_RATE_LIMITED = "ai_rate_limited"
AI_DISABLED = "ai_disabled"
AI_GLOBAL_LIMIT = "ai_global_limit"

# Every user-visible message of this module (checked for gendered wording by the tests).
MSG_RATE_LIMITED = "طلبات الذكاء متقاربة جداً؛ يمكن المحاولة بعد دقيقة."
MSG_DISABLED = "الخدمة الذكية متوقفة مؤقتاً؛ وتبقى بقية التطبيق متاحةً كالمعتاد."
MSG_GLOBAL_LIMIT = "بلغت الخدمة الذكية حدّها اليومي؛ يمكن المحاولة بعد منتصف الليل بتوقيت غرينتش."


def quota_message(n: int) -> str:
    """The fixed text of a refused daily quota; `n` is the caller's daily cap."""
    return (
        f"بلغ استخدام الذكاء اليوم حدّه: {n} من {n}. يتجدّد الرصيد عند منتصف الليل بالتوقيت "
        "المحلي. وتبقى الكتابة والعادات والأهداف وملخص اليوم عند إغلاقه متاحةً كالمعتاد."
    )


Bucket = Literal["user", "closure", "insight"]
FreeBucket = Literal["closure", "insight"]


# --- caps ---------------------------------------------------------------------------------------


@dataclass(frozen=True)
class AiCaps:
    """What one user may ask of the provider: `daily` requests a day (`None`: no quota) and
    `per_minute` requests (or, with no quota, provider calls) in one minute window."""

    daily: int | None
    per_minute: int


class _HasOwner(Protocol):
    @property
    def is_owner(self) -> bool: ...


def ai_caps_for(user: _HasOwner | None) -> AiCaps:
    """The caps of `user`. The one seam for a later plan (free now, a subscription later): the
    meter, the 429 text and the minute guard read their numbers only here."""
    if user is not None and user.is_owner:
        return AiCaps(daily=None, per_minute=limits.AI_OWNER_PER_MINUTE)
    return AiCaps(daily=limits.AI_USER_DAILY_REQUESTS, per_minute=limits.AI_USER_PER_MINUTE)


# the text a non-owner sees (its cap comes from `ai_caps_for`, the one place that reads the limits)
QUOTA_MESSAGE = quota_message(ai_caps_for(None).daily or 0)


def _free_cap(bucket: FreeBucket) -> int:
    return limits.AI_CLOSURE_FREE_PER_DAY if bucket == "closure" else limits.AI_INSIGHT_FREE_PER_DAY


# --- what a request is charged to ----------------------------------------------------------------


@dataclass(frozen=True)
class User:
    """One unit of the daily quota."""


@dataclass(frozen=True)
class Free:
    """The free slot of `bucket` for the target `day` (one closing summary or morning insight)."""

    bucket: FreeBucket
    day: date


Charge = User | Free


@dataclass(frozen=True)
class Reservation:
    """One reserved unit, carrying the exact row it was taken from (never recomputed). `bucket`
    is `None` for the owner, whose calls are not counted, so there is nothing to give back.
    `slot` is the UTC day of the global-ceiling slot it holds (`None`: it holds none)."""

    bucket: Bucket | None
    day: date | None = None
    slot: date | None = None


@dataclass(frozen=True)
class Refused:
    """The quota is spent; `retry_at` is when the current window ends."""

    retry_at: datetime


# --- the user's day -----------------------------------------------------------------------------

_MICROSECOND = timedelta(microseconds=1)


def next_local_midnight(d: date, tz: str) -> datetime:
    """The first UTC instant whose local day in `tz` is `d + 1`: `day_key(end - 1 µs) == d` and
    `day_key(end) == d + 1`, also for a zone whose clock changes at midnight."""
    if not is_valid_tz(tz):
        raise ValueError(f"unknown tz: {tz!r}")
    following = d + timedelta(days=1)
    # fold=0: a midnight that does not exist (clocks skip it) resolves with the offset before the
    # change, which is the instant of the change itself; one that happens twice, the first time
    candidate = datetime.combine(following, time.min, tzinfo=ZoneInfo(tz)).astimezone(UTC)
    if day_key(candidate, tz) == following and day_key(candidate - _MICROSECOND, tz) == d:
        return candidate
    return _bisect_midnight(following, tz)


def _bisect_midnight(following: date, tz: str) -> datetime:
    """The same instant found by search (a safety net: no known zone needs it)."""
    base = datetime.combine(following, time.min, tzinfo=UTC)
    low, high = base - timedelta(hours=15), base + timedelta(hours=15)
    while high - low > _MICROSECOND:
        middle = low + (high - low) / 2
        if day_key(middle, tz) >= following:
            high = middle
        else:
            low = middle
    return high


# --- the store ----------------------------------------------------------------------------------


class AiUsageStore(Protocol):
    async def reserve_user(self, now: datetime, tz: str, cap: int) -> Reservation | Refused:
        """Reserve one unit of the user's current window (a new one when the last has ended and
        the local date has passed it)."""
        ...

    async def reserve_free(self, bucket: FreeBucket, day: date, cap: int) -> Reservation | None:
        """Reserve the `bucket` slot of the target `day`; `None` when it is spent."""
        ...

    async def refund(self, reservation: Reservation, billed: bool) -> None:
        """Give one unit back to the exact row reserved. A billed failure is given back only on a
        `user` row, and only while it has refunds left (`AI_USER_DAILY_BILLED_REFUNDS`)."""
        ...


class InMemoryAiUsageStore:
    """One user's counts in memory (tests). No `await` between a check and the count."""

    def __init__(self) -> None:
        self.rows: dict[tuple[str, date], dict[str, Any]] = {}

    async def reserve_user(self, now: datetime, tz: str, cap: int) -> Reservation | Refused:
        today = day_key(now, tz)
        latest = max((k for k in self.rows if k[0] == "user"), key=lambda k: k[1], default=None)
        if latest is not None and (now < self.rows[latest]["window_end"] or today <= latest[1]):
            row = self.rows[latest]
            day = latest[1]
        else:
            day = today
            row = self.rows.setdefault(
                ("user", day),
                {"used": 0, "refunded": 0, "window_end": next_local_midnight(day, tz)},
            )
        if row["used"] >= cap:
            return Refused(max(row["window_end"], next_local_midnight(day, tz)))
        row["used"] += 1
        return Reservation("user", day)

    async def reserve_free(self, bucket: FreeBucket, day: date, cap: int) -> Reservation | None:
        row = self.rows.setdefault((bucket, day), {"used": 0, "refunded": 0, "window_end": None})
        if row["used"] >= cap:
            return None
        row["used"] += 1
        return Reservation(bucket, day)

    async def refund(self, reservation: Reservation, billed: bool) -> None:
        if reservation.bucket is None or reservation.day is None:
            return
        row = self.rows.get((reservation.bucket, reservation.day))
        if row is None or row["used"] <= 0:
            return
        if billed:
            if (
                reservation.bucket != "user"
                or row["refunded"] >= limits.AI_USER_DAILY_BILLED_REFUNDS
            ):
                return
            row["refunded"] += 1
        row["used"] -= 1


# The SQL is named, one statement each, so `test_migrations` plans every one as `yawmi_user`.
_LATEST_USER_ROW = (
    "SELECT day, window_end FROM yawmi.ai_usage WHERE bucket = 'user' ORDER BY day DESC LIMIT 1"
)
_INSERT_WINDOW = (
    "INSERT INTO yawmi.ai_usage (bucket, day, window_end) VALUES ('user', $1, $2)"
    " ON CONFLICT DO NOTHING"
)
_INSERT_FREE = "INSERT INTO yawmi.ai_usage (bucket, day) VALUES ($1, $2) ON CONFLICT DO NOTHING"
# one conditional UPDATE: no returned row means the cap is reached. The row lock and READ
# COMMITTED's re-check of the WHERE make concurrent reservations exact.
_RESERVE = (
    "UPDATE yawmi.ai_usage SET used = used + 1, updated_at = now()"
    " WHERE bucket = $1 AND day = $2 AND used < $3::integer RETURNING used, window_end"
)
_REFUND_UNBILLED = (
    "UPDATE yawmi.ai_usage SET used = used - 1, updated_at = now()"
    " WHERE bucket = $1 AND day = $2 AND used > 0"
)
_REFUND_BILLED = (
    "UPDATE yawmi.ai_usage SET used = used - 1, refunded = refunded + 1, updated_at = now()"
    " WHERE bucket = 'user' AND day = $1 AND used > 0 AND refunded < $2::integer"
)


class AsyncpgAiUsageStore:
    def __init__(self, pool: Any) -> None:
        self._pool = pool

    async def reserve_user(self, now: datetime, tz: str, cap: int) -> Reservation | Refused:
        today = day_key(now, tz)
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(_LATEST_USER_ROW)
            if row is not None and (now < row["window_end"] or today <= row["day"]):
                day, window_end = row["day"], row["window_end"]
            else:
                day, window_end = today, next_local_midnight(today, tz)
                await conn.execute(_INSERT_WINDOW, day, window_end)
            taken = await conn.fetchrow(_RESERVE, "user", day, cap)
        if taken is None:
            return Refused(max(window_end, next_local_midnight(day, tz)))
        return Reservation("user", day)

    async def reserve_free(self, bucket: FreeBucket, day: date, cap: int) -> Reservation | None:
        async with self._pool.acquire() as conn:
            await conn.execute(_INSERT_FREE, bucket, day)
            taken = await conn.fetchrow(_RESERVE, bucket, day, cap)
        return None if taken is None else Reservation(bucket, day)

    async def refund(self, reservation: Reservation, billed: bool) -> None:
        if reservation.bucket is None or reservation.day is None:
            return
        if not billed:
            await self._pool.execute(_REFUND_UNBILLED, reservation.bucket, reservation.day)
        elif reservation.bucket == "user":
            await self._pool.execute(
                _REFUND_BILLED, reservation.day, limits.AI_USER_DAILY_BILLED_REFUNDS
            )


def get_ai_usage(request: Request, tenant: TenantDep) -> AiUsageStore:
    """The store injected into the app (tests: a `PerUser` of in-memory stores), else Postgres
    over the lifespan's pool. No other fallback: a store that picked memory by itself would count
    nothing in a database test."""
    injected: AiUsageStore | None = scoped(getattr(request.app.state, "ai_usage", None), tenant)
    return injected if injected is not None else AsyncpgAiUsageStore(tenant_db(tenant))


AiUsageDep = Annotated[AiUsageStore, Depends(get_ai_usage)]


# --- the meter ----------------------------------------------------------------------------------


class GlobalCeiling:
    """The provider calls of all non-owner users together in one UTC day (SEC-9). In memory, like
    the minute guards: one uvicorn process runs per container (`api/Dockerfile`), so the count of a
    container is the count of the service, and a restart starts it again (the residual: a restart
    grants the day's ceiling anew). No `await` between the check and the increment."""

    def __init__(self) -> None:
        self.day: date | None = None
        self.used = 0

    def take(self, now: datetime, cap: int) -> date | None:
        """One slot of the UTC day of `now`; that day, or `None` when the ceiling is reached."""
        today = now.astimezone(UTC).date()
        if self.day != today:
            self.day, self.used = today, 0
        if self.used >= cap:
            return None
        self.used += 1
        return today

    def give_back(self, day: date) -> None:
        """Return a slot, only into the day it was taken from and never below zero."""
        if self.day == day and self.used > 0:
            self.used -= 1


def _state[T](request: Request, name: str, make: Any) -> T:
    value = getattr(request.app.state, name, None)
    if value is None:
        value = make()
        setattr(request.app.state, name, value)
    return value  # type: ignore[no-any-return]


class AiMeter:
    """What one AI request is counted against. `unlimited` is a user without a daily cap (today:
    the owner), whose provider calls only take a slot of the technical minute guard."""

    def __init__(
        self,
        *,
        request: Request,
        tenant: Tenant,
        user: _HasOwner | None,
        calendar: UserCalendar,
        store: AiUsageStore,
        user_guard: KeyedGuard,
        owner_guard: KeyedGuard,
        tasks: set[asyncio.Task[None]],
        enabled: bool,
        ceiling: GlobalCeiling,
        ceiling_cap: int,
    ) -> None:
        self._path = request.url.path
        self._key = str(tenant.user_id)
        self._user = user
        self._calendar = calendar
        self._store = store
        self._user_guard = user_guard
        self._owner_guard = owner_guard
        self._tasks = tasks
        self._enabled = enabled
        self._ceiling = ceiling
        self._ceiling_cap = ceiling_cap

    @property
    def caps(self) -> AiCaps:
        return ai_caps_for(self._user)

    @property
    def unlimited(self) -> bool:
        return self.caps.daily is None

    def _acquire(self, guard: KeyedGuard) -> bool:
        # the limits are read here, synchronously with the acquire, so a change of `limits` takes
        # effect whenever it is made
        guard.limit = self.caps.per_minute
        guard.window = limits.AI_MINUTE_WINDOW
        return guard.try_acquire(self._key)

    def _refuse(
        self,
        code: str,
        bucket: str,
        detail: str,
        retry_after: float | None = None,
        status: int = 429,
    ) -> JSONResponse:
        """The coded refusal: a 429 for the caller's own limits, a 503 (`status`) for the service
        as a whole (the switch, the global ceiling). `Retry-After` only when `retry_after` is given."""
        logger.info("ai refused code=%s bucket=%s route=%s", code, bucket, self._path)
        headers = {ERROR_HEADER: code}
        if retry_after is not None:
            headers["Retry-After"] = str(max(1, math.ceil(retry_after)))
        return problem(status, detail, code, headers=headers)

    def _rate_limited(self, bucket: str) -> JSONResponse:
        return self._refuse(AI_RATE_LIMITED, bucket, MSG_RATE_LIMITED, limits.AI_MINUTE_WINDOW)

    async def reserve(self, charge: Charge) -> Reservation | JSONResponse:
        """One unit of `charge`, reserved before the provider is called; a 429 (the caller's own
        limits) or a 503 (the switch, the global ceiling) when refused. The order: the switch, the
        owner (minute guard only, no slot), the global slot, then the caller's own limits. A
        request holds one global slot, given back on every exit without a reservation."""
        if not self._enabled:
            return self._refuse(AI_DISABLED, "service", MSG_DISABLED, status=503)
        if self.unlimited:
            if not self._acquire(self._owner_guard):
                return self._rate_limited("owner")
            return Reservation(None)
        now = event_models.server_now()
        slot = self._ceiling.take(now, self._ceiling_cap)
        if slot is None:
            midnight = datetime.combine(
                now.astimezone(UTC).date() + timedelta(days=1), time.min, UTC
            )
            seconds = (midnight - now).total_seconds()
            return self._refuse(AI_GLOBAL_LIMIT, "global", MSG_GLOBAL_LIMIT, seconds, status=503)
        try:
            taken = await self._reserve_own(charge)
        except BaseException:
            self._ceiling.give_back(slot)
            raise
        if isinstance(taken, JSONResponse):
            self._ceiling.give_back(slot)
            return taken
        return replace(taken, slot=slot)

    async def _reserve_own(self, charge: Charge) -> Reservation | JSONResponse:
        """The caller's own limits: the minute guard, then the free slot or the daily quota. Every
        request takes the minute guard, the free one too: a free slot is given back after an
        unbilled provider failure (AI-1), so the guard is what bounds the calls during an outage."""
        if not self._acquire(self._user_guard):
            return self._rate_limited("user")
        if isinstance(charge, Free):
            free = await self._store.reserve_free(
                charge.bucket, charge.day, _free_cap(charge.bucket)
            )
            if free is not None:
                return free
            # the free slot is spent: this request is charged to the daily quota
        daily = self.caps.daily
        assert daily is not None
        now = event_models.server_now()
        taken = await self._store.reserve_user(now, self._calendar.tz, daily)
        if isinstance(taken, Refused):
            self._user_guard.refund(self._key)
            return self._refuse(
                AI_QUOTA_EXCEEDED,
                "user",
                quota_message(daily),
                (taken.retry_at - now).total_seconds(),
            )
        return taken

    async def settle(self, reservation: Reservation, billed: bool) -> None:
        """Give the unit back after a failure: an unbilled one (raised before anything was sent)
        in full, a billed one within the cap of the row. The minute slot is never given back, and
        the global slot only after an unbilled failure (a billed one keeps its place in the ceiling
        that bounds provider spend). The refund runs as a task the meter keeps a reference to,
        shielded, so it completes even when the request task is cancelled again (a process that
        dies mid-way leaves the unit counted: it fails closed)."""
        if reservation.slot is not None and not billed:
            self._ceiling.give_back(reservation.slot)
        if reservation.bucket is None:
            return
        task = asyncio.ensure_future(self._refund(reservation, billed))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        await asyncio.shield(task)

    async def _refund(self, reservation: Reservation, billed: bool) -> None:
        try:
            await self._store.refund(reservation, billed)
        except (asyncpg.PostgresError, OSError, RuntimeError):
            logger.warning("ai usage refund failed bucket=%s", reservation.bucket)


async def get_ai_meter(
    request: Request,
    tenant: TenantDep,
    users: UsersDep,
    calendar: CalendarDep,
    store: AiUsageDep,
    settings: SettingsDep,
) -> AiMeter:
    user = await users.get(tenant.user_id)
    return AiMeter(
        request=request,
        tenant=tenant,
        user=user,
        calendar=calendar,
        store=store,
        user_guard=_state(request, "ai_user_minute", KeyedGuard),
        owner_guard=_state(request, "ai_owner_minute", KeyedGuard),
        tasks=_state(request, "ai_settle_tasks", set),
        enabled=settings.ai_enabled,
        ceiling=_state(request, "ai_global", GlobalCeiling),
        ceiling_cap=settings.ai_global_daily_requests,
    )


AiMeterDep = Annotated[AiMeter, Depends(get_ai_meter)]
