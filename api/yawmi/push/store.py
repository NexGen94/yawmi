"""Push persistence: the `PushStore` contract and its Postgres implementation.

Tables (`api/db/migrations/0001_yawmi_schema.sql`): `push_subscriptions` (one row per browser
endpoint), `habit_reminders` and `reminder_sends`, plus reads of `devices`, `habits` and
`habit_logs`. Grants (`0002_yawmi_role.sql`): SELECT/INSERT/UPDATE everywhere in `yawmi`,
DELETE on `push_subscriptions`; nothing here needs more.

Revocation: a subscription is only ever read for sending through a join on `devices` that keeps
`revoked_at IS NULL`, a revoked device cannot subscribe, and revoking a device deletes its
subscriptions in the same transaction (`AsyncpgDeviceStore.revoke`).

An endpoint is global (a browser has one), while a subscription is a row of one user. Whoever
presents an endpoint owns it within one user: a re-paired browser (a new device id of the same
user) takes its row over. Across users the holder keeps it: `upsert_subscription` never deletes or
rewrites another user's row, and answers `taken` instead (SEC-4, F36; the route makes it a 409
`endpoint_taken`). A browser that really changed hands rotates its subscription, so the new
endpoint is its own. Row-level security confines the `UPDATE` to the caller's rows, and
`INSERT ... ON CONFLICT DO NOTHING` does not raise against a row the policy hides (unlike
`DO UPDATE`), so the path never fails with an RLS error. `yawmi.release_push_endpoint` (migration
0005, narrowed to the caller's own row by 0016) is kept in the database but no statement here
calls it. The checks for a revoked or full device come first, so a refused subscribe changes
nothing.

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

UpsertResult = Literal["ok", "limit", "revoked", "taken"]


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
        """Insert, or replace keys and owner of the caller's own row for this endpoint, and clear
        its back-off.

        The endpoint is an unguessable capability URL held by the browser, so within one user
        whoever presents it owns it: a re-paired browser (new device id) takes its row over.
        Across users the holder keeps it: another user's row is never deleted or rewritten, and
        the answer is `taken` (the browser rotates its subscription and tries once more).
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

    async def notice_claimed(self, kind: str, ref: str, day: date) -> bool:
        """Whether `(kind, ref, day)` is already claimed (read only): a claimed notice is never
        sent again that day, so a provider can skip computing it."""
        ...


# Locks the device row: a revoke (an UPDATE of that row) and a subscribe never interleave.
_DEVICE_ALIVE = "SELECT revoked_at IS NULL FROM yawmi.devices WHERE id = $1 FOR UPDATE"

_OTHERS_OF_DEVICE = """
SELECT count(*) FROM yawmi.push_subscriptions WHERE device_id = $1 AND endpoint <> $2
"""

# Within one user the presenter owns the endpoint. Row-level security confines the UPDATE to the
# caller's own rows, so another user's row is neither seen nor changed (SEC-4, F36).
_TAKE_OWN = """
UPDATE yawmi.push_subscriptions
SET device_id = $2, p256dh = $3, auth = $4, retry_after = NULL
WHERE endpoint = $1
RETURNING endpoint
"""

# DO NOTHING (not DO UPDATE) never raises against a row the policy hides: a conflict is an empty result.
_INSERT_NEW = """
INSERT INTO yawmi.push_subscriptions (endpoint, device_id, p256dh, auth)
VALUES ($1, $2, $3, $4)
ON CONFLICT (endpoint) DO NOTHING
RETURNING endpoint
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

# The primary key of notice_sends is (user_id, kind, ref, day): `user_id` comes from the row-level
# policy of the tenant connection, the other three from the arguments.
_NOTICE_CLAIMED = """
SELECT EXISTS (
    SELECT 1 FROM yawmi.notice_sends WHERE kind = $1 AND ref = $2 AND day = $3
)
"""

ALL_SQL = (
    _DEVICE_ALIVE,
    _OTHERS_OF_DEVICE,
    _TAKE_OWN,
    _INSERT_NEW,
    _DELETE_OWN,
    _SUBSCRIPTIONS,
    _MARK_OK,
    _RETRY_AFTER,
    _DROP,
    _REMINDERS,
    _CLAIM,
    _NOTICE_CLAIMED,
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
            args = (endpoint, device_id, p256dh, auth)
            # (a) the caller's own row moves to this device; (b) else the endpoint is new; (c) else
            # a concurrent insert of the same user won, so (a) again; (d) else another user holds it
            for sql in (_TAKE_OWN, _INSERT_NEW, _TAKE_OWN):
                if await conn.fetchval(sql, *args) is not None:
                    return "ok"
        return "taken"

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

    async def notice_claimed(self, kind: str, ref: str, day: date) -> bool:
        return bool(await self._pool.fetchval(_NOTICE_CLAIMED, kind, ref, day))
