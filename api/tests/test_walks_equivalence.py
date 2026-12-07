"""SEC-3: `yawmi.domain.history` and the rewritten server functions are the reference, byte for
byte.

Equality is `canon` equality (floats by `float.hex`, so `-0.0` is not `0.0`), or the same
exception type and the same `str(exc)`. The reference is `yawmi.domain.habits` (what the vectors
are generated from) and, for the server functions this task rewrote, the frozen copies of
c978bd6 in `walks_reference.py` (whole for `yawmi.habits.progress`; for the builders only the
loops, the rest being shared with the server, see the header of that file). `YAWMI_EQUIV_CASES=<n>` sets the draws per function.
"""

import ast
import json
import os
import random
import sys
from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import gen_domain_vectors as gen
import pytest
from walks_reference import (
    CONSUMERS,
    FIRST_DAY,
    HISTORY_NAMES,
    REAL_TODAY,
    canon,
    cases,
    old_last_periods,
    old_progress,
    old_total_done_of,
    outcome_of,
)

from yawmi.domain import habits as ref
from yawmi.domain import history
from yawmi.domain.habits import HabitLog, HabitSpec
from yawmi.domain.periods import (
    _WEEK_START_WEEKDAY,  # noqa: F401
    is_scheduled,
)
from yawmi.habits import progress as server
from yawmi.habits.store import StoredHabit

CASES = int(os.environ.get("YAWMI_EQUIV_CASES", "500"))
LONG_CASES = 100
SEEDS = {
    "period_progress": 101,
    "strength": 102,
    "streak": 103,
    "challenge_progress": 104,
    "adherence": 105,
    "total_done_of": 106,
    "last_periods": 107,
    "progress": 108,
}
ROOT = Path(__file__).resolve().parents[1]


def stored_of(spec: HabitSpec) -> StoredHabit:
    return StoredHabit(
        code="x",
        title_ar="x",
        goal_ref=None,
        outcome=None,
        ac_ref=None,
        kind=spec.kind,
        unit=spec.unit,
        target_per_period=Decimal(repr(spec.target_per_period)),
        period=spec.period,
        schedule_kind=spec.schedule_kind,
        weekday_mask=spec.weekday_mask,
        every_n=spec.every_n,
        anchor_day=spec.anchor_day,
        anchor=None,
        start_day=spec.start_day,
        end_day=spec.end_day,
        system=False,
        created_by="user",
        active=True,
        polarity=spec.polarity,
    )


def pair(name: str) -> tuple[Callable[..., Any], Callable[..., Any]]:
    """(new, oracle) taking `(spec, logs, today, week_start)`."""
    if name in HISTORY_NAMES:
        return getattr(history, name), getattr(ref, name)
    if name == "total_done_of":
        return (
            lambda s, logs, t, w: server.total_done_of(s, logs, t),
            lambda s, logs, t, w: old_total_done_of(s, logs, t),
        )
    if name == "last_periods":
        return server.last_periods, old_last_periods
    return (
        lambda s, logs, t, w: server.progress(stored_of(s), logs, t, w),
        lambda s, logs, t, w: old_progress(stored_of(s), logs, t, w),
    )


def check(name: str, *, n: int, long: bool) -> None:
    new, oracle = pair(name)
    seed = SEEDS[name] + (1000 if long else 0)
    for case in cases(random.Random(seed), n, long=long, seed=seed):
        args = (case.spec, case.logs, case.today, case.week_start)
        assert outcome_of(new, *args) == outcome_of(oracle, *args), (name, case.label, case.spec)


@pytest.mark.parametrize("name", sorted(SEEDS))
def test_q1_random_cases_equal_the_reference(name: str) -> None:
    check(name, n=CASES, long=False)


@pytest.mark.parametrize("name", sorted(SEEDS))
def test_q2_long_histories_equal_the_reference(name: str) -> None:
    check(name, n=LONG_CASES, long=True)


# ----------------------------------------------------------------------- the fixed cases


def spec(**kw: Any) -> HabitSpec:
    values: dict[str, Any] = {
        "kind": "boolean",
        "unit": None,
        "target_per_period": 1.0,
        "period": "day",
        "schedule_kind": "every_day",
        "weekday_mask": None,
        "every_n": None,
        "anchor_day": None,
        "start_day": date(2026, 11, 24),
        "end_day": None,
        "polarity": "build",
    }
    values.update(kw)
    return HabitSpec(**values)


def log(day: str, status: str = "done", value: float | None = None) -> HabitLog:
    return HabitLog(date.fromisoformat(day), value, status)  # type: ignore[arg-type]


def same(name: str, s: HabitSpec, logs: list[HabitLog], today: str, ws: str = "sun") -> Any:
    args = (s, logs, date.fromisoformat(today), ws)
    new, oracle = getattr(history, name), getattr(ref, name)
    old = outcome_of(oracle, *args)
    assert outcome_of(new, *args) == old, (name, today)
    return old


def value(outcome: Any) -> Any:
    assert outcome[0] == "ok", outcome
    return outcome[1]


def test_fixed_1_abstain_streak_does_not_count_today_plus_one() -> None:
    s = spec(polarity="abstain")
    assert value(same("streak", s, [], "2026-12-03")) == ("int", 10)


def test_fixed_2_tiny_target_daily_challenge() -> None:
    s = spec(kind="count", target_per_period=1e-12, end_day=date(2026, 12, 31))
    got = value(same("challenge_progress", s, [], "2026-12-03"))
    assert (got["achieved"], got["total"]) == (("int", 0), ("int", 38))
    got = value(same("challenge_progress", s, [log("2026-11-25", "missed")], "2026-12-03"))
    assert got["achieved"] == ("int", 1)


def test_fixed_3_weekly_strength_window_sums() -> None:
    s = spec(kind="count", period="week", target_per_period=3.0)
    logs = [
        log("2026-11-25", value=0.1),
        log("2026-11-26", value=0.2),
        log("2026-11-27", value=0.3),
    ]
    same("strength", s, logs, "2026-12-03")
    same("strength", s, logs, "2026-12-01", "mon")


def test_fixed_4_weekdays_adherence_and_streak() -> None:
    s = spec(schedule_kind="weekdays", weekday_mask=1 << 1, start_day=date(2026, 11, 1))
    logs = [log("2026-11-02")]
    assert value(same("adherence", s, logs, "2026-11-20")) == ("float", float.hex(1 / 3))
    same("streak", s, logs, "2026-11-20")


def test_fixed_5_abstain_streaks() -> None:
    start = date(2026, 11, 1)
    monday = spec(
        polarity="abstain", schedule_kind="weekdays", weekday_mask=1 << 1, start_day=start
    )
    assert value(same("streak", monday, [log("2026-11-04")], "2026-11-20")) == ("int", 3)
    daily = spec(polarity="abstain", start_day=start)
    both = [log("2026-11-10"), log("2026-11-10", "skip")]
    assert value(same("streak", daily, both, "2026-11-20")) == ("int", 19)
    assert value(same("streak", daily, [], "2026-11-20")) == ("int", 20)
    assert value(same("streak", daily, [log("2026-11-20")], "2026-11-20")) == ("int", 0)


def test_fixed_6_streak_checks_the_start_before_the_statuses() -> None:
    bogus = [log("2026-11-25", "bogus")]
    build = same("streak", spec(), bogus, "2026-11-21")
    abstain = same("streak", spec(polarity="abstain"), bogus, "2026-11-22")
    assert build == abstain == ("ok", ("int", 0))


@pytest.mark.parametrize("end", [date(2026, 12, 31), None])
def test_fixed_7_challenge_checks_the_week_start_first(end: date | None) -> None:
    out = same(
        "challenge_progress", spec(end_day=end), [log("2026-11-25", "bogus")], "2026-12-03", "xyz"
    )
    assert out == ("raised", "ValueError", "بداية أسبوع غير معروفة: 'xyz'")


def test_fixed_8_a_tiny_target_is_reached_by_an_untouched_day() -> None:
    s = spec(kind="count", target_per_period=1e-12)
    assert value(same("streak", s, [], "2026-12-03")) == ("int", 10)
    assert value(same("adherence", s, [], "2026-12-03")) == ("float", float.hex(1.0))


def test_fixed_9_strength_replays_untouched_days_one_by_one() -> None:
    s = spec(kind="count", target_per_period=1.0, start_day=date(2026, 11, 23))
    got = value(same("strength", s, [log("2026-11-23", value=1.0)], "2026-12-03"))
    assert got == ("float", float.hex(0.03213291265040083))


# ------------------------------------------------------------------------ V1 the vectors


@pytest.mark.parametrize("function", list(HISTORY_NAMES))
def test_v1_every_vector_case_is_exact(function: str) -> None:
    doc = json.loads(
        (ROOT.parent / "contracts" / "domain-vectors" / "v1" / f"{function}.json").read_text(
            encoding="utf-8"
        )
    )
    new = getattr(history, function)
    for case in doc["cases"]:
        args = gen._habit_args(case["input"])
        got = gen._encode(new(*args))
        assert canon(got) == canon(case["expect"]["value"]), case["id"]


# -------------------------------------------------------------------- H1 schedule count


def test_h1_count_scheduled_equals_the_scheduled_days() -> None:
    rng = random.Random(7)
    for i in range(20000):
        kind = rng.choice(("every_day", "weekdays", "every_n_days"))
        start = FIRST_DAY + timedelta(days=rng.randint(0, 9000))
        end = None if rng.random() < 0.4 else start + timedelta(days=rng.randint(0, 3000))
        s = spec(
            schedule_kind=kind,
            weekday_mask=rng.randint(1, 127) if kind == "weekdays" else None,
            every_n=rng.choice([*range(2, 31), 365]) if kind == "every_n_days" else None,
            anchor_day=start + timedelta(days=rng.randint(-800, 800))
            if kind == "every_n_days"
            else None,
            start_day=start,
            end_day=end,
        )
        first = start + timedelta(days=rng.randint(-60, 500))
        last = first + timedelta(days=rng.randint(-5, 700))
        expected = len(ref._scheduled_days(s, first, last))
        assert history.count_scheduled(s, first, last) == expected, (i, s, first, last)


# ------------------------------------------------------------------- Z1 no reference walks

BANNED = {
    "adherence",
    "strength",
    "streak",
    "challenge_progress",
    "period_progress",
    "_aggregate",
    "_abstain_days",
}
SERVER_NAMES = {
    "progress",
    "total_done_of",
    "last_periods",
    "build_outcomes",
    "build_cards",
    "build_goals",
    "run_assembly",
    "build_overview",
}


def server_modules() -> dict[str, ast.Module]:
    out: dict[str, ast.Module] = {}
    for path in (ROOT / "yawmi").rglob("*.py"):
        rel = path.relative_to(ROOT).with_suffix("")
        name = ".".join(rel.parts).removesuffix(".__init__")
        out[name] = ast.parse(path.read_text(encoding="utf-8"))
    return out


def bound_names(tree: ast.Module) -> set[str]:
    names: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            names.add(node.name)
        elif isinstance(node, ast.Import | ast.ImportFrom):
            names.update((a.asname or a.name).split(".")[0] for a in node.names)
        elif isinstance(node, ast.Assign):
            names.update(t.id for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
    return names


def test_z1_no_server_module_reaches_the_reference_walks() -> None:
    offenders: list[str] = []
    for name, tree in server_modules().items():
        if name in ("yawmi.domain.habits", "yawmi.domain.history"):
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module == "yawmi.domain.habits":
                offenders += [f"{name}: {a.name}" for a in node.names if a.name in BANNED]
            if (
                isinstance(node, ast.Attribute)
                and node.attr in BANNED
                and isinstance(node.value, ast.Name)
                and node.value.id in ("habits", "domain_habits", "ref_habits")
            ):
                offenders.append(f"{name}: .{node.attr}")
    assert offenders == []


def test_z1_every_consumer_is_in_the_swap_table() -> None:
    missing: list[str] = []
    for name, tree in server_modules().items():
        if name in ("yawmi.domain.history", "yawmi.offload"):  # the defining modules
            continue
        imports_history = any(
            isinstance(n, ast.ImportFrom) and n.module == "yawmi.domain.history"
            for n in ast.walk(tree)
        )
        if imports_history and name not in CONSUMERS:
            missing.append(f"{name} imports yawmi.domain.history")
        for bound in bound_names(tree) & SERVER_NAMES:
            if bound not in CONSUMERS.get(name, ()):
                missing.append(f"{name} binds {bound}")
    assert missing == []


# ------------------------------------------------------------------ L1 no hidden date loop

_REPLAY_CODE_NAMES = {"strength", "strength_on", "_replay", "_explicit_days", "_run"}


def count_lines(fn: Callable[[], Any]) -> int:
    marks = ("domain/history.py", "habits/progress.py")
    counter = [0]

    def tracer(frame: Any, event: str, arg: Any) -> Any:
        filename = frame.f_code.co_filename.replace("\\", "/")
        if not filename.endswith(marks):
            return None
        if frame.f_code.co_name in _REPLAY_CODE_NAMES:
            return None
        if event == "line":
            counter[0] += 1
        return tracer

    sys.settrace(tracer)
    try:
        fn()
    finally:
        sys.settrace(None)
    return counter[0]


L1_SHAPES: dict[str, dict[str, Any]] = {
    "build-daily": {},
    "abstain": {"polarity": "abstain"},
    "weekdays": {"schedule_kind": "weekdays", "weekday_mask": 0b0101010},
    "every-n": {"schedule_kind": "every_n_days", "every_n": 5, "anchor_day": date(2026, 1, 1)},
    "weekly": {"period": "week", "target_per_period": 3.0},
    "monthly": {"kind": "count", "period": "month", "target_per_period": 10.0},
    "challenge": {"end_day": date(2099, 12, 31)},
}


@pytest.mark.parametrize("shape", sorted(L1_SHAPES))
@pytest.mark.parametrize("week_start", ["sat", "sun", "mon"])
@pytest.mark.parametrize("logged", [False, True])
def test_l1_no_hidden_date_loop(shape: str, week_start: str, logged: bool) -> None:
    today = REAL_TODAY
    logs = (
        [log((today - timedelta(days=8 * i + 3)).isoformat(), value=2.0) for i in range(50)]
        if logged
        else []
    )
    counts = []
    for start in (FIRST_DAY, today - timedelta(days=400)):
        s = spec(start_day=start, **L1_SHAPES[shape])
        habit = stored_of(s)

        def run(s: HabitSpec = s, habit: StoredHabit = habit) -> None:
            for name in ("period_progress", "streak", "challenge_progress", "adherence"):
                getattr(history, name)(s, logs, today, week_start)
            server.total_done_of(s, logs, today)
            server.last_periods(s, logs, today, week_start)
            server.progress(habit, logs, today, week_start)

        counts.append(count_lines(run))
    assert abs(counts[0] - counts[1]) <= 300, counts


# an unused import guard
_ = is_scheduled
