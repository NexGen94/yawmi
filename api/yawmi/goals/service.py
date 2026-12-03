"""The I/O around the pure goals functions: load the sources, build `GoalsOut` and `PaceOut`.

`GoalSources` bundles the readers the goals need: the goals, the habits and logs, the user's
tasks and the stored indicators. The route and the push notices both use `load_goals`, so the goal
indicator that a reminder quotes is the one the screen shows.
"""

import math
from dataclasses import dataclass
from datetime import date

from yawmi.domain.habits import is_yearly_total, kpi_prefill_kind
from yawmi.domain.periods import WeekStart
from yawmi.goals.assemble import build_goals
from yawmi.goals.child_weights_store import ChildWeightStore
from yawmi.goals.models import GoalsOut, PaceOut, PaceReading
from yawmi.goals.pace import milestone_pace, pace_line
from yawmi.goals.rows import CycleFullRow, GoalsReader, KpiRow
from yawmi.goals.tasks_store import GoalTaskStore
from yawmi.indicators.store import IndicatorStore
from yawmi.offload import run_assembly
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
    weights: ChildWeightStore | None = None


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
    goals = sources.goals
    weights = await sources.weights.weights_map() if sources.weights is not None else {}
    return await run_assembly(
        build_goals,
        outcomes=await goals.outcomes(),
        cycles=await goals.cycles(),
        milestones=await goals.milestones(),
        cards=await goals.cards(),
        card_fields=await goals.card_fields(),
        kpis=await goals.kpis(),
        latest=await goals.latest_readings(),
        habits=habits,
        logs=logs,
        task_counts=await sources.tasks.counts(),
        stored=stored,
        today=today,
        week_start=week_start,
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
) -> PaceOut | None:
    """The pace of outcome `ref`, or `None` if the user has no such outcome.

    The basis is a cumulative KPI of the outcome (`kpi_code` if it names one, else the first by
    code), whose expectation is the linear pace line, or, with none, the milestones: done over
    all, and the expectation is the count of milestones due on or before today (`milestone_pace`,
    design §9.4 as ruled in Task 25: the line over all of them marked every such outcome behind
    from the second day). With nothing to measure (no usable KPI and no milestone) the current
    value, the projection and `on_pace` are `None`: an empty plan is never reported as on pace.
    """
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
        mine = [m for m in await goals.milestones() if m.outcome_code == ref]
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
