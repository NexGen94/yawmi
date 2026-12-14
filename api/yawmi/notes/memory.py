"""The in-memory notes store of one user, for tests.

An item exists when it is in `known` (`(kind, key)`), or in the task or habit store it was built
with (the isolation walk links them, so the items are the ones the routes created).
"""

from dataclasses import replace
from datetime import datetime
from typing import Any
from uuid import UUID

from yawmi import limits
from yawmi.caps import CapReached
from yawmi.notes.models import (
    EditClosed,
    ItemKind,
    ItemNotFound,
    NoteNotFound,
    StoredNote,
    edit_window,
)
from yawmi.notes.store import page_key, same_item
from yawmi.paging import Page, cut_page


class InMemoryNoteStore:
    def __init__(self, *, tasks: Any = None, habits: Any = None) -> None:
        self.notes: dict[UUID, StoredNote] = {}
        self.known: set[tuple[str, str]] = set()
        self._tasks = tasks  # an `InMemoryGoalTaskStore` (its `tasks` dict), or None
        self._habits = habits  # an `InMemoryHabitStore` (its `habits` dict), or None

    def _exists(self, kind: ItemKind, item: str) -> bool:
        if (kind, item) in self.known:
            return True
        if kind == "task" and self._tasks is not None:
            return UUID(item) in self._tasks.tasks
        if kind == "habit" and self._habits is not None:
            return item in self._habits.habits
        return False

    async def thread(
        self, kind: ItemKind, item: str, limit: int, after: tuple[datetime, UUID] | None
    ) -> Page[StoredNote]:
        live = sorted(
            (
                n
                for n in self.notes.values()
                if (n.kind, n.item) == (kind, item) and n.deleted_at is None
            ),
            key=lambda n: (n.created_at, n.id),
        )
        if after is not None:
            live = [n for n in live if (n.created_at, n.id) > after]
        return cut_page(live, limit, page_key)

    async def create(
        self, note_id: UUID, kind: ItemKind, item: str, body: str, now: datetime
    ) -> tuple[StoredNote, bool]:
        stored = self.notes.get(note_id)
        if stored is not None:
            return same_item(stored, kind, item), False
        if not self._exists(kind, item):
            raise ItemNotFound
        on_item = sum(1 for n in self.notes.values() if (n.kind, n.item) == (kind, item))
        if on_item >= limits.MAX_NOTES_PER_ITEM:
            raise CapReached("item_note", limits.MAX_NOTES_PER_ITEM)
        if len(self.notes) >= limits.MAX_NOTES_TOTAL:
            raise CapReached("note", limits.MAX_NOTES_TOTAL)
        note = StoredNote(note_id, kind, item, body, now, None, None)
        self.notes[note_id] = note
        return note, True

    async def edit(self, note_id: UUID, body: str, now: datetime) -> StoredNote:
        note = self.notes.get(note_id)
        if note is None or note.deleted_at is not None:
            raise NoteNotFound
        if now >= note.created_at + edit_window():
            raise EditClosed
        if body != note.body:  # the same text again is no edit
            note = replace(note, body=body, edited_at=max(now, note.created_at))
        self.notes[note_id] = note
        return note

    async def delete(self, note_id: UUID, now: datetime) -> None:
        note = self.notes.get(note_id)
        if note is None:
            raise NoteNotFound
        if note.deleted_at is None:
            self.notes[note_id] = replace(note, body="", deleted_at=max(now, note.created_at))
