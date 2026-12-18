"""The `EventStore` contract and its Postgres implementation.

`ingest` is one transaction: it stores the new events (`ON CONFLICT (user_id, id) DO NOTHING`), then
executes the projection intents of the events that were actually new. A replayed batch finds
every id already stored, so it inserts and projects nothing and still succeeds.

Two properties of `GET /v1/events?since=` follow from how `received_at` is assigned:

* **Commit order, per user.** The transaction takes an advisory lock *before* it reads the clock
  and holds it until commit, so a later batch of a user always carries a later `received_at`
  than every batch of that user committed before it. Without the lock a slow transaction could
  commit rows older than a cursor a client has already moved past, and that client would never
  see them. The lock is per user (the key is the tenant) because the newest `received_at` and
  the pull both run under row-level security, so they are already per user, and nothing reads
  the events of several users by `received_at`. Waiting for it would hold one of the API's few
  pool connections, so a per-user in-process gate (`yawmi.caps.user_gate`) is taken first.
* **Unique, increasing timestamps.** `now()` is the same for every row of a transaction, which
  would make a page boundary inside a batch lose the rest of it (`since` is a bare timestamp).
  Each row of a batch gets the batch time plus one microsecond per position instead, and the
  batch time is `max(clock, newest stored received_at + 1 microsecond)`, so a tie or a clock
  that steps back cannot stamp a batch before one a client may already have passed. `pull` also
  never splits a group of rows sharing one `received_at` (a page may then exceed `limit`).
"""

import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Protocol
from uuid import UUID

import asyncpg

from yawmi import caps, limits
from yawmi.events.models import BatchResult, PayloadNotJson, StoredEvent, dump_payload
from yawmi.events.project import (
    BreathSession,
    FocusSession,
    GoalTaskMark,
    HabitLog,
    JournalEntry,
    MoodLog,
    Planned,
    TaskSaved,
    habit_codes,
)
from yawmi.goals.tasks_store import COUNT_OPEN_TASKS, NEXT_POSITION
from yawmi.prefs.synced import UPSERT_SYNCED, PrefsSaved, merged_home_layout, synced_args

# two-key advisory lock: the first key ("YWME") is new, so it cannot collide with the single-key
# lock of `yawmi.caps` (which takes only `hashtext(user)`) nor with the old global key, and the
# second is the user's `hashtext`. `hashtext(NULL)` is NULL and `pg_advisory_xact_lock` is strict,
# so a missing tenant would silently lock nothing: `ingest` reads the key first and fails on NULL.
INGEST_LOCK_CLASS = 0x59574D45
_TENANT_KEY = "SELECT hashtext(yawmi.tenant_id()::text)"


class UnknownHabits(Exception):
    """Some new events refer to a habit that does not exist; nothing was stored."""

    def __init__(self, indexes: list[int]) -> None:
        super().__init__(f"unknown habit at event positions {indexes}")
        self.indexes = indexes


class TaskLimit(Exception):
    """Some events would make more tasks open than the cap allows; nothing was stored."""

    def __init__(self, indexes: list[int]) -> None:
        super().__init__(f"open task cap reached at event positions {indexes}")
        self.indexes = indexes


class PayloadsTooLarge(Exception):
    """Some payloads cannot fit even an empty quota window; nothing was stored."""

    def __init__(self, indexes: list[int]) -> None:
        super().__init__(f"payload over the window at event positions {indexes}")
        self.indexes = indexes


class EventQuotaExceeded(Exception):
    """The batch would pass the user's intake quota of the rolling window; nothing was stored."""


@dataclass(frozen=True)
class TaskState:
    """What the task cap needs of a stored task."""

    done: bool
    archived: bool

    @property
    def is_open(self) -> bool:
        return not self.done and not self.archived


def opening_task_ids(new: Sequence[Planned], states: Mapping[UUID, TaskState]) -> list[UUID]:
    """The tasks the events of `new` could leave open that are not open now, in order of appearance.

    It only picks the candidates: whether the cap is reached is decided on the end state, after
    the writes (`task_overflow`). The SQL keeps the newest `logged_at` of a task (not the last
    event of the batch), runs every mark before every save, and guards the two closing fields
    apart: `archived_at` follows `saved_logged_at`, `done_at` follows `done_logged_at`, and a PATCH
    moves the first back without moving the second. The final state of a task cannot be replayed
    here from the order and dates of the events, so each field is over-approximated on its own. A
    task could end open when its `archived_at` could end empty (it is empty now, or a save says
    `archived: false`) AND its `done_at` could end empty (it is empty now, a save says
    `done: false`, or a mark says "not done" on a stored task). A save's own `done` is not taken as
    final: another event or a done guard can leave `done_at` as it was. A task that is open already
    is never listed, so an edit is never refused, and a mark creates nothing (a mark on a task that
    is not stored does nothing, since marks run before saves). When the list is empty the batch
    cannot raise the number of open tasks, and the cap is not checked at all.
    """
    seen: dict[UUID, None] = {}
    unarchives: set[UUID] = set()  # a save with `archived: false`
    undones: set[UUID] = set()  # a save with `done: false`
    reopening_marks: set[UUID] = set()  # a mark "not done"
    for item in new:
        intent = item.intent
        if isinstance(intent, TaskSaved):
            seen.setdefault(intent.task_id)
            if not intent.archived:
                unarchives.add(intent.task_id)
            if not intent.done:
                undones.add(intent.task_id)
        elif isinstance(intent, GoalTaskMark):
            seen.setdefault(intent.task_id)
            if not intent.done:
                reopening_marks.add(intent.task_id)
    opening: list[UUID] = []
    for task_id in seen:
        state = states.get(task_id)
        if state is not None and state.is_open:
            continue
        can_unarchive = (state is not None and not state.archived) or task_id in unarchives
        can_undone = task_id in undones or (
            state is not None and (not state.done or task_id in reopening_marks)
        )
        if can_unarchive and can_undone:
            opening.append(task_id)
    return opening


def task_overflow(
    new: Sequence[Planned],
    before: Mapping[UUID, TaskState],
    after: Mapping[UUID, TaskState],
    open_after: int,
    cap: int,
) -> list[int]:
    """The positions of the events whose task is the one too many, or `[]` when the end state fits.

    `before` and `after` are the stored tasks the batch names, read before and after its writes,
    and `open_after` is the number of open tasks of the user after them (all of them, not only the
    named ones). The tasks that were not open and are open now are the new ones; as many of them as
    `open_after` passes `cap` by are refused (the last to appear, so the first ones fit), and every
    event naming one of them is listed, so a later edit of a refused new task cannot create it on
    the resend. A task a batch closes frees its place for one it opens (D-118 caps the open tasks),
    and a close that lost to a newer write frees nothing, since only the end state is counted.
    A user already above the cap (rows are kept) gets every task that opens refused.
    """
    newly_open = [
        task_id
        for task_id in opening_task_ids(new, before)
        if (state := after.get(task_id)) is not None and state.is_open
    ]
    over = min(open_after - cap, len(newly_open))
    if over <= 0:
        return []
    refused = set(newly_open[-over:])
    return [
        item.index
        for item in new
        if isinstance(item.intent, TaskSaved | GoalTaskMark) and item.intent.task_id in refused
    ]


class InvalidPayloads(Exception):
    """Some payloads cannot be stored as JSON (validation was bypassed); nothing was stored."""

    def __init__(self, indexes: list[int]) -> None:
        super().__init__(f"unstorable payload at event positions {indexes}")
        self.indexes = indexes


def dump_payloads(planned: Sequence[Planned]) -> list[str]:
    """The `jsonb` text of every payload, or `InvalidPayloads` naming the ones that have none."""
    texts: list[str] = []
    bad: list[int] = []
    for item in planned:
        try:
            texts.append(dump_payload(item.event.payload))
        except PayloadNotJson:
            bad.append(item.index)
    if bad:
        raise InvalidPayloads(bad)
    return texts


class EventStore(Protocol):
    async def ingest(self, device_id: UUID, planned: Sequence[Planned]) -> BatchResult:
        """Store the batch atomically; `UnknownHabits` / `InvalidPayloads` store nothing."""
        ...

    async def pull(self, since: datetime | None, limit: int) -> list[StoredEvent]:
        """Events with `received_at > since`, oldest first, never splitting a timestamp."""
        ...


def next_received_base(now: datetime, last: datetime | None) -> datetime:
    """The first `received_at` of a new batch: the clock, but never at or before `last`.

    `last` is the newest `received_at` already stored. Clocks tie and can step backwards (NTP,
    a restart on another host), and the cursor of `GET /v1/events` only moves forward, so a
    batch stamped before `last` could be skipped by a client that already passed it.
    """
    if last is not None and now <= last:
        return last + timedelta(microseconds=1)
    return now


def _utc_now() -> datetime:
    return datetime.now(UTC)


def received_times(base: datetime, count: int) -> list[datetime]:
    """`count` strictly increasing times starting at `base` (one microsecond apart)."""
    return [base + timedelta(microseconds=i) for i in range(count)]


_LOCK = "SELECT pg_advisory_xact_lock($1, $2)"

_INSERT_EVENTS = """
INSERT INTO yawmi.events (id, device_id, type, payload, occurred_at, tz, received_at)
SELECT t.id, $2::uuid, t.type, t.payload::jsonb, t.occurred_at, t.tz, t.received_at
FROM unnest(
  $1::uuid[], $3::text[], $4::text[], $5::timestamptz[], $6::text[], $7::timestamptz[]
) AS t (id, type, payload, occurred_at, tz, received_at)
ON CONFLICT (user_id, id) DO NOTHING
RETURNING id
"""

# served by the (received_at, id) index: one step from its end
_NEWEST_RECEIVED = "SELECT max(received_at) FROM yawmi.events"

# the ids of a batch that are not stored yet: one indexed probe per id
NEW_EVENT_IDS = """
SELECT t.id FROM unnest($1::uuid[]) AS t(id)
WHERE NOT EXISTS (SELECT 1 FROM yawmi.events AS e WHERE e.id = t.id)
"""

# An upper bound of what the new payloads cost stored: the in-memory (uncompressed) size of the
# jsonb value, which is at least what TOAST stores. jsonb's binary form of a number-heavy payload
# can be larger than its text, so a text length would not be an upper bound.
NEW_EVENT_BYTES = """
SELECT coalesce(sum(pg_column_size(t.p::jsonb)), 0)::bigint FROM unnest($1::text[]) AS t(p)
"""
EVENT_BYTES_EACH = """
SELECT pg_column_size(t.p::jsonb)::bigint AS n
FROM unnest($1::text[]) WITH ORDINALITY AS t(p, i)
ORDER BY t.i
"""

# The user's intake in the rolling window (under RLS, so only their rows), from the
# (user_id, received_at, id) index. `pg_column_size` is the stored size and reads no TOAST data.
WINDOW_USAGE = """
SELECT count(*) AS events, coalesce(sum(pg_column_size(payload)), 0)::bigint AS bytes
FROM yawmi.events
WHERE received_at > $1::timestamptz
"""

TASK_STATES = """
SELECT id, done_at IS NOT NULL AS done, archived_at IS NOT NULL AS archived
FROM yawmi.goal_tasks
WHERE id = ANY($1::uuid[])
"""

_KNOWN_HABITS = "SELECT code FROM yawmi.habits WHERE code = ANY($1::text[])"

# One row per habit and day, whatever the device kind (I-10). The last writer wins by event
# time, regardless of source: an older event arriving late changes nothing, a tie goes to the
# later arrival, and `source` records the kind of the device that wrote the value kept.
_UPSERT_HABIT_LOG = """
INSERT INTO yawmi.habit_logs (
  id, habit_code, day, value, status, source, event_id, logged_at, note
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (user_id, habit_code, day) DO UPDATE
SET value = excluded.value,
    status = excluded.status,
    source = excluded.source,
    event_id = excluded.event_id,
    logged_at = excluded.logged_at,
    note = excluded.note
WHERE excluded.logged_at >= yawmi.habit_logs.logged_at
"""

_INSERT_FOCUS = """
INSERT INTO yawmi.focus_sessions (
  id, device_id, habit_code, goal_ref, day, started_at, ended_at,
  planned_minutes, actual_minutes, focus_rating, next_step, event_id
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $1)
ON CONFLICT (user_id, id) DO NOTHING
"""

_INSERT_BREATH = """
INSERT INTO yawmi.breath_sessions (
  id, device_id, day, started_at, ended_at, pattern,
  breaths_per_min, duration_seconds, completed, feeling, kind, event_id
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $1)
ON CONFLICT (user_id, id) DO NOTHING
"""

_UPSERT_JOURNAL_ENTRY = """
INSERT INTO yawmi.journal_entries (day, part, answers, event_id, logged_at)
VALUES ($1, $2, $3::jsonb, $4, $5)
ON CONFLICT (user_id, day, part) DO UPDATE
SET answers = excluded.answers,
    event_id = excluded.event_id,
    logged_at = excluded.logged_at
WHERE excluded.logged_at >= yawmi.journal_entries.logged_at
"""

_UPSERT_MOOD_LOG = """
INSERT INTO yawmi.mood_logs (day, score, feelings, activities, event_id, logged_at)
VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)
ON CONFLICT (user_id, day) DO UPDATE
SET score = excluded.score,
    feelings = excluded.feelings,
    activities = excluded.activities,
    event_id = excluded.event_id,
    logged_at = excluded.logged_at
WHERE excluded.logged_at >= yawmi.mood_logs.logged_at
"""

_MARK_GOAL_TASK = """
UPDATE yawmi.goal_tasks
SET done_at = $2,
    done_logged_at = $3,
    saved_logged_at = greatest(saved_logged_at, $3),
    updated_at = now()
WHERE id = $1 AND (done_logged_at IS NULL OR $3 >= done_logged_at)
"""

_UPSERT_TASK_SAVED = f"""
INSERT INTO yawmi.goal_tasks (
  id, goal_ref, title, due_day, note, done_at, done_logged_at,
  saved_logged_at, position, archived_at, created_at, updated_at, due_time, alert_minutes
)
VALUES (
  $1, $2, $3, $4, $5, $6, $7, $7,
  {NEXT_POSITION},
  $8, $7, $7,
  CASE WHEN $4::date IS NULL THEN NULL ELSE $9::time END,
  CASE WHEN $4::date IS NULL THEN '{{}}'::int[] ELSE coalesce($10::int[], '{{}}') END
)
ON CONFLICT (user_id, id) DO UPDATE
SET goal_ref = excluded.goal_ref,
    title = excluded.title,
    due_day = excluded.due_day,
    note = excluded.note,
    -- V2-P10: a key the payload did not carry keeps the stored value ($11, $12 say which came);
    -- a task without a due day has no time and no alert
    due_time = CASE
      WHEN excluded.due_day IS NULL THEN NULL
      WHEN $11::boolean THEN excluded.due_time
      ELSE yawmi.goal_tasks.due_time
    END,
    alert_minutes = CASE
      WHEN excluded.due_day IS NULL THEN '{{}}'::int[]
      WHEN $12::boolean THEN excluded.alert_minutes
      ELSE yawmi.goal_tasks.alert_minutes
    END,
    done_at = CASE
      WHEN yawmi.goal_tasks.done_logged_at IS NULL
        OR excluded.done_logged_at >= yawmi.goal_tasks.done_logged_at
      THEN excluded.done_at
      ELSE yawmi.goal_tasks.done_at
    END,
    done_logged_at = greatest(yawmi.goal_tasks.done_logged_at, excluded.done_logged_at),
    saved_logged_at = excluded.saved_logged_at,
    archived_at = excluded.archived_at,
    updated_at = excluded.updated_at
WHERE yawmi.goal_tasks.saved_logged_at IS NULL
   OR excluded.saved_logged_at >= yawmi.goal_tasks.saved_logged_at
"""

# One page of `GET /v1/events`, cut by the bytes Postgres renders (`payload::text`): a row is kept
# when the bytes *before* it are under the budget, so the first row is always kept and a page
# passes the budget by at most one row. `pg_column_size` is the stored (maybe compressed) size and
# would not bound the output. The caller completes the last row's `received_at` group.
_PULL = """
WITH page AS (
  SELECT id, received_at, octet_length(payload::text) AS n
  FROM yawmi.events
  WHERE received_at > coalesce($1::timestamptz, '-infinity'::timestamptz)
  ORDER BY received_at, id
  LIMIT $2
), cut AS (
  SELECT id, sum(n) OVER (ORDER BY received_at, id) - n AS before FROM page
)
SELECT e.id, e.device_id, e.type, e.payload, e.occurred_at, e.tz, e.received_at
FROM cut JOIN yawmi.events AS e ON e.id = cut.id
WHERE cut.before < $3::bigint
ORDER BY e.received_at, e.id
"""

# the rest of the last row's timestamp group, so a page never ends inside one
_PULL_REST_OF_GROUP = """
SELECT id, device_id, type, payload, occurred_at, tz, received_at
FROM yawmi.events
WHERE received_at = $1 AND id > $2
ORDER BY id
"""


def habit_log_args(intent: HabitLog) -> tuple[object, ...]:
    # the row id is the event id; an upsert that updates keeps the id of the row it replaces
    return (
        intent.event_id,
        intent.habit_code,
        intent.day,
        intent.value,
        intent.status,
        intent.source,
        intent.event_id,
        intent.logged_at,
        intent.note,
    )


def focus_args(intent: FocusSession, device_id: UUID) -> tuple[object, ...]:
    return (
        intent.event_id,
        device_id,
        intent.habit_code,
        intent.goal_ref,
        intent.day,
        intent.started_at,
        intent.ended_at,
        intent.planned_minutes,
        intent.actual_minutes,
        intent.focus_rating,
        intent.next_step,
    )


def breath_args(intent: BreathSession, device_id: UUID) -> tuple[object, ...]:
    return (
        intent.event_id,
        device_id,
        intent.day,
        intent.started_at,
        intent.ended_at,
        intent.pattern,
        intent.breaths_per_min,
        intent.duration_seconds,
        intent.completed,
        intent.feeling,
        intent.kind,
    )


def journal_entry_args(intent: JournalEntry) -> tuple[object, ...]:
    return (
        intent.day,
        intent.part,
        json.dumps(intent.answers, ensure_ascii=False),
        intent.event_id,
        intent.logged_at,
    )


def mood_log_args(intent: MoodLog) -> tuple[object, ...]:
    return (
        intent.day,
        intent.score,
        json.dumps(intent.feelings, ensure_ascii=False),
        json.dumps(intent.activities, ensure_ascii=False),
        intent.event_id,
        intent.logged_at,
    )


def goal_task_mark_args(intent: GoalTaskMark) -> tuple[object, ...]:
    return (
        intent.task_id,
        intent.logged_at if intent.done else None,
        intent.logged_at,
    )


def task_saved_args(intent: TaskSaved) -> tuple[object, ...]:
    return (
        intent.task_id,
        intent.goal_ref,
        intent.title,
        intent.due_day,
        intent.note,
        intent.logged_at if intent.done else None,
        intent.logged_at,
        intent.logged_at if intent.archived else None,
        intent.due_time,
        None if intent.alert_minutes is None else list(intent.alert_minutes),
        intent.time_sent,
        intent.alerts_sent,
    )


def stored_event_from_row(row: "asyncpg.Record | dict[str, object]") -> StoredEvent:
    payload = row["payload"]
    return StoredEvent(
        id=row["id"],  # type: ignore[arg-type]
        device_id=row["device_id"],  # type: ignore[arg-type]
        type=row["type"],  # type: ignore[arg-type]
        payload=json.loads(payload) if isinstance(payload, str) else payload,  # type: ignore[arg-type]
        occurred_at=row["occurred_at"],  # type: ignore[arg-type]
        tz=row["tz"],  # type: ignore[arg-type]
        received_at=row["received_at"],  # type: ignore[arg-type]
    )


async def _precheck_quota(
    conn: asyncpg.Connection, planned: Sequence[Planned], payloads: list[str], base: datetime
) -> None:
    """Refuse a batch that would pass the user's rolling quota, before anything is written.

    Under the ingest lock. A batch of ids that are all stored already is never refused. The byte
    size of the new payloads is an upper bound of the stored size (`NEW_EVENT_BYTES`), so a batch
    that passes here also passes the check after the insert, and a refused one writes nothing
    (a crossing batch may be refused up to one batch early; the window rolls, so the 429 ends).
    """
    ids = list(dict.fromkeys(item.event.id for item in planned))
    new_ids = {row["id"] for row in await conn.fetch(NEW_EVENT_IDS, ids)}
    if not new_ids:
        return
    texts: list[str] = []
    owners: list[UUID] = []
    for item, text in zip(planned, payloads, strict=True):
        if item.event.id in new_ids and item.event.id not in owners:
            owners.append(item.event.id)
            texts.append(text)
    new_bytes = int(await conn.fetchval(NEW_EVENT_BYTES, texts))
    if new_bytes > limits.MAX_EVENT_BYTES_PER_WINDOW:
        # even an empty window cannot take this batch: a 429 would never end, so name the events
        # past the cap (they go to the outbox quarantine) and let the rest through on a resend
        sizes = [int(r["n"]) for r in await conn.fetch(EVENT_BYTES_EACH, texts)]
        raise PayloadsTooLarge(
            overflow_indexes(planned, owners, sizes, limits.MAX_EVENT_BYTES_PER_WINDOW)
        )
    usage = await conn.fetchrow(WINDOW_USAGE, base - limits.EVENT_QUOTA_WINDOW)
    assert usage is not None
    if (
        usage["events"] + len(new_ids) > limits.MAX_EVENTS_PER_WINDOW
        or usage["bytes"] + new_bytes > limits.MAX_EVENT_BYTES_PER_WINDOW
    ):
        raise EventQuotaExceeded


def overflow_indexes(
    planned: Sequence[Planned], owners: list[UUID], sizes: list[int], cap: int
) -> list[int]:
    """The positions of every event whose id is past the first ids that fit `cap` bytes."""
    total = 0
    over: set[UUID] = set()
    for event_id, size in zip(owners, sizes, strict=True):
        total += size
        if total > cap:
            over.add(event_id)
    return [item.index for item in planned if item.event.id in over]


def _task_ids(new: Sequence[Planned]) -> list[UUID]:
    return list(
        dict.fromkeys(
            i.intent.task_id for i in new if isinstance(i.intent, TaskSaved | GoalTaskMark)
        )
    )


async def _task_states(conn: asyncpg.Connection, ids: list[UUID]) -> dict[UUID, TaskState]:
    rows = await conn.fetch(TASK_STATES, ids)
    return {r["id"]: TaskState(r["done"], r["archived"]) for r in rows}


# the user's stored home layout (the tenant login sees only its own rows)
_STORED_LAYOUT = (
    "SELECT value::text AS value, updated_at FROM yawmi.user_settings WHERE key = 'home_layout'"
)


async def _merged_synced(conn: asyncpg.Connection, new: Sequence[Planned]) -> list[PrefsSaved]:
    """The `prefs_saved` changes of a batch, in order, each home layout merged with the layout it
    replaces (`merged_home_layout`): the stored one, then the one each earlier change of the batch
    left. A change that does not win (older than what it would replace) is left as it is, and the
    upsert keeps it out. Read under the ingest lock, so no other batch of the user writes between."""
    saved = [i.intent for i in new if isinstance(i.intent, PrefsSaved)]
    if not any(s.key == "home_layout" for s in saved):
        return saved
    row = await conn.fetchrow(_STORED_LAYOUT)
    value = None if row is None else json.loads(row["value"])
    stamp: datetime | None = None if row is None else row["updated_at"]
    merged: list[PrefsSaved] = []
    for change in saved:
        if change.key == "home_layout" and (stamp is None or change.logged_at >= stamp):
            change = replace(change, value=merged_home_layout(value, change.value))
            value, stamp = change.value, change.logged_at
        merged.append(change)
    return merged


async def _lock_task_cap(
    conn: asyncpg.Connection, new: Sequence[Planned]
) -> dict[UUID, TaskState] | None:
    """Take the user's caps lock for a batch with task events; the tasks it names, as stored now.

    The lock comes first (always after the ingest lock, never before it), so no other writer can
    archive, close or reopen a task between this read and the writes below, and it is held to the
    commit. The result is `None` when no task of the batch could be left open that is not open now:
    such a batch cannot raise the open count, so nothing is checked after its writes.
    """
    ids = _task_ids(new)
    if not ids:
        return None
    await conn.execute(caps.LOCK_USER_CAPS)
    before = await _task_states(conn, ids)
    return before if opening_task_ids(new, before) else None


async def _enforce_task_cap(
    conn: asyncpg.Connection, new: Sequence[Planned], before: Mapping[UUID, TaskState]
) -> None:
    """Refuse the events that left more tasks open than `limits.MAX_OPEN_TASKS` allows.

    It runs after the task writes of the batch, in its transaction, and counts the end state, so a
    task the batch closes pays for one it opens, whatever the order and dates of the events. Raising
    rolls the whole batch back, and `task_overflow` names the events of the tasks that were over.
    """
    open_after = int(await conn.fetchval(COUNT_OPEN_TASKS))
    if open_after <= limits.MAX_OPEN_TASKS:
        return
    after = await _task_states(conn, _task_ids(new))
    indexes = task_overflow(new, before, after, open_after, limits.MAX_OPEN_TASKS)
    if indexes:
        raise TaskLimit(indexes)


class AsyncpgEventStore:
    def __init__(self, pool: asyncpg.Pool, clock: Callable[[], datetime] = _utc_now) -> None:
        self._pool = pool
        self._clock = clock

    async def ingest(self, device_id: UUID, planned: Sequence[Planned]) -> BatchResult:
        if not planned:
            return BatchResult(accepted=0, duplicates=0)
        payloads = dump_payloads(planned)  # before any connection or lock is taken
        # the user's batches (and capped writes) wait here, in asyncio, not in the pool
        async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
            key = await conn.fetchval(_TENANT_KEY)
            if key is None:
                raise RuntimeError("ingest without a tenant")
            await conn.execute(_LOCK, INGEST_LOCK_CLASS, key)
            # the clock is read only now, with the lock held (see the module docstring), and
            # never earlier than the newest time already stored
            last = await conn.fetchval(_NEWEST_RECEIVED)
            base = next_received_base(self._clock(), last)
            received = received_times(base, len(planned))
            await _precheck_quota(conn, planned, payloads, base)
            inserted = {
                row["id"]
                for row in await conn.fetch(
                    _INSERT_EVENTS,
                    [item.event.id for item in planned],
                    device_id,
                    [item.event.type for item in planned],
                    payloads,
                    [item.event.occurred_at for item in planned],
                    [item.event.tz for item in planned],
                    received,
                )
            }
            if inserted:  # a replayed batch is never refused; this backstops the pre-check
                usage = await conn.fetchrow(WINDOW_USAGE, base - limits.EVENT_QUOTA_WINDOW)
                assert usage is not None
                if (
                    usage["events"] > limits.MAX_EVENTS_PER_WINDOW
                    or usage["bytes"] > limits.MAX_EVENT_BYTES_PER_WINDOW
                ):
                    raise EventQuotaExceeded
            taken: set[UUID] = set()
            new: list[Planned] = []
            for item in planned:  # the first occurrence of an id is the one that was inserted
                if item.event.id in inserted and item.event.id not in taken:
                    taken.add(item.event.id)
                    new.append(item)

            wanted = habit_codes(new)
            if wanted:
                known = {row["code"] for row in await conn.fetch(_KNOWN_HABITS, sorted(wanted))}
                missing = wanted - known
                if missing:
                    # raised inside the transaction: the events inserted above roll back too
                    raise UnknownHabits(
                        [
                            item.index
                            for item in new
                            if isinstance(item.intent, HabitLog | FocusSession)
                            and item.intent.habit_code in missing
                        ]
                    )

            await conn.executemany(
                _UPSERT_HABIT_LOG,
                [habit_log_args(i.intent) for i in new if isinstance(i.intent, HabitLog)],
            )
            await conn.executemany(
                _INSERT_FOCUS,
                [
                    focus_args(i.intent, device_id)
                    for i in new
                    if isinstance(i.intent, FocusSession)
                ],
            )
            await conn.executemany(
                _INSERT_BREATH,
                [
                    breath_args(i.intent, device_id)
                    for i in new
                    if isinstance(i.intent, BreathSession)
                ],
            )
            await conn.executemany(
                _UPSERT_JOURNAL_ENTRY,
                [journal_entry_args(i.intent) for i in new if isinstance(i.intent, JournalEntry)],
            )
            await conn.executemany(
                _UPSERT_MOOD_LOG,
                [mood_log_args(i.intent) for i in new if isinstance(i.intent, MoodLog)],
            )
            # the caps lock is taken before the first read of a task and held to the commit; the
            # tasks are read as stored BEFORE this batch (a mark that reopens a done task must
            # still count as opening one), and the cap is enforced on the end state, after the
            # writes: a batch that closes a task can open another at the cap
            before = await _lock_task_cap(conn, new)
            await conn.executemany(
                _MARK_GOAL_TASK,
                [goal_task_mark_args(i.intent) for i in new if isinstance(i.intent, GoalTaskMark)],
            )
            await conn.executemany(
                _UPSERT_TASK_SAVED,
                [task_saved_args(i.intent) for i in new if isinstance(i.intent, TaskSaved)],
            )
            await conn.executemany(
                UPSERT_SYNCED, [synced_args(i) for i in await _merged_synced(conn, new)]
            )
            if before is not None:
                await _enforce_task_cap(conn, new, before)
        return BatchResult(accepted=len(inserted), duplicates=len(planned) - len(inserted))

    async def pull(self, since: datetime | None, limit: int) -> list[StoredEvent]:
        rows = list(await self._pool.fetch(_PULL, since, limit, limits.PULL_MAX_BYTES))
        if rows:  # complete the last row's group (nothing more when the page was not cut short)
            last = rows[-1]
            rows += await self._pool.fetch(_PULL_REST_OF_GROUP, last["received_at"], last["id"])
        return [stored_event_from_row(row) for row in rows]
