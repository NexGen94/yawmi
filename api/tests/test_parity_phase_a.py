"""The parity check of Phase A: the same app read through the mirror and through the local tables.

After `yawmi-admin import --from mirror --apply`, `GET /v1/today`, `/v1/overview`, `/v1/goals` and
`/v1/reviews` must answer alike from `MirrorGoalsSource` and from `LocalGoalsSource`. The check
builds two apps with the sources injected (`app.state.goals_source`), so it never reads or writes
the `goals_source` setting; a mutated local row must show up as a diff, or the check proves
nothing. Postgres only. The server's day is 2026-11-10 (the pinned clock of `conftest.py`).
"""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime

import asyncpg
import pytest
from db_schema import create_owner_pool
from goals_harness import PREFIX, PostgresGoals, open_goals_pool
from test_local_goals import clear_local_tables, ensure_local_tables

from yawmi.admin import import_from_mirror
from yawmi.ai.schema import InsightResponse
from yawmi.ai.store import AsyncpgInsightStore, new_insight
from yawmi.imports import parity
from yawmi.imports.parity import ParityDiff, run_parity_check
from yawmi.prefs.store import AsyncpgPrefsStore

NOW = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)
TODAY = date(2026, 11, 10)
INSIGHT_DAYS = (TODAY, date(2026, 11, 8))


async def _clear(pool: asyncpg.Pool, backend: PostgresGoals) -> None:
    await clear_local_tables(pool)
    await backend.cleanup()
    await pool.execute("DELETE FROM yawmi.user_settings WHERE key = 'goals_source'")
    await pool.execute("DELETE FROM yawmi.ai_insights WHERE day = ANY($1)", list(INSIGHT_DAYS))


@asynccontextmanager
async def open_parity_pool() -> AsyncIterator[asyncpg.Pool]:
    """A pool on the test database with 0004 in place, the rows of these tests cleared before
    and after."""
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    backend = PostgresGoals(pool)
    await _clear(pool, backend)
    try:
        yield pool
    finally:
        await _clear(pool, backend)
        await pool.close()


@pytest.fixture
async def pg_pool() -> AsyncIterator[asyncpg.Pool]:
    async with open_parity_pool() as pool:
        yield pool


async def seed_full_fixture(pool: asyncpg.Pool) -> PostgresGoals:
    """O1..O12, two cycles, cards, milestones, KPIs and readings in the mirror; linked habits and
    their logs, goal tasks, an indicator and stored morning and weekly insights in `yawmi`."""
    g = PostgresGoals(pool)
    for n in range(1, 13):
        await g.outcome(f"O{n}", title=f"المخرج {n}", target=date(2027 + n % 5, 6, 30))
    await g.cycle(1, date(2026, 10, 31), date(2026, 12, 11), date(2026, 12, 18))
    await g.cycle(2, date(2026, 12, 19), date(2027, 1, 29), date(2027, 2, 5))
    edited = datetime(2026, 11, 8, 20, 0, tzinfo=UTC)
    await g.card(
        "c1",
        title="بطاقة الصحة",
        status="جارية",
        outcomes=["O1", "O2"],
        props={"المستهدف": {"start": "2027-03-01"}, "الخطوة التالية": "المشي يومياً"},
        edited=edited,
    )
    await g.card("c2", title="بطاقة العلم", outcomes=["O6"], edited=edited)
    await g.card("c3", title="بطاقة المهنة", status="لم تبدأ", outcomes=["O4", "O5"])
    await g.milestone(
        "m1",
        "O1",
        title="محطة منجزة",
        cards=["c1", "c2"],
        cycle=1,
        due=date(2026, 11, 5),
        done=True,
        criterion="المعيار",
        evidence="الدليل",
        edited=edited,
    )
    await g.milestone("m2", "O1", title="محطة متأخرة", cards=["c1"], cycle=1, due=date(2026, 11, 8))
    await g.milestone("m3", "O6", title="محطة بلا موعد", cards=["c2"], cycle=2)
    await g.milestone("m4", "O7", title="محطة قادمة", due=date(2026, 11, 20), cycle=1)
    await g.milestone("m5", "O4", title="محطة المهنة", cards=["c3"], due=date(2026, 12, 1))
    await g.kpi("workshops_total", "O4", target=12, unit="ورشة")
    await g.reading("workshops_total", date(2026, 11, 2), 1)
    await g.reading("workshops_total", date(2026, 11, 9), 3)
    await g.kpi("books_total", "O6", target=12, unit="كتاب", frequency="year")
    await g.reading("books_total", date(2026, 11, 1), 2)
    await g.habit("walk", goal_ref=PREFIX + "c1", outcome="O1")
    await g.habit("read", goal_ref="O6", outcome="O6", period="week", target=3)
    await g.log("walk", date(2026, 11, 9), 1)
    await g.log("walk", date(2026, 11, 10), 1)
    await g.log("read", date(2026, 11, 9), 1)
    await g.task(PREFIX + "c1", "مهمة منجزة", done=True)
    await g.task(PREFIX + "c1", "مهمة مفتوحة")
    await g.task("O4", "مهمة المهنة")
    await g.put_indicator(subject_ref=PREFIX + "c3")
    reply = InsightResponse(lines=["سطر."], question=None, source_ids=[], priorities=[])
    insights = AsyncpgInsightStore(pool)
    await insights.save_first(new_insight("morning", TODAY, "anthropic", "m", "h" * 64, reply))
    await insights.save_first(
        new_insight("weekly", date(2026, 11, 8), "anthropic", "m", "w" * 64, reply)
    )
    return g


async def test_parity_reports_zero_diffs_between_mirror_and_local(
    pg_pool: asyncpg.Pool,
) -> None:
    await seed_full_fixture(pg_pool)
    _, run = await import_from_mirror(pg_pool, apply=True, now=NOW)
    assert run is not None and run.applied_at == NOW
    assert await pg_pool.fetchval("SELECT count(*) FROM yawmi.milestones") == 5

    diffs = await run_parity_check(pg_pool)
    assert diffs == []
    # `yawmi-admin parity` runs on one connection (the role's fifth is kept for the CLI)
    one = await create_owner_pool(os.environ["TEST_DATABASE_URL"], min_size=1, max_size=1)
    try:
        assert await run_parity_check(one) == []
    finally:
        await one.close()

    # Mutate one local milestone title and verify parity catches the exact path diff
    await pg_pool.execute("UPDATE yawmi.milestones SET title = 'فرق' WHERE external_id = 't13_m1'")
    diffs_after = await run_parity_check(pg_pool)
    assert len(diffs_after) > 0
    assert any(d.endpoint == "/v1/goals" for d in diffs_after)
    assert ParityDiff("/v1/goals", "milestones[t13_m1].title", "محطة منجزة", "فرق") in diffs_after


async def test_parity_does_not_touch_goals_source_setting(
    pg_pool: asyncpg.Pool,
) -> None:
    prefs = AsyncpgPrefsStore(pg_pool)
    # 1. With no explicit goals_source row in yawmi.user_settings
    await pg_pool.execute("DELETE FROM yawmi.user_settings WHERE key = 'goals_source'")
    await run_parity_check(pg_pool)
    assert (
        await pg_pool.fetchval("SELECT value FROM yawmi.user_settings WHERE key = 'goals_source'")
        is None
    )

    # 2. With goals_source explicitly set to 'mirror', parity must leave it 'mirror'
    await prefs.set_goals_source("mirror")
    await run_parity_check(pg_pool)
    assert await prefs.get_goals_source() == "mirror"

    # 3. With the switch on 'local', the check still compares the two stores (it does not follow
    # the setting) and leaves the setting as it was
    await seed_full_fixture(pg_pool)
    await import_from_mirror(pg_pool, apply=True, now=NOW)
    await pg_pool.execute("UPDATE yawmi.cards SET title = 'فرق' WHERE external_id = 't13_c3'")
    await prefs.set_goals_source("local")
    diffs = await run_parity_check(pg_pool)
    assert any(d.endpoint == "/v1/goals" and d.path == "cards[t13_c3].title" for d in diffs)
    assert await prefs.get_goals_source() == "local"


async def test_parity_reports_an_endpoint_that_fails_on_both_sides(
    pg_pool: asyncpg.Pool, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(parity, "ENDPOINTS", (*parity.ENDPOINTS, "/v1/no-such-route"))
    assert await run_parity_check(pg_pool) == [ParityDiff("/v1/no-such-route", "status", 404, 404)]


async def test_parity_compares_relations_as_sets(
    pg_pool: asyncpg.Pool,
) -> None:
    g = await seed_full_fixture(pg_pool)
    await import_from_mirror(pg_pool, apply=True, now=NOW)
    # the mirror keeps a relation in Notion's order; the local tables have no order
    await g.sync("milestone", PREFIX + "m1", card_page_ids='["t13_c2", "t13_c1"]')
    assert await run_parity_check(pg_pool) == []
