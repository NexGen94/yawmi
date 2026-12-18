"""Bodies of the notes routes, and the note as a store holds it.

A note belongs to one item: `kind` names it (`task` or `habit`), `item` is its key as text (a
task's uuid, a habit's code). Its text is 1 to `limits.MAX_NOTE_CHARS` characters and not blank.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator
from pydantic_core import PydanticCustomError

from yawmi import limits
from yawmi.paging import PagedList
from yawmi.text import StorableText

ItemKind = Literal["task", "habit"]

NOTE_NOT_FOUND = "الملاحظة غير موجودة"
ITEM_NOT_FOUND = "العنصر غير موجود"
NOTE_ID_TAKEN = "معرّف الملاحظة مستعمل لعنصر آخر"
EDIT_CLOSED = "انتهت مدة تعديل هذه الملاحظة"


def _not_blank(text: str) -> str:
    if not text.strip():
        raise PydanticCustomError("note_blank", "الملاحظة فارغة")
    return text


NoteText = Annotated[
    StorableText,
    Field(min_length=1, max_length=limits.MAX_NOTE_CHARS, description="نص الملاحظة"),
    AfterValidator(_not_blank),
]
ItemKey = Annotated[
    StorableText,
    Field(min_length=1, max_length=64, description="مفتاح العنصر: معرّف المهمة، أو رمز العادة"),
]


def item_key(kind: ItemKind, item: str) -> str:
    """The stored form of an item key: a task's uuid in canonical text, a habit's code as it is.

    A task key that is not a uuid raises `PydanticCustomError("item_invalid")`.
    """
    if kind == "habit":
        return item
    try:
        return str(UUID(item))
    except ValueError:
        raise PydanticCustomError("item_invalid", "مفتاح العنصر غير صالح") from None


class NoteIn(BaseModel):
    """A new note. `id` is minted by the client (UUIDv7) and makes the write idempotent."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    kind: ItemKind
    item: ItemKey
    body: NoteText

    @model_validator(mode="after")
    def _canonical_item(self) -> "NoteIn":
        self.item = item_key(self.kind, self.item)
        return self


class NotePatch(BaseModel):
    """A new text for a note, within `limits.NOTE_EDIT_HOURS` of its creation."""

    model_config = ConfigDict(extra="forbid")

    body: NoteText


class NoteOut(BaseModel):
    id: UUID
    kind: ItemKind
    item: str
    body: str = Field(description="النص؛ فارغ في الملاحظة المحذوفة")
    created_at: datetime = Field(description="وقت الكتابة بساعة الخادم")
    edited_at: datetime | None = Field(description="آخر تعديل للنص")
    deleted_at: datetime | None = Field(description="وقت الحذف؛ الملاحظة المحذوفة لا تعود")
    editable_until: datetime = Field(description="آخر وقت يُقبل فيه تعديل النص")


class NoteList(PagedList):
    items: list[NoteOut] = Field(description="الملاحظات الحية، الأقدم أولاً")


@dataclass(frozen=True)
class StoredNote:
    id: UUID
    kind: ItemKind
    item: str
    body: str
    created_at: datetime
    edited_at: datetime | None
    deleted_at: datetime | None

    def out(self) -> NoteOut:
        return NoteOut(
            id=self.id,
            kind=self.kind,
            item=self.item,
            body=self.body,
            created_at=self.created_at,
            edited_at=self.edited_at,
            deleted_at=self.deleted_at,
            editable_until=self.created_at + edit_window(),
        )


def edit_window() -> timedelta:
    return timedelta(hours=limits.NOTE_EDIT_HOURS)


class ItemNotFound(Exception):
    """The item is not one of the caller's (or does not exist)."""


class NoteNotFound(Exception):
    """The note is not one of the caller's live notes."""


class NoteIdTaken(Exception):
    """The note id is already the caller's note on another item."""


class EditClosed(Exception):
    """The note is past its edit window."""
