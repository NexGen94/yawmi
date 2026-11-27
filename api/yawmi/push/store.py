"""Push persistence: the `PushStore` contract and its Postgres implementation.

Tables (`api/db/migrations/0001_yawmi_schema.sql`): `push_subscriptions` (one row per browser
endpoint), `habit_reminders` and `reminder_sends`, plus reads of `devices`, `habits` and
`habit_logs`. Grants (`0002_yawmi_role.sql`): SELECT/INSERT/UPDATE everywhere in `yawmi`,
DELETE on `push_subscriptions`; nothing here needs more.

Revocation: a subscription is only ever read for sending through a join on `devices` that keeps
`revoked_at IS NULL`, a revoked device cannot subscribe, and revoking a device deletes its
subscriptions in the same transaction (`AsyncpgDeviceStore.revoke`).

An endpoint is global (a browser has one), while a subscription is a row of one user. A browser
that changed accounts presents its endpoint to a new user: `upsert_subscription` first calls
`yawmi.release_push_endpoint` (migration 0005, SECURITY DEFINER), which deletes the row of an
endpoint held by anyone but the calling tenant, and then upserts. It runs only after the device
is known to be alive and under its limit, so a refused subscribe takes nothing from anyone.

`claim_send` is the only thing that authorises a reminder: it inserts `(reminder_id, day)` with
`ON CONFLICT DO NOTHING` and reports whether the row was new. The primary key makes that hold
across ticks, restarts and concurrent processes.
"""

from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Literal, Protocol
from uuid import UUID

import asyncpg

from yawmi.today.reader import ACTIVE_HABITS, HABIT_LOGS, HabitRow, LogRow

MAX_PER_DEVICE = 5

UpsertResult = Literal["ok", "limit", "revoked"]


@dataclass(frozen=True)
class Subscription:
    endpoint: str
    p256dh: str
    auth: str
    device_id: UUID | None = None
    retry_after: datetime | None = None
    last_ok_at: datetime | None = None


@dataclass(frozen=True)
class Reminder:
    id: UUID
    habit_code: str
    at_time: time
    weekday_mask: int


class PushStore(Protocol):
    async def upsert_subscription(
        self, device_id: UUID, endpoint: str, p256dh: str, auth: str
    ) -> UpsertResult:
        """Insert, or replace keys and owner of an existing endpoint and clear its back-off.

        The endpoint is an unguessable capability URL held by the browser, so whoever presents
        it with its keys owns it: a re-paired browser (new device id) takes its endpoint over,
        from another user too (the other user's row is released first).
        `revoked`: the device is revoked (or unknown), nothing is written. `limit`: the device
        already has `MAX_PER_DEVICE` other subscriptions, nothing is written.
        """
        ...

    async def delete_subscription(self, device_id: UUID, endpoint: str) -> None:
        """Remove `endpoint` if it belongs to `device_id`; otherwise do nothing."""
        ...

    async def subscriptions(self) -> list[Subscription]:
        """Every subscription of a device that is not revoked (one user), by endpoint."""
        ...

    async def mark_ok(self, endpoint: str, at: datetime) -> None:
        """A send was accepted: record it and clear any back-off."""
        ...

    async def set_retry_after(self, endpoint: str, until: datetime) -> None: ...

    async def drop(self, endpoint: str) -> None:
        """Forget the subscription: gone at the push service, or no longer an allowed host."""
        ...

    async def active_reminders(self) -> list[Reminder]: ...

    async def active_habits(self, day: date) -> list[HabitRow]:
        """Active habits whose window contains `day` (as `TodayReader.active_habits`)."""
        ...

    async def habit_logs(self, first: date, last: date) -> list[LogRow]: ...

    async def claim_send(self, reminder_id: UUID, day: date) -> bool:
        """Record the reminder as sent for `day`; `True` only for the first caller."""
        ...

    async def claim_notice(self, kind: str, ref: str, day: date) -> bool:
        """Record the notice as sent for `(kind, ref, day)`; `True` only for the first caller."""
        ...


# Locks the device row: a revoke (an UPDATE of that row) and a subscribe never interleave.
_DEVICE_ALIVE = "SELECT revoked_at IS NULL FROM yawmi.devices WHERE id = $1 FOR UPDATE"

_OTHERS_OF_DEVICE = """
SELECT count(*) FROM yawmi.push_subscriptions WHERE device_id = $1 AND endpoint <> $2
"""

# The previous holder (another user) loses the endpoint: a browser belongs to one account at a time.
_RELEASE = "SELECT yawmi.release_push_endpoint($1)"

_UPSERT = """
INSERT INTO yawmi.push_subscriptions (endpoint, device_id, p256dh, auth)
VALUES ($1, $2, $3, $4)
ON CONFLICT (endpoint) DO UPDATE
SET device_id = excluded.device_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    retry_after = NULL
"""

_DELETE_OWN = "DELETE FROM yawmi.push_subscriptions WHERE endpoint = $1 AND device_id = $2"

_SUBSCRIPTIONS = """
SELECT s.endpoint, s.p256dh, s.auth, s.device_id, s.retry_after, s.last_ok_at
FROM yawmi.push_subscriptions AS s
JOIN yawmi.devices AS d ON d.id = s.device_id
WHERE d.revoked_at IS NULL
ORDER BY s.endpoint
"""

_MARK_OK = (
    "UPDATE yawmi.push_subscriptions SET last_ok_at = $2, retry_after = NULL WHERE endpoint = $1"
)
_RETRY_AFTER = "UPDATE yawmi.push_subscriptions SET retry_after = $2 WHERE endpoint = $1"
_DROP = "DELETE FROM yawmi.push_subscriptions WHERE endpoint = $1"

_REMINDERS = """
SELECT id, habit_code, at_time, weekday_mask
FROM yawmi.habit_reminders
WHERE active
ORDER BY at_time, id
"""

_CLAIM = """
INSERT INTO yawmi.reminder_sends (reminder_id, day) VALUES ($1, $2)
ON CONFLICT DO NOTHING
RETURNING reminder_id
"""
_CLAIM_NOTICE = """
INSERT INTO yawmi.notice_sends (kind, ref, day) VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING
RETURNING 1
"""

ALL_SQL = (
    _DEVICE_ALIVE,
    _OTHERS_OF_DEVICE,
    _RELEASE,
    _UPSERT,
    _DELETE_OWN,
    _SUBSCRIPTIONS,
    _MARK_OK,
    _RETRY_AFTER,
    _DROP,
    _REMINDERS,
    _CLAIM,
)


class AsyncpgPushStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def upsert_subscription(
        self, device_id: UUID, endpoint: str, p256dh: str, auth: str
    ) -> UpsertResult:
        async with self._pool.acquire() as conn, conn.transaction():
            if not await conn.fetchval(_DEVICE_ALIVE, device_id):
                return "revoked"
            if await conn.fetchval(_OTHERS_OF_DEVICE, device_id, endpoint) >= MAX_PER_DEVICE:
                return "limit"
            await conn.execute(_RELEASE, endpoint)
            await conn.execute(_UPSERT, endpoint, device_id, p256dh, auth)
        return "ok"

    async def delete_subscription(self, device_id: UUID, endpoint: str) -> None:
        await self._pool.execute(_DELETE_OWN, endpoint, device_id)

    async def subscriptions(self) -> list[Subscription]:
        return [Subscription(**dict(r)) for r in await self._pool.fetch(_SUBSCRIPTIONS)]

    async def mark_ok(self, endpoint: str, at: datetime) -> None:
        await self._pool.execute(_MARK_OK, endpoint, at)

    async def set_retry_after(self, endpoint: str, until: datetime) -> None:
        await self._pool.execute(_RETRY_AFTER, endpoint, until)

    async def drop(self, endpoint: str) -> None:
        await self._pool.execute(_DROP, endpoint)

    async def active_reminders(self) -> list[Reminder]:
        return [Reminder(**dict(r)) for r in await self._pool.fetch(_REMINDERS)]

    async def active_habits(self, day: date) -> list[HabitRow]:
        return [HabitRow(**dict(r)) for r in await self._pool.fetch(ACTIVE_HABITS, day)]

    async def habit_logs(self, first: date, last: date) -> list[LogRow]:
        return [LogRow(**dict(r)) for r in await self._pool.fetch(HABIT_LOGS, first, last)]

    async def claim_send(self, reminder_id: UUID, day: date) -> bool:
        return await self._pool.fetchval(_CLAIM, reminder_id, day) is not None

    async def claim_notice(self, kind: str, ref: str, day: date) -> bool:
        return await self._pool.fetchval(_CLAIM_NOTICE, kind, ref, day) is not None
