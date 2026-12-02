"""One backend for the goals tests: memory objects or Postgres rows behind the same calls.

`GoalsBackend` builds what a test needs (outcomes, milestones, cards, KPIs, habits, logs, tasks,
indicators) and hands the app the stores to read them back. The Postgres backend writes real
rows of the goal tables and the rest of the yawmi schema, tracks what it wrote and removes it
afterwards; the habits it did not create (the seed) are paused, so a test counts only its own,
and put back. A card or a milestone made by key `k` is stored with the external id `t13_k`, so
its `page_id` is that text, as the memory backend's is.
"""

import os
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import pytest
from db_schema import (
    create_owner_pool,
    ensure_latest_schema,
    install_api_pool,
    owner_db,
    uninstall_api_pool,
)
from fastapi import FastAPI

from yawmi.events.project import GoalTaskMark
from yawmi.events.store import _MARK_GOAL_TASK as MARK_GOAL_TASK
from yawmi.events.store import goal_task_mark_args
from yawmi.goals.child_weights_store import AsyncpgChildWeightStore, InMemoryChildWeightStore
from yawmi.goals.contract import SourceTodayReader
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.goals.memory import InMemoryGoalsReader, InMemoryGoalTaskStore
from yawmi.goals.rows import (
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.goals.service import GoalSources
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore
from yawmi.indicators.memory import InMemoryIndicatorStore
from yawmi.indicators.models import IndicatorIO
from yawmi.indicators.store import AsyncpgIndicatorStore
from yawmi.today.memory import InMemoryTodayReader
from yawmi.today.reader import (
    AsyncpgTodayReader,
    CardRow,
    CycleRow,
    GoalRow,
    HabitRow,
    LogRow,
    MilestoneRow,
)

PREFIX = "t13_"
IN_CI = bool(os.environ.get("CI"))
KPI_CODES = [
    "workshops_total",
    "books_total",
    "daily_avg",
    "walks_week",
    "sessions_a",
    "level_points",
]
OUTCOMES = [f"G-{n:08x}" for n in range(1, 13)]
LONG_AGO = datetime(2026, 1, 1, tzinfo=UTC)


def card_target_date(text: object) -> date | None:
    """The date in the first ten characters of a card's `المستهدف` text, else `None`."""
    if not isinstance(text, str):
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


async def open_goals_pool() -> asyncpg.Pool:
    """A pool on the test database (fixtures written as the owner), at the latest migration."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    pool = await create_owner_pool(url)
    await ensure_schema(pool)
    return pool


async def ensure_schema(pool: asyncpg.Pool) -> None:
    """Every migration, the latest included (`db_schema`)."""
    await ensure_latest_schema(pool)


def habit_row(code: str, **extra: Any) -> HabitRow:
    return HabitRow(
        code=PREFIX + code,
        title_ar=extra.get("title", "عادة " + code),
        kind=extra.get("kind", "boolean"),
        unit=extra.get("unit"),
        target_per_period=Decimal(str(extra.get("target", 1))),
        period=extra.get("period", "day"),
        schedule_kind=extra.get("schedule_kind", "every_day"),
        weekday_mask=extra.get("weekday_mask"),
        every_n=None,
        anchor_day=None,
        start_day=extra.get("start", date(2026, 10, 31)),
        end_day=extra.get("end"),
        goal_ref=extra.get("goal_ref"),
        outcome=extra.get("outcome"),
        anchor="free",
        polarity=extra.get("polarity", "build"),
    )


class GoalsBackend:
    """Common calls; `memory` or Postgres by the subclass."""

    today: Any
    goals: Any
    tasks: Any
    indicators: Any
    weights: Any = None

    def sources(self) -> GoalSources:
        return GoalSources(
            goals=self.goals,
            today=self.today,
            tasks=self.tasks,
            indicators=self.indicators,
            weights=self.weights,
        )

    def install(self, app: FastAPI) -> None:  # memory backend overrides
        pass

    async def pause_other_habits(self) -> None:
        pass

    async def setup(self) -> None:
        pass

    async def cleanup(self) -> None:
        pass

    async def outcome(self, code: str, **kw: Any) -> None:
        raise NotImplementedError

    async def milestone(self, key: str, outcome: str | None, **kw: Any) -> str:
        raise NotImplementedError

    async def card(self, key: str, **kw: Any) -> str:
        raise NotImplementedError

    async def cycle(self, no: int, start: date, end: date, review_end: date) -> None:
        raise NotImplementedError

    async def kpi(self, code: str, goal_code: str | None, **kw: Any) -> None:
        raise NotImplementedError

    async def reading(self, code: str, day: date, value: float) -> None:
        raise NotImplementedError

    async def habit(self, code: str, **kw: Any) -> str:
        raise NotImplementedError

    async def log(self, code: str, day: date, value: float | None, status: str = "done") -> None:
        raise NotImplementedError

    async def put_indicator(self, **kw: Any) -> None:
        values: dict[str, Any] = {
            "subject_kind": "goal",
            "source": "tasks",
            "measure": "completion",
            "period": "all",
            "display": "ring",
        }
        await self.indicators.put(IndicatorIO(**{**values, **kw}))

    async def mark_from_event(self, task_id: UUID, done: bool, logged_at: datetime) -> None:
        """A `goal_task_set` event reaches the task, by the rule of the events projection."""
        raise NotImplementedError

    async def task(self, goal_ref: str, title: str, *, done: bool = False) -> str:
        created = await self.tasks.create(goal_ref, title, None, LONG_AGO)
        if done:
            await self.tasks.patch(created.id, {"done": True}, LONG_AGO)
        return str(created.id)


class MemoryGoals(GoalsBackend):
    kind = "memory"

    def __init__(self) -> None:
        self.today = InMemoryTodayReader()
        self.goals = InMemoryGoalsReader()
        self.tasks = InMemoryGoalTaskStore()
        self.indicators = InMemoryIndicatorStore()
        self.weights = InMemoryChildWeightStore()

    def install(self, app: FastAPI) -> None:
        app.state.today = self.today
        app.state.goals = self.goals
        app.state.goal_tasks = self.tasks
        app.state.indicators = self.indicators
        app.state.goal_child_weights = self.weights

    async def mark_from_event(self, task_id: UUID, done: bool, logged_at: datetime) -> None:
        await self.tasks.mark_from_event(task_id, done, logged_at)

    async def outcome(self, code: str, **kw: Any) -> None:
        self.goals.outcome_rows.append(
            OutcomeRow(
                code=code,
                title=kw.get("title", "مخرج " + code),
                track=kw.get("track", "المسار"),
                target_date=kw.get("target", date(2035, 12, 31)),
                acceptance=kw.get("acceptance", "معيار " + code),
                status=kw.get("status", "active"),
            )
        )
        o = self.goals.outcome_rows[-1]
        self.today.goal_rows.append(GoalRow(o.code, o.title, o.target_date, o.status, o.track))

    async def milestone(self, key: str, outcome: str | None, **kw: Any) -> str:
        page_id = PREFIX + key
        self.today.milestone_rows.append(
            MilestoneRow(
                page_id=page_id,
                title=kw.get("title", "محطة " + key),
                outcome_code=outcome,
                cycle_no=kw.get("cycle"),
                due_date=kw.get("due"),
                done=kw.get("done", False),
                card_page_ids=tuple(PREFIX + c for c in kw.get("cards", ())),
                updated_at=kw.get("edited"),
            )
        )
        self.goals.milestone_rows.append(
            MilestoneFullRow(
                page_id=page_id,
                title=kw.get("title", "محطة " + key),
                outcome_code=outcome,
                card_page_ids=tuple(PREFIX + c for c in kw.get("cards", ())),
                cycle_no=kw.get("cycle"),
                due_date=kw.get("due"),
                done=kw.get("done", False),
                criterion=kw.get("criterion"),
                evidence=kw.get("evidence"),
                updated_at=kw.get("edited"),
            )
        )
        return page_id

    async def card(self, key: str, **kw: Any) -> str:
        page_id = PREFIX + key
        self.today.card_rows.append(
            CardRow(
                page_id=page_id,
                title=kw.get("title", "بطاقة " + key),
                status=kw.get("status"),
                outcome_codes=tuple(kw.get("outcomes", ())),
                updated_at=kw.get("edited"),
            )
        )
        self.goals.card_rows.append(
            CardFullRow(
                page_id=page_id,
                title=kw.get("title", "بطاقة " + key),
                status=kw.get("status"),
                outcome_codes=tuple(kw.get("outcomes", ())),
                updated_at=kw.get("edited"),
            )
        )
        props = kw.get("props") or {}
        raw = props.get("المستهدف")
        text = raw.get("start") if isinstance(raw, dict) else raw
        nxt = props.get("الخطوة التالية")
        self.goals.card_field_rows.append(
            CardFieldsRow(
                page_id=page_id,
                target_date=card_target_date(text),
                next_step=nxt if isinstance(nxt, str) else None,
            )
        )
        return page_id

    async def cycle(self, no: int, start: date, end: date, review_end: date) -> None:
        self.goals.cycle_rows.append(
            CycleFullRow(no, 1, start, end, end, review_end, "موضوع", "بوابة")
        )
        self.today.cycle_rows.append(CycleRow(no, start, end, review_end))

    async def kpi(self, code: str, goal_code: str | None, **kw: Any) -> None:
        self.goals.kpi_rows.append(
            KpiRow(
                code=code,
                name=kw.get("name", "مؤشر " + code),
                unit=kw.get("unit", "ورشة"),
                direction=kw.get("direction", "up"),
                target=Decimal(str(kw["target"])) if kw.get("target") is not None else None,
                frequency=kw.get("frequency", "cycle"),
                goal_code=goal_code,
            )
        )

    async def reading(self, code: str, day: date, value: float) -> None:
        self.goals.reading_rows.append(ReadingRow(code, day, Decimal(str(value))))

    async def habit(self, code: str, **kw: Any) -> str:
        row = habit_row(code, **kw)
        self.today.habits.append(row)
        return row.code

    async def log(self, code: str, day: date, value: float | None, status: str = "done") -> None:
        self.today.logs.append(
            LogRow(PREFIX + code, day, None if value is None else Decimal(str(value)), status)
        )


class PostgresGoals(GoalsBackend):
    kind = "postgres"

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.goals = LocalGoalsSource(owner_db(pool))
        self.today = SourceTodayReader(AsyncpgTodayReader(owner_db(pool)), self.goals)
        self.tasks = AsyncpgGoalTaskStore(owner_db(pool))
        self.indicators = AsyncpgIndicatorStore(owner_db(pool))
        self.weights = AsyncpgChildWeightStore(owner_db(pool))
        self.paused: list[str] = []
        self.cycles: list[int] = []
        self.links: dict[str, list[str]] = {}  # milestone key -> the card keys it names

    async def setup(self) -> None:
        await self.cleanup()

    async def pause_other_habits(self) -> None:
        rows = await self.pool.fetch(
            "UPDATE yawmi.habits SET active = false WHERE code NOT LIKE $1 AND active"
            " RETURNING code",
            PREFIX + "%",
        )
        self.paused.extend(r["code"] for r in rows)

    async def cleanup(self) -> None:
        like = PREFIX + "%"
        pool = self.pool
        await pool.execute("DELETE FROM yawmi.habit_logs WHERE habit_code LIKE $1", like)
        await pool.execute("DELETE FROM yawmi.habits WHERE code LIKE $1", like)
        for code in self.paused:
            await pool.execute("UPDATE yawmi.habits SET active = true WHERE code = $1", code)
        self.paused.clear()
        self.links.clear()
        for table in (
            "goal_child_weights",
            "milestone_cards",
            "card_outcomes",
            "kpi_readings",
            "kpis",
            "milestones",
            "cards",
            "cycles",
            "goal_changes",
            "outcomes",
        ):
            await pool.execute(f"DELETE FROM yawmi.{table}")
        await pool.execute("DELETE FROM yawmi.indicators WHERE subject_kind = 'goal'")
        await pool.execute(
            "DELETE FROM yawmi.goal_tasks WHERE goal_ref LIKE $1 OR goal_ref LIKE 'G-%'", like
        )
        await pool.execute("DELETE FROM yawmi.notice_sends")

    async def mark_from_event(self, task_id: UUID, done: bool, logged_at: datetime) -> None:
        mark = GoalTaskMark(event_id=uuid4(), task_id=task_id, done=done, logged_at=logged_at)
        await self.pool.execute(MARK_GOAL_TASK, *goal_task_mark_args(mark))

    async def outcome(self, code: str, **kw: Any) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, status)"
            " VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id, code) DO UPDATE SET"
            " title = excluded.title, track = excluded.track, target_date = excluded.target_date,"
            " acceptance = excluded.acceptance, status = excluded.status",
            code,
            kw.get("title", "مخرج " + code),
            kw.get("track", "المسار"),
            kw.get("target", date(2035, 12, 31)),
            kw.get("acceptance", "معيار " + code),
            kw.get("status", "active"),
        )

    async def _ensure(self, outcome: str | None = None, cycle: int | None = None) -> None:
        """The outcome and the cycle a row names exist (the tables hold foreign keys)."""
        if outcome is not None:
            await self.pool.execute(
                "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
                " VALUES ($1, $2, 'المسار', '2035-12-31', 'معيار') ON CONFLICT DO NOTHING",
                outcome,
                "مخرج " + outcome,
            )
        if cycle is not None:
            await self.pool.execute(
                "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
                " review_end, theme, gate) VALUES ($1, 1, '2026-10-31', '2026-12-11', '2026-12-11',"
                " '2026-12-18', 'موضوع', 'بوابة') ON CONFLICT DO NOTHING",
                cycle,
            )

    async def _link(self, milestone_key: str) -> None:
        """The cards of a milestone that exist now (a card made later links when it is made)."""
        await self.pool.execute(
            "INSERT INTO yawmi.milestone_cards (milestone_id, card_id)"
            " SELECT m.id, c.id FROM yawmi.milestones m, yawmi.cards c"
            " WHERE m.external_id = $1 AND c.external_id = ANY($2) ON CONFLICT DO NOTHING",
            PREFIX + milestone_key,
            [PREFIX + c for c in self.links.get(milestone_key, ())],
        )

    async def milestone(self, key: str, outcome: str | None, **kw: Any) -> str:
        page_id = PREFIX + key
        await self._ensure(outcome, kw.get("cycle"))
        await self.pool.execute(
            "INSERT INTO yawmi.milestones (id, title, outcome, cycle_no, due_date, done,"
            " criterion, evidence, external_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            uuid4(),
            kw.get("title", "محطة " + key),
            outcome,
            kw.get("cycle"),
            kw.get("due"),
            kw.get("done", False),
            kw.get("criterion"),
            kw.get("evidence"),
            page_id,
        )
        self.links[key] = list(kw.get("cards", ()))
        await self._link(key)
        return page_id

    async def card(self, key: str, **kw: Any) -> str:
        page_id = PREFIX + key
        props = kw.get("props") or {}
        raw = props.get("المستهدف")
        text = raw.get("start") if isinstance(raw, dict) else raw
        nxt = props.get("الخطوة التالية")
        card_id = uuid4()
        await self.pool.execute(
            "INSERT INTO yawmi.cards (id, title, status, target_date, next_step, external_id)"
            " VALUES ($1, $2, $3, $4, $5, $6)",
            card_id,
            kw.get("title", "بطاقة " + key),
            kw.get("status"),
            card_target_date(text),
            nxt if isinstance(nxt, str) else None,
            page_id,
        )
        for code in kw.get("outcomes", ()):
            await self._ensure(code)
            await self.pool.execute(
                "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2)", card_id, code
            )
        for milestone_key in [k for k, cards in self.links.items() if key in cards]:
            await self._link(milestone_key)
        return page_id

    async def cycle(self, no: int, start: date, end: date, review_end: date) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
            " review_end, theme, gate) VALUES ($1, 1, $2, $3, $3, $4, 'موضوع', 'بوابة')",
            no,
            start,
            end,
            review_end,
        )
        self.cycles.append(no)

    async def kpi(self, code: str, goal_code: str | None, **kw: Any) -> None:
        await self._ensure(goal_code)
        await self.pool.execute(
            "INSERT INTO yawmi.kpis (code, name, unit, direction, target, frequency, goal_code)"
            " VALUES ($1, $2, $3, $4, $5, $6, $7)",
            code,
            kw.get("name", "مؤشر " + code),
            kw.get("unit", "ورشة"),
            kw.get("direction", "up"),
            Decimal(str(kw["target"])) if kw.get("target") is not None else None,
            kw.get("frequency", "cycle"),
            goal_code,
        )

    async def reading(self, code: str, day: date, value: float) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value, source)"
            " VALUES ($1, $2, $3, $4, $5)",
            uuid4(),
            code,
            day,
            Decimal(str(value)),
            f"src-{uuid4().hex[:6]}",
        )

    async def habit(self, code: str, **kw: Any) -> str:
        row = habit_row(code, **kw)
        await self.pool.execute(
            "INSERT INTO yawmi.habits (code, title_ar, kind, unit, target_per_period, period,"
            " schedule_kind, weekday_mask, every_n, anchor_day, start_day, end_day, goal_ref,"
            " outcome, anchor, created_by, polarity) VALUES"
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
        return row.code

    async def log(self, code: str, day: date, value: float | None, status: str = "done") -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.habit_logs (id, habit_code, day, value, status, source, logged_at)"
            " VALUES ($1, $2, $3, $4, $5, $6, now())",
            uuid4(),
            PREFIX + code,
            day,
            None if value is None else Decimal(str(value)),
            status,
            f"src-{uuid4().hex[:6]}",
        )


@pytest.fixture(params=["memory", "postgres"])
async def goals_backend(request: pytest.FixtureRequest) -> AsyncIterator[GoalsBackend]:
    if request.param == "memory":
        yield MemoryGoals()
        return
    pool = await open_goals_pool()
    api = await install_api_pool()
    pg = PostgresGoals(pool)
    await pg.setup()
    try:
        yield pg
    finally:
        await uninstall_api_pool(api)
        await pg.cleanup()
        await pool.close()
