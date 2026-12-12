"""W3: `yawmi-admin convert-mirror`, the one-off conversion of the owner's mirror.

Every test runs on a database at migration 0009 (`conversion_world`), through a real `yawmi_api`
login: the command switches to `yawmi_owner` itself, so these tests also prove that the role can
read the mirror and write the owner's rows, and cannot do more than that.
"""

import asyncio
import json
import os
import secrets
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import asyncpg
import pytest
from api_harness import open_api_login
from conversion_world import (
    CARD_A,
    CARD_C,
    LOCAL_CARD_A,
    LOCAL_MS_A,
    LOCAL_TITLE,
    MIRROR_CARDS,
    MIRROR_MILESTONES,
    MIRROR_OUTCOMES,
    MS_A,
    MS_B,
    MS_C,
    OUTCOME_3_PAGE,
    build_pre_conversion,
    drop_world,
    seed_imported,
    seed_mirror,
    seed_pending_edit,
    seed_refs,
    snapshot,
)

from yawmi import admin
from yawmi import settings as settings_module
from yawmi.convert_mirror import (
    MARKER_KEY,
    ConversionRefused,
    ConversionReport,
    convert_mirror,
    natural_key,
    new_outcome_code,
)
from yawmi.db.tenant import OWNER_ID

DSN = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not DSN and not os.environ.get("CI"), reason="TEST_DATABASE_URL is not set"
)


# ---------------------------------------------------------------------------
# The pure parts
# ---------------------------------------------------------------------------


def test_outcome_codes_are_derived_and_never_repeat() -> None:
    user = uuid4()
    first = new_outcome_code(user, "O1", set())
    assert first == new_outcome_code(user, "O1", set())  # the same inputs, the same code
    assert first != new_outcome_code(user, "O2", set())
    assert first != new_outcome_code(uuid4(), "O1", set())
    other = new_outcome_code(user, "O1", {first})  # a taken code is skipped
    assert other not in {first} and len(other) == len("G-12345678")


def test_codes_sort_by_number() -> None:
    assert sorted(["O10", "O2", "O1"], key=natural_key) == ["O1", "O2", "O10"]


# ---------------------------------------------------------------------------
# The world
# ---------------------------------------------------------------------------


@pytest.fixture
async def world() -> AsyncIterator[tuple[asyncpg.Connection, asyncpg.Pool]]:
    """Migrations 0001 to 0009, the synthetic mirror, the owner's referencing rows; the admin
    connection and a `yawmi_api` login pool."""
    assert DSN
    conn = await build_pre_conversion(DSN)
    try:
        await seed_mirror(conn)
        await seed_refs(conn)
        async with open_api_login() as pool:
            yield conn, pool
    finally:
        await drop_world(conn)
        await conn.close()


async def val(conn: asyncpg.Connection, sql: str, *args: Any) -> Any:
    return await conn.fetchval(sql, *args)


async def goal_id(conn: asyncpg.Connection, title: str) -> str:
    return str(await val(conn, "SELECT code FROM yawmi.outcomes WHERE title = $1", title))


async def card_id(conn: asyncpg.Connection, title: str) -> str:
    return str(await val(conn, "SELECT id FROM yawmi.cards WHERE title = $1", title))


async def milestone_id(conn: asyncpg.Connection, title: str) -> str:
    return str(await val(conn, "SELECT id FROM yawmi.milestones WHERE title = $1", title))


async def run(pool: asyncpg.Pool, **kwargs: Any) -> ConversionReport:
    return await convert_mirror(pool, OWNER_ID, **kwargs)


# ---------------------------------------------------------------------------
# The mirror only: the owner has nothing local yet
# ---------------------------------------------------------------------------


async def test_goal_and_card_counts_match_the_mirror_exactly(world: Any) -> None:
    conn, pool = world
    report = await run(pool)
    assert report.counts["outcomes.created"] == len(MIRROR_OUTCOMES) == 3
    assert report.counts["cards.created"] == len(MIRROR_CARDS) == 4
    assert report.counts["milestones.created"] == len(MIRROR_MILESTONES) == 3
    assert report.counts["cycles.created"] == 2
    assert report.counts["kpis.created"] == 2
    assert report.counts["kpi_readings.created"] == 4
    for table, mirror in (
        ("outcomes", "raqib.goals"),
        ("cards", "raqib.notion_cards"),
        ("milestones", "raqib.notion_milestones"),
        ("cycles", "raqib.cycles"),
        ("kpis", "raqib.kpis"),
        ("kpi_readings", "raqib.kpi_readings"),
    ):
        local = await val(conn, f"SELECT count(*) FROM yawmi.{table}")
        assert local == await val(conn, f"SELECT count(*) FROM {mirror}"), table
    codes = [r["code"] for r in await conn.fetch("SELECT code FROM yawmi.outcomes")]
    assert all(c.startswith("G-") and len(c) == 10 for c in codes)
    assert await val(conn, "SELECT count(*) FROM yawmi.cards WHERE external_id IS NOT NULL") == 0
    assert (
        await val(conn, "SELECT count(*) FROM yawmi.milestones WHERE external_id IS NOT NULL") == 0
    )


async def test_the_records_arrive_with_their_fields_and_relations(world: Any) -> None:
    conn, pool = world
    await run(pool)
    o1, o2 = await goal_id(conn, "هدف تجريبي 1"), await goal_id(conn, "هدف تجريبي 2")
    assert o1 == new_outcome_code(OWNER_ID, "O1", set())  # derived from the user and the old code
    assert await val(conn, "SELECT domain FROM yawmi.outcomes WHERE code = $1", o1) == "health"
    a = await conn.fetchrow("SELECT * FROM yawmi.cards WHERE title = 'بطاقة أ'")
    assert a is not None and a["status"] == "جارية" and a["next_step"] == "الخطوة أ"
    assert str(a["target_date"]) == "2027-01-10"
    outcomes_of_b = await conn.fetchval(
        "SELECT array_agg(outcome ORDER BY outcome) FROM yawmi.card_outcomes"
        " WHERE card_id = $1::uuid",
        await card_id(conn, "بطاقة ب"),
    )
    assert sorted(outcomes_of_b) == sorted([o1, o2])
    ms = await conn.fetchrow("SELECT * FROM yawmi.milestones WHERE title = 'محطة أ'")
    assert ms is not None and ms["outcome"] == o1 and ms["cycle_no"] == 1 and not ms["done"]
    cards_of_a = {
        str(r["card_id"])
        for r in await conn.fetch(
            "SELECT card_id FROM yawmi.milestone_cards WHERE milestone_id = $1", ms["id"]
        )
    }
    assert cards_of_a == {await card_id(conn, "بطاقة أ"), await card_id(conn, "بطاقة ب")}
    assert await val(conn, "SELECT goal_code FROM yawmi.kpis WHERE code = 'K1'") == o1
    assert await val(conn, "SELECT goal_code FROM yawmi.kpis WHERE code = 'K2'") is None


async def test_a_pending_edit_is_laid_over_the_mirror_value(world: Any) -> None:
    conn, pool = world
    await seed_pending_edit(conn)
    await run(pool)
    assert await val(conn, "SELECT done FROM yawmi.milestones WHERE title = 'محطة أ'") is True


async def seed_done_edit(
    conn: asyncpg.Connection, status: str, created: datetime, applied: datetime | None
) -> None:
    await conn.execute(
        "INSERT INTO yawmi.goal_edits (id, target_kind, page_id, field, old_value, new_value,"
        " note, status, created_at, applied_at)"
        " VALUES ($1, 'milestone', $2, 'done', 'false', 'true', 'ملاحظة', $3, $4, $5)",
        UUID(int=41),
        MS_A,
        status,
        created,
        applied,
    )


DONE_AT = "SELECT done_at FROM yawmi.milestones WHERE title = $1"


async def test_a_milestone_done_by_a_pending_edit_is_done_when_the_edit_was_made(
    world: Any,
) -> None:
    conn, pool = world
    made = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
    await seed_done_edit(conn, "pending", made, None)
    # the mirror row was last edited long before: that is not when the milestone was completed
    await conn.execute(
        "UPDATE raqib.notion_milestones SET notion_edited_at = $2 WHERE page_id = $1",
        MS_A,
        datetime(2026, 10, 1, tzinfo=UTC),
    )
    await run(pool)
    assert await val(conn, DONE_AT, "محطة أ") == made


async def test_a_mirror_edit_newer_than_the_applied_one_leaves_the_milestone_open(
    world: Any,
) -> None:
    conn, pool = world
    applied = datetime(2026, 11, 25, 8, 30, tzinfo=UTC)
    await seed_done_edit(conn, "applied", datetime(2026, 11, 24, tzinfo=UTC), applied)
    await conn.execute(
        "UPDATE raqib.notion_milestones SET notion_edited_at = $2 WHERE page_id = $1",
        MS_A,
        datetime(2026, 11, 26, tzinfo=UTC),  # edited after the edit was applied, but only text
    )
    # the mirror edit is newer than the applied one, so the mirror's own value (open) stands
    await run(pool)
    assert await val(conn, "SELECT done FROM yawmi.milestones WHERE title = 'محطة أ'") is False
    assert await val(conn, DONE_AT, "محطة أ") is None


async def test_an_applied_edit_the_mirror_has_not_overtaken_dates_the_completion(
    world: Any,
) -> None:
    conn, pool = world
    applied = datetime(2026, 11, 25, 8, 30, tzinfo=UTC)
    await seed_done_edit(conn, "applied", datetime(2026, 11, 24, tzinfo=UTC), applied)
    await run(pool)  # the mirror row carries no edit time at all
    assert await val(conn, "SELECT done FROM yawmi.milestones WHERE title = 'محطة أ'") is True
    assert await val(conn, DONE_AT, "محطة أ") == applied


async def test_a_milestone_the_mirror_holds_done_keeps_the_mirrors_time_or_the_run_s(
    world: Any,
) -> None:
    conn, pool = world
    run_time = datetime(2026, 12, 2, 6, 0, tzinfo=UTC)
    await conn.execute(
        "UPDATE raqib.notion_milestones SET notion_edited_at = $2 WHERE page_id = $1",
        MS_B,
        datetime(2026, 11, 3, tzinfo=UTC),
    )
    await conn.execute("UPDATE raqib.notion_milestones SET done = true WHERE page_id = $1", MS_C)
    await run(pool, now=run_time)
    assert await val(conn, DONE_AT, "محطة ب") == datetime(2026, 11, 3, tzinfo=UTC)
    # never `done` with no time: a mirror row without an edit time is dated by the run
    assert await val(conn, "SELECT done FROM yawmi.milestones WHERE title = 'محطة ج'") is True
    assert await val(conn, DONE_AT, "محطة ج") == run_time


REF_COLUMNS = [
    # (label, sql returning the stored reference, how the new value is found)
    ("habits.goal_ref/card", "SELECT goal_ref FROM yawmi.habits WHERE code = 'h-card'", "card_a"),
    ("habits.goal_ref/milestone", "SELECT goal_ref FROM yawmi.habits WHERE code = 'h-ms'", "ms_a"),
    ("habits.goal_ref/outcome", "SELECT goal_ref FROM yawmi.habits WHERE code = 'h-out'", "o3"),
    ("habits.outcome", "SELECT outcome FROM yawmi.habits WHERE code = 'h-card'", "o1"),
    (
        "goal_tasks.goal_ref/card",
        "SELECT goal_ref FROM yawmi.goal_tasks WHERE id = '00000000-0000-0000-0000-000000000001'",
        "card_b",
    ),
    (
        "goal_tasks.goal_ref/outcome",
        "SELECT goal_ref FROM yawmi.goal_tasks WHERE id = '00000000-0000-0000-0000-000000000002'",
        "o1",
    ),
    (
        "journal_entries.answers.win_outcome",
        "SELECT answers->>'win_outcome' FROM yawmi.journal_entries WHERE part = 'evening'",
        "o1",
    ),
    ("focus_plans.goal_ref", "SELECT goal_ref FROM yawmi.focus_plans", "ms_a"),
    ("focus_sessions.goal_ref", "SELECT goal_ref FROM yawmi.focus_sessions", "card_a"),
    (
        "indicators.subject_ref",
        "SELECT subject_ref FROM yawmi.indicators WHERE subject_kind = 'goal'",
        "card_b",
    ),
    (
        "notice_sends.ref",
        "SELECT ref FROM yawmi.notice_sends WHERE kind = 'goal_indicator'",
        "card_a",
    ),
    (
        "goal_changes.target_id/card",
        "SELECT target_id FROM yawmi.goal_changes WHERE field = 'status'",
        "card_a",
    ),
    (
        "goal_changes.target_id/milestone",
        "SELECT target_id FROM yawmi.goal_changes WHERE field = 'card_page_ids'",
        "ms_a",
    ),
    (
        "goal_changes.target_id/outcome",
        "SELECT target_id FROM yawmi.goal_changes WHERE target_kind = 'outcome'",
        "o3",
    ),
]


@pytest.mark.parametrize(("label", "sql", "expected"), REF_COLUMNS, ids=[c[0] for c in REF_COLUMNS])
async def test_every_reference_column_is_remapped(
    world: Any, label: str, sql: str, expected: str
) -> None:
    conn, pool = world
    before = await val(conn, sql)
    await run(pool)
    after = await val(conn, sql)
    new = {
        "card_a": lambda: card_id(conn, "بطاقة أ"),
        "card_b": lambda: card_id(conn, "بطاقة ب"),
        "ms_a": lambda: milestone_id(conn, "محطة أ"),
        "o1": lambda: goal_id(conn, "هدف تجريبي 1"),
        "o3": lambda: goal_id(conn, "هدف تجريبي 3"),
    }[expected]
    assert after != before, label
    assert after == await new(), label


async def test_the_references_inside_the_change_log_are_remapped(world: Any) -> None:
    conn, pool = world
    await run(pool)
    a, b = await card_id(conn, "بطاقة أ"), await card_id(conn, "بطاقة ب")
    o1, o2 = await goal_id(conn, "هدف تجريبي 1"), await goal_id(conn, "هدف تجريبي 2")
    row = await conn.fetchrow(
        "SELECT old_value, new_value FROM yawmi.goal_changes WHERE field = 'card_page_ids'"
    )
    assert row is not None
    assert row["old_value"] == f'["{a}"]' and row["new_value"] == f'["{a}", "{b}"]'
    row = await conn.fetchrow(
        "SELECT new_value FROM yawmi.goal_changes WHERE field = 'outcome_codes'"
    )
    assert row is not None and row["new_value"] == f'["{o1}", "{o2}"]'


async def test_a_criterion_label_is_kept_and_counted(world: Any) -> None:
    conn, pool = world
    report = await run(pool)
    assert await val(conn, "SELECT ac_ref FROM yawmi.habits WHERE code = 'h-card'") == "AC1.2"
    assert report.counts["kept.habits.ac_ref"] == 1


async def test_free_rows_and_other_kinds_stay_as_they_were(world: Any) -> None:
    conn, pool = world
    await run(pool)
    assert await val(conn, "SELECT goal_ref FROM yawmi.habits WHERE code = 'h-free'") is None
    assert (
        await val(conn, "SELECT subject_ref FROM yawmi.indicators WHERE subject_kind = 'habit'")
        == "h-free"
    )
    assert (
        await val(conn, "SELECT ref FROM yawmi.notice_sends WHERE kind = 'day_reminder'")
        == "morning"
    )
    assert await val(conn, "SELECT count(*) FROM yawmi.goal_tasks WHERE goal_ref IS NULL") == 1


async def test_no_reference_is_left_dangling(world: Any) -> None:
    conn, pool = world
    await run(pool)
    valid = (
        "SELECT code FROM yawmi.outcomes UNION SELECT id::text FROM yawmi.cards"
        " UNION SELECT id::text FROM yawmi.milestones"
    )
    for table, column in (
        ("habits", "goal_ref"),
        ("habits", "outcome"),
        ("goal_tasks", "goal_ref"),
        ("focus_plans", "goal_ref"),
        ("focus_sessions", "goal_ref"),
    ):
        stray = await val(
            conn,
            f"SELECT count(*) FROM yawmi.{table} WHERE {column} IS NOT NULL"
            f" AND {column} NOT IN ({valid})",
        )
        assert stray == 0, f"{table}.{column}"
    old = [*MIRROR_OUTCOMES, OUTCOME_3_PAGE, *MIRROR_CARDS, *MIRROR_MILESTONES]
    assert (
        await val(conn, "SELECT count(*) FROM yawmi.goal_changes WHERE target_id = ANY($1)", old)
        == 0
    )
    assert await val(conn, "SELECT count(*) FROM yawmi.notice_sends WHERE ref = ANY($1)", old) == 0


async def test_the_old_to_new_pairs_are_kept(world: Any) -> None:
    conn, pool = world
    await run(pool)
    pairs = {
        r["old_ref"]: r["new_ref"] for r in await conn.fetch("SELECT * FROM yawmi.goal_ref_map")
    }
    assert pairs["O1"] == await goal_id(conn, "هدف تجريبي 1")
    assert pairs[OUTCOME_3_PAGE] == await goal_id(conn, "هدف تجريبي 3")
    assert pairs[CARD_C] == await card_id(conn, "بطاقة ج")
    assert pairs[MS_C] == await milestone_id(conn, "محطة ج")
    assert len(pairs) == 3 + 1 + 4 + 3


async def test_a_dry_run_changes_nothing_and_counts_what_the_real_run_does(world: Any) -> None:
    conn, pool = world
    await seed_pending_edit(conn)
    before = await snapshot(conn)
    dry = await run(pool, dry_run=True)
    assert await snapshot(conn) == before
    assert dry.dry_run and dry.changed
    real = await run(pool)
    assert real.counts == dry.counts
    assert await snapshot(conn) != before


async def test_a_second_run_changes_nothing(world: Any) -> None:
    conn, pool = world
    first = await run(pool)
    assert first.changed
    after_first = await snapshot(conn)
    second = await run(pool)
    assert second.already_converted and not second.changed
    assert await snapshot(conn) == after_first
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes") == 3  # no duplicates
    assert await val(conn, "SELECT count(*) FROM yawmi.cards") == 4
    assert (
        await val(conn, "SELECT count(*) FROM yawmi.user_settings WHERE key = $1", MARKER_KEY) == 1
    )


async def test_the_marker_records_what_the_mirror_held(world: Any) -> None:
    """Migration 0010 compares the mirror with this, so that rows the Raqib sync wrote after the
    conversion are not dropped unseen."""
    conn, pool = world
    await run(pool)
    marker = json.loads(
        await val(conn, "SELECT value FROM yawmi.user_settings WHERE key = $1", MARKER_KEY)
    )
    assert marker["mirror"]["goals"] == len(MIRROR_OUTCOMES)
    assert marker["mirror"]["cards"] == len(MIRROR_CARDS)
    assert marker["mirror"]["milestones"] == len(MIRROR_MILESTONES)
    newest = await val(
        conn,
        "SELECT greatest(max(c.synced_at), max(m.synced_at)) FROM raqib.notion_cards AS c,"
        " raqib.notion_milestones AS m",
    )
    assert datetime.fromisoformat(marker["mirror"]["max_synced_at"]) == newest
    assert datetime.fromisoformat(marker["at"]).tzinfo is not None


async def test_it_refuses_a_user_who_does_not_exist(world: Any) -> None:
    conn, pool = world
    before = await snapshot(conn)
    with pytest.raises(ConversionRefused) as refused:
        await convert_mirror(pool, uuid4())
    assert refused.value.reason == "not_found"
    assert await snapshot(conn) == before


async def test_it_refuses_a_user_who_is_not_the_owner(world: Any) -> None:
    conn, pool = world
    other = uuid4()
    await conn.execute("INSERT INTO yawmi.users (id, email) VALUES ($1, 'x@example.test')", other)
    before = await snapshot(conn)
    with pytest.raises(ConversionRefused) as refused:
        await convert_mirror(pool, other)
    assert refused.value.reason == "not_owner"
    assert await snapshot(conn) == before


@pytest.mark.parametrize(
    ("table", "sql"),
    [
        (
            "habits.goal_ref",
            "UPDATE yawmi.habits SET goal_ref = 'no-such-page' WHERE code = 'h-card'",
        ),
        (
            "goal_tasks.goal_ref",
            "UPDATE yawmi.goal_tasks SET goal_ref = 'O9' WHERE title = 'مهمة' AND goal_ref = 'O1'",
        ),
        (
            "focus_plans.goal_ref",
            "UPDATE yawmi.focus_plans SET goal_ref = 'lost-page'",
        ),
        (
            # a goal indicator is live configuration like a goal task: a reference that is in no
            # map and no local table must refuse, not stay behind silently
            "indicators.subject_ref",
            "UPDATE yawmi.indicators SET subject_ref = 'lost-page' WHERE subject_kind = 'goal'",
        ),
    ],
)
async def test_it_refuses_while_a_reference_would_be_left_dangling(
    world: Any, table: str, sql: str
) -> None:
    conn, pool = world
    await conn.execute(sql)
    before = await snapshot(conn)
    with pytest.raises(ConversionRefused) as refused:
        await run(pool)
    assert refused.value.reason == "dangling"
    assert table in refused.value.found
    assert await snapshot(conn) == before  # not a row, not the marker
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes") == 0


async def test_two_indicators_of_two_goals_both_convert(world: Any) -> None:
    conn, pool = world
    await conn.execute(
        "INSERT INTO yawmi.indicators (id, subject_kind, subject_ref, source, measure, period,"
        " display) VALUES ($1, 'goal', $2, 'tasks', 'completion', 'all', 'ring')",
        uuid4(),
        "O1",
    )
    await run(pool)
    refs = await conn.fetch("SELECT subject_ref FROM yawmi.indicators WHERE subject_kind = 'goal'")
    assert len({r["subject_ref"] for r in refs}) == 2


async def test_it_runs_as_the_api_login_and_switches_to_the_owner_role(world: Any) -> None:
    conn, pool = world
    async with pool.acquire() as c:
        assert await c.fetchval("SELECT session_user") == "yawmi_api"
        # the login itself holds nothing on the mirror (0006) nor on the owned tables (0005)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await c.fetch("SELECT code FROM raqib.goals")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await c.fetch("SELECT code FROM yawmi.outcomes")
    await run(pool)
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes") == 3


async def test_the_owner_role_cannot_read_what_the_conversion_does_not_need(world: Any) -> None:
    _, pool = world
    async with pool.acquire() as c, c.transaction():
        await c.execute(
            "SELECT set_config('yawmi.user_id', $1, true), set_config('role', 'yawmi_owner', true)",
            str(OWNER_ID),
        )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await c.fetch("SELECT props FROM raqib.notion_cards")


# ---------------------------------------------------------------------------
# The owner who already imported the mirror and uses the local goals
# ---------------------------------------------------------------------------


async def test_an_imported_owner_keeps_the_local_values_and_gains_the_rest(world: Any) -> None:
    conn, pool = world
    await seed_imported(conn)
    report = await run(pool)
    # the local card was edited here: it wins, and is only detached from its page
    assert (
        await val(conn, "SELECT title FROM yawmi.cards WHERE id = $1", LOCAL_CARD_A) == LOCAL_TITLE
    )
    assert (
        await val(conn, "SELECT external_id FROM yawmi.cards WHERE id = $1", LOCAL_CARD_A) is None
    )
    assert (
        await val(conn, "SELECT title FROM yawmi.milestones WHERE id = $1", LOCAL_MS_A)
        == "محطة محلية"
    )
    assert report.counts["cards.converted"] == 1 and report.counts["cards.created"] == 3
    assert report.counts["milestones.converted"] == 1 and report.counts["milestones.created"] == 2
    assert report.counts["outcomes.converted"] == 2 and report.counts["outcomes.created"] == 1
    # the old O-coded rows are gone; their children follow the new code
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes WHERE code !~ '^G-'") == 0
    o1 = await goal_id(conn, "هدف محلي 1")
    assert (
        await val(conn, "SELECT outcome FROM yawmi.card_outcomes WHERE card_id = $1", LOCAL_CARD_A)
        == o1
    )
    assert await val(conn, "SELECT outcome FROM yawmi.milestones WHERE id = $1", LOCAL_MS_A) == o1
    assert await val(conn, "SELECT outcome FROM yawmi.goal_child_weights") == o1
    # the mirror card the import never saw is created; the habit pointing at the imported one
    # follows the local copy
    assert await val(conn, "SELECT goal_ref FROM yawmi.habits WHERE code = 'h-card'") == str(
        LOCAL_CARD_A
    )
    assert await val(conn, "SELECT goal_ref FROM yawmi.habits WHERE code = 'h-ms'") == str(
        LOCAL_MS_A
    )
    assert await val(
        conn,
        "SELECT target_id FROM yawmi.goal_changes WHERE field = 'title' AND target_kind = 'card'",
    ) == str(LOCAL_CARD_A)
    pairs = {
        r["old_ref"]: r["new_ref"] for r in await conn.fetch("SELECT * FROM yawmi.goal_ref_map")
    }
    assert pairs["O1"] == o1 and pairs[CARD_A] == str(LOCAL_CARD_A)
    assert not [n for n in pairs.values() if n.startswith("O")]


async def test_re_keying_a_local_outcome_counts_every_child_it_moves(world: Any) -> None:
    """W19 S9: `kpis` changed (24 rows, new `goal_code`) with no count line naming it. Every
    child row that follows a re-keyed outcome is counted under `remapped.<table>.<column>`."""
    conn, pool = world
    await seed_imported(conn)
    await conn.execute(
        "INSERT INTO yawmi.kpis (code, name, unit, direction, target, frequency, goal_code)"
        " VALUES ('K1', 'مؤشر K1', 'كغ', 'down', 80, 'weekly', 'O1')"
    )
    report = await run(pool)
    o1 = await goal_id(conn, "هدف محلي 1")
    assert await val(conn, "SELECT goal_code FROM yawmi.kpis WHERE code = 'K1'") == o1
    assert report.counts["remapped.kpis.goal_code"] == 1
    assert report.counts["remapped.card_outcomes.outcome"] == 1
    assert report.counts["remapped.milestones.outcome"] == 1
    assert report.counts["remapped.goal_child_weights.outcome"] == 1


async def test_an_owner_still_on_the_mirror_takes_the_mirror_values(world: Any) -> None:
    conn, pool = world
    await seed_imported(conn)
    await conn.execute("DELETE FROM yawmi.user_settings WHERE key = 'goals_source'")
    await run(pool)
    assert await val(conn, "SELECT title FROM yawmi.cards WHERE id = $1", LOCAL_CARD_A) == "بطاقة أ"
    assert (
        await val(conn, "SELECT title FROM yawmi.milestones WHERE id = $1", LOCAL_MS_A) == "محطة أ"
    )
    assert await val(conn, "SELECT count(*) FROM yawmi.cards") == 4
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes") == 3


async def test_an_imported_owner_second_run_is_a_no_op(world: Any) -> None:
    conn, pool = world
    await seed_imported(conn)
    await run(pool)
    after = await snapshot(conn)
    assert (await run(pool)).already_converted
    assert await snapshot(conn) == after


# ---------------------------------------------------------------------------
# The command
# ---------------------------------------------------------------------------


@pytest.fixture
def cli_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """`yawmi-admin` as the operator runs it: a `yawmi_api` login, through `YAWMI_DATABASE_URL`."""
    assert DSN
    target = urlsplit(DSN)
    monkeypatch.setenv(
        "YAWMI_DATABASE_URL",
        f"postgresql://yawmi_api@{target.hostname}:{target.port or 5432}{target.path}",
    )
    monkeypatch.setenv("YAWMI_JWT_SECRET", secrets.token_urlsafe(32))
    settings_module.settings.cache_clear()
    yield
    settings_module.settings.cache_clear()


async def cli(*argv: str) -> int:
    return await asyncio.to_thread(admin.main, list(argv))


async def test_the_command_needs_a_user(
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert await cli("convert-mirror") == 2
    assert "--user" in capsys.readouterr().err


async def test_the_command_dry_run_then_real_then_no_op(
    world: Any, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    conn, _ = world
    before = await snapshot(conn)
    assert await cli("convert-mirror", "--user", str(OWNER_ID), "--dry-run") == 0
    dry = capsys.readouterr().out
    assert "outcomes.created=3" in dry and "cards.created=4" in dry
    assert await snapshot(conn) == before
    assert await cli("convert-mirror", "--user", str(OWNER_ID)) == 0
    real = capsys.readouterr().out
    assert "outcomes.created=3" in real and "cards.created=4" in real
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes") == 3
    assert await cli("convert-mirror", "--user", str(OWNER_ID)) == 0
    assert "لم يتغيّر" in capsys.readouterr().out


async def test_the_command_refuses_a_missing_user_and_a_dangling_reference(
    world: Any, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    conn, _ = world
    assert await cli("convert-mirror", "--user", str(uuid4())) == 1
    assert "لا مستخدم" in capsys.readouterr().err
    await conn.execute("UPDATE yawmi.habits SET goal_ref = 'lost' WHERE code = 'h-card'")
    assert await cli("convert-mirror", "--user", str(OWNER_ID)) == 1
    err = capsys.readouterr().err
    assert "habits.goal_ref" in err and "lost" in err
    assert await val(conn, "SELECT count(*) FROM yawmi.outcomes") == 0
