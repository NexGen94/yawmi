"""Where the goals come from: the Notion mirror (`raqib.*`) or the local tables (`yawmi.*`).

`GoalsSource` is every goal read the app makes, whatever the store: the reads of `GoalsReader`
(`GET /v1/goals`, the pace, the push notices), the goal reads of `TodayReader` under a `today_`
prefix (the shorter rows of `/v1/today`, `/v1/overview` and the AI grounding; the names of
`GoalsReader` are taken by the fuller rows), the reads of `MirrorReader` (goal-to-habit), and
`resolve_ref`, which turns any reference a client may hold into the page id the source shows.
So a source can be passed wherever a `GoalsReader` or a `MirrorReader` is expected, and
`SourceTodayReader` lays it over a `TodayReader` whose habits, logs and health stay in `yawmi`.

* `MirrorGoalsSource` delegates to the mirror readers as they were, statement for statement.
* `yawmi.goals.local_store.LocalGoalsSource` reads the local tables of migration 0004.
* `SwitchingGoalsSource` asks the settings store for `goals_source` on every read (no cache)
  and sends the read to one or the other; `resolve()` gives the concrete source, so a request or
  a push tick can read the switch once and then stay on one source throughout.

The goal edits of `yawmi.goal_edits` are an overlay on the mirror: they never apply to the local
source (its edits are written in place, Task 3), which the readers enforce through
`source_name`.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Protocol

import asyncpg

from yawmi.db.tenant import require_owner_pool
from yawmi.goals.reader import (
    AsyncpgGoalsReader,
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.habits.store import AsyncpgMirrorReader, CardRef, KpiRef, MilestoneRef
from yawmi.prefs.store import GoalsSourceName, PrefsStore
from yawmi.today.reader import (
    AsyncpgTodayReader,
    CardRow,
    CycleRow,
    GoalRow,
    HabitRow,
    LogRow,
    MetricsRow,
    MilestoneRow,
    TodayReader,
)


class TodayGoalReads(Protocol):
    """The goal reads of `TodayReader`, all `SourceTodayReader` needs: a `GoalsSource` or a
    `SwitchingGoalsSource` (which has no fixed `source_name`) both have them."""

    async def today_cycles(self) -> list[CycleRow]: ...
    async def today_milestones(self) -> list[MilestoneRow]: ...
    async def today_goals(self) -> list[GoalRow]: ...
    async def today_cards(self) -> list[CardRow]: ...


class GoalsSource(TodayGoalReads, Protocol):
    @property
    def source_name(self) -> GoalsSourceName: ...

    # --- the reads of `GoalsReader` ---------------------------------------------------------
    async def outcomes(self) -> list[OutcomeRow]: ...
    async def cycles(self) -> list[CycleFullRow]: ...
    async def milestones(self) -> list[MilestoneFullRow]: ...
    async def cards(self) -> list[CardFullRow]: ...
    async def card_fields(self) -> list[CardFieldsRow]: ...
    async def kpis(self) -> list[KpiRow]: ...
    async def latest_readings(self) -> dict[str, ReadingRow]: ...
    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]: ...
    async def last_synced(self) -> datetime | None: ...

    # --- the goal reads of `TodayReader`: from `TodayGoalReads` -------------------------------

    # --- the reads of `MirrorReader` --------------------------------------------------------
    async def milestone(self, page_id: str) -> MilestoneRef | None: ...
    async def card(self, page_id: str) -> CardRef | None: ...
    async def outcome_deadline(self, code: str) -> date | None: ...
    async def kpi(self, code: str) -> KpiRef | None: ...
    async def latest_reading(
        self, code: str, today: date, since: date | None = None
    ) -> Decimal | None: ...

    async def resolve_ref(self, ref: str) -> str | None:
        """The page id (or outcome code) the source shows for `ref`, or `None` if unknown."""
        ...


# a reference the mirror knows is already its page id (or outcome code): it resolves to itself
MIRROR_RESOLVE_REF = """
SELECT $1::text
WHERE EXISTS (SELECT 1 FROM raqib.notion_milestones WHERE page_id = $1::text)
   OR EXISTS (SELECT 1 FROM raqib.notion_cards WHERE page_id = $1::text)
   OR EXISTS (SELECT 1 FROM raqib.goals WHERE code = $1::text)
"""

ALL_SQL = (MIRROR_RESOLVE_REF,)


class MirrorGoalsSource:
    """The Notion mirror through the readers that read it before the switch, unchanged."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        require_owner_pool(pool)  # the mirror is the owner's only
        self._pool = pool
        self._goals = AsyncpgGoalsReader(pool)
        self._today = AsyncpgTodayReader(pool)
        self._mirror = AsyncpgMirrorReader(pool)

    @property
    def source_name(self) -> GoalsSourceName:
        return "mirror"

    async def outcomes(self) -> list[OutcomeRow]:
        return await self._goals.outcomes()

    async def cycles(self) -> list[CycleFullRow]:
        return await self._goals.cycles()

    async def milestones(self) -> list[MilestoneFullRow]:
        return await self._goals.milestones()

    async def cards(self) -> list[CardFullRow]:
        return await self._goals.cards()

    async def card_fields(self) -> list[CardFieldsRow]:
        return await self._goals.card_fields()

    async def kpis(self) -> list[KpiRow]:
        return await self._goals.kpis()

    async def latest_readings(self) -> dict[str, ReadingRow]:
        return await self._goals.latest_readings()

    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]:
        return await self._goals.readings(kpi_code, first, last)

    async def last_synced(self) -> datetime | None:
        return await self._goals.last_synced()

    async def today_cycles(self) -> list[CycleRow]:
        return await self._today.cycles()

    async def today_milestones(self) -> list[MilestoneRow]:
        return await self._today.milestones()

    async def today_goals(self) -> list[GoalRow]:
        return await self._today.goals()

    async def today_cards(self) -> list[CardRow]:
        return await self._today.cards()

    async def milestone(self, page_id: str) -> MilestoneRef | None:
        return await self._mirror.milestone(page_id)

    async def card(self, page_id: str) -> CardRef | None:
        return await self._mirror.card(page_id)

    async def outcome_deadline(self, code: str) -> date | None:
        return await self._mirror.outcome_deadline(code)

    async def kpi(self, code: str) -> KpiRef | None:
        return await self._mirror.kpi(code)

    async def latest_reading(
        self, code: str, today: date, since: date | None = None
    ) -> Decimal | None:
        return await self._mirror.latest_reading(code, today, since)

    async def resolve_ref(self, ref: str) -> str | None:
        return await self._pool.fetchval(MIRROR_RESOLVE_REF, ref)


class SwitchingGoalsSource:
    """`mirror` or `local` by the `goals_source` setting, read again on every call.

    It is not a `GoalsSource`: it has no fixed `source_name` (`resolve()` gives the concrete
    source, whose name is fixed). It has every read of one, so it serves as a `GoalsReader`, a
    `MirrorReader` and the `TodayGoalReads` of a `SourceTodayReader`.
    """

    def __init__(self, prefs: PrefsStore, mirror: GoalsSource, local: GoalsSource) -> None:
        self._prefs = prefs
        self._mirror = mirror
        self._local = local

    async def resolve(self) -> GoalsSource:
        """The source the setting names right now."""
        return self._local if await self._prefs.get_goals_source() == "local" else self._mirror

    async def outcomes(self) -> list[OutcomeRow]:
        return await (await self.resolve()).outcomes()

    async def cycles(self) -> list[CycleFullRow]:
        return await (await self.resolve()).cycles()

    async def milestones(self) -> list[MilestoneFullRow]:
        return await (await self.resolve()).milestones()

    async def cards(self) -> list[CardFullRow]:
        return await (await self.resolve()).cards()

    async def card_fields(self) -> list[CardFieldsRow]:
        return await (await self.resolve()).card_fields()

    async def kpis(self) -> list[KpiRow]:
        return await (await self.resolve()).kpis()

    async def latest_readings(self) -> dict[str, ReadingRow]:
        return await (await self.resolve()).latest_readings()

    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]:
        return await (await self.resolve()).readings(kpi_code, first, last)

    async def last_synced(self) -> datetime | None:
        return await (await self.resolve()).last_synced()

    async def today_cycles(self) -> list[CycleRow]:
        return await (await self.resolve()).today_cycles()

    async def today_milestones(self) -> list[MilestoneRow]:
        return await (await self.resolve()).today_milestones()

    async def today_goals(self) -> list[GoalRow]:
        return await (await self.resolve()).today_goals()

    async def today_cards(self) -> list[CardRow]:
        return await (await self.resolve()).today_cards()

    async def milestone(self, page_id: str) -> MilestoneRef | None:
        return await (await self.resolve()).milestone(page_id)

    async def card(self, page_id: str) -> CardRef | None:
        return await (await self.resolve()).card(page_id)

    async def outcome_deadline(self, code: str) -> date | None:
        return await (await self.resolve()).outcome_deadline(code)

    async def kpi(self, code: str) -> KpiRef | None:
        return await (await self.resolve()).kpi(code)

    async def latest_reading(
        self, code: str, today: date, since: date | None = None
    ) -> Decimal | None:
        return await (await self.resolve()).latest_reading(code, today, since)

    async def resolve_ref(self, ref: str) -> str | None:
        return await (await self.resolve()).resolve_ref(ref)


class SourceTodayReader:
    """A `TodayReader` whose goal reads come from a `GoalsSource`; the habits, their logs and the
    health days stay those of `base` (they live in `yawmi` whatever the goals source)."""

    def __init__(self, base: TodayReader, source: TodayGoalReads) -> None:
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
