"""Cursor paging of the newest-first logs (`GET /v1/goal-changes`, `GET /v1/goal-edits`).

A page is at most `limit` items; `before` is the id of the last item of the previous page, and the
next page holds the items after it in the same order. The SQL stores do the same with a row
comparison on (time, id); the memory stores use `page_after`.
"""

import base64
import binascii
import json
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Protocol
from uuid import UUID

from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field

DEFAULT_PAGE = 50
MAX_PAGE = 200


class HasId(Protocol):
    @property
    def id(self) -> UUID: ...


def page_after[T: HasId](items: Sequence[T], limit: int | None, before: UUID | None) -> list[T]:
    """`items` (already in log order) after the one whose id is `before`, at most `limit`.

    An unknown `before` gives nothing, as the SQL comparison with a missing row does.
    """
    rest = list(items)
    if before is not None:
        index = next((i for i, item in enumerate(rest) if item.id == before), None)
        rest = [] if index is None else rest[index + 1 :]
    return rest if limit is None else rest[:limit]


def split_page[T: HasId](items: list[T], limit: int) -> tuple[list[T], UUID | None]:
    """A page read with `limit + 1` rows: the page itself and the cursor of the next, if any."""
    if len(items) > limit:
        page = items[:limit]
        return page, page[-1].id
    return items, None


# --- keyset cursors of the four list routes ------------------------------------------------------
#
# `GET /v1/tasks`, `GET /v1/goals/{ref}/tasks`, `GET /v1/focus/sessions` and
# `GET /v1/breath/sessions` page by the *sort values* of the last row, not by its id: a task's
# sort keys are editable, and an id-only cursor would skip or repeat rows when the cursor's row
# moves. The values are bind parameters only, never SQL text, and a cursor read under another
# user's row-level security shows only that user's rows.

CursorValue = str | int | None


class PagedList(BaseModel):
    """The body of a paged list: its `items` (in the subclass) and the cursor of the next page.

    A client follows `next_cursor` as `cursor` until it is `null`.
    """

    next_cursor: str | None = Field(
        default=None, description="قيمة `cursor` للصفحة التالية؛ `null` في الصفحة الأخيرة"
    )


@dataclass(frozen=True)
class Page[T]:
    """A page read with `limit + 1` rows: its items, and the sort values of its last item when a
    next page exists (`None` on the last page)."""

    items: list[T]
    next_key: list[CursorValue] | None


def encode_cursor(values: Sequence[CursorValue]) -> str:
    """Compact JSON of the sort values, base64url without padding."""
    raw = json.dumps(list(values), separators=(",", ":"), ensure_ascii=False).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


INT4_MIN, INT4_MAX = -(2**31), 2**31 - 1
FIRST_YEAR, LAST_YEAR = 2000, 2099  # the range of every stored instant (`events.project.Instant`)


def _bad_cursor() -> RequestValidationError:
    return RequestValidationError(
        [{"loc": ("query", "cursor"), "type": "invalid_cursor", "msg": "invalid cursor"}]
    )


def decode_cursor(text: str, shape: tuple[type, ...]) -> list[Any]:
    """The values of a cursor, strictly: wrong base64, JSON, length or types are a 422."""
    try:
        raw = base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
        values = json.loads(raw)
    except (binascii.Error, ValueError, UnicodeDecodeError):
        raise _bad_cursor() from None
    if not isinstance(values, list) or len(values) != len(shape):
        raise _bad_cursor()
    for value, kind in zip(values, shape, strict=True):
        if isinstance(value, bool) or not isinstance(value, kind):
            raise _bad_cursor()
        if isinstance(value, int) and not INT4_MIN <= value <= INT4_MAX:
            raise _bad_cursor()  # a position is bound as int4: the driver would raise on more
    return values


def parse_instant(text: str) -> datetime:
    """An aware datetime from a cursor's ISO text, or the 422."""
    try:
        value = datetime.fromisoformat(text)
    except ValueError:
        raise _bad_cursor() from None
    if value.tzinfo is None or not FIRST_YEAR <= value.year <= LAST_YEAR:
        raise _bad_cursor()  # every stored instant lies in 2000..2099; a far one overflows in UTC
    return value


_DAY_FORM = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")  # ASCII digits only


def parse_day(text: str) -> date:
    """A calendar day of a cursor, in the one form the cursor writes (`YYYY-MM-DD`), or the 422.

    `date.fromisoformat` also reads ISO week dates and the basic form (`2026-W01-1`, `20261112`),
    which Postgres rejects or reads differently when the text is bound as a date, so they are not
    accepted here.
    """
    if _DAY_FORM.fullmatch(text) is None:
        raise _bad_cursor()
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise _bad_cursor() from None


def parse_uuid(text: str) -> UUID:
    try:
        return UUID(text)
    except ValueError:
        raise _bad_cursor() from None


def cut_page[T](ordered: Sequence[T], limit: int, key: Callable[[T], list[CursorValue]]) -> Page[T]:
    """`ordered` was read with `limit + 1` rows: the page and the key of its last row."""
    if len(ordered) > limit:
        items = list(ordered[:limit])
        return Page(items, key(items[-1]))
    return Page(list(ordered), None)
