"""The log of the direct local goal writes (`yawmi.goal_changes`, migration 0004) and its undo.

Every field a local write changes is one row: the target (`outcome`, `card` or `milestone` and
its code or page id), the field, the old and the new value as JSON, a dated Arabic note and the
device. The rows are written in the same transaction as the change itself (`record_and_apply`),
so a write is either logged in full or not done at all. The log is append-only: the role has no
`DELETE` on it, and undoing a change sets its `undone_at` (and appends a dated line to its note).

`old_value` is SQL `NULL` only for a field set when its row was created (`FieldChange.created`);
a field that was empty before a change holds a JSON `null`. A creation is never undone: nothing
is deleted, a card closes by its status and a milestone by `done`.

Undo (`undo`) puts the old value back through the same field writer the local writes use, in
one transaction that locks the change row (`FOR UPDATE`, so two undos of one change serialise
and the second sees `undone_at`) and then, through the writer, the target row, before it looks
for a newer change: a write of the same field that commits meanwhile is seen, and the undo
rolls back. Only the latest change of its `(target_kind, target_id, field)` that is not undone
may be undone, by `(at, id)`: an older one is a `GoalChangeConflictError` (409), as is a change
already undone or a creation. Ids are time-ordered (`ordered_id`), so two
changes of one field within the same clock reading still keep their order.
"""

import json
import os
import time
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal, Protocol
from uuid import UUID

import asyncpg
from pydantic import BaseModel, Field

from yawmi.domain.days import DEFAULT_TZ, day_key

TargetKind = Literal["outcome", "card", "milestone"]
ChangeValue = bool | int | str | list[str] | None

UNDO_NOTE = "\n{day} · يومي: تراجع عن التعديل"


class GoalChangeConflictError(Exception):
    """The change cannot be undone (409): already undone, a creation, or not the latest change
    of its field."""


class GoalChangeOut(BaseModel):
    """A logged change of one field (Task 3). `old_value` is `null` for a field set when its row
    was created; `undone_at` is set once the change has been undone."""

    id: UUID
    target_kind: TargetKind
    target_id: str = Field(description="رمز المخرج أو معرّف صفحة البطاقة أو المحطة")
    field: str
    old_value: ChangeValue = Field(description="القيمة قبل التغيير")
    new_value: ChangeValue = Field(description="القيمة بعد التغيير")
    note: str = Field(description="الملاحظة المؤرخة بالقيمة السابقة")
    at: datetime
    undone_at: datetime | None = Field(description="وقت التراجع عن التغيير، أو null")
    undoable: bool = Field(
        description=(
            "هل يقبل `POST /v1/goal-changes/{change_id}/undo` التراجع عنه الآن: لا لقيمة أُعطيت عند"
            " الإنشاء، ولا لتغيير تُرُوجع عنه، ولا لتغيير بعده تغيير أحدث لم يُتراجع عنه في الحقل نفسه"
            " من الهدف نفسه"
        )
    )


class GoalChangeList(BaseModel):
    items: list[GoalChangeOut]


@dataclass(frozen=True)
class FieldChange:
    """One field to log: its JSON values and its note. `created`: set at creation (no old
    value, stored as SQL `NULL`, never undone)."""

    field: str
    old_value: ChangeValue
    new_value: ChangeValue
    note: str
    created: bool = False


# `conn` is the transaction's connection (`None` for the memory store); `apply` reads and writes
# the target and returns its id with the fields it changed.
Apply = Callable[[Any], Awaitable[tuple[str, list[FieldChange]]]]


class FieldWriter(Protocol):
    async def __call__(
        self,
        conn: Any,
        kind: TargetKind,
        target_id: str,
        field: str,
        value: ChangeValue,
        now: datetime,
    ) -> None:
        """Write `value` (JSON) into `field` of the target, in the caller's transaction;
        `LookupError` if the target is gone."""
        ...


class GoalChangeStore(Protocol):
    async def record_and_apply(
        self, target_kind: TargetKind, device_id: UUID | None, now: datetime, apply: Apply
    ) -> list[GoalChangeOut]:
        """Run `apply` and log every field it changed, in one transaction; the logged rows."""
        ...

    async def get(self, change_id: UUID) -> GoalChangeOut | None: ...

    async def undo(self, change_id: UUID, now: datetime) -> GoalChangeOut:
        """Put the old value back and mark the change undone. `LookupError` if there is no such
        change, `GoalChangeConflictError` if it cannot be undone."""
        ...

    # last: inside the class body the name `list` is the method from here on
    async def list(
        self, target_kind: TargetKind | None = None, target_id: str | None = None
    ) -> list[GoalChangeOut]:
        """The changes (of a target kind, of one target), newest first."""
        ...


def day_of(now: datetime) -> date:
    """The Riyadh day of `now`: the date of a note."""
    return day_key(now, DEFAULT_TZ)


_last_id = 0


def ordered_id() -> UUID:
    """A UUIDv7 (time in milliseconds, then random bits), strictly increasing in this process."""
    global _last_id
    millis = time.time_ns() // 1_000_000
    rand = int.from_bytes(os.urandom(10), "big")
    value = (
        (millis & ((1 << 48) - 1)) << 80
        | 0x7 << 76
        | ((rand >> 62) & 0xFFF) << 64
        | 0b10 << 62
        | (rand & ((1 << 62) - 1))
    )
    if value <= _last_id:
        value = _last_id + 1
    _last_id = value
    return UUID(int=value)


_COLUMNS = "id, target_kind, target_id, field, old_value, new_value, note, at, undone_at"


def _newer_exists(kind: str, target: str, field: str, at: str, row_id: str) -> str:
    """The undo rule's third part, in one place: a newer change of the same target and field
    that is not undone. The undo checks it after its write, and `undoable` reads it per row."""
    return f"""EXISTS (
  SELECT 1
  FROM yawmi.goal_changes AS newer
  WHERE newer.target_kind = {kind} AND newer.target_id = {target} AND newer.field = {field}
    AND newer.undone_at IS NULL
    AND (newer.at, newer.id) > ({at}, {row_id})
)"""


# The whole undo rule over a row `c`: not undone, not a creation (no old value), and no newer
# change of its field. The undo refuses exactly the rows where this is false.
_UNDOABLE = (
    "(c.undone_at IS NULL AND c.old_value IS NOT NULL AND NOT "
    + _newer_exists("c.target_kind", "c.target_id", "c.field", "c.at", "c.id")
    + ") AS undoable"
)
_OUT = f"{', '.join('c.' + col for col in _COLUMNS.split(', '))}, {_UNDOABLE}"

INSERT_CHANGE = f"""
INSERT INTO yawmi.goal_changes AS c
  (id, target_kind, target_id, field, old_value, new_value, note, device_id, at)
VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
RETURNING {_OUT}
"""

LIST_CHANGES = f"""
SELECT {_OUT}
FROM yawmi.goal_changes AS c
WHERE ($1::text IS NULL OR c.target_kind = $1::text)
  AND ($2::text IS NULL OR c.target_id = $2::text)
ORDER BY c.at DESC, c.id DESC
"""

GET_CHANGE = f"SELECT {_OUT} FROM yawmi.goal_changes AS c WHERE c.id = $1"

LOCK_CHANGE = f"SELECT {_OUT} FROM yawmi.goal_changes AS c WHERE c.id = $1 FOR UPDATE OF c"

# a newer change of the same target and field, not undone (read again after the undo's write)
NEWER_CHANGE = f"SELECT {_newer_exists('$1', '$2', '$3', '$4::timestamptz', '$5::uuid')}"

MARK_UNDONE = f"""
UPDATE yawmi.goal_changes AS c
SET undone_at = $2, note = c.note || $3
WHERE c.id = $1
RETURNING {_OUT}
"""

ALL_SQL = (INSERT_CHANGE, LIST_CHANGES, GET_CHANGE, LOCK_CHANGE, NEWER_CHANGE, MARK_UNDONE)


def _json(value: ChangeValue) -> str:
    return json.dumps(value, ensure_ascii=False)


def change_out(r: asyncpg.Record) -> GoalChangeOut:
    return GoalChangeOut(
        id=r["id"],
        target_kind=r["target_kind"],
        target_id=r["target_id"],
        field=r["field"],
        old_value=None if r["old_value"] is None else json.loads(r["old_value"]),
        new_value=json.loads(r["new_value"]),
        note=r["note"],
        at=r["at"],
        undone_at=r["undone_at"],
        undoable=r["undoable"],
    )


class AsyncpgGoalChangeStore:
    def __init__(self, pool: asyncpg.Pool, writer: FieldWriter) -> None:
        self._pool = pool
        self._writer = writer

    async def record_and_apply(
        self, target_kind: TargetKind, device_id: UUID | None, now: datetime, apply: Apply
    ) -> list[GoalChangeOut]:
        out: list[GoalChangeOut] = []
        async with self._pool.acquire() as conn, conn.transaction():
            target_id, changes = await apply(conn)
            for change in changes:
                row = await conn.fetchrow(
                    INSERT_CHANGE,
                    ordered_id(),
                    target_kind,
                    target_id,
                    change.field,
                    None if change.created else _json(change.old_value),
                    _json(change.new_value),
                    change.note,
                    device_id,
                    now,
                )
                assert row is not None
                out.append(change_out(row))
        return out

    async def get(self, change_id: UUID) -> GoalChangeOut | None:
        row = await self._pool.fetchrow(GET_CHANGE, change_id)
        return None if row is None else change_out(row)

    async def undo(self, change_id: UUID, now: datetime) -> GoalChangeOut:
        async with self._pool.acquire() as conn, conn.transaction():
            row = await conn.fetchrow(LOCK_CHANGE, change_id)
            if row is None:
                raise LookupError(change_id)
            if not row["undoable"]:
                # undone already, a creation, or a newer change of the field: `undoable` says it
                raise GoalChangeConflictError(change_id)
            key = (row["target_kind"], row["target_id"], row["field"])
            try:
                # the writer locks the target row first: a write of the same field that
                # commits meanwhile is waited for, so the check below sees its change, and the
                # transaction rolls this write back when it does
                await self._writer(conn, *key, json.loads(row["old_value"]), now)
            except (LookupError, asyncpg.ForeignKeyViolationError) as exc:
                # the target or a related row is gone (an undone import): nothing to put back
                raise GoalChangeConflictError(change_id) from exc
            if await conn.fetchval(NEWER_CHANGE, *key, row["at"], row["id"]):
                raise GoalChangeConflictError(change_id)
            done = await conn.fetchrow(
                MARK_UNDONE, change_id, now, UNDO_NOTE.format(day=day_of(now).isoformat())
            )
        assert done is not None
        return change_out(done)

    # last: inside the class body the name `list` is the method from here on
    async def list(
        self, target_kind: TargetKind | None = None, target_id: str | None = None
    ) -> list[GoalChangeOut]:
        rows = await self._pool.fetch(LIST_CHANGES, target_kind, target_id)
        return [change_out(r) for r in rows]


def undoable_now(*, undone: bool, created: bool, newer_exists: bool) -> bool:
    """The undo rule, for the memory store: the same three parts as `_UNDOABLE`."""
    return not undone and not created and not newer_exists


def latest_undoable(changes: Sequence[GoalChangeOut], change: GoalChangeOut) -> bool:
    """`change` is the latest change of its field not undone, among `changes` (oldest first)."""
    same = [
        c
        for c in changes
        if (c.target_kind, c.target_id, c.field, c.undone_at)
        == (change.target_kind, change.target_id, change.field, None)
    ]
    return bool(same) and same[-1].id == change.id
