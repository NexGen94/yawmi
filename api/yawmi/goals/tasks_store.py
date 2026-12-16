"""Goal tasks: the contract and Postgres (`yawmi.goal_tasks`).

A task is the user's own line under a goal (an outcome code, a card or a milestone page id). It
is never deleted: `archived_at` closes it, and an archived task leaves every total.

Two writers mark a task done. A direct edit (`PATCH`) writes `done_at` and sets `done_logged_at`
to the edit's instant. A `goal_task_set` event does the same with its own instant, but only if
that instant is not older than `done_logged_at` (see `yawmi.events.store`): so an event queued
offline before a direct edit never overrides it. An edit holds the row's lock (`FOR UPDATE`)
for its whole read-merge-write.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

import asyncpg

from yawmi import caps, limits
from yawmi.appointments.alerts import as_clock, as_time
from yawmi.events import models as event_models
from yawmi.goals.models import GoalTaskOut
from yawmi.paging import (
    Page,
    decode_cursor,
    parse_day,
    parse_instant,
    parse_uuid,
)
from yawmi.prefs.calendar import read_calendar

_COLUMNS = (
    "id, goal_ref, title, due_day, note, done_at, position, archived_at, due_time, alert_minutes"
)
TaskStatusFilter = Literal["open", "done", "all"]


@dataclass(frozen=True)
class TaskCounts:
    done: int
    total: int


class GoalTaskStore(Protocol):
    async def list(self, goal_ref: str) -> list[GoalTaskOut]:
        """The tasks of a goal that are not archived, by position then creation."""
        ...

    async def list_filtered(
        self,
        *,
        first: date | None = None,
        last: date | None = None,
        goal_ref: str | None = None,
        status: TaskStatusFilter = "open",
        include_archived: bool = False,
    ) -> "list[GoalTaskOut]":
        """Tasks matching the `/v1/tasks` filters, ordered by due day, position, creation."""
        ...

    async def counts(self) -> dict[str, TaskCounts]:
        """Done and total tasks per goal reference, archived and standalone ones left out."""
        ...

    async def list_filtered_page(
        self,
        *,
        first: date | None = None,
        last: date | None = None,
        goal_ref: str | None = None,
        status: TaskStatusFilter = "open",
        include_archived: bool = False,
        limit: int,
        after: str | None = None,
    ) -> "Page[GoalTaskOut]":
        """One keyset page of `list_filtered` (same order), after the cursor `after`."""
        ...

    async def list_page(
        self, goal_ref: str, limit: int, after: str | None = None
    ) -> "Page[GoalTaskOut]":
        """One keyset page of `list` (same order), after the cursor `after`."""
        ...

    async def create(
        self,
        goal_ref: str | None,
        title: str,
        due_day: date | None,
        now: datetime,
        note: str | None = None,
        due_time: str | None = None,
        alert_minutes: Sequence[int] = (),
    ) -> GoalTaskOut:
        """A new open task after the group's last one."""
        ...

    async def patch(
        self, task_id: UUID, changes: Mapping[str, Any], now: datetime
    ) -> GoalTaskOut | None:
        """Apply `changes` (among `title`, `due_day`, `goal_ref`, `note`, `done`, `archived`,
        `position`, `due_time`, `alert_minutes`; see `merged_schedule`).

        `done` writes `done_at` (`now` or cleared) and `done_logged_at = now`; `archived` writes
        `archived_at`. `None` if there is no such task.
        """
        ...

    async def exists(self, task_id: UUID) -> bool:
        """Whether `task_id` exists for the active tenant."""
        ...


LIST_TASKS = f"""
SELECT {_COLUMNS}
FROM yawmi.goal_tasks
WHERE goal_ref = $1 AND archived_at IS NULL
ORDER BY position, created_at, id
"""

LIST_TASKS_FILTERED = f"""
SELECT {_COLUMNS}
FROM yawmi.goal_tasks
WHERE ($1::date IS NULL OR due_day >= $1::date)
  AND ($2::date IS NULL OR due_day <= $2::date)
  AND (
    ($3::boolean AND goal_ref IS NULL)
    OR (NOT $3::boolean AND ($4::text IS NULL OR goal_ref = $4::text))
  )
  AND (
    $5::text = 'all'
    OR ($5::text = 'open' AND done_at IS NULL)
    OR ($5::text = 'done' AND done_at IS NOT NULL)
  )
  AND ($6::boolean OR archived_at IS NULL)
ORDER BY due_day ASC NULLS LAST, position, created_at, id
"""

# The paged reads sort on the same keys as the unpaged ones, with a NULL `due_day` as a day past
# every real one (`Day` is 2000..2099, and `task_saved`'s `TaskDay` the same), so that a row
# comparison never meets a NULL: `position` and `created_at` are NOT NULL (0003). The cursor
# holds the last row's four sort values, as text, and binds them as parameters.
DUE_LAST = "9999-12-31"  # asyncpg reads a date.max back as 'infinity': never bind or compare it
_FILTERS = """
WHERE ($1::date IS NULL OR due_day >= $1::date)
  AND ($2::date IS NULL OR due_day <= $2::date)
  AND (
    ($3::boolean AND goal_ref IS NULL)
    OR (NOT $3::boolean AND ($4::text IS NULL OR goal_ref = $4::text))
  )
  AND (
    $5::text = 'all'
    OR ($5::text = 'open' AND done_at IS NULL)
    OR ($5::text = 'done' AND done_at IS NOT NULL)
  )
  AND ($6::boolean OR archived_at IS NULL)
"""
_DUE_KEY = "COALESCE(due_day, '9999-12-31'::date)"

LIST_TASKS_FILTERED_PAGE = f"""
SELECT {_COLUMNS}, {_DUE_KEY} AS due_key, created_at
FROM yawmi.goal_tasks
{_FILTERS}
  AND ($7::uuid IS NULL OR ({_DUE_KEY}, position, created_at, id) > ($8::text::date, $9::int, $10::timestamptz, $7::uuid))
ORDER BY {_DUE_KEY}, position, created_at, id
LIMIT $11
"""

LIST_TASKS_PAGE = f"""
SELECT {_COLUMNS}, created_at
FROM yawmi.goal_tasks
WHERE goal_ref = $1 AND archived_at IS NULL
  AND ($2::uuid IS NULL OR (position, created_at, id) > ($3::int, $4::timestamptz, $2::uuid))
ORDER BY position, created_at, id
LIMIT $5
"""

COUNT_TASKS = """
SELECT goal_ref, count(*) FILTER (WHERE done_at IS NOT NULL) AS done, count(*) AS total
FROM yawmi.goal_tasks
WHERE archived_at IS NULL AND goal_ref IS NOT NULL
GROUP BY goal_ref
"""

# the cap counts open tasks (neither done nor archived): done and archived ones pile up (D-118)
COUNT_OPEN_TASKS = (
    "SELECT count(*) FROM yawmi.goal_tasks WHERE done_at IS NULL AND archived_at IS NULL"
)

# The next position of the task's group (`$2` is its `goal_ref`, NULL for a standalone task), as
# two backward index probes: `goal_tasks_position_idx` for a goal, and the partial
# `goal_tasks_standalone_position_idx` for the standalone ones (migration 0017). The old
# `goal_ref IS NOT DISTINCT FROM $2` matched no index and scanned every task of the user.
NEXT_POSITION = """(
    COALESCE(
      (SELECT max(position) FROM yawmi.goal_tasks WHERE $2::text IS NOT NULL AND goal_ref = $2::text),
      (SELECT max(position) FROM yawmi.goal_tasks WHERE $2::text IS NULL AND goal_ref IS NULL),
      -1
    ) + 1
  )"""

INSERT_TASK = f"""
INSERT INTO yawmi.goal_tasks (
  id, goal_ref, title, due_day, note, saved_logged_at, position, created_at, updated_at,
  due_time, alert_minutes
)
VALUES (
  $1, $2, $3, $4, $5, $6,
  {NEXT_POSITION},
  $6, $6, $7, $8
)
RETURNING {_COLUMNS}
"""

LOCK_TASK = f"SELECT {_COLUMNS} FROM yawmi.goal_tasks WHERE id = $1 FOR UPDATE"

UPDATE_TASK = f"""
UPDATE yawmi.goal_tasks
SET goal_ref = $2,
    title = $3,
    due_day = $4,
    note = $5,
    done_at = $6,
    done_logged_at = $7,
    saved_logged_at = $8,
    position = $9,
    archived_at = $10,
    due_time = $11,
    alert_minutes = $12,
    updated_at = $8
WHERE id = $1
RETURNING {_COLUMNS}
"""

# the logged-at column is not in the output: it is only ever read here, under the row's lock
LOCK_DONE_LOGGED = "SELECT done_logged_at FROM yawmi.goal_tasks WHERE id = $1"
EXISTS_TASK = "SELECT EXISTS (SELECT 1 FROM yawmi.goal_tasks WHERE id = $1::uuid)"

ALL_SQL = (
    LIST_TASKS,
    LIST_TASKS_FILTERED,
    LIST_TASKS_FILTERED_PAGE,
    LIST_TASKS_PAGE,
    COUNT_TASKS,
    COUNT_OPEN_TASKS,
    INSERT_TASK,
    LOCK_TASK,
    UPDATE_TASK,
    LOCK_DONE_LOGGED,
    EXISTS_TASK,
)


def overdue_days_for(due_day: date | None, done_at: datetime | None, today: date) -> int | None:
    if done_at is not None or due_day is None or due_day >= today:
        return None
    return (today - due_day).days


def _filtered_key(r: asyncpg.Record) -> "list[str | int | None]":
    return [r["due_key"].isoformat(), r["position"], r["created_at"].isoformat(), str(r["id"])]


def _goal_key(r: asyncpg.Record) -> "list[str | int | None]":
    return [r["position"], r["created_at"].isoformat(), str(r["id"])]


def _page_of(
    rows: "list[asyncpg.Record]", limit: int, today: date, key: Any
) -> "Page[GoalTaskOut]":
    """The page of `limit + 1` rows read: its tasks, and the key of the last one if more follow."""
    page = rows[:limit]
    more = len(rows) > limit
    return Page([task_out(r, today) for r in page], key(page[-1]) if more else None)


class TimeWithoutDay(Exception):
    """A patch would give a task a time or an alert while it has no due day."""


def merged_schedule(
    due_day: date | None, due_time: time | None, alerts: Sequence[int], changes: Mapping[str, Any]
) -> tuple[date | None, time | None, list[int]]:
    """The due day, time and alerts after `changes` (V2-P10). A task without a due day has no
    time and no alert: clearing the day clears them, and setting one on a dayless task is
    `TimeWithoutDay`."""
    day = changes.get("due_day", due_day)
    at = as_time(changes["due_time"]) if "due_time" in changes else due_time
    alert_list = list(changes["alert_minutes"]) if "alert_minutes" in changes else list(alerts)
    if day is not None:
        return day, at, alert_list
    if ("due_time" in changes and at is not None) or ("alert_minutes" in changes and alert_list):
        raise TimeWithoutDay
    return None, None, []


def is_open(r: "asyncpg.Record | Mapping[str, Any]") -> bool:
    """Whether a task row is open: neither done nor archived (what the cap counts)."""
    return r["done_at"] is None and r["archived_at"] is None


def task_out(r: asyncpg.Record, day: date) -> GoalTaskOut:
    """The task of row `r`; `day` is the user's own today (their time zone), for `overdue_days`."""
    return GoalTaskOut(
        id=r["id"],
        goal_ref=r["goal_ref"],
        title=r["title"],
        due_day=r["due_day"],
        done_at=r["done_at"],
        position=r["position"],
        archived=r["archived_at"] is not None,
        note=r["note"],
        overdue_days=overdue_days_for(r["due_day"], r["done_at"], day),
        due_time=as_clock(r["due_time"]),
        alert_minutes=list(r["alert_minutes"]),
    )


class AsyncpgGoalTaskStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def _today(self) -> date:
        return (await read_calendar(self._pool)).day(event_models.server_now())

    async def list(self, goal_ref: str) -> list[GoalTaskOut]:
        today = await self._today()
        return [task_out(r, today) for r in await self._pool.fetch(LIST_TASKS, goal_ref)]

    async def list_filtered(
        self,
        *,
        first: date | None = None,
        last: date | None = None,
        goal_ref: str | None = None,
        status: TaskStatusFilter = "open",
        include_archived: bool = False,
    ) -> "list[GoalTaskOut]":
        today = await self._today()
        none_only = goal_ref == "none"
        exact_ref = None if none_only else goal_ref
        rows = await self._pool.fetch(
            LIST_TASKS_FILTERED, first, last, none_only, exact_ref, status, include_archived
        )
        return [task_out(r, today) for r in rows]

    async def list_filtered_page(
        self,
        *,
        first: date | None = None,
        last: date | None = None,
        goal_ref: str | None = None,
        status: TaskStatusFilter = "open",
        include_archived: bool = False,
        limit: int,
        after: str | None = None,
    ) -> "Page[GoalTaskOut]":
        today = await self._today()
        none_only = goal_ref == "none"
        exact_ref = None if none_only else goal_ref
        cursor = (None, None, None, None)
        if after is not None:
            due, position, created, task_id = decode_cursor(after, (str, int, str, str))
            # bound as text: asyncpg sends `date.max` as 'infinity', which is not 9999-12-31;
            # the text is the validated day, never the raw cursor value
            day = parse_day(due).isoformat()  # a bad day is the 422
            cursor = (parse_uuid(task_id), day, position, parse_instant(created))
        rows = await self._pool.fetch(
            LIST_TASKS_FILTERED_PAGE,
            first,
            last,
            none_only,
            exact_ref,
            status,
            include_archived,
            *cursor,
            limit + 1,
        )
        return _page_of(rows, limit, today, _filtered_key)

    async def list_page(
        self, goal_ref: str, limit: int, after: str | None = None
    ) -> "Page[GoalTaskOut]":
        today = await self._today()
        cursor = (None, None, None)
        if after is not None:
            position, created, task_id = decode_cursor(after, (int, str, str))
            cursor = (parse_uuid(task_id), position, parse_instant(created))
        rows = await self._pool.fetch(LIST_TASKS_PAGE, goal_ref, *cursor, limit + 1)
        return _page_of(rows, limit, today, _goal_key)

    async def counts(self) -> dict[str, TaskCounts]:
        rows = await self._pool.fetch(COUNT_TASKS)
        return {r["goal_ref"]: TaskCounts(r["done"], r["total"]) for r in rows}

    async def create(
        self,
        goal_ref: str | None,
        title: str,
        due_day: date | None,
        now: datetime,
        note: str | None = None,
        due_time: str | None = None,
        alert_minutes: Sequence[int] = (),
    ) -> GoalTaskOut:
        async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
            await caps.check_cap(conn, COUNT_OPEN_TASKS, limits.MAX_OPEN_TASKS, "task")
            row = await conn.fetchrow(
                INSERT_TASK,
                uuid4(),
                goal_ref,
                title,
                due_day,
                note,
                now,
                as_time(due_time),
                list(alert_minutes),
            )
            calendar = await read_calendar(conn)  # on `conn`: a second pool call would pin two
        assert row is not None
        return task_out(row, calendar.day(now))

    async def exists(self, task_id: UUID) -> bool:
        return bool(await self._pool.fetchval(EXISTS_TASK, task_id))

    async def patch(
        self, task_id: UUID, changes: Mapping[str, Any], now: datetime
    ) -> GoalTaskOut | None:
        async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
            if "done" in changes or "archived" in changes:
                # it may reopen the task: take the caps lock BEFORE the row lock, the order of the
                # event path (`_lock_task_cap`, then the task writes), so two never wait on each
                # other's lock
                await conn.execute(caps.LOCK_USER_CAPS)
            row = await conn.fetchrow(LOCK_TASK, task_id)
            if row is None:
                return None
            done_logged = await conn.fetchval(LOCK_DONE_LOGGED, task_id)
            done_at = row["done_at"]
            if "done" in changes:
                done_at, done_logged = ((row["done_at"] or now) if changes["done"] else None), now
            archived_at = row["archived_at"]
            if "archived" in changes:
                archived_at = (archived_at or now) if changes["archived"] else None
            if done_at is None and archived_at is None and not is_open(row):
                # a done or archived task that comes back is a new open task for the cap
                await caps.check_cap(conn, COUNT_OPEN_TASKS, limits.MAX_OPEN_TASKS, "task")
            due_day, due_time, alerts = merged_schedule(
                row["due_day"], row["due_time"], row["alert_minutes"], changes
            )
            saved = await conn.fetchrow(
                UPDATE_TASK,
                task_id,
                changes["goal_ref"] if "goal_ref" in changes else row["goal_ref"],
                changes.get("title", row["title"]),
                due_day,
                changes["note"] if "note" in changes else row["note"],
                done_at,
                done_logged,
                now,
                changes.get("position", row["position"]),
                archived_at,
                due_time,
                alerts,
            )
            calendar = await read_calendar(conn)
        assert saved is not None
        return task_out(saved, calendar.day(now))
