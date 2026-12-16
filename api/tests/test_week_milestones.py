"""V2-P9 review: the weekly milestones of «إنجازاتي» come from one forward pass over the closed
weeks, not from a streak read per week since the start (98k steps for a habit begun in 2000).

The pass is held to the per-week reference it replaced on random histories, and its work, counted
by `walk_steps`, does not grow with the weeks since the start."""

import random
from datetime import date, timedelta
from decimal import Decimal

from walks_reference import walk_steps

from yawmi.domain.habits import HabitLog, HabitSpec, _Day
from yawmi.domain.history import aggregate_once, streak_on
from yawmi.domain.periods import WeekStart, period_bounds
from yawmi.habits.achievements import WEEK_STEPS, _week_milestones
from yawmi.habits.kept_store import Earned
from yawmi.habits.progress import spec_of
from yawmi.habits.store import StoredHabit

TODAY = date(2026, 11, 10)


def weekly(start: date, *, target: int = 1) -> HabitSpec:
    stored = StoredHabit(
        code="swim",
        title_ar="سباحة",
        goal_ref=None,
        outcome=None,
        ac_ref=None,
        kind="boolean" if target == 1 else "count",
        unit=None,
        target_per_period=Decimal(target),
        period="week",
        schedule_kind="every_day",
        weekday_mask=None,
        every_n=None,
        anchor_day=None,
        anchor="free",
        start_day=start,
        end_day=None,
        system=False,
        created_by="user",
        active=True,
    )
    return spec_of(stored)


def per_week(spec: HabitSpec, logged: dict[date, _Day], today: date, ws: WeekStart) -> list[Earned]:
    """The walk this replaced: the streak read at the start of each week after the first."""
    start, _ = period_bounds(today, "week", ws)
    week, _ = period_bounds(spec.start_day, "week", ws)
    found: dict[str, date] = {}
    while week < start and len(found) < len(WEEK_STEPS):
        following = week + timedelta(weeks=1)
        closed = {day: agg for day, agg in logged.items() if day < following}
        run = streak_on(spec, closed, following, ws)
        for kind, n in WEEK_STEPS:
            if run >= n and kind not in found:
                found[kind] = following - timedelta(days=1)
        week = following
    return [Earned("swim", kind, day) for kind, day in found.items()]  # type: ignore[arg-type]


def test_the_pass_finds_what_the_per_week_walk_found() -> None:
    rng = random.Random(2031)
    for case in range(300):
        start = TODAY - timedelta(days=rng.randrange(7, 420))
        spec = weekly(start, target=rng.choice([1, 2]))  # an abstain habit is daily
        span = (TODAY - start).days
        density = rng.random()
        logs = []
        for offset in range(span + 1):
            if rng.random() < density:
                status = rng.choice(["done", "done", "done", "skip", "missed", "vacation"])
                value = 1.0 if status == "done" else None
                logs.append(HabitLog(start + timedelta(days=offset), value, status))
        logged = aggregate_once(spec, logs, TODAY)
        ws: WeekStart = rng.choice(["sun", "mon", "sat"])
        got = sorted(_week_milestones("swim", spec, logged, TODAY, ws), key=lambda e: e.kind)
        want = sorted(per_week(spec, logged, TODAY, ws), key=lambda e: e.kind)
        assert got == want, (case, spec, ws)


def _steps(start: date) -> int:
    spec = weekly(start)
    logs = [HabitLog(TODAY - timedelta(days=i), 1.0, "done") for i in range(1, 60, 3)]
    logged = aggregate_once(spec, logs, TODAY)
    with walk_steps() as steps:
        _week_milestones("swim", spec, logged, TODAY, "sun")
    return steps.count


def test_the_work_does_not_grow_with_the_weeks_since_start() -> None:
    long = _steps(date(2000, 1, 1))
    short = _steps(TODAY - timedelta(days=400))
    assert long - short <= 40, (long, short)
    assert long <= 400, long
