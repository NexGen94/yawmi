"""A database at migration 0009 (before the post-conversion one) with a synthetic mirror.

The mirror holds nobody's plan: generic titles, three outcomes, four cards, three milestones. The
owner's own rows hold references to it, one in every column the conversion has to re-map. Two
starting states: the owner still on the mirror with nothing local (`seed_refs`), and the owner who
already imported it and switched to the local goals (`seed_imported`).

`build_pre_conversion` leaves the database at 0009; `drop_world` removes the schema so that the
next suite rebuilds the latest one (`db_schema.ensure_latest_schema`).
"""

import json
import os
import shutil
import tempfile
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import UUID

import asyncpg
from db_schema import MIGRATIONS, STUB_SQL

from yawmi.db.migrate import migrate
from yawmi.db.tenant import OWNER_ID

LAST_PRE_CONVERSION = "0009_goal_child_weights.sql"
DAY = date(2026, 11, 20)
NOW = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)

CARD_A = "c0000000-0000-4000-8000-00000000000a"
CARD_B = "c0000000-0000-4000-8000-00000000000b"
CARD_C = "c0000000-0000-4000-8000-00000000000c"
CARD_D = "c0000000-0000-4000-8000-00000000000d"
MS_A = "a0000000-0000-4000-8000-00000000000a"
MS_B = "a0000000-0000-4000-8000-00000000000b"
MS_C = "a0000000-0000-4000-8000-00000000000c"
OUTCOME_3_PAGE = "e0000000-0000-4000-8000-000000000003"

MIRROR_OUTCOMES = ("O1", "O2", "O3")
MIRROR_CARDS = (CARD_A, CARD_B, CARD_C, CARD_D)
MIRROR_MILESTONES = (MS_A, MS_B, MS_C)


def pre_conversion_files() -> list[Path]:
    return sorted(p for p in MIGRATIONS.glob("*.sql") if p.name <= LAST_PRE_CONVERSION)


async def build_pre_conversion(dsn: str) -> asyncpg.Connection:
    """The stub and migrations 0001 to 0009 on an empty yawmi schema; an admin connection whose
    session tenant is the owner (so its fixture rows are the owner's)."""
    conn = await asyncpg.connect(dsn)
    await conn.execute(STUB_SQL.read_text(encoding="utf-8"))
    await conn.execute("DROP SCHEMA IF EXISTS yawmi CASCADE")
    await conn.execute("DROP SCHEMA IF EXISTS yawmi_ro CASCADE")
    if await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_api'"):
        await conn.execute("DROP OWNED BY yawmi_api")
        await conn.execute("DROP ROLE yawmi_api")
    await conn.execute("TRUNCATE raqib.goals, raqib.cycles, raqib.notion_cards CASCADE")
    await conn.execute("TRUNCATE raqib.notion_milestones, raqib.kpis CASCADE")
    # a walk database an aborted run left behind would keep `yawmi_owner` from being dropped
    for row in await conn.fetch(
        "SELECT datname FROM pg_database WHERE datname LIKE 'yawmi_t5_walk_%'"
    ):
        await conn.execute(f'DROP DATABASE IF EXISTS "{row["datname"]}" WITH (FORCE)')
    here = Path(tempfile.mkdtemp(prefix="yawmi-pre-conversion-"))
    try:
        for path in pre_conversion_files():
            shutil.copyfile(path, here / path.name)
        await migrate(dsn, {"yawmi_api_pw": "x" * 24}, migrations_dir=here)
    finally:
        shutil.rmtree(here, ignore_errors=True)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    return conn


async def drop_world(conn: asyncpg.Connection) -> None:
    await conn.execute("RESET ROLE")
    await conn.execute("TRUNCATE raqib.goals, raqib.cycles, raqib.notion_cards CASCADE")
    await conn.execute("TRUNCATE raqib.notion_milestones, raqib.kpis CASCADE")
    await conn.execute("DROP SCHEMA IF EXISTS yawmi CASCADE")
    await conn.execute("DROP SCHEMA IF EXISTS yawmi_ro CASCADE")


def dsn() -> str:
    return os.environ["TEST_DATABASE_URL"]


async def seed_mirror(conn: asyncpg.Connection) -> None:
    """Three outcomes, two cycles, four cards, three milestones, two KPIs and their readings."""
    for n, code in enumerate(MIRROR_OUTCOMES, start=1):
        await conn.execute(
            "INSERT INTO raqib.goals (code, title, track, target_date, acceptance, status,"
            " notion_page_id) VALUES ($1, $2, $3, $4, $5, 'active', $6)",
            code,
            f"هدف تجريبي {n}",
            "health" if n == 1 else "مسار عام",
            date(2027, n, 1),
            f"معيار {n}",
            OUTCOME_3_PAGE if code == "O3" else None,
        )
    for n in (1, 2):
        await conn.execute(
            "INSERT INTO raqib.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
            " review_end, theme, gate) VALUES ($1, 1, $2, $3, $3, $3, $4, 'بوابة')",
            n,
            date(2026, n, 1),
            date(2026, n, 28),
            f"دورة {n}",
        )
    cards = (
        (CARD_A, "بطاقة أ", "جارية", ["O1"], "2027-01-10", "الخطوة أ"),
        (CARD_B, "بطاقة ب", "لم تبدأ", ["O1", "O2"], None, None),
        (CARD_C, "بطاقة ج", "جارية", ["O3"], "2027-03-01", "الخطوة ج"),
        (CARD_D, "بطاقة د", None, [], None, None),
    )
    for page, title, status, outcomes, target, step in cards:
        props: dict[str, object] = {}
        if target:
            props["المستهدف"] = {"start": target}
        if step:
            props["الخطوة التالية"] = step
        await conn.execute(
            "INSERT INTO raqib.notion_cards (page_id, title, status, outcome_codes, props)"
            " VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)",
            page,
            title,
            status,
            json.dumps(outcomes),
            json.dumps(props, ensure_ascii=False),
        )
    milestones = (
        (MS_A, "محطة أ", "O1", [CARD_A, CARD_B], 1, date(2026, 12, 1), False, "معيار أ", None),
        (MS_B, "محطة ب", "O2", [CARD_B], 2, date(2027, 1, 1), True, None, "دليل ب"),
        (MS_C, "محطة ج", "O3", [], None, None, False, None, None),
    )
    for page, title, outcome, cards_of, cycle, due, done, criterion, evidence in milestones:
        await conn.execute(
            "INSERT INTO raqib.notion_milestones (page_id, title, outcome_code, card_page_ids,"
            " cycle_no, due_date, done, criterion, evidence)"
            " VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9)",
            page,
            title,
            outcome,
            json.dumps(cards_of),
            cycle,
            due,
            done,
            criterion,
            evidence,
        )
    for code, goal in (("K1", "O1"), ("K2", None)):
        await conn.execute(
            "INSERT INTO raqib.kpis (code, name, unit, direction, target, frequency, goal_code)"
            " VALUES ($1, $2, 'كغ', 'down', 80, 'weekly', $3)",
            code,
            f"مؤشر {code}",
            goal,
        )
    for code in ("K1", "K2"):
        for day, value in ((date(2026, 11, 1), 90), (date(2026, 11, 8), 88)):
            await conn.execute(
                "INSERT INTO raqib.kpi_readings (kpi_code, reading_date, value, source)"
                " VALUES ($1, $2, $3, 'manual')",
                code,
                day,
                value,
            )


async def seed_refs(conn: asyncpg.Connection) -> None:
    """The owner's own rows, each holding a reference the conversion must re-map."""
    for code, goal, outcome, ac in (
        ("h-card", CARD_A, "O1", "AC1.2"),
        ("h-ms", MS_A, "O2", None),
        ("h-out", "O3", "O3", None),
        ("h-free", None, None, None),
    ):
        await conn.execute(
            "INSERT INTO yawmi.habits (code, title_ar, goal_ref, outcome, ac_ref, kind,"
            " target_per_period, period, start_day, created_by)"
            " VALUES ($1, 'عادة', $2, $3, $4, 'boolean', 1, 'day', $5, 'user')",
            code,
            goal,
            outcome,
            ac,
            DAY,
        )
    for n, ref in enumerate((CARD_B, "O1", None), start=1):
        await conn.execute(
            "INSERT INTO yawmi.goal_tasks (id, goal_ref, title) VALUES ($1, $2, 'مهمة')",
            UUID(int=n),
            ref,
        )
    await conn.execute(
        "INSERT INTO yawmi.focus_plans (id, title_ar, minutes, goal_ref)"
        " VALUES ($1, 'خطة', 25, $2)",
        UUID(int=10),
        MS_A,
    )
    await conn.execute(
        "INSERT INTO yawmi.focus_sessions (id, goal_ref, day, started_at) VALUES ($1, $2, $3, $4)",
        UUID(int=11),
        CARD_A,
        DAY,
        NOW,
    )
    for n, (kind, ref) in enumerate((("goal", CARD_B), ("habit", "h-free")), start=20):
        await conn.execute(
            "INSERT INTO yawmi.indicators (id, subject_kind, subject_ref, source, measure,"
            " period, display) VALUES ($1, $2, $3, $4, 'completion', 'all', 'ring')",
            UUID(int=n),
            kind,
            ref,
            "tasks" if kind == "goal" else "habit_logs",
        )
    for kind, ref in (("goal_indicator", CARD_A), ("day_reminder", "morning")):
        await conn.execute(
            "INSERT INTO yawmi.notice_sends (kind, ref, day) VALUES ($1, $2, $3)", kind, ref, DAY
        )
    # an evening answer names the outcome of the day's win; a morning one holds free text only
    for part, answers in (
        ("evening", {"win": "فوز", "win_outcome": "O1"}),
        ("morning", {"note": "ملاحظة حرة"}),
    ):
        await conn.execute(
            "INSERT INTO yawmi.journal_entries (day, part, answers, logged_at)"
            " VALUES ($1, $2, $3::jsonb, now())",
            DAY,
            part,
            json.dumps(answers, ensure_ascii=False),
        )
    for n, (kind, target, field, old, new) in enumerate(
        (
            ("card", CARD_A, "status", "لم تبدأ", "جارية"),
            ("milestone", MS_A, "card_page_ids", [CARD_A], [CARD_A, CARD_B]),
            ("card", CARD_B, "outcome_codes", ["O1"], ["O1", "O2"]),
            ("outcome", "O3", "title", "قديم", "هدف تجريبي 3"),
        ),
        start=30,
    ):
        await conn.execute(
            "INSERT INTO yawmi.goal_changes (id, target_kind, target_id, field, old_value,"
            " new_value, note) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'ملاحظة')",
            UUID(int=n),
            kind,
            target,
            field,
            json.dumps(old, ensure_ascii=False),
            json.dumps(new, ensure_ascii=False),
        )


async def seed_pending_edit(conn: asyncpg.Connection) -> None:
    """The owner marked the milestone `MS_A` done; the writer has not reached Notion yet."""
    await conn.execute(
        "INSERT INTO yawmi.goal_edits (id, target_kind, page_id, field, old_value, new_value,"
        " note, status) VALUES ($1, 'milestone', $2, 'done', 'false', 'true', 'ملاحظة', 'pending')",
        UUID(int=40),
        MS_A,
    )


LOCAL_CARD_A = UUID("00000000-0000-4000-8000-0000000000a1")
LOCAL_MS_A = UUID("00000000-0000-4000-8000-0000000000b1")
LOCAL_TITLE = "عنوان محلي مختلف"


async def seed_imported(conn: asyncpg.Connection) -> None:
    """What an earlier import and a week of local use left: O-coded local outcomes with their
    Notion ids, local copies of the first card and milestone (the card edited here since), the
    reference map, a weight, and the switch on `local`."""
    await conn.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, status,"
        " external_id) VALUES ('O1', 'هدف محلي 1', 'health', $1, 'معيار', 'active', NULL),"
        " ('O3', 'هدف تجريبي 3', 'مسار عام', $1, 'معيار 3', 'active', $2)",
        date(2027, 1, 1),
        OUTCOME_3_PAGE,
    )
    await conn.execute(
        "INSERT INTO yawmi.cards (id, title, status, external_id) VALUES ($1, $2, 'جارية', $3)",
        LOCAL_CARD_A,
        LOCAL_TITLE,
        CARD_A,
    )
    await conn.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'O1')", LOCAL_CARD_A
    )
    await conn.execute(
        "INSERT INTO yawmi.milestones (id, title, outcome, done, external_id)"
        " VALUES ($1, 'محطة محلية', 'O1', TRUE, $2)",
        LOCAL_MS_A,
        MS_A,
    )
    await conn.execute(
        "INSERT INTO yawmi.milestone_cards (milestone_id, card_id) VALUES ($1, $2)",
        LOCAL_MS_A,
        LOCAL_CARD_A,
    )
    for old, kind, new in (
        ("O1", "outcome", "O1"),
        ("O3", "outcome", "O3"),
        (OUTCOME_3_PAGE, "outcome", "O3"),
        (CARD_A, "card", str(LOCAL_CARD_A)),
        (MS_A, "milestone", str(LOCAL_MS_A)),
    ):
        await conn.execute(
            "INSERT INTO yawmi.goal_ref_map (old_ref, target_kind, new_ref) VALUES ($1, $2, $3)",
            old,
            kind,
            new,
        )
    await conn.execute(
        "INSERT INTO yawmi.goal_child_weights (outcome, card_id, weight) VALUES ('O1', $1, 3)",
        LOCAL_CARD_A,
    )
    await conn.execute(
        "INSERT INTO yawmi.goal_changes (id, target_kind, target_id, field, old_value, new_value,"
        " note) VALUES ($1, 'card', $2, 'title', '\"x\"'::jsonb, $3::jsonb, 'ملاحظة')",
        UUID(int=50),
        str(LOCAL_CARD_A),
        json.dumps(LOCAL_TITLE, ensure_ascii=False),
    )
    await conn.execute(
        "INSERT INTO yawmi.user_settings (key, value) VALUES ('goals_source', '\"local\"')"
    )


OWNED = (
    "outcomes",
    "cycles",
    "cards",
    "card_outcomes",
    "milestones",
    "milestone_cards",
    "kpis",
    "kpi_readings",
    "goal_ref_map",
    "goal_changes",
    "goal_child_weights",
    "habits",
    "goal_tasks",
    "focus_plans",
    "focus_sessions",
    "indicators",
    "notice_sends",
    "journal_entries",
    "user_settings",
)


async def snapshot(conn: asyncpg.Connection) -> dict[str, tuple[int, str | None]]:
    """A count and a digest of every table the conversion may touch."""
    out: dict[str, tuple[int, str | None]] = {}
    for table in OWNED:
        row = await conn.fetchrow(
            f"SELECT count(*) AS n, md5(string_agg(t::text, '|' ORDER BY t::text)) AS h"
            f" FROM yawmi.{table} AS t"
        )
        assert row is not None
        out[table] = (row["n"], row["h"])
    return out
