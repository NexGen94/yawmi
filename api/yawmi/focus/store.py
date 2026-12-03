"""Focus store protocol and Postgres implementation.

The plans are rows of `yawmi.focus_plans`. The sessions are the rows `yawmi.focus_sessions` and
`yawmi.breath_sessions` that the event projection writes (the same tables the AI grounding sums,
see `yawmi.ai.reader`); this store only reads them.
"""

from datetime import date, datetime, time
from typing import Any, Protocol
from uuid import UUID, uuid4

import asyncpg

from yawmi import caps, limits
from yawmi.focus.models import (
    BreathSessionOut,
    CalmKindFilter,
    FocusPlanIO,
    FocusPlanOut,
    FocusSessionOut,
    schedule_is_complete,
)
from yawmi.paging import Page, decode_cursor, parse_instant, parse_uuid

_PLAN_COLUMNS = (
    "id, title_ar, minutes, goal_ref, habit_code, favorite, weekday_mask, start_time, active,"
    " updated_at"
)
_PLAN_ORDER = "ORDER BY favorite DESC, updated_at DESC, id"

LIST_PLANS = f"SELECT {_PLAN_COLUMNS} FROM yawmi.focus_plans {_PLAN_ORDER}"
LIST_ACTIVE_PLANS = f"SELECT {_PLAN_COLUMNS} FROM yawmi.focus_plans WHERE active {_PLAN_ORDER}"

COUNT_PLANS = "SELECT count(*) FROM yawmi.focus_plans"

INSERT_PLAN = f"""
INSERT INTO yawmi.focus_plans (
    id, title_ar, minutes, goal_ref, habit_code, favorite, weekday_mask, start_time, active,
    updated_at
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
RETURNING {_PLAN_COLUMNS}
"""

LOCK_PLAN = f"SELECT {_PLAN_COLUMNS} FROM yawmi.focus_plans WHERE id = $1 FOR UPDATE"

UPDATE_PLAN = f"""
UPDATE yawmi.focus_plans SET
    title_ar = $2, minutes = $3, goal_ref = $4, habit_code = $5, favorite = $6,
    weekday_mask = $7, start_time = $8, active = $9, updated_at = now()
WHERE id = $1
RETURNING {_PLAN_COLUMNS}
"""

SELECT_FOCUS_SESSIONS = """
SELECT id, day, started_at, ended_at, planned_minutes, actual_minutes::float8 AS actual_minutes,
       goal_ref, habit_code, focus_rating, next_step
FROM yawmi.focus_sessions
WHERE day BETWEEN $1 AND $2
ORDER BY started_at, id
"""

# A session "began" in a window when its row says so, or when its `focus_started` event does (a
# session still running has no row yet: only `focus_ended` is projected).
STARTED_BETWEEN = """
SELECT EXISTS (
    SELECT 1 FROM yawmi.focus_sessions WHERE started_at BETWEEN $1 AND $2
) OR EXISTS (
    SELECT 1 FROM yawmi.events
    WHERE type = 'focus_started' AND occurred_at BETWEEN $1 AND $2
) AS began
"""

SELECT_BREATH_SESSIONS = """
SELECT id, day, started_at, ended_at, pattern, breaths_per_min::float8 AS breaths_per_min,
       duration_seconds, completed, feeling, kind
FROM yawmi.breath_sessions
WHERE day BETWEEN $1 AND $2 AND ($3::text = 'all' OR kind = $3::text)
ORDER BY started_at, id
"""


# keyset pages of the two session lists, by (started_at, id): both columns are NOT NULL (0001)
SELECT_FOCUS_SESSIONS_PAGE = """
SELECT id, day, started_at, ended_at, planned_minutes, actual_minutes::float8 AS actual_minutes,
       goal_ref, habit_code, focus_rating, next_step
FROM yawmi.focus_sessions
WHERE day BETWEEN $1 AND $2
  AND ($3::uuid IS NULL OR (started_at, id) > ($4::timestamptz, $3::uuid))
ORDER BY started_at, id
LIMIT $5
"""

SELECT_BREATH_SESSIONS_PAGE = """
SELECT id, day, started_at, ended_at, pattern, breaths_per_min::float8 AS breaths_per_min,
       duration_seconds, completed, feeling, kind
FROM yawmi.breath_sessions
WHERE day BETWEEN $1 AND $2 AND ($3::text = 'all' OR kind = $3::text)
  AND ($4::uuid IS NULL OR (started_at, id) > ($5::timestamptz, $4::uuid))
ORDER BY started_at, id
LIMIT $6
"""


class UnknownHabit(Exception):
    """A plan names a habit code that does not exist."""


class ScheduleIncomplete(Exception):
    """A patch would leave a weekday mask without a start time, or the reverse."""


def _clock(text: str | None) -> time | None:
    return datetime.strptime(text, "%H:%M").time() if text is not None else None


def _plan(r: asyncpg.Record) -> FocusPlanOut:
    return FocusPlanOut(
        id=r["id"],
        title_ar=r["title_ar"],
        minutes=r["minutes"],
        goal_ref=r["goal_ref"],
        habit_code=r["habit_code"],
        favorite=r["favorite"],
        weekday_mask=r["weekday_mask"],
        start_time=r["start_time"].strftime("%H:%M") if r["start_time"] is not None else None,
        active=r["active"],
        updated_at=r["updated_at"],
    )


def _session_page(rows: "list[asyncpg.Record]", limit: int, model: Any) -> Any:
    page = rows[:limit]
    more = len(rows) > limit
    key = [page[-1]["started_at"].isoformat(), str(page[-1]["id"])] if more else None
    return Page([model(**dict(r)) for r in page], key)


class FocusStore(Protocol):
    async def plans(self, include_inactive: bool = False) -> list[FocusPlanOut]: ...
    async def add_plan(self, p: FocusPlanIO) -> FocusPlanOut: ...
    async def patch_plan(self, id: UUID, changes: dict[str, Any]) -> FocusPlanOut | None: ...
    async def sessions(self, first: date, last: date) -> list[FocusSessionOut]: ...
    async def breath_sessions(
        self, first: date, last: date, kind: CalmKindFilter = "all"
    ) -> list[BreathSessionOut]: ...
    async def sessions_page(
        self, first: date, last: date, limit: int, after: str | None = None
    ) -> "Page[FocusSessionOut]": ...
    async def breath_sessions_page(
        self,
        first: date,
        last: date,
        limit: int,
        after: str | None = None,
        kind: CalmKindFilter = "all",
    ) -> "Page[BreathSessionOut]": ...
    async def started_between(self, lo: datetime, hi: datetime) -> bool: ...


class AsyncpgFocusStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def plans(self, include_inactive: bool = False) -> list[FocusPlanOut]:
        rows = await self._pool.fetch(LIST_PLANS if include_inactive else LIST_ACTIVE_PLANS)
        return [_plan(r) for r in rows]

    async def add_plan(self, p: FocusPlanIO) -> FocusPlanOut:
        try:
            async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
                await caps.check_cap(conn, COUNT_PLANS, limits.MAX_FOCUS_PLANS, "focus_plan")
                row = await conn.fetchrow(
                    INSERT_PLAN,
                    uuid4(),
                    p.title_ar,
                    p.minutes,
                    p.goal_ref,
                    p.habit_code,
                    p.favorite,
                    p.weekday_mask,
                    _clock(p.start_time),
                    p.active,
                )
        except asyncpg.ForeignKeyViolationError:
            raise UnknownHabit(p.habit_code) from None
        assert row is not None
        return _plan(row)

    async def patch_plan(self, id: UUID, changes: dict[str, Any]) -> FocusPlanOut | None:
        """Merge `changes` into the stored plan under a row lock; `None` when there is no such plan."""
        async with self._pool.acquire() as conn, conn.transaction():
            current = await conn.fetchrow(LOCK_PLAN, id)
            if current is None:
                return None
            merged = {**_plan(current).model_dump(), **changes}
            # checked here, against the locked row: a check on an earlier read races with
            # another tab's write and ends in the table's check constraint, a 500 (R-handover M-12)
            if not schedule_is_complete(merged["weekday_mask"], merged["start_time"]):
                raise ScheduleIncomplete(id)
            try:
                row = await conn.fetchrow(
                    UPDATE_PLAN,
                    id,
                    merged["title_ar"],
                    merged["minutes"],
                    merged["goal_ref"],
                    merged["habit_code"],
                    merged["favorite"],
                    merged["weekday_mask"],
                    _clock(merged["start_time"]),
                    merged["active"],
                )
            except asyncpg.ForeignKeyViolationError:
                raise UnknownHabit(merged["habit_code"]) from None
        assert row is not None
        return _plan(row)

    async def sessions(self, first: date, last: date) -> list[FocusSessionOut]:
        rows = await self._pool.fetch(SELECT_FOCUS_SESSIONS, first, last)
        return [FocusSessionOut(**dict(r)) for r in rows]

    async def breath_sessions(
        self, first: date, last: date, kind: CalmKindFilter = "all"
    ) -> list[BreathSessionOut]:
        rows = await self._pool.fetch(SELECT_BREATH_SESSIONS, first, last, kind)
        return [BreathSessionOut(**dict(r)) for r in rows]

    async def sessions_page(
        self, first: date, last: date, limit: int, after: str | None = None
    ) -> "Page[FocusSessionOut]":
        cursor: tuple[UUID | None, datetime | None] = (None, None)
        if after is not None:
            started, row_id = decode_cursor(after, (str, str))
            cursor = (parse_uuid(row_id), parse_instant(started))
        rows = await self._pool.fetch(SELECT_FOCUS_SESSIONS_PAGE, first, last, *cursor, limit + 1)
        return _session_page(rows, limit, FocusSessionOut)

    async def breath_sessions_page(
        self,
        first: date,
        last: date,
        limit: int,
        after: str | None = None,
        kind: CalmKindFilter = "all",
    ) -> "Page[BreathSessionOut]":
        cursor: tuple[UUID | None, datetime | None] = (None, None)
        if after is not None:
            started, row_id = decode_cursor(after, (str, str))
            cursor = (parse_uuid(row_id), parse_instant(started))
        rows = await self._pool.fetch(
            SELECT_BREATH_SESSIONS_PAGE, first, last, kind, *cursor, limit + 1
        )
        return _session_page(rows, limit, BreathSessionOut)

    async def started_between(self, lo: datetime, hi: datetime) -> bool:
        """Did a focus session begin in `[lo, hi]`, finished or still running?"""
        return bool(await self._pool.fetchval(STARTED_BETWEEN, lo, hi))
