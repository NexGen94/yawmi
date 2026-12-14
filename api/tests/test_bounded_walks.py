"""SEC-3: the work for one habit no longer grows with the days since `start_day`.

Complexity is counted, never timed: `walk_steps` counts every `is_scheduled` call and every day
`iter_days` yields, from every thread. Each red test names the L0 figure it was written against
(the commit that only moved the code behind `yawmi.domain.history`).
"""

import asyncio
import dataclasses
import threading
import time
from collections.abc import AsyncIterator, Callable
from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from api_harness import auth_header, build_app, http_client
from db_schema import install_api_pool, uninstall_api_pool
from goals_harness import PREFIX, MemoryGoals, PostgresGoals, open_goals_pool
from walks_reference import FIRST_DAY, HabitLog, HabitSpec, apply_reference, walk_steps

from yawmi.db.tenant import OWNER_ID
from yawmi.domain import habits as ref_habits
from yawmi.domain import history
from yawmi.domain.periods import weekday_bit
from yawmi.goals.rows import CardFullRow, MilestoneFullRow, OutcomeRow
from yawmi.habits import progress as progress_module
from yawmi.habits.store import StoredHabit
from yawmi.today.reader import HabitRow, LogRow

DAY = date(2026, 11, 10)  # the pinned clock of conftest.py: a Tuesday in Riyadh
DEVICE = UUID("00000000-0000-7000-8000-000000000413")
CODE = "G-00000001"


def headers() -> dict[str, str]:
    return auth_header(DEVICE, "web")


def row(code: str, **kw: Any) -> HabitRow:
    return HabitRow(
        code=PREFIX + code,
        title_ar="عادة " + code,
        kind=kw.get("kind", "boolean"),
        unit=kw.get("unit"),
        target_per_period=Decimal(str(kw.get("target", 1))),
        period=kw.get("period", "day"),
        schedule_kind=kw.get("schedule_kind", "every_day"),
        weekday_mask=kw.get("weekday_mask"),
        every_n=kw.get("every_n"),
        anchor_day=kw.get("anchor_day"),
        start_day=kw.get("start", FIRST_DAY),
        end_day=kw.get("end"),
        goal_ref=kw.get("goal_ref"),
        outcome=kw.get("outcome"),
        anchor="free",
        polarity=kw.get("polarity", "build"),
    )


async def world(*habits: HabitRow) -> tuple[MemoryGoals, str]:
    backend = MemoryGoals()
    await backend.outcome(CODE)
    page = await backend.card("c1", outcomes=(CODE,))
    for h in habits:
        backend.today.habits.append(h)
    return backend, page


async def get(backend: MemoryGoals, path: str) -> httpx.Response:
    async with http_client(build_app(backend.install)) as client:
        return await client.get(path, headers=headers())


def linked(code: str, page: str, **kw: Any) -> HabitRow:
    return row(code, goal_ref=page, outcome=CODE, **kw)


SHAPES: dict[str, dict[str, Any]] = {
    "build-daily": {},
    "abstain-daily": {"polarity": "abstain"},
    "build-weekdays": {"schedule_kind": "weekdays", "weekday_mask": 0b0101010},
    "build-every-n": {
        "schedule_kind": "every_n_days",
        "every_n": 3,
        "anchor_day": date(2000, 1, 2),
    },
    "build-weekly": {"kind": "boolean", "period": "week", "target": 3},
    "count-monthly": {"kind": "count", "period": "month", "target": 10, "unit": "session"},
}


# ------------------------------------------------------------------------------- W1 today


TODAY_SHAPES = {
    "abstain-daily": {"polarity": "abstain"},
    "abstain-weekdays": {
        "polarity": "abstain",
        "schedule_kind": "weekdays",
        "weekday_mask": 1 << weekday_bit(DAY),
    },
    # the API refuses an anchor before FIRST_DAY, so this one is seeded in the backend
    "abstain-every-n": {
        "polarity": "abstain",
        "schedule_kind": "every_n_days",
        "every_n": 4,
        "anchor_day": DAY - timedelta(days=4 * 3000),
    },
}


@pytest.mark.parametrize("shape", sorted(TODAY_SHAPES))
async def test_w1_today_does_not_walk_the_days_since_start(shape: str) -> None:
    backend, _ = await world(row("h", **TODAY_SHAPES[shape]))
    with walk_steps() as steps:
        response = await get(backend, "/v1/today")
    assert response.status_code == 200, response.text
    assert PREFIX + "h" in [h["code"] for h in response.json()["habits_due"]]
    assert steps.count <= 200, steps.count  # L0: about 9,800 or more


# ------------------------------------------------------------------ W2 overview and goals


@pytest.mark.parametrize("path", ["/v1/overview", "/v1/goals"])
async def test_w2_overview_and_goals_are_bounded(path: str) -> None:
    backend, page = await world()
    for name, kw in SHAPES.items():
        backend.today.habits.append(linked(name, page, **kw))
    with walk_steps() as steps:
        response = await get(backend, path)
    assert response.status_code == 200, response.text
    # the lower bound proves `walk_steps` sees the assembly threads (a process-global counter)
    assert 0 < steps.count <= 1000 * len(SHAPES), steps.count  # L0: more than 100,000


# --------------------------------------------------------------------------- W3 goal writes


@pytest.fixture
async def pg_world() -> AsyncIterator[tuple[PostgresGoals, str]]:
    pool = await open_goals_pool()
    api = await install_api_pool()
    pg = PostgresGoals(pool)
    await pg.setup()
    try:
        await pool.execute(
            "INSERT INTO yawmi.devices (id, name, kind, user_id)"
            " VALUES ($1, 'sec3-device', 'web', $2) ON CONFLICT DO NOTHING",
            DEVICE,
            OWNER_ID,
        )
        await pg.outcome(CODE)
        page = await pg.card("c1", outcomes=(CODE,))
        for name, kw in SHAPES.items():
            await pg.habit(name, start=FIRST_DAY, goal_ref=page, outcome=CODE, **_pg_kw(kw))
        yield pg, page
    finally:
        await uninstall_api_pool(api)
        await pool.execute("DELETE FROM yawmi.goal_changes WHERE device_id = $1", DEVICE)
        await pg.cleanup()
        await pool.execute("DELETE FROM yawmi.devices WHERE id = $1", DEVICE)
        await pool.close()


def _pg_kw(kw: dict[str, Any]) -> dict[str, Any]:
    """The keywords `goals_harness.habit_row` knows (it has no every-n anchor)."""
    out = {k: v for k, v in kw.items() if k in ("kind", "unit", "period", "polarity")}
    out["schedule_kind"] = (
        "weekdays"
        if kw.get("schedule_kind") == "every_n_days"
        else kw.get("schedule_kind", "every_day")
    )
    if out["schedule_kind"] == "weekdays":
        out["weekday_mask"] = kw.get("weekday_mask") or 0b0101010
    if "target" in kw:
        out["target"] = kw["target"]
    return out


async def test_w3_goal_writes_are_bounded(pg_world: tuple[PostgresGoals, str]) -> None:
    _, page = pg_world
    async with http_client(build_app(lambda app: None)) as client:
        with walk_steps() as steps:
            card = await client.post("/v1/cards", json={"title": "جديدة"}, headers=headers())
        assert card.status_code == 201, card.text
        assert 0 < steps.count <= 1000 * len(SHAPES), steps.count
        with walk_steps() as steps:
            milestone = await client.post(
                "/v1/milestones",
                json={"title": "محطة", "outcome_code": CODE, "card_page_ids": [page]},
                headers=headers(),
            )
        assert milestone.status_code == 201, milestone.text
        assert 0 < steps.count <= 1000 * len(SHAPES), steps.count
        with walk_steps() as steps:
            patched = await client.patch(
                f"/v1/cards/{card.json()['page_id']}", json={"title": "معدّلة"}, headers=headers()
            )
        assert patched.status_code == 200, patched.text
        assert 0 < steps.count <= 1000 * len(SHAPES), steps.count
        with walk_steps() as steps:
            patched = await client.patch(
                f"/v1/milestones/{milestone.json()['page_id']}",
                json={"title": "معدّلة"},
                headers=headers(),
            )
        assert patched.status_code == 200, patched.text
        assert 0 < steps.count <= 1000 * len(SHAPES), steps.count


# ---------------------------------------------------------------------------- W4 progress


def stored(**kw: Any) -> StoredHabit:
    return StoredHabit(
        code=PREFIX + "p",
        title_ar="عادة",
        goal_ref=None,
        outcome=None,
        ac_ref=None,
        kind=kw.get("kind", "boolean"),
        unit=kw.get("unit"),
        target_per_period=Decimal(str(kw.get("target", 1))),
        period=kw.get("period", "day"),
        schedule_kind="every_day",
        weekday_mask=None,
        every_n=None,
        anchor_day=None,
        anchor="free",
        start_day=FIRST_DAY,
        end_day=kw.get("end"),
        system=False,
        created_by="user",
        active=True,
        polarity=kw.get("polarity", "build"),
    )


PROGRESS_SHAPES: dict[str, dict[str, Any]] = {
    "abstain-2099": {
        "kind": "boolean",
        "unit": "",
        "target_per_period": 1,
        "period": "day",
        "polarity": "abstain",
        "end_day": "2099-12-31",
    },
    "weekly": {"kind": "boolean", "unit": "", "target_per_period": 3, "period": "week"},
    "monthly": {"kind": "count", "unit": "session", "target_per_period": 10, "period": "month"},
}


@pytest.mark.parametrize("shape", sorted(PROGRESS_SHAPES))
async def test_w4_progress_is_bounded(shape: str) -> None:
    from test_habits_api import MemoryBackend, create

    backend = MemoryBackend()
    async with http_client(build_app(backend.install)) as client:
        created = await create(client, start_day="2000-01-01", **PROGRESS_SHAPES[shape])
        with walk_steps() as steps:
            response = await client.get(f"/v1/habits/{created['code']}/progress", headers=headers())
    assert response.status_code == 200, response.text
    assert steps.count <= 3000, steps.count  # L0: more than 50,000


# --------------------------------------------------------------------------- H2 count_scheduled


def spec_of_shape(schedule: str, anchor: date | None, **kw: Any) -> HabitSpec:
    mask = {"every_day": None, "weekdays": kw.get("mask")}.get(schedule)
    return HabitSpec(
        kind="boolean",
        unit=None,
        target_per_period=1.0,
        period="day",
        schedule_kind=schedule,  # type: ignore[arg-type]
        weekday_mask=mask,
        every_n=kw.get("every_n"),
        anchor_day=anchor,
        start_day=FIRST_DAY,
        end_day=date(2099, 12, 31),
    )


H2_SPECS = [
    spec_of_shape("every_day", None),
    spec_of_shape("weekdays", None, mask=0b0000001),
    spec_of_shape("weekdays", None, mask=0b1111111),
    spec_of_shape("weekdays", None, mask=0b1010101),
    *(
        spec_of_shape("every_n_days", anchor, every_n=n)
        for n in (2, 7, 365)
        for anchor in (date(1999, 6, 1), date(2050, 6, 1))
    ),
]


@pytest.mark.parametrize("spec", H2_SPECS)
def test_h2_count_scheduled_does_not_walk(spec: HabitSpec) -> None:
    with walk_steps() as steps:
        n = history.count_scheduled(spec, FIRST_DAY, date(2099, 12, 31))
    assert n > 0
    assert steps.count <= 7, steps.count  # L0 (naive): about 36,500


@pytest.mark.parametrize("week_start", ["sat", "sun", "mon"])
def test_h3_first_week_runs_does_not_walk_the_weeks(week_start: str) -> None:
    """V2-P9: the weekly milestones of «إنجازاتي» read every closed week since the start in one
    pass; the weeks no log touches are judged as one block."""
    logs = [HabitLog(DAY - timedelta(days=i), 1.0, "done") for i in range(1, 60, 3)]

    def steps_from(start: date) -> int:
        spec = dataclasses.replace(
            spec_of_shape("every_day", None), period="week", start_day=start, end_day=None
        )
        logged = history.aggregate_once(spec, logs, DAY)
        with walk_steps() as steps:
            found = history.first_week_runs(spec, logged, DAY, week_start, (4, 12, 26))  # type: ignore[arg-type]
        assert found  # four weeks in a row were reached
        return steps.count

    long, short = steps_from(FIRST_DAY), steps_from(DAY - timedelta(days=400))
    # One forward pass: 385 steps (420 from a Monday) whether the start is in 2000 or 400 days back,
    # as the weeks no log touches are one block. L0 (one read per week since 2000): about 99,400.
    assert long - short <= 40, (long, short)
    assert long <= 500, long


# ------------------------------------------------------------------------ A1 one aggregation


@pytest.mark.parametrize("week_start", ["sat", "sun", "mon"])
@pytest.mark.parametrize("end", [None, date(2099, 12, 31)])
@pytest.mark.parametrize("polarity", ["build", "abstain"])
def test_a1_progress_aggregates_the_logs_once(
    monkeypatch: pytest.MonkeyPatch, polarity: str, end: date | None, week_start: str
) -> None:
    calls = [0]
    original = ref_habits._aggregate

    def counted(*args: Any, **kwargs: Any) -> Any:
        calls[0] += 1
        return original(*args, **kwargs)

    monkeypatch.setattr(ref_habits, "_aggregate", counted)
    if hasattr(history, "_aggregate"):
        monkeypatch.setattr(history, "_aggregate", counted)
    today = date(2026, 12, 3)
    kw: dict[str, Any] = {"end": end, "polarity": polarity}
    if polarity == "build":
        kw["kind"] = "count"
        kw["unit"] = "session"
    logs = [
        HabitLog(today - timedelta(days=i + 1), 2.0, "done" if i % 5 else "skip")
        for i in range(730)
    ]
    progress_module.progress(stored(**kw), logs, today, week_start)  # type: ignore[arg-type]
    assert calls[0] == 1, calls[0]  # L0: 12 without `end_day`, 13 with it


# ------------------------------------------------------------------ A2 one sort of the aggregate


@pytest.mark.parametrize("week_start", ["sat", "mon"])
@pytest.mark.parametrize(
    ("period", "end"),
    [("day", None), ("day", date(2099, 12, 31)), ("week", None), ("month", date(2099, 12, 31))],
)
def test_a2_progress_sorts_the_aggregate_once(
    monkeypatch: pytest.MonkeyPatch, period: str, end: date | None, week_start: str
) -> None:
    """`completion_at` (eight periods), `strength_on` and the daily challenge branch each sorted
    the whole aggregate again: about ten sorts of up to 9,800 keys on the route over its bound."""
    sorts = [0]
    original = sorted

    def counted(iterable: Any, /, **kwargs: Any) -> Any:
        if isinstance(iterable, dict):  # the aggregate (the period starts are sets)
            sorts[0] += 1
        return original(iterable, **kwargs)

    monkeypatch.setattr(history, "sorted", counted, raising=False)
    monkeypatch.setattr(progress_module, "sorted", counted, raising=False)
    today = date(2026, 12, 3)
    kw: dict[str, Any] = {"end": end, "period": period, "kind": "count", "unit": "session"}
    logs = [HabitLog(today - timedelta(days=i + 1), 2.0, "done") for i in range(400)]
    out = progress_module.progress(stored(**kw), logs, today, week_start)  # type: ignore[arg-type]
    assert len(out.last_8_periods) == 8
    assert sorts[0] == 1, sorts[0]  # L0: ten with `end_day` on a daily habit, nine otherwise


# --------------------------------------------------------------------------- O1 off the loop


class Heartbeat:
    def __init__(self) -> None:
        self.largest = 0.0
        self._task: asyncio.Task[None] | None = None

    async def _beat(self) -> None:
        last = time.perf_counter()
        while True:
            await asyncio.sleep(0.02)
            now = time.perf_counter()
            self.largest = max(self.largest, now - last)
            last = now

    def start(self) -> None:
        self._task = asyncio.create_task(self._beat())

    async def stop(self) -> None:
        assert self._task is not None
        self._task.cancel()
        await asyncio.gather(self._task, return_exceptions=True)


def busy_stub(
    original: Callable[..., Any], stop: threading.Event, entered: threading.Event, finished: Any
) -> Callable[..., Any]:
    def stub(*args: Any, **kwargs: Any) -> Any:
        entered.set()
        try:
            end = time.perf_counter() + 2.0
            while time.perf_counter() < end and not stop.is_set():
                pass
            return original(*args, **kwargs)
        finally:
            finished.set()

    return stub


async def test_o1_overview_runs_off_the_loop(monkeypatch: pytest.MonkeyPatch) -> None:
    from yawmi.routes import today as routes_today

    backend, page = await world()
    backend.today.habits.append(linked("h", page))
    stop, entered, finished = threading.Event(), threading.Event(), threading.Event()
    monkeypatch.setattr(
        routes_today,
        "build_overview",
        busy_stub(routes_today.build_overview, stop, entered, finished),
    )
    beat = Heartbeat()
    try:
        async with http_client(build_app(backend.install)) as client:
            beat.start()
            response = await client.get("/v1/overview", headers=headers())
            await asyncio.sleep(0.05)  # the heartbeat that was held records its gap
            await beat.stop()
    finally:
        stop.set()
        if entered.is_set():
            assert finished.wait(5), "the assembly thread did not finish"
    assert response.status_code == 200, response.text
    assert beat.largest < 0.25, beat.largest  # L0: about 2 s, the builder runs inline


# ---------------------------------------------------------------- D1 once and shown, D2, D3


def overview_data(backend: MemoryGoals, page: str) -> None:
    backend.today.habits.append(linked("a", page, start=date(2026, 10, 1)))
    backend.today.habits.append(
        row("b", goal_ref="x", outcome="G-00000000", start=date(2026, 10, 2))
    )


async def test_d1_each_linked_habit_once_and_only_if_shown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from yawmi.goals import assemble as goals_assemble
    from yawmi.today import assemble as today_assemble

    backend, page = await world()
    overview_data(backend, page)
    card_calls: list[str] = []
    completion_calls: list[date] = []
    original_card = today_assemble._card_habit
    original_pp = goals_assemble.period_progress

    def card_spy(row_: HabitRow, *args: Any) -> Any:
        card_calls.append(row_.code)
        return original_card(row_, *args)

    def pp_spy(spec: Any, *args: Any) -> Any:
        completion_calls.append(spec.start_day)
        return original_pp(spec, *args)

    monkeypatch.setattr(today_assemble, "_card_habit", card_spy)
    monkeypatch.setattr(goals_assemble, "period_progress", pp_spy)
    assert (await get(backend, "/v1/overview")).status_code == 200
    assert card_calls == [PREFIX + "a"], card_calls  # L0: a, a
    card_calls.clear()
    assert (await get(backend, "/v1/goals")).status_code == 200
    assert card_calls == [PREFIX + "a"], card_calls
    assert completion_calls == [date(2026, 10, 1)], completion_calls  # L0: [a, a]


async def outcome_of_request(backend: MemoryGoals, path: str) -> Any:
    try:
        response = await get(backend, path)
    except Exception as exc:  # noqa: BLE001  # the ASGI transport re-raises the app's error
        return ("raised", type(exc).__name__, str(exc))
    return (response.status_code, response.content)


@pytest.mark.parametrize("path", ["/v1/overview", "/v1/goals"])
async def test_d3_errors_are_kept(path: str, monkeypatch: pytest.MonkeyPatch) -> None:
    backend, page = await world()
    overview_data(backend, page)
    backend.today.habits.append(
        row("c", schedule_kind="weekdays", weekday_mask=None, goal_ref="x", outcome="G-00000000")
    )
    new = await outcome_of_request(backend, path)
    apply_reference(monkeypatch)
    old = await outcome_of_request(backend, path)
    assert old[0] == "raised", old  # c978bd6 fails the request because of habit c
    assert new == old


async def test_d2_the_memo_is_per_request_not_per_process() -> None:
    results = []
    for done_days in (3, 9, 3):  # user A, user B (the same habit code), user A again
        backend, page = await world()
        backend.today.habits.append(linked("same", page, start=date(2026, 11, 1)))
        for i in range(done_days):
            backend.today.logs.append(
                LogRow(PREFIX + "same", date(2026, 11, 1) + timedelta(days=i), None, "done")
            )
        response = await get(backend, "/v1/overview")
        assert response.status_code == 200, response.text
        habit = response.json()["cards"][0]["habits"][0]
        results.append((habit["adherence"], habit["total_done"]))
    # total_done is hand-computed: one per `done` day, whoever asked before
    assert [r[1] for r in results] == [3.0, 9.0, 3.0]
    assert results[0] == results[2]


# ---------------------------------------------------------------------- E1 card index


class CountingTuple(tuple[str, ...]):
    contains_calls = 0

    def __contains__(self, item: object) -> bool:
        type(self).contains_calls += 1
        return super().__contains__(item)


def test_e1_milestones_are_indexed_by_card() -> None:
    from yawmi.goals.assemble import build_goals
    from yawmi.today.reader import GoalRow  # noqa: F401

    cards = [CardFullRow(f"card-{i}", f"بطاقة {i}", None, (CODE,), None) for i in range(200)]
    ids = [c.page_id for c in cards]
    milestones = []
    for m in range(200):
        chosen = [ids[(m + k) % 200] for k in range(49)] + [ids[m % 200]]  # one id twice
        milestones.append(
            MilestoneFullRow(
                f"m-{m}",
                f"محطة {m}",
                CODE,
                CountingTuple(chosen),
                None,
                None,
                m % 2 == 0,
                None,
                None,
                None,
            )
        )
    CountingTuple.contains_calls = 0
    out = build_goals(
        outcomes=[OutcomeRow(CODE, "مخرج", "مسار", date(2030, 1, 1), "معيار", "active")],
        cycles=[],
        milestones=milestones,
        cards=cards,
        card_fields=[],
        kpis=[],
        latest={},
        habits=[],
        logs=[],
        task_counts={},
        stored={},
        today=DAY,
        week_start="sun",
    )
    assert CountingTuple.contains_calls == 0, CountingTuple.contains_calls  # L0: 40,000
    for index, card in enumerate(out.cards):
        mine = [
            m
            for m in range(200)
            if card.page_id in {ids[(m + k) % 200] for k in range(49)} | {ids[m % 200]}
        ]
        assert card.milestones_total == len(mine), index
        assert card.milestones_done == sum(1 for m in mine if m % 2 == 0), index


# ------------------------------------------------------------------------- F4 executor bound


async def meet_at_a_barrier(n: int) -> None:
    """`n` assembly jobs that wait for each other: they only finish if all `n` workers are free."""
    from yawmi import offload

    barrier = threading.Barrier(n, timeout=5)
    await asyncio.gather(*(offload.run_assembly(barrier.wait) for _ in range(n)))


async def test_f4_the_assembly_pool_is_bounded_and_a_cancelled_queued_job_never_runs() -> None:
    from yawmi import limits, offload

    workers = limits.ASSEMBLY_WORKERS
    await meet_at_a_barrier(workers)  # no worker is still busy from an earlier test
    release = threading.Event()
    entered: list[int] = []

    def block(index: int) -> int:
        entered.append(index)
        release.wait(10)
        return index

    tasks = [asyncio.create_task(offload.run_assembly(block, i)) for i in range(workers + 1)]
    try:
        await asyncio.sleep(0.3)
        assert len(entered) == workers  # at most ASSEMBLY_WORKERS at once
        tasks[-1].cancel()  # queued, not started: it must never run
        await asyncio.sleep(0)
    finally:
        release.set()
        done = await asyncio.wait_for(
            asyncio.gather(*tasks[:-1], return_exceptions=True), timeout=5
        )
    assert sorted(r for r in done if isinstance(r, int)) == list(range(workers))
    assert workers not in entered  # the cancelled third never ran
    await meet_at_a_barrier(workers)


def test_x1_every_public_function_of_history_is_exported() -> None:
    """`habits/progress.py` imports `keys_of`; `__all__` lists the server-facing names (fix round 3)."""
    public = {
        name
        for name, obj in vars(history).items()
        if not name.startswith("_")
        and callable(obj)
        and getattr(obj, "__module__", None) == history.__name__
    }
    assert public  # the filter found the module's own functions
    assert public - set(history.__all__) == set()
