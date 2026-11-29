"""The local goals source (`yawmi.goals.local_store.LocalGoalsSource`) against the mirror.

The same plan is written to the Notion mirror (`raqib.*`) and to the local tables (`yawmi.*`,
migration 0004) with `external_id` = the mirror's `page_id`; `load_goals` must then give the same
`GoalsOut` from either source, `goals_source` aside. A goal reference resolves to the same page
whether it is the external id or the local uuid. Postgres only: the local source has no memory twin.
"""

import json
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import asyncpg
import pytest
from goals_harness import MIGRATIONS, open_goals_pool

from yawmi.goals.child_weights_store import AsyncpgChildWeightStore
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.goals.service import GoalSources, load_goals
from yawmi.goals.source import MirrorGoalsSource, SourceTodayReader
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore
from yawmi.indicators.store import AsyncpgIndicatorStore
from yawmi.today.reader import AsyncpgTodayReader

TODAY = date(2026, 11, 10)
PREFIX = "t31_"
OUTCOMES = [f"O{n}" for n in range(1, 13)]
CYCLES = [51, 52]
KPIS = [PREFIX + "workshops", PREFIX + "books"]
SYNCED = datetime(2026, 11, 9, 6, 30, tzinfo=UTC)
EDITED = datetime(2026, 11, 8, 20, 0, tzinfo=UTC)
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
    """Migration 0004 where it is missing (the harness applies 0001 to 0003 only)."""
    if not await pool.fetchval("SELECT to_regclass('yawmi.cards') IS NOT NULL"):
        await pool.execute((MIGRATIONS / "0004_local_goals.sql").read_text(encoding="utf-8"))
    # a test database made before 0004 gained `import_items.incoming_row` (still unreleased)
    await pool.execute("ALTER TABLE yawmi.import_items ADD COLUMN IF NOT EXISTS incoming_row jsonb")
    # ... and `goal_changes.old_done_at` (still unreleased)
    await pool.execute(
        "ALTER TABLE yawmi.goal_changes ADD COLUMN IF NOT EXISTS old_done_at timestamptz"
    )


async def clear_local_tables(pool: asyncpg.Pool) -> None:
    for table in LOCAL_TABLES:
        await pool.execute(f"DELETE FROM yawmi.{table}")


async def clear_mirror(pool: asyncpg.Pool) -> None:
    like = PREFIX + "%"
    await pool.execute("DELETE FROM raqib.notion_milestones WHERE page_id LIKE $1", like)
    await pool.execute("DELETE FROM raqib.notion_cards WHERE page_id LIKE $1", like)
    await pool.execute("DELETE FROM raqib.kpi_readings WHERE kpi_code LIKE $1", like)
    await pool.execute("DELETE FROM raqib.kpis WHERE code LIKE $1", like)
    await pool.execute("DELETE FROM raqib.cycles WHERE cycle_no = ANY($1)", CYCLES)
    await pool.execute("DELETE FROM raqib.goals WHERE code = ANY($1)", [*OUTCOMES, "weight"])


@pytest.fixture
async def pg_pool() -> AsyncIterator[asyncpg.Pool]:
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    await clear_local_tables(pool)
    await clear_mirror(pool)
    try:
        yield pool
    finally:
        await clear_local_tables(pool)
        await clear_mirror(pool)
        await pool.close()


def sources(pool: asyncpg.Pool, goals: MirrorGoalsSource | LocalGoalsSource) -> GoalSources:
    return GoalSources(
        goals=goals,
        today=SourceTodayReader(AsyncpgTodayReader(pool), goals),
        tasks=AsyncpgGoalTaskStore(pool),
        weights=AsyncpgChildWeightStore(pool),
        indicators=AsyncpgIndicatorStore(pool),
        edits=None,
    )


async def seed_outcome(pool: asyncpg.Pool, code: str, title: str, target: date) -> None:
    from yawmi.goals.reader import OUTCOME_DOMAINS

    await pool.execute(
        "INSERT INTO raqib.goals (code, title, track, target_date, acceptance, status)"
        " VALUES ($1, $2, 'المسار', $3, $4, 'active')",
        code,
        title,
        target,
        "معيار " + code,
    )
    await pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, status,"
        " domain, external_id) VALUES ($1, $2, 'المسار', $3, $4, 'active', $5, $1)",
        code,
        title,
        target,
        "معيار " + code,
        OUTCOME_DOMAINS.get(code),
    )


async def seed_cycle(pool: asyncpg.Pool, no: int, start: date, end: date) -> None:
    for table in ("raqib.cycles", "yawmi.cycles"):
        await pool.execute(
            f"INSERT INTO {table} (cycle_no, stage_no, start_date, end_date, review_start,"
            " review_end, theme, gate) VALUES ($1, 1, $2, $3, $3, $3, 'موضوع', 'بوابة')",
            no,
            start,
            end,
        )


async def seed_card(
    pool: asyncpg.Pool,
    key: str,
    title: str,
    outcomes: list[str],
    *,
    target: date | None = None,
    next_step: str | None = None,
    status: str | None = None,
) -> UUID:
    page_id = PREFIX + key
    props: dict[str, object] = {}
    if target is not None:
        props["المستهدف"] = {"start": target.isoformat()}
    if next_step is not None:
        props["الخطوة التالية"] = next_step
    await pool.execute(
        "INSERT INTO raqib.notion_cards (page_id, title, status, outcome_codes, props,"
        " notion_edited_at, synced_at) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)",
        page_id,
        title,
        status,
        json.dumps(outcomes),
        json.dumps(props, ensure_ascii=False),
        EDITED,
        SYNCED,
    )
    card_id = uuid4()
    await pool.execute(
        "INSERT INTO yawmi.cards (id, title, status, target_date, next_step, external_id,"
        " updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        card_id,
        title,
        status,
        target,
        next_step,
        page_id,
        EDITED,
    )
    for code in outcomes:
        await pool.execute(
            "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2)", card_id, code
        )
    return card_id


async def seed_milestone(
    pool: asyncpg.Pool,
    key: str,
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
    page_id = PREFIX + key
    await pool.execute(
        "INSERT INTO raqib.notion_milestones (page_id, title, outcome_code, card_page_ids,"
        " cycle_no, due_date, done, criterion, evidence, notion_edited_at, synced_at) VALUES"
        " ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11)",
        page_id,
        title,
        outcome,
        json.dumps(sorted(PREFIX + c for c in cards)),
        cycle,
        due,
        done,
        criterion,
        evidence,
        EDITED,
        SYNCED,
    )
    milestone_id = uuid4()
    await pool.execute(
        "INSERT INTO yawmi.milestones (id, title, outcome, cycle_no, due_date, done, criterion,"
        " evidence, external_id, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        milestone_id,
        title,
        outcome,
        cycle,
        due,
        done,
        criterion,
        evidence,
        page_id,
        EDITED,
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
        "INSERT INTO raqib.kpis (code, name, unit, direction, target, frequency, goal_code)"
        " VALUES ($1, $2, 'ورشة', 'up', $3, 'cycle', $4)",
        code,
        "مؤشر " + code,
        Decimal(target),
        goal,
    )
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
            "INSERT INTO raqib.kpi_readings (kpi_code, reading_date, value, source)"
            " VALUES ($1, $2, $3, 'manual')",
            code,
            day,
            Decimal(value),
        )
        await pool.execute(
            "INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value)"
            " VALUES ($1, $2, $3, $4)",
            uuid4(),
            code,
            day,
            Decimal(value),
        )


async def test_local_goals_reader_matches_mirror_output_shape(pg_pool: asyncpg.Pool) -> None:
    pool = pg_pool
    await seed_outcome(pool, "O1", "المخرج الأول", date(2027, 6, 30))
    await seed_outcome(pool, "O2", "المخرج الثاني", date(2031, 12, 31))
    await seed_cycle(pool, 51, date(2026, 10, 31), date(2026, 12, 11))
    await seed_cycle(pool, 52, date(2026, 12, 19), date(2027, 1, 29))
    a = await seed_card(
        pool,
        "card_a",
        "بطاقة أ",
        ["O1", "O2"],
        target=date(2027, 3, 1),
        next_step="الخطوة التالية",
        status="جارية",
    )
    b = await seed_card(pool, "card_b", "بطاقة ب", ["O2"])
    await seed_milestone(
        pool,
        "m1",
        "محطة منجزة",
        "O1",
        {"card_a": a, "card_b": b},
        cycle=51,
        due=date(2026, 11, 5),
        done=True,
        criterion="المعيار",
        evidence="الدليل",
    )
    await seed_milestone(pool, "m2", "محطة متأخرة", "O1", {"card_a": a}, due=date(2026, 11, 8))
    await seed_milestone(pool, "m3", "محطة بلا موعد", "O2", {}, cycle=52)
    await seed_kpi(pool, KPIS[0], "O1", "12", [(date(2026, 11, 2), "1"), (date(2026, 11, 9), "3")])
    await seed_kpi(pool, KPIS[1], "O2", "24", [])
    # the local rows came in by an import applied when the mirror last synced
    await pool.execute(
        "INSERT INTO yawmi.import_runs (id, source, applied_at) VALUES ($1, 'mirror', $2)",
        uuid4(),
        SYNCED,
    )

    mirror_out = await load_goals(sources(pool, MirrorGoalsSource(pool)), TODAY, "sun")
    local_out = await load_goals(
        sources(pool, LocalGoalsSource(pool, mirror_readings=True)), TODAY, "sun"
    )

    assert mirror_out.goals_source == "mirror"
    assert local_out.goals_source == "local"
    assert [o.code for o in local_out.outcomes] == ["O1", "O2"]
    assert len(local_out.milestones) == 3 and len(local_out.cards) == 2
    assert local_out.model_dump(mode="json", exclude={"goals_source"}) == mirror_out.model_dump(
        mode="json", exclude={"goals_source"}
    )


async def test_local_source_resolves_both_external_id_and_uuid_ref(
    pg_pool: asyncpg.Pool,
) -> None:
    pool = pg_pool
    local_source = LocalGoalsSource(pool, mirror_readings=True)
    await pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('O1', 'المخرج', 'المسار', '2027-06-30', 'معيار')"
    )
    card_uuid = uuid4()
    await pool.execute(
        "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, 'بطاقة', 'notion-card-1')",
        card_uuid,
    )
    await pool.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'O1')", card_uuid
    )
    await pool.execute(
        "INSERT INTO yawmi.goal_ref_map (old_ref, target_kind, new_ref)"
        " VALUES ('notion-card-1', 'card', $1)",
        str(card_uuid),
    )
    local_only = uuid4()  # made here: no external id, its page id is its uuid
    await pool.execute("INSERT INTO yawmi.cards (id, title) VALUES ($1, 'بطاقة محلية')", local_only)

    assert await local_source.resolve_ref("notion-card-1") == "notion-card-1"
    assert await local_source.resolve_ref(str(card_uuid)) == "notion-card-1"
    assert await local_source.resolve_ref(str(local_only)) == str(local_only)
    assert await local_source.resolve_ref("O1") == "O1"
    assert await local_source.resolve_ref("no-such-ref") is None
    by_uuid = await local_source.card(str(card_uuid))
    by_external = await local_source.card("notion-card-1")
    assert by_uuid is not None and by_external is not None
    assert by_uuid == by_external
    assert by_uuid.title == "بطاقة" and by_uuid.outcome_codes == ("O1",)
    assert await local_source.card("no-such-ref") is None
    # by title, as the mirror orders them: «بطاقة» before «بطاقة محلية»
    assert [c.page_id for c in await local_source.cards()] == ["notion-card-1", str(local_only)]


# ---------------------------------------------------------------------------
# KPI readings in Phase A: the local readings, then the mirror's that Raqib keeps writing
# ---------------------------------------------------------------------------


async def test_a_reading_raqib_writes_after_the_switch_reaches_the_local_source(
    pg_pool: asyncpg.Pool,
) -> None:
    """Raqib's workflows keep writing `raqib.kpi_readings` after the switch; the local source
    reads them beside the imported ones (the review's I-2, option a)."""
    pool = pg_pool
    local = LocalGoalsSource(pool, mirror_readings=True)
    await seed_outcome(pool, "O1", "المخرج الأول", date(2027, 6, 30))
    await seed_kpi(pool, KPIS[0], "O1", "12", [(date(2026, 11, 2), "1")])
    # logged through Telegram after the import: only in the mirror
    await pool.execute(
        "INSERT INTO raqib.kpi_readings (kpi_code, reading_date, value, source)"
        " VALUES ($1, '2026-11-09', 4, 'telegram')",
        KPIS[0],
    )

    latest = await local.latest_readings()
    assert (latest[KPIS[0]].day, latest[KPIS[0]].value) == (date(2026, 11, 9), Decimal(4))
    days = await local.readings(KPIS[0], date(2026, 11, 1), date(2026, 11, 30))
    assert [(r.day, r.value) for r in days] == [
        (date(2026, 11, 2), Decimal(1)),
        (date(2026, 11, 9), Decimal(4)),
    ]
    assert await local.latest_reading(KPIS[0], TODAY) == Decimal(4)
    assert await local.latest_reading(KPIS[0], TODAY, date(2026, 11, 3)) == Decimal(4)
    assert await local.latest_reading(KPIS[0], date(2026, 11, 5)) == Decimal(1)


async def test_a_local_reading_wins_over_a_mirror_reading_with_the_same_key(
    pg_pool: asyncpg.Pool,
) -> None:
    """Same `(kpi_code, reading_date, source)` in both tables: the local row is the one read."""
    pool = pg_pool
    local = LocalGoalsSource(pool, mirror_readings=True)
    await seed_outcome(pool, "O1", "المخرج الأول", date(2027, 6, 30))
    await seed_kpi(pool, KPIS[0], "O1", "12", [])
    await pool.execute(
        "INSERT INTO raqib.kpi_readings (kpi_code, reading_date, value, source)"
        " VALUES ($1, '2026-11-09', 7, 'manual')",
        KPIS[0],
    )
    await pool.execute(
        "INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value, source)"
        " VALUES ($1, $2, '2026-11-09', 5, 'manual')",
        uuid4(),
        KPIS[0],
    )

    assert (await local.latest_readings())[KPIS[0]].value == Decimal(5)
    days = await local.readings(KPIS[0], date(2026, 11, 1), date(2026, 11, 30))
    assert [(r.day, r.value) for r in days] == [(date(2026, 11, 9), Decimal(5))]
    assert await local.latest_reading(KPIS[0], TODAY) == Decimal(5)
    assert await local.latest_reading(KPIS[0], TODAY, date(2026, 11, 1)) == Decimal(5)
