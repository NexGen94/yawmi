"""In-memory `GoalChangeStore`: for tests and local experiments, never production.

The same rules as `yawmi.goals.changes_store`: one row per changed field, nothing deleted, undo
only for the latest change of a field that is not undone, never for a creation. Insertion order
stands in for `(at, id)`. `apply`, the field writer and the field reader get `None` for a
connection. Given a `reader` of the targets' current values, the value guard applies as well
(the field must still hold the change's value); without one there are no targets to read.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from yawmi.domain.calendar import UserCalendar
from yawmi.goals.changes_store import (
    UNDO_NOTE,
    Apply,
    FieldReader,
    FieldWriter,
    GoalChangeConflictError,
    GoalChangeOut,
    TargetKind,
    apply_value_guard,
    day_of,
    latest_undoable,
    ordered_id,
    undoable_now,
)
from yawmi.paging import page_after


class InMemoryGoalChangeStore:
    def __init__(self, writer: FieldWriter, reader: FieldReader | None = None) -> None:
        self._writer = writer
        self._reader = reader
        self.rows: list[GoalChangeOut] = []  # in insertion order
        self._created: set[UUID] = set()
        self._old_done_at: dict[UUID, datetime] = {}
        self.calendar = UserCalendar()  # the user's day (a test sets it to try another zone)

    async def record_and_apply(
        self, target_kind: TargetKind, device_id: UUID | None, now: datetime, apply: Apply
    ) -> list[GoalChangeOut]:
        target_id, changes = await apply(None)
        out = []
        for change in changes:
            row = GoalChangeOut(
                id=ordered_id(),
                target_kind=target_kind,
                target_id=target_id,
                field=change.field,
                old_value=None if change.created else change.old_value,
                new_value=change.new_value,
                note=change.note,
                at=now,
                undone_at=None,
                undoable=not change.created,
            )
            if change.created:
                self._created.add(row.id)
            if change.old_done_at is not None:
                self._old_done_at[row.id] = change.old_done_at
            out.append(row)
        self.rows.extend(out)
        return [self._told(c) for c in out]

    def _told(self, change: GoalChangeOut) -> GoalChangeOut:
        """The row with `undoable` as the row rule says now (a newer change turns it off)."""
        flag = undoable_now(
            undone=change.undone_at is not None,
            created=change.id in self._created,
            newer_exists=not latest_undoable(self.rows, change),
        )
        return change if change.undoable == flag else change.model_copy(update={"undoable": flag})

    async def _guarded(self, changes: list[GoalChangeOut]) -> list[GoalChangeOut]:
        told = [self._told(c) for c in changes]
        return told if self._reader is None else await apply_value_guard(self._reader, None, told)

    async def get(self, change_id: UUID) -> GoalChangeOut | None:
        row = next((c for c in self.rows if c.id == change_id), None)
        return None if row is None else (await self._guarded([row]))[0]

    async def undo(self, change_id: UUID, now: datetime) -> GoalChangeOut:
        change = await self.get(change_id)
        if change is None:
            raise LookupError(change_id)
        if not change.undoable:
            raise GoalChangeConflictError(change_id)
        extra: dict[str, Any] = {}
        if change_id in self._old_done_at:
            extra["done_at"] = self._old_done_at[change_id]
        await self._writer(
            None, change.target_kind, change.target_id, change.field, change.old_value, now, **extra
        )
        done = change.model_copy(
            update={
                "undoable": False,
                "undone_at": now,
                "note": change.note + UNDO_NOTE.format(day=day_of(now, self.calendar).isoformat()),
            }
        )
        self.rows[next(i for i, c in enumerate(self.rows) if c.id == change_id)] = done
        return done

    # last: inside the class body the name `list` is the method from here on
    async def list(
        self,
        target_kind: TargetKind | None = None,
        target_id: str | None = None,
        *,
        limit: int | None = None,
        before: UUID | None = None,
    ) -> list[GoalChangeOut]:
        mine = [
            c
            for c in self.rows
            if (target_kind is None or c.target_kind == target_kind)
            and (target_id is None or c.target_id == target_id)
        ]
        return await self._guarded(page_after(mine[::-1], limit, before))
