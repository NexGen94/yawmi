"""The rows of the goals and the `GoalsReader` contract: what `GET /v1/goals` reads.

The goals live in the user's own tables (`yawmi.outcomes`, `cards`, `milestones`, `cycles`,
`kpis`, `kpi_readings`); `yawmi.goals.local_store` reads them into these rows. The reader returns
plain rows and decides nothing: completion, overdue days and indicators are decided in
`yawmi.goals.assemble`. A user with no goals gets empty lists and `None`: an empty state, never an
error.
"""

from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Protocol


@dataclass(frozen=True)
class OutcomeRow:
    code: str
    title: str
    track: str
    target_date: date
    acceptance: str
    status: str
    description: str | None = None
    domain: str | None = None
    position: int = 0


@dataclass(frozen=True)
class CycleFullRow:
    cycle_no: int
    stage_no: int
    start_date: date
    end_date: date
    review_start: date
    review_end: date
    theme: str
    gate: str


@dataclass(frozen=True)
class MilestoneFullRow:
    page_id: str
    title: str
    outcome_code: str | None
    card_page_ids: tuple[str, ...]
    cycle_no: int | None
    due_date: date | None
    done: bool
    criterion: str | None
    evidence: str | None
    updated_at: datetime | None


@dataclass(frozen=True)
class CardFullRow:
    page_id: str
    title: str
    status: str | None
    outcome_codes: tuple[str, ...]
    updated_at: datetime | None


@dataclass(frozen=True)
class CardFieldsRow:
    page_id: str
    target_date: date | None
    next_step: str | None
    why: str | None = None


@dataclass(frozen=True)
class KpiRow:
    code: str
    name: str
    unit: str
    direction: str
    target: Decimal | None
    frequency: str
    goal_code: str | None


@dataclass(frozen=True)
class ReadingRow:
    kpi_code: str
    day: date
    value: Decimal


class GoalsReader(Protocol):
    async def outcomes(self) -> list[OutcomeRow]:
        """Every outcome, by position then code."""
        ...

    async def cycles(self) -> list[CycleFullRow]: ...

    async def milestones(self) -> list[MilestoneFullRow]: ...

    async def cards(self) -> list[CardFullRow]: ...

    async def card_fields(self) -> list[CardFieldsRow]:
        """The target date and next step of every card, through the read-only view."""
        ...

    async def kpis(self) -> list[KpiRow]: ...

    async def latest_readings(self) -> dict[str, ReadingRow]:
        """The newest reading of each KPI that has one, by KPI code."""
        ...

    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]:
        """The readings of one KPI with `first <= day <= last`, oldest first."""
        ...
