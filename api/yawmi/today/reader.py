"""What `/v1/today` and `/v1/overview` read: row types, the `TodayReader` contract, Postgres.

Every query names its columns. `yawmi_api` reads `raqib.notion_cards` and `raqib.kpi_readings`
through column-level grants that leave out `props` and `note` (personal free text), so a
`SELECT *` there is denied, and those two columns are never read (a test guards the SQL).
Column names are the mirror's own (`api/db/migrations/0002_yawmi_role.sql`, and the stub in
`api/tests/fixtures/raqib_stub.sql`).

The reader returns plain rows and decides nothing: which habit is due, which cycle is current
and what an outcome's completion is are decided in `yawmi.today.assemble`, without a database.
"""

import json
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Protocol

import asyncpg

from yawmi.db.tenant import require_owner_pool
from yawmi.domain.scores import DataQuality


@dataclass(frozen=True)
class HabitRow:
    code: str
    title_ar: str
    kind: str
    unit: str | None
    target_per_period: Decimal
    period: str
    schedule_kind: str
    weekday_mask: int | None
    every_n: int | None
    anchor_day: date | None
    start_day: date
    end_day: date | None
    goal_ref: str | None = None
    outcome: str | None = None
    anchor: str | None = None
    polarity: str = "build"


@dataclass(frozen=True)
class LogRow:
    habit_code: str
    day: date
    value: Decimal | None
    status: str | None
    note: str | None = None


@dataclass(frozen=True)
class MetricsRow:
    day: date
    recovery_score: int | None
    strain_score: Decimal | None
    sleep_minutes: int | None
    data_quality: DataQuality


@dataclass(frozen=True)
class CycleRow:
    cycle_no: int
    start_date: date
    end_date: date
    review_end: date


@dataclass(frozen=True)
class MilestoneRow:
    page_id: str
    title: str
    outcome_code: str | None
    cycle_no: int | None
    due_date: date | None
    done: bool
    card_page_ids: tuple[str, ...] = ()
    # when Notion last edited the page: decides whether an applied goal edit still shows
    notion_edited_at: datetime | None = None


@dataclass(frozen=True)
class GoalRow:
    code: str
    title: str
    target_date: date
    status: str
    track: str


@dataclass(frozen=True)
class CardRow:
    page_id: str
    title: str
    status: str | None
    outcome_codes: tuple[str, ...]
    notion_edited_at: datetime | None = None


class TodayReader(Protocol):
    async def active_habits(self, day: date) -> list[HabitRow]:
        """Active habits whose window `[start_day, end_day]` contains `day`, by code."""
        ...

    async def habit_logs(self, first: date, last: date) -> list[LogRow]:
        """Habit logs with `day` in `[first, last]`: at most one per habit and day (I-10)."""
        ...

    async def habit_logs_range(
        self, first: date, last: date, code: str | None = None
    ) -> list[LogRow]:
        """Habit logs in `[first, last]`, optionally filtered to `code`, ordered by `(day, habit_code)`."""
        ...

    async def linked_habits(self) -> list[HabitRow]:
        """Active habits that serve a goal (`goal_ref` or `outcome` set), whatever their window, by code."""
        ...

    async def habit_logs_of(self, codes: list[str], first: date, last: date) -> list[LogRow]:
        """Logs of the habits `codes` only, with `day` in `[first, last]`, one per day."""
        ...

    async def daily_metrics(self, first: date, last: date) -> list[MetricsRow]:
        """Stored health days in `[first, last]`, oldest first."""
        ...

    async def cycles(self) -> list[CycleRow]: ...

    async def milestones(self) -> list[MilestoneRow]: ...

    async def goals(self) -> list[GoalRow]: ...

    async def cards(self) -> list[CardRow]: ...


ACTIVE_HABITS = """
SELECT code, title_ar, kind, unit, target_per_period, period, schedule_kind,
       weekday_mask, every_n, anchor_day, start_day, end_day, goal_ref, outcome, anchor, polarity
FROM yawmi.habits
WHERE active AND start_day <= $1 AND (end_day IS NULL OR end_day >= $1)
ORDER BY code
"""

LINKED_HABITS = """
SELECT code, title_ar, kind, unit, target_per_period, period, schedule_kind,
       weekday_mask, every_n, anchor_day, start_day, end_day, goal_ref, outcome, anchor, polarity
FROM yawmi.habits
WHERE active AND (goal_ref IS NOT NULL OR outcome IS NOT NULL)
ORDER BY code
"""

HABIT_LOGS = """
SELECT habit_code, day, value, status
FROM yawmi.habit_logs
WHERE day BETWEEN $1 AND $2
"""

HABIT_LOGS_RANGE = """
SELECT habit_code, day, value, status, note
FROM yawmi.habit_logs
WHERE day BETWEEN $1 AND $2 AND ($3::text IS NULL OR habit_code = $3)
  AND status IS NOT NULL
ORDER BY day, habit_code
"""

HABIT_LOGS_OF = """
SELECT habit_code, day, value, status
FROM yawmi.habit_logs
WHERE habit_code = ANY($1) AND day BETWEEN $2 AND $3
"""

DAILY_METRICS = """
SELECT day, recovery_score, strain_score, sleep_minutes, data_quality
FROM yawmi.daily_metrics
WHERE day BETWEEN $1 AND $2
ORDER BY day
"""

CYCLES = """
SELECT cycle_no, start_date, end_date, review_end
FROM raqib.cycles
ORDER BY cycle_no
"""

MILESTONES = """
SELECT page_id, title, outcome_code, cycle_no, due_date, done, card_page_ids, notion_edited_at
FROM raqib.notion_milestones
"""

GOALS = """
SELECT code, title, target_date, status, track
FROM raqib.goals
"""

# column-level grant: never `props`
CARDS = """
SELECT page_id, title, status, outcome_codes, notion_edited_at
FROM raqib.notion_cards
"""

ALL_SQL = (
    ACTIVE_HABITS,
    LINKED_HABITS,
    HABIT_LOGS,
    HABIT_LOGS_RANGE,
    HABIT_LOGS_OF,
    DAILY_METRICS,
    CYCLES,
    MILESTONES,
    GOALS,
    CARDS,
)


def _codes(raw: object) -> tuple[str, ...]:
    """`outcome_codes` / `card_page_ids` are `jsonb`: asyncpg returns text unless a codec is set."""
    value = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(value, list):
        return ()
    return tuple(str(code) for code in value)


class AsyncpgTodayReader:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def active_habits(self, day: date) -> list[HabitRow]:
        return [HabitRow(**dict(r)) for r in await self._pool.fetch(ACTIVE_HABITS, day)]

    async def habit_logs(self, first: date, last: date) -> list[LogRow]:
        return [LogRow(**dict(r)) for r in await self._pool.fetch(HABIT_LOGS, first, last)]

    async def habit_logs_range(
        self, first: date, last: date, code: str | None = None
    ) -> list[LogRow]:
        rows = await self._pool.fetch(HABIT_LOGS_RANGE, first, last, code)
        return [LogRow(**dict(r)) for r in rows]

    async def linked_habits(self) -> list[HabitRow]:
        return [HabitRow(**dict(r)) for r in await self._pool.fetch(LINKED_HABITS)]

    async def habit_logs_of(self, codes: list[str], first: date, last: date) -> list[LogRow]:
        rows = await self._pool.fetch(HABIT_LOGS_OF, codes, first, last)
        return [LogRow(**dict(r)) for r in rows]

    async def daily_metrics(self, first: date, last: date) -> list[MetricsRow]:
        return [MetricsRow(**dict(r)) for r in await self._pool.fetch(DAILY_METRICS, first, last)]

    # The four goal reads below read the mirror (`raqib.*`), the owner's only: a tenant that is
    # not the owner is refused before any statement (the database refuses it as well).

    async def cycles(self) -> list[CycleRow]:
        require_owner_pool(self._pool)
        return [CycleRow(**dict(r)) for r in await self._pool.fetch(CYCLES)]

    async def milestones(self) -> list[MilestoneRow]:
        require_owner_pool(self._pool)
        rows = await self._pool.fetch(MILESTONES)
        return [
            MilestoneRow(
                page_id=r["page_id"],
                title=r["title"],
                outcome_code=r["outcome_code"],
                cycle_no=r["cycle_no"],
                due_date=r["due_date"],
                done=r["done"],
                card_page_ids=_codes(r["card_page_ids"]),
                notion_edited_at=r["notion_edited_at"],
            )
            for r in rows
        ]

    async def goals(self) -> list[GoalRow]:
        require_owner_pool(self._pool)
        return [GoalRow(**dict(r)) for r in await self._pool.fetch(GOALS)]

    async def cards(self) -> list[CardRow]:
        require_owner_pool(self._pool)
        rows = await self._pool.fetch(CARDS)
        return [
            CardRow(
                page_id=r["page_id"],
                title=r["title"],
                status=r["status"],
                outcome_codes=_codes(r["outcome_codes"]),
                notion_edited_at=r["notion_edited_at"],
            )
            for r in rows
        ]
