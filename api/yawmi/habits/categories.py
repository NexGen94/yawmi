"""Habit categories: the contract, Postgres store (`yawmi.habit_categories`), and in-memory double."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Protocol
from uuid import UUID, uuid4

import asyncpg
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, StrictInt
from pydantic_core import PydanticCustomError

from yawmi import caps, limits
from yawmi.caps import CapReached
from yawmi.text import StorableText

CATEGORY_NAME_CONFLICT = "اسم الفئة مستخدم"
CATEGORY_NOT_FOUND = "الفئة غير موجودة"
CATEGORY_INACTIVE = "الفئة غير موجودة أو مؤرشفة"
EMPTY_PATCH = "لا حقل للتعديل"
_NAME_BLANK = "اسم الفئة مطلوب"


class DuplicateCategoryName(Exception):
    """Another active category already uses this name (case-insensitive trimmed)."""


def _category_name(text: str) -> str:
    if not text.strip():
        raise PydanticCustomError("name_blank", _NAME_BLANK)
    return text.strip()


def _name_key(name: str) -> str:
    return name.strip().lower()


CategoryName = Annotated[StorableText, Field(max_length=60), AfterValidator(_category_name)]
CategoryPosition = Annotated[StrictInt, Field(ge=0, le=100_000)]


class CategoryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name_ar: CategoryName
    position: CategoryPosition = 0


class CategoryPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name_ar: CategoryName = None  # type: ignore[assignment]
    position: CategoryPosition = None  # type: ignore[assignment]
    archived: StrictBool = None  # type: ignore[assignment]


class CategoryOut(BaseModel):
    id: UUID
    name_ar: str
    position: int
    archived: bool
    habit_count: int = 0


class CategoryList(BaseModel):
    items: list[CategoryOut]


class CategoryStore(Protocol):
    async def list(self) -> list[CategoryOut]:
        """All categories (active first, then position and creation), with active habit counts."""
        ...

    async def get(self, category_id: UUID) -> CategoryOut | None: ...

    async def is_active(self, category_id: UUID) -> bool:
        """True iff the category exists for this tenant and is not archived."""
        ...

    async def create(self, name_ar: str, position: int, now: datetime) -> CategoryOut: ...

    async def patch(
        self, category_id: UUID, changes: Mapping[str, Any], now: datetime
    ) -> CategoryOut | None: ...


LIST_CATEGORIES = """
SELECT c.id, c.name_ar, c.position, c.archived_at,
       count(h.code) FILTER (WHERE h.active) AS habit_count
FROM yawmi.habit_categories c
LEFT JOIN yawmi.habits h ON h.user_id = c.user_id AND h.category_id = c.id
GROUP BY c.user_id, c.id, c.name_ar, c.position, c.archived_at
ORDER BY (c.archived_at IS NOT NULL) ASC, c.position ASC, c.created_at ASC, c.id ASC
"""

GET_CATEGORY = """
SELECT c.id, c.name_ar, c.position, c.archived_at,
       count(h.code) FILTER (WHERE h.active) AS habit_count
FROM yawmi.habit_categories c
LEFT JOIN yawmi.habits h ON h.user_id = c.user_id AND h.category_id = c.id
WHERE c.id = $1
GROUP BY c.user_id, c.id, c.name_ar, c.position, c.archived_at
"""

CHECK_ACTIVE = """
SELECT EXISTS (
  SELECT 1 FROM yawmi.habit_categories WHERE id = $1 AND archived_at IS NULL
)
"""

COUNT_CATEGORIES = "SELECT count(*) FROM yawmi.habit_categories"

INSERT_CATEGORY = """
INSERT INTO yawmi.habit_categories (id, name_ar, position, created_at, updated_at)
VALUES ($1, $2, $3, $4, $4)
RETURNING id, name_ar, position, archived_at
"""

LOCK_CATEGORY = """
SELECT id, name_ar, position, archived_at
FROM yawmi.habit_categories
WHERE id = $1
FOR UPDATE
"""

UPDATE_CATEGORY = """
UPDATE yawmi.habit_categories
SET name_ar = $2, position = $3, archived_at = $4, updated_at = $5
WHERE id = $1
RETURNING id, name_ar, position, archived_at
"""

ALL_SQL = (
    LIST_CATEGORIES,
    GET_CATEGORY,
    CHECK_ACTIVE,
    COUNT_CATEGORIES,
    INSERT_CATEGORY,
    LOCK_CATEGORY,
    UPDATE_CATEGORY,
)


def _out(r: asyncpg.Record, habit_count: int | None = None) -> CategoryOut:
    count = habit_count if habit_count is not None else int(r["habit_count"])
    return CategoryOut(
        id=r["id"],
        name_ar=r["name_ar"],
        position=r["position"],
        archived=r["archived_at"] is not None,
        habit_count=count,
    )


class AsyncpgCategoryStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def list(self) -> list[CategoryOut]:
        return [_out(r) for r in await self._pool.fetch(LIST_CATEGORIES)]

    async def get(self, category_id: UUID) -> CategoryOut | None:
        row = await self._pool.fetchrow(GET_CATEGORY, category_id)
        return None if row is None else _out(row)

    async def is_active(self, category_id: UUID) -> bool:
        return bool(await self._pool.fetchval(CHECK_ACTIVE, category_id))

    async def create(self, name_ar: str, position: int, now: datetime) -> CategoryOut:
        try:
            async with caps.user_gate(self._pool), self._pool.acquire() as conn, conn.transaction():
                await caps.check_cap(
                    conn, COUNT_CATEGORIES, limits.MAX_HABIT_CATEGORIES, "habit_category"
                )
                row = await conn.fetchrow(INSERT_CATEGORY, uuid4(), name_ar, position, now)
        except asyncpg.UniqueViolationError:
            raise DuplicateCategoryName from None
        assert row is not None
        return _out(row, habit_count=0)

    async def patch(
        self, category_id: UUID, changes: Mapping[str, Any], now: datetime
    ) -> CategoryOut | None:
        async with self._pool.acquire() as conn, conn.transaction():
            row = await conn.fetchrow(LOCK_CATEGORY, category_id)
            if row is None:
                return None
            archived_at = row["archived_at"]
            if "archived" in changes:
                archived_at = (archived_at or now) if changes["archived"] else None
            try:
                await conn.execute(
                    UPDATE_CATEGORY,
                    category_id,
                    changes.get("name_ar", row["name_ar"]),
                    changes.get("position", row["position"]),
                    archived_at,
                    now,
                )
            except asyncpg.UniqueViolationError:
                raise DuplicateCategoryName from None
            loaded = await conn.fetchrow(GET_CATEGORY, category_id)
        assert loaded is not None
        return _out(loaded)


@dataclass
class _Category:
    id: UUID
    name_ar: str
    position: int
    archived_at: datetime | None
    seq: int


class InMemoryCategoryStore:
    def __init__(self, *, habits: Any = None) -> None:
        self.categories: dict[UUID, _Category] = {}
        self._habits = habits

    def _habit_count(self, category_id: UUID) -> int:
        if self._habits is None:
            return 0
        stored = getattr(self._habits, "habits", {})
        return sum(1 for h in stored.values() if h.category_id == category_id and h.active)

    def _out(self, c: _Category) -> CategoryOut:
        return CategoryOut(
            id=c.id,
            name_ar=c.name_ar,
            position=c.position,
            archived=c.archived_at is not None,
            habit_count=self._habit_count(c.id),
        )

    def _check_unique(self, name_ar: str, exclude_id: UUID | None = None) -> None:
        key = _name_key(name_ar)
        for existing in self.categories.values():
            if existing.id == exclude_id or existing.archived_at is not None:
                continue
            if _name_key(existing.name_ar) == key:
                raise DuplicateCategoryName

    async def list(self) -> list[CategoryOut]:
        rows = sorted(
            self.categories.values(),
            key=lambda c: (c.archived_at is not None, c.position, c.seq),
        )
        return [self._out(c) for c in rows]

    async def get(self, category_id: UUID) -> CategoryOut | None:
        c = self.categories.get(category_id)
        return None if c is None else self._out(c)

    async def is_active(self, category_id: UUID) -> bool:
        c = self.categories.get(category_id)
        return c is not None and c.archived_at is None

    async def create(self, name_ar: str, position: int, now: datetime) -> CategoryOut:
        if len(self.categories) >= limits.MAX_HABIT_CATEGORIES:
            raise CapReached("habit_category", limits.MAX_HABIT_CATEGORIES)
        self._check_unique(name_ar)
        cat = _Category(
            id=uuid4(),
            name_ar=name_ar,
            position=position,
            archived_at=None,
            seq=len(self.categories),
        )
        self.categories[cat.id] = cat
        return self._out(cat)

    async def patch(
        self, category_id: UUID, changes: Mapping[str, Any], now: datetime
    ) -> CategoryOut | None:
        cat = self.categories.get(category_id)
        if cat is None:
            return None
        new_name = changes.get("name_ar", cat.name_ar)
        new_archived = cat.archived_at
        if "archived" in changes:
            new_archived = (cat.archived_at or now) if changes["archived"] else None
        if new_archived is None:
            self._check_unique(new_name, exclude_id=category_id)
        cat.name_ar = new_name
        cat.position = changes.get("position", cat.position)
        cat.archived_at = new_archived
        return self._out(cat)
