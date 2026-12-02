"""Every goal read the app makes, whatever the store: `GoalsSource`.

`GoalsSource` is the reads of `GoalsReader` (`GET /v1/goals`, the pace, the push notices), the
goal reads of `TodayReader` under a `today_` prefix (the shorter rows of `/v1/today`,
`/v1/overview` and the AI grounding; the names of `GoalsReader` are taken by the fuller rows), the
reads of `GoalLookup` (goal-to-habit), and `resolve_ref`, which turns any reference a client may
hold into the id the source shows. `yawmi.goals.local_store.LocalGoalsSource` reads the user's own
tables; the in-memory readers of the tests (`yawmi.goals.memory`) read lists.

`SourceTodayReader` lays a source over a `TodayReader` whose habits, logs and health days stay in
`yawmi`.
"""

from datetime import date
from decimal import Decimal
from typing import Protocol

from yawmi.goals.rows import (
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.habits.store import CardRef, KpiRef, MilestoneRef
from yawmi.today.reader import (
    CardRow,
    CycleRow,
    DayReads,
    GoalRow,
    HabitRow,
    LogRow,
    MetricsRow,
    MilestoneRow,
)


class TodayGoalReads(Protocol):
    """The goal reads of `TodayReader`, all `SourceTodayReader` needs."""

    async def today_cycles(self) -> list[CycleRow]: ...
    async def today_milestones(self) -> list[MilestoneRow]: ...
    async def today_goals(self) -> list[GoalRow]: ...
    async def today_cards(self) -> list[CardRow]: ...


class GoalsSource(TodayGoalReads, Protocol):
    # --- the reads of `GoalsReader` ---------------------------------------------------------
    async def outcomes(self) -> list[OutcomeRow]: ...
    async def cycles(self) -> list[CycleFullRow]: ...
    async def milestones(self) -> list[MilestoneFullRow]: ...
    async def cards(self) -> list[CardFullRow]: ...
    async def card_fields(self) -> list[CardFieldsRow]: ...
    async def kpis(self) -> list[KpiRow]: ...
    async def latest_readings(self) -> dict[str, ReadingRow]: ...
    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]: ...

    # --- the goal reads of `TodayReader`: from `TodayGoalReads` -------------------------------

    # --- the reads of `GoalLookup` ----------------------------------------------------------
    async def milestone(self, page_id: str) -> MilestoneRef | None: ...
    async def card(self, page_id: str) -> CardRef | None: ...
    async def outcome_deadline(self, code: str) -> date | None: ...
    async def kpi(self, code: str) -> KpiRef | None: ...
    async def latest_reading(
        self, code: str, today: date, since: date | None = None
    ) -> Decimal | None: ...

    async def resolve_ref(self, ref: str) -> str | None:
        """The id (or outcome code) the source shows for `ref`, or `None` if unknown."""
        ...


class SourceTodayReader:
    """A `TodayReader` whose goal reads come from a `GoalsSource`; the habits, their logs and the
    health days stay those of `base` (they live in `yawmi` whatever the goals source)."""

    def __init__(self, base: DayReads, source: TodayGoalReads) -> None:
        self._base = base
        self._source = source

    async def active_habits(self, day: date) -> list[HabitRow]:
        return await self._base.active_habits(day)

    async def habit_logs(self, first: date, last: date) -> list[LogRow]:
        return await self._base.habit_logs(first, last)

    async def habit_logs_range(
        self, first: date, last: date, code: str | None = None
    ) -> list[LogRow]:
        return await self._base.habit_logs_range(first, last, code)

    async def linked_habits(self) -> list[HabitRow]:
        return await self._base.linked_habits()

    async def habit_logs_of(self, codes: list[str], first: date, last: date) -> list[LogRow]:
        return await self._base.habit_logs_of(codes, first, last)

    async def daily_metrics(self, first: date, last: date) -> list[MetricsRow]:
        return await self._base.daily_metrics(first, last)

    async def cycles(self) -> list[CycleRow]:
        return await self._source.today_cycles()

    async def milestones(self) -> list[MilestoneRow]:
        return await self._source.today_milestones()

    async def goals(self) -> list[GoalRow]:
        return await self._source.today_goals()

    async def cards(self) -> list[CardRow]:
        return await self._source.today_cards()
