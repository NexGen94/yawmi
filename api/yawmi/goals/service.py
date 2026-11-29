"""The I/O around the pure goals functions: load the sources, build `GoalsOut` and `PaceOut`.

`GoalSources` bundles the readers the goals need: the Notion mirror, the habits and logs, the
user's tasks, the stored indicators and the goal edits laid over the mirror. The route and the push notices both use
`load_goals`, so the goal indicator that a reminder quotes is the one the screen shows.

`goals` may be a `GoalsSource` (`yawmi.goals.source`): a `SwitchingGoalsSource` is resolved once
per call, so one response reads one store, and its `source_name` is returned as `goals_source`.
The goal edits are an overlay on the mirror only: with the local source they are not laid over
(the local rows hold their edits). A plain `GoalsReader` (the memory readers of the tests) is the
mirror.
"""

import math
from dataclasses import dataclass
from datetime import date

from yawmi.domain.habits import is_yearly_total, kpi_prefill_kind
from yawmi.domain.periods import WeekStart
from yawmi.goals.assemble import build_goals, overlay
from yawmi.goals.child_weights_store import ChildWeightStore
from yawmi.goals.edits_store import EditStore
from yawmi.goals.models import GoalsOut, PaceOut, PaceReading
from yawmi.goals.pace import milestone_pace, pace_line
from yawmi.goals.reader import CycleFullRow, GoalsReader, KpiRow, MilestoneFullRow
from yawmi.goals.tasks_store import GoalTaskStore
from yawmi.indicators.store import IndicatorStore
from yawmi.notion.changes import GoalEditOut
from yawmi.prefs.store import GoalsSourceName
from yawmi.today.reader import TodayReader


def plan_start(goals_cycles: list[CycleFullRow], today: date) -> date:
    """Where every pace line begins: the first day of the user's first cycle, else `today`.

    The start is the user's own data (W1, D-102): no plan begins on a date built into the code.
    A user with no cycle has no plan span yet, so a line begins today.
    """
    return min((c.start_date for c in goals_cycles), default=today)


@dataclass(frozen=True)
class GoalSources:
    goals: GoalsReader
    today: TodayReader
    tasks: GoalTaskStore
    indicators: IndicatorStore
    edits: EditStore | None = None
    weights: ChildWeightStore | None = None

    async def resolve_source_name(self) -> GoalsSourceName:
        """The store the goals are read from right now: `mirror` or `local`."""
        return source_name_of(await resolved(self.goals))


async def resolved(goals: GoalsReader) -> GoalsReader:
    """The concrete source behind a switching one (as the setting names it now), else `goals`."""
    resolve = getattr(goals, "resolve", None)
    return await resolve() if callable(resolve) else goals


def source_name_of(goals: GoalsReader) -> GoalsSourceName:
    """`local` for the local source; anything else (the mirror, a memory reader) is `mirror`."""
    return "local" if getattr(goals, "source_name", "mirror") == "local" else "mirror"


def overlay_edits(goals: GoalsReader, edits: EditStore | None) -> EditStore | None:
    """The edits to lay over `goals` (a resolved source): none over the local source."""
    return None if source_name_of(goals) == "local" else edits


async def current_edits(edits: EditStore | None) -> list[GoalEditOut]:
    """The edits every reader lays over the mirror (none without a store)."""
    return await edits.current() if edits is not None else []


async def shown_milestones(goals: GoalsReader, edits: EditStore | None) -> list[MilestoneFullRow]:
    """The milestones as `GET /v1/goals` shows them: the goal edits laid over the mirror's."""
    goals = await resolved(goals)
    rows, _ = overlay(await goals.milestones(), await current_edits(overlay_edits(goals, edits)))
    return rows


async def load_goals(sources: GoalSources, today: date, week_start: WeekStart) -> GoalsOut:
    habits = await sources.today.linked_habits()
    first = min((h.start_day for h in habits), default=today)
    logs = (
        await sources.today.habit_logs_of([h.code for h in habits], first, today) if habits else []
    )
    stored = {
        item.subject_ref: item
        for item in await sources.indicators.list()
        if item.subject_kind == "goal"
    }
    goals = await resolved(sources.goals)
    weights = await sources.weights.weights_map() if sources.weights is not None else {}
    return build_goals(
        outcomes=await goals.outcomes(),
        cycles=await goals.cycles(),
        milestones=await goals.milestones(),
        cards=await goals.cards(),
        card_fields=await goals.card_fields(),
        kpis=await goals.kpis(),
        latest=await goals.latest_readings(),
        synced_at=await goals.last_synced(),
        habits=habits,
        logs=logs,
        task_counts=await sources.tasks.counts(),
        stored=stored,
        today=today,
        week_start=week_start,
        edits=await current_edits(overlay_edits(goals, sources.edits)),
        goals_source=source_name_of(goals),
        weights=weights,
    )


def _paceable(kpi: KpiRow) -> bool:
    """A cumulative KPI (a total reached by a date) with one finite positive target (§9.4).

    Weekly counts, averages, levels and percentages are never a pace basis: their target is
    per period, not a total to reach at the due day.
    """
    if kpi.target is None or not math.isfinite(float(kpi.target)) or float(kpi.target) <= 0:
        return False
    return kpi_prefill_kind(
        kpi.code, kpi.direction, kpi.unit, float(kpi.target), kpi.frequency
    ) == ("cumulative")


def _line_span(kpi: KpiRow, start: date, due_day: date, today: date) -> tuple[date, date]:
    """The days the pace line runs between. A yearly total (`is_yearly_total`: a count of what is
    finished, whose target is for one year) runs over the current calendar year, from 1 January
    (or the plan start, if later) to 31 December; any other runs from the plan start to its due day."""
    if not is_yearly_total(kpi.unit, kpi.frequency):
        return start, due_day
    return max(start, date(today.year, 1, 1)), date(today.year, 12, 31)


async def load_pace(
    goals: GoalsReader,
    ref: str,
    kpi_code: str | None,
    today: date,
    edits: EditStore | None = None,
) -> PaceOut | None:
    """The pace of outcome `ref`, or `None` if the mirror has no such outcome.

    The basis is a cumulative KPI of the outcome (`kpi_code` if it names one, else the first by
    code), whose expectation is the linear pace line, or, with none, the milestones: done over
    all, and the expectation is the count of milestones due on or before today (`milestone_pace`,
    design §9.4 as ruled in Task 25: the line over all of them marked every such outcome behind
    from the second day). With nothing to measure (no usable KPI and no milestone) the current
    value, the projection and `on_pace` are `None`: an empty mirror is never reported as on pace.
    The milestones are the shown ones, with the goal edits laid over the mirror
    (`shown_milestones`).
    """
    goals = await resolved(goals)
    edits = overlay_edits(goals, edits)
    outcome = next((o for o in await goals.outcomes() if o.code == ref), None)
    if outcome is None:
        return None
    usable = sorted(
        (k for k in await goals.kpis() if k.goal_code == ref and _paceable(k)),
        key=lambda k: k.code,
    )
    chosen = next((k for k in usable if k.code == kpi_code), usable[0] if usable else None)
    start_day, due_day = plan_start(await goals.cycles(), today), outcome.target_date
    readings: list[PaceReading] = []
    unit: str | None = None
    current: float | None
    if chosen is not None and chosen.target is not None:
        start_day, due_day = _line_span(chosen, start_day, due_day, today)
        readings = [
            PaceReading(day=r.day, value=float(r.value))
            for r in await goals.readings(chosen.code, start_day, today)
        ]
        current = readings[-1].value if readings else None
        target, unit = float(chosen.target), chosen.unit
        expected, projected, on_pace = pace_line(start_day, 0.0, due_day, target, today, current)
    else:
        mine = [m for m in await shown_milestones(goals, edits) if m.outcome_code == ref]
        done = sum(1 for m in mine if m.done)
        current = float(done) if mine else None
        target = float(len(mine))
        due = sum(1 for m in mine if m.due_date is not None and m.due_date <= today)
        expected, projected, on_pace = milestone_pace(due, done if mine else None)
    return PaceOut(
        basis="kpi" if chosen is not None else "milestones",
        kpi_code=chosen.code if chosen is not None else None,
        unit=unit,
        start_day=start_day,
        start_value=0.0,
        due_day=due_day,
        target_value=target,
        today=today,
        current_value=current,
        expected_today=expected,
        projected_end=projected,
        on_pace=on_pace,
        days_left=(due_day - today).days,
        readings=readings,
    )
