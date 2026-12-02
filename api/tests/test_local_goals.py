"""The goals source (`yawmi.goals.local_store.LocalGoalsSource`) over the user's own tables.

A plan is written to the goal tables (`yawmi.*`, migration 0004) and `load_goals` reads it back
through the source: the whole read model, and the resolution of a reference whether it is the
external id a row still carries, the local uuid, or an old reference that `yawmi.goal_ref_map`
maps. Postgres only: the source has no memory twin.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from decimal import Decimal
from uuid import UUID, uuid4

import asyncpg
import pytest
from goals_harness import open_goals_pool

from yawmi.goals.child_weights_store import AsyncpgChildWeightStore
from yawmi.goals.contract import SourceTodayReader
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.goals.service import GoalSources, load_goals
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore
from yawmi.indicators.store import AsyncpgIndicatorStore
from yawmi.today.reader import AsyncpgTodayReader

TODAY = date(2026, 11, 10)
PREFIX = "t31_"
KPIS = [PREFIX + "workshops", PREFIX + "books"]
# children first: the foreign keys of 0004
LOCAL_TABLES = (
    "goal_child_weights",
    "kpi_readings",
    "kpis",
    "milestone_cards",
    "card_outcomes",
    "milestones",
    "cards",
    "goal_ref_map",
    "import_items",
    "import_runs",
    "goal_changes",
    "outcomes",
    "cycles",
)


async def ensure_local_tables(pool: asyncpg.Pool) -> None:
    """The latest schema holds the goal tables (`open_goals_pool` applied every migration)."""
    assert await pool.fetchval("SELECT to_regclass('yawmi.cards') IS NOT NULL")


async def clear_local_tables(pool: asyncpg.Pool) -> None:
    for table in LOCAL_TABLES:
        await pool.execute(f"DELETE FROM yawmi.{table}")


@pytest.fixture
async def pg_pool() -> AsyncIterator[asyncpg.Pool]:
    pool = await open_goals_pool()
    await clear_local_tables(pool)
    try:
        yield pool
    finally:
        await clear_local_tables(pool)
        await pool.close()


@asynccontextmanager
async def open_parity_pool() -> AsyncIterator[asyncpg.Pool]:
    """A pool on the test database at the latest migration, the goal tables cleared before and
    after (what the tests of the weights and the custom outcomes build on)."""
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    await clear_local_tables(pool)
    try:
        yield pool
    finally:
        await clear_local_tables(pool)
        await pool.close()


def sources(pool: asyncpg.Pool, goals: LocalGoalsSource) -> GoalSources:
    return GoalSources(
        goals=goals,
        today=SourceTodayReader(AsyncpgTodayReader(pool), goals),
        tasks=AsyncpgGoalTaskStore(pool),
        weights=AsyncpgChildWeightStore(pool),
        indicators=AsyncpgIndicatorStore(pool),
    )


async def seed_outcome(pool: asyncpg.Pool, code: str, title: str, target: date) -> None:
    await pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, status)"
        " VALUES ($1, $2, 'المسار', $3, $4, 'active')",
        code,
        title,
        target,
        "معيار " + code,
    )


async def seed_cycle(pool: asyncpg.Pool, no: int, start: date, end: date) -> None:
    await pool.execute(
        "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
        " review_end, theme, gate) VALUES ($1, 1, $2, $3, $3, $3, 'موضوع', 'بوابة')",
        no,
        start,
        end,
    )


async def seed_card(
    pool: asyncpg.Pool,
    title: str,
    outcomes: list[str],
    *,
    target: date | None = None,
    next_step: str | None = None,
    status: str | None = None,
) -> UUID:
    card_id = uuid4()
    await pool.execute(
        "INSERT INTO yawmi.cards (id, title, status, target_date, next_step)"
        " VALUES ($1, $2, $3, $4, $5)",
        card_id,
        title,
        status,
        target,
        next_step,
    )
    for code in outcomes:
        await pool.execute(
            "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2)", card_id, code
        )
    return card_id


async def seed_milestone(
    pool: asyncpg.Pool,
    title: str,
    outcome: str | None,
    cards: dict[str, UUID],
    *,
    cycle: int | None = None,
    due: date | None = None,
    done: bool = False,
    criterion: str | None = None,
    evidence: str | None = None,
) -> None:
    milestone_id = uuid4()
    await pool.execute(
        "INSERT INTO yawmi.milestones (id, title, outcome, cycle_no, due_date, done, criterion,"
        " evidence) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        milestone_id,
        title,
        outcome,
        cycle,
        due,
        done,
        criterion,
        evidence,
    )
    for card_id in cards.values():
        await pool.execute(
            "INSERT INTO yawmi.milestone_cards (milestone_id, card_id) VALUES ($1, $2)",
            milestone_id,
            card_id,
        )


async def seed_kpi(
    pool: asyncpg.Pool, code: str, goal: str, target: str, readings: list[tuple[date, str]]
) -> None:
    await pool.execute(
        "INSERT INTO yawmi.kpis (code, name, unit, direction, target, frequency, goal_code)"
        " VALUES ($1, $2, 'ورشة', 'up', $3, 'cycle', $4)",
        code,
        "مؤشر " + code,
        Decimal(target),
        goal,
    )
    for day, value in readings:
        await pool.execute(
            "INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value)"
            " VALUES ($1, $2, $3, $4)",
            uuid4(),
            code,
            day,
            Decimal(value),
        )


async def test_the_whole_plan_reads_back_from_the_goal_tables(pg_pool: asyncpg.Pool) -> None:
    pool = pg_pool
    await seed_outcome(pool, "G-00000001", "المخرج الأول", date(2027, 6, 30))
    await seed_outcome(pool, "G-00000002", "المخرج الثاني", date(2035, 12, 31))
    await seed_cycle(pool, 51, date(2026, 10, 31), date(2026, 12, 11))
    await seed_cycle(pool, 52, date(2026, 12, 19), date(2027, 1, 29))
    a = await seed_card(
        pool,
        "بطاقة أ",
        ["G-00000001", "G-00000002"],
        target=date(2027, 3, 1),
        next_step="الخطوة التالية",
        status="جارية",
    )
    b = await seed_card(pool, "بطاقة ب", ["G-00000002"])
    await seed_milestone(
        pool,
        "محطة منجزة",
        "G-00000001",
        {"card_a": a, "card_b": b},
        cycle=51,
        due=date(2026, 11, 5),
        done=True,
        criterion="المعيار",
        evidence="الدليل",
    )
    await seed_milestone(pool, "محطة متأخرة", "G-00000001", {"card_a": a}, due=date(2026, 11, 8))
    await seed_milestone(pool, "محطة بلا موعد", "G-00000002", {}, cycle=52)
    await seed_kpi(
        pool, KPIS[0], "G-00000001", "12", [(date(2026, 11, 2), "1"), (date(2026, 11, 9), "3")]
    )
    await seed_kpi(pool, KPIS[1], "G-00000002", "24", [])

    out = await load_goals(sources(pool, LocalGoalsSource(pool)), TODAY, "sun")

    assert [o.code for o in out.outcomes] == ["G-00000001", "G-00000002"]
    assert len(out.milestones) == 3 and len(out.cards) == 2 and len(out.cycles) == 2
    first = out.outcomes[0]
    assert first.milestones_total == 2 and first.milestones_done == 1
    assert [m.overdue_days for m in out.milestones if m.title == "محطة متأخرة"] == [2]
    card = next(c for c in out.cards if c.title == "بطاقة أ")
    assert card.target_date == date(2027, 3, 1) and card.next_step == "الخطوة التالية"
    assert card.outcome_codes == ["G-00000001", "G-00000002"]


async def test_the_source_resolves_the_uuid_the_external_id_and_an_old_reference(
    pg_pool: asyncpg.Pool,
) -> None:
    pool = pg_pool
    local_source = LocalGoalsSource(pool)
    await pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-00000001', 'المخرج', 'المسار', '2027-06-30', 'معيار')"
    )
    card_uuid = uuid4()
    await pool.execute(
        "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, 'بطاقة', 'legacy-card-1')",
        card_uuid,
    )
    await pool.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'G-00000001')", card_uuid
    )
    await pool.execute(
        "INSERT INTO yawmi.goal_ref_map (old_ref, target_kind, new_ref)"
        " VALUES ('old-card-9', 'card', $1)",
        str(card_uuid),
    )
    local_only = uuid4()  # made here: no external id, its page id is its uuid
    await pool.execute("INSERT INTO yawmi.cards (id, title) VALUES ($1, 'بطاقة محلية')", local_only)

    assert await local_source.resolve_ref("legacy-card-1") == "legacy-card-1"
    assert await local_source.resolve_ref(str(card_uuid)) == "legacy-card-1"
    assert await local_source.resolve_ref("old-card-9") == "legacy-card-1"
    assert await local_source.resolve_ref(str(local_only)) == str(local_only)
    assert await local_source.resolve_ref("G-00000001") == "G-00000001"
    assert await local_source.resolve_ref("no-such-ref") is None
    by_uuid = await local_source.card(str(card_uuid))
    by_external = await local_source.card("legacy-card-1")
    assert by_uuid is not None and by_external is not None
    assert by_uuid == by_external
    assert by_uuid.title == "بطاقة" and by_uuid.outcome_codes == ("G-00000001",)
    assert await local_source.card("no-such-ref") is None
    assert [c.page_id for c in await local_source.cards()] == ["legacy-card-1", str(local_only)]


async def test_a_users_readings_are_the_ones_the_source_reads(pg_pool: asyncpg.Pool) -> None:
    pool = pg_pool
    await seed_outcome(pool, "G-00000001", "المخرج", date(2027, 6, 30))
    await seed_kpi(
        pool, KPIS[0], "G-00000001", "12", [(date(2026, 11, 2), "1"), (date(2026, 11, 9), "3")]
    )
    source = LocalGoalsSource(pool)
    assert (await source.latest_readings())[KPIS[0]].value == Decimal(3)
    assert [r.value for r in await source.readings(KPIS[0], date(2026, 11, 1), TODAY)] == [
        Decimal(1),
        Decimal(3),
    ]
