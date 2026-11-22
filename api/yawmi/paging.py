"""Cursor paging of the newest-first logs (`GET /v1/goal-changes`, `GET /v1/goal-edits`).

A page is at most `limit` items; `before` is the id of the last item of the previous page, and the
next page holds the items after it in the same order. The SQL stores do the same with a row
comparison on (time, id); the memory stores use `page_after`.
"""

from collections.abc import Sequence
from typing import Protocol
from uuid import UUID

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
