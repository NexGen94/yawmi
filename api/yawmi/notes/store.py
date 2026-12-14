"""The notes store: its protocol, and the Postgres one over `yawmi.item_notes` (migration 0023).

Every statement runs on a `TenantPool`, so row-level security limits it to the caller's rows; a
note on another person's item is refused by the composite foreign keys, which read past it. The
server clock (`now`) dates a note and bounds its edit window, never the client's.
"""

from collections.abc import Sequence
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

import asyncpg

from yawmi import caps, limits
from yawmi.notes.models import (
    EditClosed,
    ItemKind,
    ItemNotFound,
    NoteIdTaken,
    NoteNotFound,
    StoredNote,
    edit_window,
)
from yawmi.paging import Page, cut_page

COLUMNS = "id, item_kind, item_id, body, created_at, edited_at, deleted_at"

SELECT_THREAD = f"""
SELECT {COLUMNS} FROM yawmi.item_notes
WHERE item_kind = $1 AND item_id = $2 AND deleted_at IS NULL
  AND ($3::timestamptz IS NULL OR (created_at, id) > ($3, $4::uuid))
ORDER BY created_at, id
LIMIT $5
"""
SELECT_NOTE = f"SELECT {COLUMNS} FROM yawmi.item_notes WHERE id = $1"
TASK_EXISTS = "SELECT EXISTS (SELECT 1 FROM yawmi.goal_tasks WHERE id = $1::uuid)"
HABIT_EXISTS = "SELECT EXISTS (SELECT 1 FROM yawmi.habits WHERE code = $1)"
COUNT_ON_ITEM = "SELECT count(*) FROM yawmi.item_notes WHERE item_kind = $1 AND item_id = $2"
COUNT_ALL = "SELECT count(*) FROM yawmi.item_notes"  # the person's own rows (row security)
INSERT_NOTE = f"""
INSERT INTO yawmi.item_notes (id, item_kind, item_id, body, created_at)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (user_id, id) DO NOTHING
RETURNING {COLUMNS}
"""
EDIT_NOTE = f"""
UPDATE yawmi.item_notes SET body = $2,
  edited_at = CASE WHEN body = $2 THEN edited_at ELSE GREATEST($3::timestamptz, created_at) END
WHERE id = $1 AND deleted_at IS NULL AND created_at > $3::timestamptz - $4::interval
RETURNING {COLUMNS}
"""
DELETE_NOTE = """
UPDATE yawmi.item_notes SET body = '', deleted_at = GREATEST($2, created_at)
WHERE id = $1 AND deleted_at IS NULL
"""


class NoteStore(Protocol):
    async def thread(
        self, kind: ItemKind, item: str, limit: int, after: tuple[datetime, UUID] | None
    ) -> Page[StoredNote]:
        """The live notes of one item, oldest first, `limit` at most after the cursor."""
        ...

    async def create(
        self, note_id: UUID, kind: ItemKind, item: str, body: str, now: datetime
    ) -> tuple[StoredNote, bool]:
        """Add the note, or return the stored one of that id (`False`: nothing was added).

        Raises `ItemNotFound`, `NoteIdTaken` (the id is a note on another item) or `CapReached`.
        """
        ...

    async def edit(self, note_id: UUID, body: str, now: datetime) -> StoredNote:
        """Replace the text of a live note. Raises `NoteNotFound` or `EditClosed`."""
        ...

    async def delete(self, note_id: UUID, now: datetime) -> None:
        """Soft-delete the note (its text is blanked); a deleted one stays so. `NoteNotFound`."""
        ...


def _note(row: Any) -> StoredNote:
    return StoredNote(
        id=row["id"],
        kind=row["item_kind"],
        item=row["item_id"],
        body=row["body"],
        created_at=row["created_at"],
        edited_at=row["edited_at"],
        deleted_at=row["deleted_at"],
    )


def page_key(note: StoredNote) -> list[str | int | None]:
    return [note.created_at.isoformat(), str(note.id)]


def same_item(note: StoredNote, kind: ItemKind, item: str) -> StoredNote:
    """The stored note of a replayed create, when it is on the same item."""
    if (note.kind, note.item) != (kind, item):
        raise NoteIdTaken
    return note


class AsyncpgNoteStore:
    def __init__(self, pool: Any) -> None:
        self._pool = pool  # a `TenantPool`: every transaction has the tenant set

    async def thread(
        self, kind: ItemKind, item: str, limit: int, after: tuple[datetime, UUID] | None
    ) -> Page[StoredNote]:
        start, after_id = after if after is not None else (None, None)
        rows: Sequence[Any] = await self._pool.fetch(
            SELECT_THREAD, kind, item, start, after_id, limit + 1
        )
        return cut_page([_note(r) for r in rows], limit, page_key)

    async def create(
        self, note_id: UUID, kind: ItemKind, item: str, body: str, now: datetime
    ) -> tuple[StoredNote, bool]:
        try:
            async with caps.user_gate(self._pool), self._pool.acquire() as conn:
                return await self._create(conn, note_id, kind, item, body, now)
        except asyncpg.ForeignKeyViolationError:
            raise ItemNotFound from None  # the item went away between the check and the insert

    @staticmethod
    async def _create(
        conn: asyncpg.Connection, note_id: UUID, kind: ItemKind, item: str, body: str, now: datetime
    ) -> tuple[StoredNote, bool]:
        stored = await conn.fetchrow(SELECT_NOTE, note_id)
        if stored is not None:
            return same_item(_note(stored), kind, item), False
        if not await conn.fetchval(TASK_EXISTS if kind == "task" else HABIT_EXISTS, item):
            raise ItemNotFound
        await caps.check_cap(
            conn, COUNT_ON_ITEM, limits.MAX_NOTES_PER_ITEM, "item_note", kind, item
        )
        await caps.check_cap(conn, COUNT_ALL, limits.MAX_NOTES_TOTAL, "note")
        row = await conn.fetchrow(INSERT_NOTE, note_id, kind, item, body, now)
        if row is None:  # a concurrent create of the same id won
            again = await conn.fetchrow(SELECT_NOTE, note_id)
            return same_item(_note(again), kind, item), False
        return _note(row), True

    async def edit(self, note_id: UUID, body: str, now: datetime) -> StoredNote:
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(EDIT_NOTE, note_id, body, now, edit_window())
            if row is not None:
                return _note(row)
            stored = await conn.fetchrow(SELECT_NOTE, note_id)
        if stored is None or stored["deleted_at"] is not None:
            raise NoteNotFound
        raise EditClosed

    async def delete(self, note_id: UUID, now: datetime) -> None:
        async with self._pool.acquire() as conn:
            if await conn.execute(DELETE_NOTE, note_id, now) != "UPDATE 0":
                return
            stored = await conn.fetchval(SELECT_NOTE, note_id)
        if stored is None:
            raise NoteNotFound
