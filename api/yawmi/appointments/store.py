"""The appointments store: the Postgres one (row-level security binds the user) and an in-memory
one for tests (V2-P10).

A create is idempotent on the client's id: the stored row comes back, and a deleted id stays
deleted (`None`). Appointments that have not ended are capped (`limits.MAX_UPCOMING_APPOINTMENTS`);
past ones are free, as done tasks are. Reads select by overlap with `[lo, hi)` and order by
`(starts_at, id)`, which is also the page key.
"""

from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, time
from typing import Any, Protocol
from uuid import UUID
from zoneinfo import ZoneInfo

import asyncpg

from yawmi import caps, limits
from yawmi.appointments.models import AppointmentIn, AppointmentOut, in_local_years
from yawmi.paging import Page, decode_cursor, parse_instant, parse_uuid

RESOURCE = "appointment"
_COLUMNS = "id, title, starts_at, ends_at, all_day, tz, note, alert_minutes, created_at, updated_at"

FIND = f"SELECT {_COLUMNS}, deleted_at FROM yawmi.appointments WHERE id = $1"
COUNT_UPCOMING = "SELECT count(*) FROM yawmi.appointments WHERE deleted_at IS NULL AND ends_at > $1"
INSERT = f"""
INSERT INTO yawmi.appointments
  (id, title, starts_at, ends_at, all_day, tz, note, alert_minutes, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
ON CONFLICT (user_id, id) DO NOTHING
RETURNING {_COLUMNS}
"""
PAGE = f"""
SELECT {_COLUMNS} FROM yawmi.appointments
WHERE deleted_at IS NULL AND starts_at < $2 AND ends_at > $1
  AND ($3::uuid IS NULL OR (starts_at, id) > ($4::timestamptz, $3::uuid))
ORDER BY starts_at, id
LIMIT $5
"""
OVERLAPPING = f"""
SELECT {_COLUMNS} FROM yawmi.appointments
WHERE deleted_at IS NULL AND starts_at < $2 AND ends_at > $1
ORDER BY starts_at, id
"""
LOCK = f"SELECT {_COLUMNS} FROM yawmi.appointments WHERE id = $1 AND deleted_at IS NULL FOR UPDATE"
UPDATE = f"""
UPDATE yawmi.appointments
SET title = $2, starts_at = $3, ends_at = $4, all_day = $5, note = $6, alert_minutes = $7,
    updated_at = $8, tz = $9
WHERE id = $1 AND deleted_at IS NULL
RETURNING {_COLUMNS}
"""
SOFT_DELETE = """
UPDATE yawmi.appointments
SET deleted_at = coalesce(deleted_at, $2), updated_at = coalesce(deleted_at, $2)
WHERE id = $1
RETURNING id
"""
ALL_SQL = (FIND, COUNT_UPCOMING, INSERT, PAGE, OVERLAPPING, LOCK, UPDATE, SOFT_DELETE)

_EDITABLE = ("title", "starts_at", "ends_at", "all_day", "note", "alert_minutes", "tz")


class SpanInvalid(Exception):
    """A patch would leave the appointment ending at or before its start."""


class AllDayInvalid(Exception):
    """An all-day appointment whose start or end is not a midnight of its zone."""


class OutOfYears(Exception):
    """A new or moved appointment lies outside the local years 2000..2099 of its zone."""


def _check_new(a: AppointmentIn, tz: str) -> None:
    """A new appointment's span in the user's zone: the local years, and an all-day one's midnights.
    Checked only once the id is known to be new, so a create resent after a change of zone returns the
    stored row as every resend does."""
    if not in_local_years(a.starts_at, a.ends_at, tz):
        raise OutOfYears
    if a.all_day and not whole_days(a.starts_at, a.ends_at, tz):
        raise AllDayInvalid


# the fields that move an appointment
WHEN = frozenset({"starts_at", "ends_at", "all_day"})


def day_start(at: datetime, zone: ZoneInfo) -> datetime:
    """The first instant of the local day `at` falls on: its midnight, or the instant the clock
    jumps to (01:00 in Cairo on 2026-04-24, where 00:00 does not happen). `fold=0` reads a
    midnight that falls in a gap with the offset before it, which is that instant."""
    return datetime.combine(at.astimezone(zone).date(), time(0), zone).astimezone(UTC)


def whole_days(starts: datetime, ends: datetime, tz: str) -> bool:
    """Both bounds at the first instant of a local day of `tz`: what an all-day appointment covers."""
    zone = ZoneInfo(tz)
    return all(t == day_start(t, zone) for t in (starts, ends))


class AppointmentStore(Protocol):
    async def create(self, a: AppointmentIn, tz: str, now: datetime) -> AppointmentOut | None:
        """The stored appointment (new or resent), or `None` when the id was deleted."""
        ...

    async def page(
        self, lo: datetime, hi: datetime, limit: int, after: str | None = None
    ) -> Page[AppointmentOut]: ...

    async def overlapping(self, lo: datetime, hi: datetime) -> list[AppointmentOut]: ...

    async def patch(
        self, id: UUID, changes: dict[str, Any], now: datetime
    ) -> AppointmentOut | None: ...

    async def delete(self, id: UUID, now: datetime) -> bool: ...


def _out(row: Any) -> AppointmentOut:
    return AppointmentOut(**{k: row[k] for k in AppointmentOut.model_fields})


def _key(a: AppointmentOut) -> list[Any]:
    return [a.starts_at.isoformat(), str(a.id)]


def _cursor(after: str | None) -> tuple[UUID | None, datetime | None]:
    if after is None:
        return None, None
    started, row_id = decode_cursor(after, (str, str))
    return parse_uuid(row_id), parse_instant(started)


def _merged(stored: AppointmentOut, changes: dict[str, Any]) -> AppointmentOut:
    merged = stored.model_copy(update={k: v for k, v in changes.items() if k in _EDITABLE})
    if merged.ends_at <= merged.starts_at:
        raise SpanInvalid
    moved = changes.keys() & WHEN
    if moved and not in_local_years(merged.starts_at, merged.ends_at, merged.tz):
        raise OutOfYears
    if moved and merged.all_day and not whole_days(merged.starts_at, merged.ends_at, merged.tz):
        raise AllDayInvalid
    return merged


def _becomes_upcoming(stored: AppointmentOut, merged: AppointmentOut, now: datetime) -> bool:
    """An edit that turns an ended appointment into one that has not ended: it counts against the cap."""
    return stored.ends_at <= now < merged.ends_at


def _page(rows: list[AppointmentOut], limit: int) -> Page[AppointmentOut]:
    page = rows[:limit]
    return Page(page, _key(page[-1]) if len(rows) > limit else None)


class AsyncpgAppointmentStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def create(self, a: AppointmentIn, tz: str, now: datetime) -> AppointmentOut | None:
        async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
            found = await conn.fetchrow(FIND, a.id)
            if found is not None:
                return None if found["deleted_at"] is not None else _out(found)
            _check_new(a, tz)
            if a.ends_at > now:
                await caps.check_cap(
                    conn, COUNT_UPCOMING, limits.MAX_UPCOMING_APPOINTMENTS, RESOURCE, now
                )
            row = await conn.fetchrow(
                INSERT,
                a.id,
                a.title,
                a.starts_at,
                a.ends_at,
                a.all_day,
                tz,
                a.note,
                a.alert_minutes,
                now,
            )
            if row is None:  # the id was taken meanwhile by a write outside the user's gate
                found = await conn.fetchrow(FIND, a.id)
                if found is None or found["deleted_at"] is not None:
                    return None
                return _out(found)
        return _out(row)

    async def page(
        self, lo: datetime, hi: datetime, limit: int, after: str | None = None
    ) -> Page[AppointmentOut]:
        rows = await self._pool.fetch(PAGE, lo, hi, *_cursor(after), limit + 1)
        return _page([_out(r) for r in rows], limit)

    async def overlapping(self, lo: datetime, hi: datetime) -> list[AppointmentOut]:
        return [_out(r) for r in await self._pool.fetch(OVERLAPPING, lo, hi)]

    async def patch(
        self, id: UUID, changes: dict[str, Any], now: datetime
    ) -> AppointmentOut | None:
        # the user's gate, as in `create`: a past appointment moved into the future is a new upcoming one
        async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
            row = await conn.fetchrow(LOCK, id)
            if row is None:
                return None
            stored = _out(row)
            m = _merged(stored, changes)
            if _becomes_upcoming(stored, m, now):
                await caps.check_cap(
                    conn, COUNT_UPCOMING, limits.MAX_UPCOMING_APPOINTMENTS, RESOURCE, now
                )
            saved = await conn.fetchrow(
                UPDATE,
                id,
                m.title,
                m.starts_at,
                m.ends_at,
                m.all_day,
                m.note,
                m.alert_minutes,
                now,
                m.tz,
            )
        assert saved is not None
        return _out(saved)

    async def delete(self, id: UUID, now: datetime) -> bool:
        return await self._pool.fetchval(SOFT_DELETE, id, now) is not None


@dataclass
class _Row:
    out: AppointmentOut
    deleted_at: datetime | None = None


@dataclass
class InMemoryAppointmentStore:
    """One user's appointments in a dict (tests); the same rules as the Postgres store."""

    rows: dict[UUID, _Row] = field(default_factory=dict)

    def _live(self) -> list[AppointmentOut]:
        return sorted(
            (r.out for r in self.rows.values() if r.deleted_at is None),
            key=lambda a: (a.starts_at, str(a.id)),
        )

    async def create(self, a: AppointmentIn, tz: str, now: datetime) -> AppointmentOut | None:
        found = self.rows.get(a.id)
        if found is not None:
            return None if found.deleted_at is not None else found.out
        _check_new(a, tz)
        upcoming = sum(1 for x in self._live() if x.ends_at > now)
        if a.ends_at > now and upcoming >= limits.MAX_UPCOMING_APPOINTMENTS:
            raise caps.CapReached(RESOURCE, limits.MAX_UPCOMING_APPOINTMENTS)
        fields = a.model_dump()
        out = AppointmentOut(**fields, tz=tz, created_at=now, updated_at=now)
        self.rows[a.id] = _Row(out)
        return out

    async def page(
        self, lo: datetime, hi: datetime, limit: int, after: str | None = None
    ) -> Page[AppointmentOut]:
        row_id, started = _cursor(after)
        rows = await self.overlapping(lo, hi)
        if row_id is not None and started is not None:
            rows = [a for a in rows if (a.starts_at, str(a.id)) > (started, str(row_id))]
        return _page(rows, limit)

    async def overlapping(self, lo: datetime, hi: datetime) -> list[AppointmentOut]:
        return [a for a in self._live() if a.starts_at < hi and a.ends_at > lo]

    async def patch(
        self, id: UUID, changes: dict[str, Any], now: datetime
    ) -> AppointmentOut | None:
        found = self.rows.get(id)
        if found is None or found.deleted_at is not None:
            return None
        merged = _merged(found.out, changes)
        upcoming = sum(1 for x in self._live() if x.ends_at > now)
        if (
            _becomes_upcoming(found.out, merged, now)
            and upcoming >= limits.MAX_UPCOMING_APPOINTMENTS
        ):
            raise caps.CapReached(RESOURCE, limits.MAX_UPCOMING_APPOINTMENTS)
        found.out = merged.model_copy(update={"updated_at": now})
        return found.out

    async def delete(self, id: UUID, now: datetime) -> bool:
        found = self.rows.get(id)
        if found is None:
            return False
        if found.deleted_at is None:
            self.rows[id] = replace(found, deleted_at=now)
        return True
