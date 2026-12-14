"""V2-P9: `yawmi.domain.kept_history.kept_on` is `yawmi.domain.kept.kept_streak`, at a cost that
follows the log rows and not the calendar days since `start_day`.

The reference walks every day (it is what the vectors and the clients follow); the server version
jumps over the runs of days without a log by arithmetic. Random histories (the generators of the
SEC-3 equivalence tests) with random rest-day changes, plus fixed edges, must give equal results or
the same exception; and the work counted by `walk_steps` stays bounded for a habit begun in 2000.
"""

import ast
import random
from datetime import date, timedelta
from pathlib import Path

import pytest
from walks_reference import FIRST_DAY, REAL_TODAY, cases, outcome_of, walk_steps

from yawmi.domain.habits import HabitLog, HabitSpec
from yawmi.domain.kept import RestChange, kept_streak
from yawmi.domain.kept_history import kept_on

API_DIR = Path(__file__).resolve().parents[1]


def _rest(rng: random.Random, spec: HabitSpec, today: date) -> list[RestChange]:
    pick = rng.random()
    if pick < 0.2:
        return []
    first = spec.start_day - timedelta(days=60)
    last = max(first, today + timedelta(days=30))
    span = (last - first).days
    days = sorted({first + timedelta(days=rng.randint(0, span)) for _ in range(rng.randint(1, 6))})
    return [RestChange(rng.choice([None, 0, 1, 2, 3, 4, 5, 6]), day) for day in days]


@pytest.mark.parametrize("seed", range(6))
def test_random_histories_agree(seed: int) -> None:
    rng = random.Random(seed)
    for case in cases(rng, 250, long=False, seed=seed):
        rest = _rest(rng, case.spec, case.today)
        expected = outcome_of(kept_streak, case.spec, case.logs, case.today, rest)
        actual = outcome_of(kept_on, case.spec, case.logs, case.today, rest)
        assert actual == expected, case.label


@pytest.mark.parametrize("seed", range(2))
def test_long_histories_agree(seed: int) -> None:
    rng = random.Random(100 + seed)
    for case in cases(rng, 40, long=True, seed=seed):
        rest = _rest(rng, case.spec, case.today)
        expected = outcome_of(kept_streak, case.spec, case.logs, case.today, rest)
        actual = outcome_of(kept_on, case.spec, case.logs, case.today, rest)
        assert actual == expected, case.label


def _daily(**kw: object) -> HabitSpec:
    base: dict[str, object] = {
        "kind": "boolean",
        "unit": None,
        "target_per_period": 1.0,
        "period": "day",
        "schedule_kind": "every_day",
        "weekday_mask": None,
        "every_n": None,
        "anchor_day": None,
        "start_day": FIRST_DAY,
        "end_day": None,
    }
    base.update(kw)
    return HabitSpec(**base)  # type: ignore[arg-type]


EDGES = [
    _daily(),
    _daily(polarity="abstain"),
    _daily(schedule_kind="weekdays", weekday_mask=0b0100000),  # Friday only: always rest
    _daily(schedule_kind="every_n_days", every_n=7, anchor_day=date(2026, 11, 13)),
    _daily(schedule_kind="every_n_days", every_n=16, anchor_day=date(2001, 3, 3)),
    _daily(schedule_kind="every_n_days", every_n=15, anchor_day=date(2001, 3, 1)),
]


@pytest.mark.parametrize("spec", EDGES)
def test_fixed_edges_agree(spec: HabitSpec) -> None:
    today = REAL_TODAY
    run = [today - timedelta(days=i) for i in range(1, 140)]
    for logs in ([], [HabitLog(day, 1.0, "done") for day in run]):
        for rest in ([], [RestChange(None, date(2010, 1, 1))], [RestChange(2, today)]):
            assert kept_on(spec, logs, today, rest) == kept_streak(spec, logs, today, rest)


def _steps(start: date) -> int:
    spec = _daily(start_day=start)
    logs = [HabitLog(REAL_TODAY - timedelta(days=i), 1.0, "done") for i in range(1, 20, 3)]
    with walk_steps() as steps:
        kept_on(spec, logs, REAL_TODAY, [RestChange(3, date(2010, 5, 5))])
    return steps.count


def test_the_work_does_not_grow_with_the_days_since_start() -> None:
    long = _steps(FIRST_DAY)
    short = _steps(REAL_TODAY - timedelta(days=400))
    assert long - short <= 40, (long, short)
    assert long <= 120, long


def test_no_server_module_reaches_the_reference_walk() -> None:
    offenders = []
    for path in (API_DIR / "yawmi").rglob("*.py"):
        if path.name == "kept.py":
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module == "yawmi.domain.kept":
                offenders += [
                    f"{path.name}: {a.name}" for a in node.names if a.name == "kept_streak"
                ]
    assert offenders == []
