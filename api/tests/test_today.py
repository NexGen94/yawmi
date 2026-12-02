"""`GET /v1/today` and `GET /v1/overview`.

The assembly tests are pure. The API tests run twice through the `backend` fixture: against the
in-memory reader (always) and against Postgres (when `TEST_DATABASE_URL` is set; under CI they
fail rather than skip without it), with identical assertions. Postgres rows are written as the
admin role; the column grants themselves are covered by `test_migrations.py`, and the SQL here
is checked statically never to name `props` or `note`.

`TEST_DATABASE_URL` must point at a throwaway database, never the real `raqib`: these tests
write and delete rows in `yawmi.*`, the goal tables included.
"""

import os
from collections.abc import AsyncIterator
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Protocol
from uuid import uuid4

import asyncpg
import httpx
import pytest
from api_harness import TokenDevices
from db_schema import (
    create_owner_pool,
    ensure_latest_schema,
    install_api_pool,
    uninstall_api_pool,
)
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.tokens import issue_access
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.settings import Settings
from yawmi.today.assemble import (
    build_cards,
    build_habits_due,
    build_outcomes,
    build_plan,
    current_cycle,
)
from yawmi.today.memory import InMemoryTodayReader
from yawmi.today.reader import (
    ALL_SQL,
    CardRow,
    CycleRow,
    GoalRow,
    HabitRow,
    LogRow,
    MetricsRow,
    MilestoneRow,
    TodayReader,
)

SECRET = "test-secret-for-unit-tests-only-0123456789"
DAY = date(2026, 11, 10)  # 2026-11-10T12:00Z (conftest) is 15:00 in Riyadh, a Tuesday
PREFIX = "t8b-"


def habit(code: str, **override: Any) -> HabitRow:
    values: dict[str, Any] = {
        "code": PREFIX + code,
        "title_ar": "عادة " + code,
        "kind": "boolean",
        "unit": None,
        "target_per_period": Decimal(1),
        "period": "day",
        "schedule_kind": "every_day",
        "weekday_mask": None,
        "every_n": None,
        "anchor_day": None,
        "start_day": date(2026, 11, 1),
        "end_day": None,
    }
    values.update(override)
    return HabitRow(**values)


def log(code: str, day: date = DAY, status: str = "done", value: str | None = None) -> LogRow:
    return LogRow(PREFIX + code, day, None if value is None else Decimal(value), status)


CYCLE1 = CycleRow(1, date(2026, 10, 31), date(2026, 12, 26), date(2027, 1, 2))
CYCLE2 = CycleRow(2, date(2027, 1, 3), date(2027, 3, 27), date(2027, 4, 3))


def milestone(
    pid: str,
    outcome: str | None,
    *,
    cycle: int | None = 1,
    due: date | None = None,
    done: bool = False,
    card_page_ids: tuple[str, ...] = (),
) -> MilestoneRow:
    return MilestoneRow(PREFIX + pid, "محطة " + pid, outcome, cycle, due, done, card_page_ids)


# --- assembly (pure) ---------------------------------------------------------------------------


def test_habits_due_follow_the_schedule_and_the_window() -> None:
    tuesday_bit = 1 << 2  # bit 0 = Sunday
    rows = [
        habit("a-daily"),
        habit("b-tuesdays", schedule_kind="weekdays", weekday_mask=tuesday_bit),
        habit("c-mondays", schedule_kind="weekdays", weekday_mask=1 << 1),
        habit("d-every3", schedule_kind="every_n_days", every_n=3, anchor_day=date(2026, 11, 7)),
        habit(
            "e-every3-off", schedule_kind="every_n_days", every_n=3, anchor_day=date(2026, 11, 8)
        ),
        habit(
            "f-weekly", kind="count", unit="session", target_per_period=Decimal(3), period="week"
        ),
        habit("g-not-started", start_day=DAY + timedelta(days=1)),
        habit("h-ended", end_day=DAY - timedelta(days=1)),
    ]
    due = build_habits_due(DAY, rows, [], "sun")
    assert [h.code for h in due] == [
        PREFIX + c for c in ("a-daily", "b-tuesdays", "d-every3", "f-weekly")
    ]
    weekly = due[-1]
    assert (weekly.kind, weekly.unit, weekly.target_per_period, weekly.period) == (
        "count",
        "session",
        3.0,
        "week",
    )


def test_done_today_needs_a_done_log_on_the_day() -> None:
    rows = [habit("a"), habit("b"), habit("c"), habit("d")]
    logs = [
        log("a"),
        log("b", status="skip"),
        log("c", day=DAY - timedelta(days=1)),
        log("d", status="done", value="2"),
    ]
    assert {h.code: h.done_today for h in build_habits_due(DAY, rows, logs, "sun")} == {
        PREFIX + "a": True,
        PREFIX + "b": False,
        PREFIX + "c": False,
        PREFIX + "d": True,
    }


@pytest.mark.parametrize(
    ("day", "cycle", "day_in_cycle"),
    [
        (date(2026, 10, 30), None, None),
        (date(2026, 10, 31), 1, 1),
        (DAY, 1, 11),
        (date(2027, 1, 2), 1, 64),  # the review week belongs to its cycle
        (date(2027, 1, 3), 2, 1),
    ],
)
def test_plan_finds_the_cycle_and_the_day_in_it(
    day: date, cycle: int | None, day_in_cycle: int | None
) -> None:
    plan = build_plan(day, [CYCLE2, CYCLE1], [])
    assert (plan.cycle, plan.day_in_cycle) == (cycle, day_in_cycle)
    assert (current_cycle(day, [CYCLE1, CYCLE2]) or CYCLE1).cycle_no == (cycle or 1)


def test_focus_outcomes_are_the_open_milestones_of_the_cycle_in_order() -> None:
    milestones = [
        milestone("1", "G-0000000a"),
        milestone("2", "G-00000002"),
        milestone("3", "G-00000002"),
        milestone("4", "G-00000003", done=True),
        milestone("5", "G-00000004", cycle=2),
        milestone("6", None),
        milestone("7", "X1"),
    ]
    assert build_plan(DAY, [CYCLE1], milestones).focus_outcomes == ["G-00000002", "G-0000000a"]


def test_outcomes_have_completion_and_the_next_open_milestone() -> None:
    goals = [
        GoalRow("G-00000002", "الصحة النفسية", date(2035, 12, 14), "active", "الصحة"),
        GoalRow("G-00000001", "الصحة الجسدية", date(2035, 12, 14), "active", "الصحة"),
        GoalRow("G-00000003", "نظام", date(2035, 12, 20), "active", "النظام"),
        GoalRow("weight", "ليس مخرجاً", date(2035, 1, 1), "active", "أخرى"),
    ]
    milestones = [
        milestone("a", "G-00000001", due=date(2027, 1, 1), done=True),
        milestone("b", "G-00000001", due=date(2027, 3, 1)),
        milestone("c", "G-00000001", due=date(2026, 12, 1)),
        milestone("d", "G-00000001", due=None, cycle=1),
        milestone("e", "G-00000002", due=None, cycle=3),
        milestone("f", "G-00000002", due=None, cycle=2),
    ]
    out = build_outcomes(goals, milestones, today=date(2026, 11, 10))
    assert [o.code for o in out] == ["G-00000001", "G-00000002", "G-00000003"]
    o1, o2, o3 = out
    assert (o1.milestones_total, o1.milestones_done, o1.completion) == (4, 1, 0.25)
    assert o1.next_milestone is not None and o1.next_milestone.page_id == PREFIX + "c"
    assert o2.next_milestone is not None and o2.next_milestone.page_id == PREFIX + "f"
    assert (o3.milestones_total, o3.completion, o3.next_milestone) == (0, None, None)


def test_no_query_selects_star() -> None:
    for sql in ALL_SQL:
        assert "*" not in sql, sql


# --- backends ----------------------------------------------------------------------------------


class Backend(Protocol):
    def reader(self) -> TodayReader | None: ...
    async def add(self, *rows: object) -> None: ...
    async def add_card(self, card: CardRow, props: dict[str, Any]) -> None: ...


class MemoryBackend:
    def __init__(self) -> None:
        self.mem = InMemoryTodayReader()

    def reader(self) -> TodayReader | None:
        return self.mem

    async def add(self, *rows: object) -> None:
        for row in rows:
            match row:
                case HabitRow():
                    self.mem.habits.append(row)
                case LogRow():
                    self.mem.logs.append(row)
                case MetricsRow():
                    self.mem.metrics.append(row)
                case CycleRow():
                    self.mem.cycle_rows.append(row)
                case MilestoneRow():
                    self.mem.milestone_rows.append(row)
                case GoalRow():
                    self.mem.goal_rows.append(row)
                case _:
                    raise TypeError(row)

    async def add_card(self, card: CardRow, props: dict[str, Any]) -> None:
        self.mem.card_rows.append(card)


class PostgresBackend:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.days: list[date] = []
        self.cycles: list[int] = []
        self.goals: list[str] = []
        self.links: dict[str, list[str]] = {}

    def reader(self) -> TodayReader | None:
        return None  # the route builds `AsyncpgTodayReader` over the pool set by the fixture

    async def add(self, *rows: object) -> None:
        for row in rows:
            match row:
                case HabitRow():
                    await self.pool.execute(
                        "INSERT INTO yawmi.habits (code, title_ar, kind, unit, target_per_period,"
                        " period, schedule_kind, weekday_mask, every_n, anchor_day, start_day,"
                        " end_day, goal_ref, outcome, anchor, created_by, polarity) VALUES"
                        " ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'user', $16)",
                        row.code,
                        row.title_ar,
                        row.kind,
                        row.unit,
                        row.target_per_period,
                        row.period,
                        row.schedule_kind,
                        row.weekday_mask,
                        row.every_n,
                        row.anchor_day,
                        row.start_day,
                        row.end_day,
                        row.goal_ref,
                        row.outcome,
                        row.anchor,
                        row.polarity,
                    )
                case LogRow():
                    await self.pool.execute(
                        "INSERT INTO yawmi.habit_logs (id, habit_code, day, value, status, source,"
                        " logged_at) VALUES ($1, $2, $3, $4, $5, $6, now())",
                        uuid4(),
                        row.habit_code,
                        row.day,
                        row.value,
                        row.status,
                        f"src-{uuid4().hex[:6]}",
                    )
                case MetricsRow():
                    await self.pool.execute(
                        "INSERT INTO yawmi.daily_metrics (day, recovery_score, strain_score,"
                        " sleep_minutes, data_quality) VALUES ($1, $2, $3, $4, $5)",
                        row.day,
                        row.recovery_score,
                        row.strain_score,
                        row.sleep_minutes,
                        row.data_quality,
                    )
                    self.days.append(row.day)
                case CycleRow():
                    await self.pool.execute(
                        "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date,"
                        " review_start, review_end, theme, gate) VALUES"
                        " ($1, 1, $2, $3, $3::date + 1, $4, 'موضوع', 'بوابة')"
                        " ON CONFLICT (user_id, cycle_no) DO UPDATE SET start_date = $2,"
                        " end_date = $3, review_start = $3::date + 1, review_end = $4",
                        row.cycle_no,
                        row.start_date,
                        row.end_date,
                        row.review_end,
                    )
                    self.cycles.append(row.cycle_no)
                case MilestoneRow():
                    await self._outcome(row.outcome_code)
                    await self._cycle(row.cycle_no)
                    await self.pool.execute(
                        "INSERT INTO yawmi.milestones (id, title, outcome, cycle_no, due_date,"
                        " done, external_id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
                        uuid4(),
                        row.title,
                        row.outcome_code,
                        row.cycle_no,
                        row.due_date,
                        row.done,
                        row.page_id,
                    )
                    self.links[row.page_id] = list(row.card_page_ids)
                    await self._link(row.page_id)
                case GoalRow():
                    await self.pool.execute("DELETE FROM yawmi.outcomes WHERE code = $1", row.code)
                    await self.pool.execute(
                        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance,"
                        " status) VALUES ($1, $2, $3, $4, 'معيار', $5)",
                        row.code,
                        row.title,
                        row.track,
                        row.target_date,
                        row.status,
                    )
                    self.goals.append(row.code)
                case _:
                    raise TypeError(row)

    async def _outcome(self, code: str | None) -> None:
        if code is not None:
            await self.pool.execute(
                "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
                " VALUES ($1, 'مخرج', 'مسار', '2035-12-31', 'معيار') ON CONFLICT DO NOTHING",
                code,
            )
            self.goals.append(code)

    async def _cycle(self, no: int | None) -> None:
        if no is not None:
            await self.pool.execute(
                "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
                " review_end, theme, gate) VALUES ($1, 1, '2026-10-31', '2026-12-11',"
                " '2026-12-11', '2026-12-18', 'موضوع', 'بوابة') ON CONFLICT DO NOTHING",
                no,
            )
            self.cycles.append(no)

    async def _link(self, milestone_page: str) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.milestone_cards (milestone_id, card_id)"
            " SELECT m.id, c.id FROM yawmi.milestones m, yawmi.cards c"
            " WHERE m.external_id = $1 AND c.external_id = ANY($2) ON CONFLICT DO NOTHING",
            milestone_page,
            self.links.get(milestone_page, []),
        )

    async def add_card(self, card: CardRow, props: dict[str, Any]) -> None:
        card_id = uuid4()
        raw = props.get("المستهدف")
        text = raw.get("start") if isinstance(raw, dict) else raw
        nxt = props.get("الخطوة التالية")
        try:
            target = date.fromisoformat(text[:10]) if isinstance(text, str) else None
        except ValueError:
            target = None
        await self.pool.execute(
            "INSERT INTO yawmi.cards (id, title, status, target_date, next_step, external_id)"
            " VALUES ($1, $2, $3, $4, $5, $6)",
            card_id,
            card.title,
            card.status,
            target,
            nxt if isinstance(nxt, str) else None,
            card.page_id,
        )
        for code in card.outcome_codes:
            await self._outcome(code)
            await self.pool.execute(
                "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2)", card_id, code
            )
        for milestone_page in list(self.links):
            await self._link(milestone_page)

    async def cleanup(self) -> None:
        like = PREFIX + "%"
        await self.pool.execute("DELETE FROM yawmi.habit_logs WHERE habit_code LIKE $1", like)
        await self.pool.execute("DELETE FROM yawmi.habits WHERE code LIKE $1", like)
        # the fixed keys the tests use, so a run aborted before its cleanup cannot block the next
        days = [*self.days, *(DAY - timedelta(days=i) for i in range(7))]
        await self.pool.execute("DELETE FROM yawmi.daily_metrics WHERE day = ANY($1)", days)
        self.links.clear()
        for table in (
            "goal_child_weights",
            "milestone_cards",
            "card_outcomes",
            "milestones",
            "cards",
            "cycles",
            "outcomes",
        ):
            await self.pool.execute(f"DELETE FROM yawmi.{table}")


IN_CI = bool(os.environ.get("CI"))


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Backend]:
    if request.param == "memory":
        yield MemoryBackend()
        return
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    pool = await create_owner_pool(url)
    await ensure_latest_schema(pool)
    pg = PostgresBackend(pool)
    await pg.cleanup()
    api = await install_api_pool()
    try:
        yield pg
    finally:
        await uninstall_api_pool(api)
        await pg.cleanup()
        await pool.close()


@pytest.fixture
def app(backend: Backend) -> FastAPI:
    application = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        ),
        devices=TokenDevices(),
    )
    reader = backend.reader()
    if reader is not None:
        application.state.today = reader
    return application


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


def auth(kind: str = "web") -> dict[str, str]:
    return {"Authorization": f"Bearer {issue_access(uuid4(), kind, SECRET, 900, user_id=OWNER_ID)}"}


# --- /v1/today ---------------------------------------------------------------------------------


async def test_today_on_an_empty_system(client: httpx.AsyncClient) -> None:
    response = await client.get("/v1/today", headers=auth())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["day"] == "2026-11-10"
    # the morning insight is part of the contract and stays null until it is generated (I-6)
    assert body["insight"] is None
    assert "priorities" not in body
    assert body["plan"] == {"cycle": None, "day_in_cycle": None, "focus_outcomes": []}
    assert body["health"]["data_quality"] == "missing"
    assert body["health"]["recovery_score"] is None
    assert [p["day"] for p in body["health"]["recovery_7d"]] == [
        (DAY - timedelta(days=6 - i)).isoformat() for i in range(7)
    ]
    assert all(p["recovery_score"] is None for p in body["health"]["recovery_7d"])
    assert [h for h in body["habits_due"] if h["code"].startswith(PREFIX)] == []


async def test_today_brings_habits_health_and_plan_together(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add(
        habit("read", title_ar="قراءة", kind="duration", unit="min", target_per_period=Decimal(20)),
        habit("run", schedule_kind="weekdays", weekday_mask=1 << 1),  # Mondays only
        log("read", value="25"),
        MetricsRow(DAY, 64, Decimal("8.5"), 431, "ok"),
        MetricsRow(DAY - timedelta(days=2), 58, None, 400, "low"),
        CYCLE1,
        milestone("m1", "G-00000003"),
        milestone("m2", "G-00000001", done=True),
    )
    response = await client.get("/v1/today", headers=auth("iphone"))
    assert response.status_code == 200, response.text
    body = response.json()
    mine = [h for h in body["habits_due"] if h["code"].startswith(PREFIX)]
    assert mine == [
        {
            "code": PREFIX + "read",
            "title_ar": "قراءة",
            "kind": "duration",
            "unit": "min",
            "target_per_period": 20.0,
            "period": "day",
            "anchor": "free",
            "outcome": None,
            "goal_ref": None,
            "done_today": True,
            "status_today": "done",
            "value_today": 25.0,
            "period_progress": {
                "done": 25.0,
                "target": 20.0,
                "completion": 1.0,
                "reached": True,
                "expected": 20.0,
                "on_track": True,
                "need_per_day": 0.0,
            },
            "polarity": "build",
        }
    ]
    health = body["health"]
    assert (health["data_quality"], health["recovery_score"], health["strain_score"]) == (
        "ok",
        64,
        8.5,
    )
    assert health["sleep_minutes"] == 431
    assert [p["recovery_score"] for p in health["recovery_7d"]] == [
        None,
        None,
        None,
        None,
        58,
        None,
        64,
    ]
    assert body["plan"] == {"cycle": 1, "day_in_cycle": 11, "focus_outcomes": ["G-00000003"]}


@pytest.mark.parametrize(
    ("now", "day"),
    [("2026-11-09T20:59:59+00:00", "2026-11-09"), ("2026-11-09T21:00:00+00:00", "2026-11-10")],
    ids=["23:59:59-riyadh", "00:00-riyadh"],
)
async def test_today_is_the_riyadh_day(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, now: str, day: str
) -> None:
    at = datetime.fromisoformat(now)
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: at)
    response = await client.get("/v1/today", headers=auth())
    assert response.json()["day"] == day
    assert response.json()["health"]["recovery_7d"][-1]["day"] == day


@pytest.mark.parametrize("path", ["/v1/today", "/v1/overview"])
async def test_reads_need_a_device_token(client: httpx.AsyncClient, path: str) -> None:
    assert (await client.get(path)).status_code == 401
    assert (await client.get(path, headers=auth("service"))).status_code == 403
    for kind in ("iphone", "watch", "web"):
        assert (await client.get(path, headers=auth(kind))).status_code == 200


# --- /v1/overview ------------------------------------------------------------------------------


async def test_overview_lists_outcomes_and_cards_without_private_text(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add(
        GoalRow("G-00000001", "الصحة الجسدية", date(2035, 12, 14), "active", "مسار"),
        GoalRow("G-00000002", "الصحة النفسية العالية", date(2035, 12, 14), "active", "مسار"),
        milestone("a", "G-00000001", due=date(2026, 12, 20), done=True),
        milestone("b", "G-00000001", due=date(2027, 2, 1), cycle=2),
    )
    await backend.add_card(
        CardRow(PREFIX + "card", "بطاقة الصحة", "نشطة", ("G-00000001", "G-00000002")),
        {"السبب العميق": "نص شخصي لا يُقرأ"},
    )
    response = await client.get("/v1/overview", headers=auth())
    assert response.status_code == 200, response.text
    body = response.json()
    assert "نص شخصي" not in response.text
    outcomes = {o["code"]: o for o in body["outcomes"]}
    assert outcomes["G-00000001"] == {
        "code": "G-00000001",
        "title": "الصحة الجسدية",
        "track": "مسار",
        "target_date": "2035-12-14",
        "status": "active",
        "milestones_total": 2,
        "milestones_done": 1,
        "completion": 0.5,
        "next_milestone": {
            "page_id": PREFIX + "b",
            "title": "محطة b",
            "due_date": "2027-02-01",
            "cycle_no": 2,
        },
        "habits": [],
    }
    assert outcomes["G-00000002"]["completion"] is None
    cards = [c for c in body["cards"] if c["page_id"].startswith(PREFIX)]
    assert cards == [
        {
            "page_id": PREFIX + "card",
            "title": "بطاقة الصحة",
            "status": "نشطة",
            "outcome_codes": ["G-00000001", "G-00000002"],
            "habits": [],
            "habits_adherence_avg": None,
        }
    ]


async def test_today_shows_how_far_the_period_has_come(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add(
        habit("weekly", kind="count", unit="session", target_per_period=Decimal(4), period="week"),
        habit("month", kind="duration", unit="min", target_per_period=Decimal(300), period="month"),
        log("weekly", day=date(2026, 11, 8), value="1"),  # Sunday: the week started
        log("weekly", day=date(2026, 11, 7), value="5"),  # the week before
        log("month", day=date(2026, 11, 2), value="100"),
        log("month", day=date(2026, 10, 31), value="900"),  # the month before
    )
    body = (await client.get("/v1/today", headers=auth())).json()
    due = {h["code"]: h for h in body["habits_due"] if h["code"].startswith(PREFIX)}
    weekly = due[PREFIX + "weekly"]
    assert weekly["done_today"] is False
    # 1 of 4; 2 of 7 days elapsed before today (no log today) and 5 days left, today included
    assert weekly["period_progress"] == {
        "done": 1.0,
        "target": 4.0,
        "completion": 0.25,
        "reached": False,
        "expected": 4 * 2 / 7,
        "on_track": False,
        "need_per_day": 3 / 5,
    }
    month = due[PREFIX + "month"]["period_progress"]
    # the habit started on 2026-11-01, so November is a full month: 100 of 300
    assert (month["done"], month["target"], month["need_per_day"]) == (100.0, 300.0, 200 / 21)


async def test_overview_cards_carry_their_habits_and_the_average_adherence(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    card = PREFIX + "card"
    await backend.add(
        habit("a", goal_ref=card, start_day=date(2026, 11, 7)),
        habit(
            "b",
            goal_ref=card,
            kind="count",
            unit="session",
            target_per_period=Decimal(3),
            period="week",
            start_day=DAY,
        ),
        habit("c", goal_ref=PREFIX + "other", start_day=date(2026, 11, 7)),
        habit("d"),
        log("a", day=date(2026, 11, 7)),
        log("a", day=date(2026, 11, 8)),
        log("a", day=date(2026, 11, 9), status="missed"),
        log("c", day=date(2026, 11, 7)),
    )
    await backend.add_card(CardRow(card, "بطاقة", None, ("G-00000001",)), {})
    await backend.add_card(CardRow(PREFIX + "empty", "بطاقة بلا عادات", None, ()), {})
    body = (await client.get("/v1/overview", headers=auth())).json()
    cards = {c["page_id"]: c for c in body["cards"] if c["page_id"].startswith(PREFIX)}
    assert cards[card]["habits"] == [
        {"code": PREFIX + "a", "title_ar": "عادة a", "adherence": 2 / 3, "total_done": 2.0},
        {"code": PREFIX + "b", "title_ar": "عادة b", "adherence": None, "total_done": 0.0},
    ]
    assert cards[card]["habits_adherence_avg"] == 2 / 3
    assert (cards[PREFIX + "empty"]["habits"], cards[PREFIX + "empty"]["habits_adherence_avg"]) == (
        [],
        None,
    )


def test_cards_average_only_the_habits_with_an_adherence() -> None:
    card = CardRow("p", "بطاقة", None, ())
    rows = [
        habit("x", goal_ref="p", start_day=date(2026, 11, 8)),
        habit("y", goal_ref="p", start_day=date(2026, 11, 8)),
        habit("z", goal_ref="p", start_day=DAY),
    ]
    logs = [log("x", day=date(2026, 11, 8)), log("x", day=date(2026, 11, 9))]
    (out,) = build_cards([card], rows, logs, DAY, "sun")
    assert [h.adherence for h in out.habits] == [1.0, 0.0, None]
    assert out.habits_adherence_avg == 0.5


async def test_archived_habits_are_not_linked() -> None:
    reader = InMemoryTodayReader(
        habits=[habit("x", goal_ref="p"), habit("y", goal_ref="p"), habit("z")],
        inactive={PREFIX + "y"},
    )
    assert [h.code for h in await reader.linked_habits()] == [PREFIX + "x"]


def test_no_unit_is_the_empty_string_as_in_the_habit_routes() -> None:
    (due,) = build_habits_due(DAY, [habit("a")], [], "sun")
    assert due.unit == ""


async def test_overview_reads_only_the_logs_of_linked_habits() -> None:
    card = PREFIX + "card"
    reader = InMemoryTodayReader(
        habits=[habit("a", goal_ref=card), habit("b", start_day=date(2000, 1, 1))],
        logs=[log("a"), log("b", day=date(2000, 1, 1))],
    )
    linked = await reader.linked_habits()
    logs = await reader.habit_logs_of([h.code for h in linked], date(2000, 1, 1), DAY)
    assert [lg.habit_code for lg in logs] == [PREFIX + "a"]


async def test_overview_answers_for_the_widest_linked_habits(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    card = PREFIX + "card"
    widest = {"start_day": date(2000, 1, 1), "end_day": date(2099, 12, 31), "goal_ref": card}
    await backend.add(
        habit("daily", **widest),
        habit(
            "weekly",
            kind="count",
            unit="session",
            target_per_period=Decimal(3),
            period="week",
            **widest,
        ),
        habit(
            "monthly",
            kind="duration",
            unit="min",
            target_per_period=Decimal(600),
            period="month",
            **widest,
        ),
        log("daily"),
    )
    await backend.add_card(CardRow(card, "بطاقة", None, ()), {})
    response = await client.get("/v1/overview", headers=auth())
    assert response.status_code == 200, response.text
    today = await client.get("/v1/today", headers=auth())
    assert today.status_code == 200, today.text


def test_today_contract_carries_a_typed_insight_not_a_list_of_strings() -> None:
    config = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib", jwt_secret=SecretStr(SECRET)
    )
    schema = create_app(settings=config, devices=InMemoryDeviceStore()).openapi()
    today = schema["components"]["schemas"]["TodayOut"]
    assert "priorities" not in today["properties"]
    refs = {
        option.get("$ref") or option.get("type")
        for option in today["properties"]["insight"]["anyOf"]
    }
    # since task 18 the stored morning insight, with its cards and days (design §7.2)
    assert refs == {"#/components/schemas/InsightOut", "null"}
    assert "insight" in today["required"]


async def test_today_status_today_value_today_and_anchor(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add(
        habit(
            "skip-me",
            anchor="after_wake",
            outcome="G-00000001",
            goal_ref=PREFIX + "card",
        ),
        habit(
            "dur-25",
            kind="duration",
            unit="min",
            target_per_period=Decimal(25),
            anchor="before_sleep",
        ),
        log("skip-me", status="skip"),
        log("dur-25", status="done", value="25"),
    )
    res = await client.get("/v1/today", headers=auth())
    assert res.status_code == 200, res.text
    due = {h["code"]: h for h in res.json()["habits_due"] if h["code"].startswith(PREFIX)}
    skipped = due[PREFIX + "skip-me"]
    assert skipped["status_today"] == "skip"
    assert skipped["done_today"] is False
    assert skipped["value_today"] is None
    assert skipped["anchor"] == "after_wake"
    assert skipped["outcome"] == "G-00000001"
    assert skipped["goal_ref"] == PREFIX + "card"

    dur = due[PREFIX + "dur-25"]
    assert dur["status_today"] == "done"
    assert dur["done_today"] is True
    assert dur["value_today"] == 25.0
    assert dur["anchor"] == "before_sleep"


async def test_overview_links_outcome_habits_and_milestone_card_habits(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    card_c = PREFIX + "C"
    ms_m = PREFIX + "M"
    await backend.add(
        GoalRow("G-00000007", "الاستقلال المالي", date(2035, 12, 14), "active", "المال"),
        milestone("M", "G-00000007", card_page_ids=(card_c,)),
        habit(
            "sys-o7",
            title_ar="عادة نظامية sys-o7",
            outcome="G-00000007",
            start_day=date(2026, 11, 8),
        ),
        habit("ms-habit", goal_ref=ms_m, start_day=date(2026, 11, 8)),
        log("sys-o7", day=date(2026, 11, 8), status="done"),
        log("ms-habit", day=date(2026, 11, 8), status="done"),
        log("ms-habit", day=date(2026, 11, 9), status="done"),
    )
    await backend.add_card(CardRow(card_c, "بطاقة C", "نشطة", ("G-00000007",)), {})

    res = await client.get("/v1/overview", headers=auth())
    assert res.status_code == 200, res.text
    body = res.json()

    outcomes = {o["code"]: o for o in body["outcomes"]}
    assert outcomes["G-00000007"]["track"] == "المال"
    assert [
        h["code"] for h in outcomes["G-00000007"]["habits"] if h["code"].startswith(PREFIX)
    ] == [PREFIX + "sys-o7"]
    sys_o7 = next(h for h in outcomes["G-00000007"]["habits"] if h["code"] == PREFIX + "sys-o7")
    assert sys_o7["total_done"] == 1.0

    cards = {c["page_id"]: c for c in body["cards"] if c["page_id"].startswith(PREFIX)}
    assert cards[card_c]["habits"] == [
        {
            "code": PREFIX + "ms-habit",
            "title_ar": "عادة ms-habit",
            "adherence": 1.0,
            "total_done": 2.0,
        }
    ]


async def test_today_abstain_habit_polarity_and_progress(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    # Abstain habit without slip
    await backend.add(
        habit("clean", title_ar="امتناع نقي", polarity="abstain", start_day=date(2026, 11, 1)),
    )
    res = await client.get("/v1/today", headers=auth())
    assert res.status_code == 200, res.text
    h = next(item for item in res.json()["habits_due"] if item["code"] == PREFIX + "clean")
    assert h["polarity"] == "abstain"
    assert h["done_today"] is False
    assert h["period_progress"]["reached"] is True
    assert h["period_progress"]["need_per_day"] is None  # meaningless for an abstain habit

    # Now record a slip event today (status="done")
    await backend.add(log("clean", day=DAY, status="done", value="1"))
    res_slip = await client.get("/v1/today", headers=auth())
    assert res_slip.status_code == 200, res_slip.text
    h_slip = next(
        item for item in res_slip.json()["habits_due"] if item["code"] == PREFIX + "clean"
    )
    assert h_slip["polarity"] == "abstain"
    assert h_slip["done_today"] is True
    assert h_slip["period_progress"]["reached"] is False
    assert h_slip["period_progress"]["need_per_day"] is None
