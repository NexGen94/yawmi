"""Test helper of the bounded-walks task (SEC-3): not collected.

* Frozen copies, taken mechanically from c978bd6, of every server function this task rewrites
  (`total_done_of`, `last_periods`, `progress`, `_card_habit`, `build_outcomes`, `build_cards`,
  `_completions`, `build_goals`). They call the reference domain functions of
  `yawmi.domain.habits`, so they are the oracles of the byte-identity tests. What this task
  changed is frozen whole: the day walk and the totals, the loops of the builders, `_completions`
  and the per-card milestone scan.
* Three pieces of the server are shared with the copies and are NOT guarded by the equivalence
  suite: `_outcome_out` and `_card_out` (the construction of one outcome and one card) and
  `_compose` (the read model put together from the pieces), with the row converters
  `_goal_rows`, `_card_rows` and `_milestone_rows`. SEC-3 did not change their bodies, so the
  route comparisons (`test_walks_routes`, `test_bounded_walks`) can no longer see a drift in them;
  the ordinary tests of the read models guard them. No helper that holds a change of this task
  may be shared the same way.
* `canon`: the normal form whose equality is byte identity (floats by `float.hex`).
* `cases`: the seeded generator of `(spec, logs, today, week_start)`.
* `walk_steps`: a process-global count of calendar-day work.
* `use_reference`: a fixture that swaps every consumer back to the reference behaviour.
"""

import importlib
import sys
import threading
from collections import defaultdict
from collections.abc import AsyncIterator, Iterable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import fields, is_dataclass
from datetime import date, timedelta
from typing import Any, NamedTuple

import pytest
from pydantic import BaseModel

from yawmi.domain import periods
from yawmi.domain.habits import (
    HabitLog,
    HabitSpec,
    adherence,
    challenge_progress,
    period_progress,
    streak,
    strength,
)
from yawmi.domain.periods import WeekStart, is_scheduled, period_bounds
from yawmi.goals.assemble import _card_rows, _compose, _goal_rows, _milestone_rows
from yawmi.goals.models import GoalsOut
from yawmi.habits.models import domain_logs
from yawmi.habits.progress import (
    LAST_PERIODS,
    ChallengeOut,
    PeriodProgressOut,
    ProgressOut,
    spec_of,
)
from yawmi.habits.store import StoredHabit
from yawmi.today.assemble import (
    CardHabit,
    CardOut,
    OutcomeOut,
    OverviewOut,
    _card_out,
    _outcome_out,
    habit_spec,
    is_outcome_code,
    logs_by_habit,
    outcome_order,
)
from yawmi.today.reader import CardRow, GoalRow, HabitRow, LogRow, MilestoneRow

# ------------------------------------------------------------------ frozen copies (c978bd6)


# from api/yawmi/habits/progress.py at c978bd6, frozen whole
def old_total_done_of(spec: HabitSpec, logs: Sequence[HabitLog], today: date) -> float:
    """The habit's running total in `[start_day, min(today, end_day)]`.

    A build habit: the sum of `done` values (the count of `done` days for a boolean). An abstain
    habit: a `done` log is a slip, so the total is the scheduled days that are clean, with no slip,
    no skip and no vacation (design 9.6): a slip lowers it, it never raises it.
    """
    last = today if spec.end_day is None else min(today, spec.end_day)
    if spec.polarity == "abstain":
        # a `missed` row (the server's) changes nothing: the day is clean unless a slip, a skip or
        # a vacation was logged, as in `_abstain_days` (R-handover m-11)
        logged = {
            lg.day
            for lg in logs
            if spec.start_day <= lg.day <= last and lg.status in ("done", "skip", "vacation")
        }
        clean = 0
        day = spec.start_day
        while day <= last:
            if day not in logged and is_scheduled(day, spec):
                clean += 1
            day += timedelta(days=1)
        return float(clean)
    in_window = [lg for lg in logs if lg.status == "done" and spec.start_day <= lg.day <= last]
    if spec.kind == "boolean":
        return float(len({lg.day for lg in in_window}))
    return float(sum(lg.value or 0.0 for lg in in_window))


# from api/yawmi/habits/progress.py at c978bd6
def old_last_periods(
    spec: HabitSpec,
    logs: Sequence[HabitLog],
    today: date,
    week_start: WeekStart,
    count: int = LAST_PERIODS,
) -> list[float]:
    """`last_periods` of the server, each period judged by the reference `period_progress`."""
    reference = today if spec.end_day is None else min(today, spec.end_day)
    start, end = period_bounds(reference, spec.period, week_start)
    at = reference
    out: list[float] = []
    while len(out) < count and end >= spec.start_day:
        out.append(period_progress(spec, logs, at, week_start).completion)
        start, end = period_bounds(start - timedelta(days=1), spec.period, week_start)
        at = end
    return out[::-1]


# from api/yawmi/habits/progress.py at c978bd6
def old_progress(
    habit: StoredHabit, logs: Sequence[HabitLog], today: date, week_start: WeekStart
) -> ProgressOut:
    spec = spec_of(habit)
    current = period_progress(spec, logs, today, week_start)
    challenge = challenge_progress(spec, logs, today, week_start)
    return ProgressOut(
        period_progress=PeriodProgressOut.of(current, spec),
        strength=strength(spec, logs, today, week_start),
        streak=streak(spec, logs, today, week_start),
        challenge=None
        if challenge is None
        else ChallengeOut(
            achieved=challenge.achieved,
            total=challenge.total,
            completion=challenge.completion,
            remaining_days=challenge.remaining_days,
        ),
        adherence=adherence(spec, logs, today, week_start),
        total_done=old_total_done_of(spec, logs, today),
        last_8_periods=old_last_periods(spec, logs, today, week_start),
    )


# from api/yawmi/today/assemble.py at c978bd6
def old_card_habit(
    row: HabitRow, logs: list[HabitLog], today: date, week_start: WeekStart
) -> CardHabit:
    spec = habit_spec(row)
    return CardHabit(
        code=row.code,
        title_ar=row.title_ar,
        adherence=adherence(spec, logs, today, week_start),
        total_done=old_total_done_of(spec, logs, today),
    )


# from api/yawmi/today/assemble.py at c978bd6: the loops are frozen, `_outcome_out` is shared
def old_build_outcomes(
    goals: Iterable[GoalRow],
    milestones: Sequence[MilestoneRow],
    today: date,
    habits: Iterable[HabitRow] = (),
    logs: Iterable[LogRow] = (),
    week_start: WeekStart = "sun",
    *,
    include_archived: bool = False,
) -> list[OutcomeOut]:
    """The outcomes, each with its milestones' completion, next open one, and habits.

    Completion counts milestones as done ÷ all; the habits never change it.
    """
    by_habit = logs_by_habit(logs)
    ref_day = today
    by_outcome: dict[str, list[CardHabit]] = defaultdict(list)
    for row in sorted(habits, key=lambda h: h.code):
        if row.outcome is not None:
            by_outcome[row.outcome].append(
                old_card_habit(row, by_habit.get(row.code, []), ref_day, week_start)
            )

    outcomes: list[OutcomeOut] = []
    for goal in sorted(goals, key=lambda g: outcome_order(g.code)):
        if not is_outcome_code(goal.code):
            continue
        if not include_archived and goal.status == "archived":
            continue
        outcomes.append(_outcome_out(goal, milestones, by_outcome.get(goal.code, [])))
    return outcomes


# from api/yawmi/today/assemble.py at c978bd6: the loops are frozen, `_card_out` is shared
def old_build_cards(
    cards: Iterable[CardRow],
    habits: Iterable[HabitRow],
    logs: Iterable[LogRow],
    today: date,
    week_start: WeekStart,
    milestones: Iterable[MilestoneRow] = (),
) -> list[CardOut]:
    """Cards with the habits linked to them (`goal_ref` = card page_id or a milestone of the card).

    `habits` are the linked habits to consider (the route passes the active ones) and `logs`
    their logs up to `today`. The average leaves out habits without a finished period yet.
    """
    by_habit = logs_by_habit(logs)
    milestone_cards: dict[str, tuple[str, ...]] = {
        m.page_id: m.card_page_ids for m in milestones if m.card_page_ids
    }
    linked: dict[str, list[CardHabit]] = defaultdict(list)
    for row in sorted(habits, key=lambda h: h.code):
        if row.goal_ref is None:
            continue
        ch = old_card_habit(row, by_habit.get(row.code, []), today, week_start)
        targets = {row.goal_ref, *milestone_cards.get(row.goal_ref, ())}
        for target in targets:
            linked[target].append(ch)
    return [
        _card_out(c, linked.get(c.page_id, []))
        for c in sorted(cards, key=lambda c: (c.title, c.page_id))
    ]


# from api/yawmi/goals/assemble.py at c978bd6
def old_completions(
    habits: Iterable[HabitRow], logs: Iterable[LogRow], today: date, week_start: WeekStart
) -> dict[str, float]:
    """The current-period completion of each habit whose window holds `today`, by code."""
    by_habit: dict[str, list[LogRow]] = defaultdict(list)
    for log in logs:
        by_habit[log.habit_code].append(log)
    out: dict[str, float] = {}
    for row in habits:
        spec: HabitSpec = habit_spec(row)
        if spec.start_day > today or (spec.end_day is not None and spec.end_day < today):
            continue
        history: list[HabitLog] = domain_logs(by_habit.get(row.code, []))
        out[row.code] = period_progress(spec, history, today, week_start).completion
    return out


# from api/yawmi/goals/assemble.py at c978bd6: the habits, logs and milestone scans are frozen,
# `_compose` is shared
def old_build_goals(
    *, habits: Any, logs: Any, today: date, week_start: WeekStart, **rest: Any
) -> GoalsOut:
    """`build_goals` at c978bd6 (the server's keywords, passed on to `_compose`, which refuses the
    wrong ones). What the habits and logs give is computed the old way (the frozen builders, every
    habit judged on all its logs, a scan of the milestones for each card); the read model is then
    put together by the server's own `_compose`, which this oracle shares and does not guard."""
    milestones, cards = rest["milestones"], rest["cards"]
    old_milestones = _milestone_rows(milestones)
    base_outcomes = old_build_outcomes(
        _goal_rows(rest["outcomes"]),
        old_milestones,
        today,
        habits,
        logs,
        week_start,
        include_archived=True,
    )
    base_cards = old_build_cards(_card_rows(cards), habits, logs, today, week_start, old_milestones)
    completions = old_completions(habits, logs, today, week_start)
    by_card = {c.page_id: [m for m in milestones if c.page_id in m.card_page_ids] for c in cards}
    return _compose(base_outcomes, base_cards, completions, by_card, today=today, **rest)


def old_build_overview(
    *,
    goals: Any,
    milestones: Any,
    cards: Any,
    linked: Any,
    logs: Any,
    today: date,
    week_start: WeekStart,
) -> OverviewOut:
    """What `get_overview` built at c978bd6: the frozen builders, each evaluating every row."""
    return OverviewOut(
        outcomes=old_build_outcomes(
            goals=goals,
            milestones=milestones,
            today=today,
            habits=linked,
            logs=logs,
            week_start=week_start,
        ),
        cards=old_build_cards(cards, linked, logs, today, week_start, milestones),
    )


# ------------------------------------------------------------------------- canonical form


def canon(x: Any) -> Any:
    """A normal form of a result: equal forms mean equal bytes (floats by `float.hex`, which
    also tells `-0.0` from `0.0`; a `bool` is kept apart from an `int`)."""
    if is_dataclass(x) and not isinstance(x, type):
        return {
            "__t": type(x).__name__,
            **{f.name: canon(getattr(x, f.name)) for f in fields(x)},
        }
    if isinstance(x, BaseModel):
        return {"__t": type(x).__name__, **{k: canon(v) for k, v in x}}
    if isinstance(x, bool):
        return ("bool", x)
    if isinstance(x, float):
        return ("float", float.hex(x))
    if isinstance(x, int):
        return ("int", x)
    if isinstance(x, list | tuple):
        return [canon(i) for i in x]
    if isinstance(x, dict):
        return {k: canon(v) for k, v in x.items()}
    return x


def outcome_of(fn: Any, *args: Any) -> Any:
    """`canon(fn(*args))`, or the exception's type and message when it raises."""
    try:
        return ("ok", canon(fn(*args)))
    except Exception as exc:  # noqa: BLE001
        return ("raised", type(exc).__name__, str(exc))


# --------------------------------------------------------------------------- the generator

REAL_TODAY = date(2026, 12, 3)
FIRST_DAY = date(2000, 1, 1)
TARGETS = (1e-12, 5e-10, 1e-9, 2e-9, 0.1, 0.5, 1, 2.5, 3, 7, 30, 100000)
VALUES = (None, 0, -1, 0.1, 0.7, 1, 2.5, 1e6)
WEEK_STARTS: tuple[WeekStart, ...] = ("sat", "sun", "mon")


class Case(NamedTuple):
    spec: HabitSpec
    logs: list[HabitLog]
    today: date
    week_start: str
    label: str


def _day_between(rng: Any, first: date, last: date) -> date:
    return first + timedelta(days=rng.randint(0, max(0, (last - first).days)))


def _spec(rng: Any, long: bool) -> HabitSpec:
    abstain = rng.random() < 0.25
    if abstain:
        kind, period, target = "boolean", "day", 1.0
    else:
        kind = rng.choice(("boolean", "count", "duration"))
        period = rng.choice(("day", "week", "month"))
        if kind == "boolean":
            target = float(1 if period == "day" else rng.randint(1, 7 if period == "week" else 28))
        else:
            target = float(rng.choice(TARGETS))
    start = FIRST_DAY
    if not long:
        mode = rng.random()
        if mode < 0.25:
            start = FIRST_DAY
        elif mode < 0.65:
            start = _day_between(rng, FIRST_DAY, REAL_TODAY)
        else:
            start = REAL_TODAY - timedelta(days=rng.randint(0, 40))
    kinds = ["every_day", "weekdays", "every_n_days"] if period == "day" else ["every_day"]
    schedule = rng.choice(kinds)
    mask = rng.randint(1, 127) if schedule == "weekdays" else None
    every_n = rng.choice([*range(2, 31), 365]) if schedule == "every_n_days" else None
    anchor = start + timedelta(days=rng.randint(-400, 400)) if schedule == "every_n_days" else None
    end_pick = rng.choice(("none", "before", "today", "after", "far", "start"))
    end: date | None = None
    if end_pick == "before":
        end = max(start, REAL_TODAY - timedelta(days=rng.randint(1, 900)))
    elif end_pick == "today":
        end = max(start, REAL_TODAY)
    elif end_pick == "after":
        end = max(start, REAL_TODAY + timedelta(days=rng.randint(1, 400)))
    elif end_pick == "far":
        end = date(2099, 12, 31)
    elif end_pick == "start":
        end = start
    return HabitSpec(
        kind=kind,
        unit=None,
        target_per_period=target,
        period=period,
        schedule_kind=schedule,
        weekday_mask=mask,
        every_n=every_n,
        anchor_day=anchor,
        start_day=start,
        end_day=end,
        polarity="abstain" if abstain else "build",
    )


def _today(rng: Any, spec: HabitSpec) -> date:
    pick = rng.choice(("before", "equal", "uniform", "uniform", "end", "after_end", "far"))
    if pick == "before":
        return spec.start_day - timedelta(days=rng.randint(1, 5))
    if pick == "equal":
        return spec.start_day
    if pick == "end" and spec.end_day is not None:
        return spec.end_day
    if pick == "after_end" and spec.end_day is not None:
        return spec.end_day + timedelta(days=1)
    if pick == "far":
        return max(spec.start_day, REAL_TODAY) + timedelta(days=rng.randint(100, 3000))
    return _day_between(rng, spec.start_day, max(spec.start_day, REAL_TODAY + timedelta(days=60)))


def _logs(rng: Any, spec: HabitSpec, today: date) -> list[HabitLog]:
    first = spec.start_day - timedelta(days=10)
    last = max(first, today + timedelta(days=10))
    mode = rng.choice(("none", "sparse", "sparse", "dense"))
    days: list[date] = []
    if mode == "sparse":
        days = [_day_between(rng, first, last) for _ in range(rng.randint(0, 400))]
    elif mode == "dense":
        run = rng.randint(1, 730)
        begin = _day_between(rng, first, max(first, last - timedelta(days=run)))
        days = [begin + timedelta(days=i) for i in range(run)]
    out: list[HabitLog] = []
    for day in days:
        for _ in range(2 if rng.random() < 0.15 else 1):
            status = rng.choices(("done", "skip", "vacation", "missed"), (55, 15, 10, 20))[0]
            value = rng.choice(VALUES)
            out.append(HabitLog(day, None if value is None else float(value), status))  # type: ignore[arg-type]
    rng.shuffle(out)
    return out


def cases(rng: Any, n: int, *, long: bool, seed: int = 0) -> Iterator[Case]:
    """`n` draws of `(spec, logs, today, week_start)`; one draw in ten is run with all three
    week starts. The label (seed and index) replays a failure."""
    for i in range(n):
        spec = _spec(rng, long)
        today = _today(rng, spec)
        logs = _logs(rng, spec, today)
        label = f"seed={seed} index={i}"
        rare = rng.random()
        if rare < 1 / 200:
            logs.append(HabitLog(spec.start_day, 1.0, "bogus"))  # type: ignore[arg-type]
        week_starts: tuple[str, ...]
        if rng.random() < 1 / 200:
            week_starts = ("xyz",)
            if rng.random() < 0.5:
                logs.append(HabitLog(spec.start_day, 1.0, "bogus"))  # type: ignore[arg-type]
        else:
            week_starts = WEEK_STARTS if rng.random() < 0.1 else (rng.choice(WEEK_STARTS),)
        for ws in week_starts:
            yield Case(spec, logs, today, ws, f"{label} ws={ws}")


# ------------------------------------------------------------------------------ walk_steps

_LOCK = threading.Lock()
_COUNT = 0
_ORIG_IS_SCHEDULED = periods.is_scheduled
_ORIG_ITER_DAYS = periods.iter_days


def _bump(n: int = 1) -> None:
    global _COUNT
    with _LOCK:
        _COUNT += n


def _counted_is_scheduled(day: date, spec: HabitSpec) -> bool:
    _bump()
    return _ORIG_IS_SCHEDULED(day, spec)


def _counted_iter_days(start: date, end: date) -> Iterator[date]:
    for day in _ORIG_ITER_DAYS(start, end):
        _bump()
        yield day


class Steps:
    """The steps counted since `walk_steps()` was entered (frozen when it exits)."""

    def __init__(self) -> None:
        with _LOCK:
            self._start = _COUNT
        self._end: int | None = None

    @property
    def count(self) -> int:
        if self._end is not None:
            return self._end - self._start
        with _LOCK:
            return _COUNT - self._start


@contextmanager
def walk_steps() -> Iterator[Steps]:
    """Count the calls to `is_scheduled` plus the days `iter_days` yields, in every `yawmi`
    module that binds either name, from every thread (one process-global counter: the assembly
    runs in `yawmi-assembly` threads, which do not copy context variables)."""
    patched: list[tuple[Any, str, Any]] = []
    for name, module in list(sys.modules.items()):
        if module is None or not name.startswith("yawmi"):
            continue
        for attr, orig, wrapper in (
            ("is_scheduled", _ORIG_IS_SCHEDULED, _counted_is_scheduled),
            ("iter_days", _ORIG_ITER_DAYS, _counted_iter_days),
        ):
            if getattr(module, attr, None) is orig:
                patched.append((module, attr, orig))
                setattr(module, attr, wrapper)
    steps = Steps()
    try:
        yield steps
    finally:
        for module, attr, orig in patched:
            setattr(module, attr, orig)
        with _LOCK:
            steps._end = _COUNT


# ------------------------------------------------------------------------- use_reference

HISTORY_NAMES = ("adherence", "challenge_progress", "period_progress", "streak", "strength")

# every module that binds a name `use_reference` swaps (`test_walks_equivalence.py` Z1 checks it)
CONSUMERS: dict[str, tuple[str, ...]] = {
    "yawmi.routes.habits": ("progress",),
    "yawmi.today.assemble": (
        "adherence",
        "period_progress",
        "total_done_of",
        "build_outcomes",
        "build_cards",
        "build_overview",
    ),
    "yawmi.habits.progress": ("total_done_of", "last_periods", "progress"),
    "yawmi.goals.assemble": ("period_progress", "build_outcomes", "build_cards", "build_goals"),
    "yawmi.goals.service": ("build_goals", "run_assembly"),
    "yawmi.routes.today": ("build_overview", "run_assembly"),
    "yawmi.push.scheduler": ("period_progress",),
    "yawmi.habits.state": ("period_progress",),
    "yawmi.ai.grounding": ("period_progress",),
    # V2-P9: the kept streak reads `aggregate_once` and the period streak; nothing to swap
    "yawmi.domain.kept": (),
    "yawmi.domain.kept_history": (),
    "yawmi.habits.achievements": (),
}


async def _inline_assembly(fn: Any, /, *args: Any, **kwargs: Any) -> Any:
    """R5 swapped back: the assembly runs on the loop, as on c978bd6."""
    return fn(*args, **kwargs)


def _replacement(name: str) -> Any:
    reference = {
        "adherence": adherence,
        "challenge_progress": challenge_progress,
        "period_progress": period_progress,
        "streak": streak,
        "strength": strength,
    }
    if name in reference:
        return reference[name]
    return {
        "total_done_of": old_total_done_of,
        "last_periods": old_last_periods,
        "progress": old_progress,
        "build_outcomes": old_build_outcomes,
        "build_cards": old_build_cards,
        "build_goals": old_build_goals,
        "build_overview": old_build_overview,
        "run_assembly": _inline_assembly,
    }.get(name)


_PROVEN_MODULES: set[str] = set()


async def _prove_swap() -> None:
    """Under the swap, a long abstain habit costs about 9,800 steps on `/v1/today` and on
    `/v1/overview`: a missed binding would make the reference side run the new code."""
    from api_harness import auth_header, build_app, http_client
    from goals_harness import PREFIX, MemoryGoals

    backend = MemoryGoals()
    await backend.outcome("G-00000001")
    page = await backend.card("swap", outcomes=("G-00000001",))
    await backend.habit(
        "swap",
        polarity="abstain",
        start=FIRST_DAY,
        goal_ref=page,
        outcome="G-00000001",
    )
    assert page.startswith(PREFIX)
    app = build_app(backend.install)
    from uuid import UUID

    headers = auth_header(UUID("00000000-0000-7000-8000-000000000413"), "web")
    async with http_client(app) as client:
        for path in ("/v1/today", "/v1/overview"):
            with walk_steps() as steps:
                response = await client.get(path, headers=headers)
            assert response.status_code == 200, response.text
            assert steps.count >= 9000, f"swap did not take effect on {path}: {steps.count}"


def apply_reference(monkeypatch: pytest.MonkeyPatch) -> None:
    """Rebind, in every consumer namespace, the history functions to the reference ones, the
    server-only functions to the frozen copies, and the R3, R4 and R5 changes back."""
    for module_name, names in CONSUMERS.items():
        module = importlib.import_module(module_name)
        for name in names:
            replacement = _replacement(name)
            if replacement is not None:
                monkeypatch.setattr(module, name, replacement, raising=name != "run_assembly")


async def prove_swap_once(module_id: str) -> None:
    """The proof of `_prove_swap`, once per test module, with the swap undone afterwards."""
    if module_id in _PROVEN_MODULES:
        return
    with pytest.MonkeyPatch.context() as patch:
        apply_reference(patch)
        await _prove_swap()
    _PROVEN_MODULES.add(module_id)


@pytest.fixture
async def use_reference(
    monkeypatch: pytest.MonkeyPatch, request: pytest.FixtureRequest
) -> AsyncIterator[None]:
    """`apply_reference`, and, once per test module, the proof that the swap took effect."""
    await prove_swap_once(request.module.__name__)
    apply_reference(monkeypatch)
    yield
