"""Tests for the yawmi schema migrations and the ``yawmi_api`` role.

Two groups:

* Plain tests (no database): the migration runner's file handling and static
  guards on the SQL files themselves. These run everywhere.
* Database tests: need a real Postgres with a ``raqib`` database and a user allowed
  to create schemas and roles (superuser in CI). Locally they are skipped unless
  ``TEST_DATABASE_URL`` is set. When ``CI`` is set they never skip: a missing
  ``TEST_DATABASE_URL`` fails them, so CI cannot go green without a database. The real run
  happens in GitHub Actions (``.github/workflows/api-tests.yml``).
"""

import asyncio
import base64
import hashlib
import hmac
import importlib
import json
import os
import re
import secrets
import shutil
import tempfile
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import pytest
from asyncpg import exceptions as pgerr
from migrate_harness import backup_file, fresh_database

from yawmi import admin
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.db.migrate import (
    MIGRATIONS_DIR,
    MigrationError,
    clean_params,
    migrate,
    run_migrate,
    strip_transaction,
)
from yawmi.db.tenant import OWNER_ID

DSN = os.environ.get("TEST_DATABASE_URL")
IN_CI = bool(os.environ.get("CI"))
needs_db = pytest.mark.skipif(
    not DSN and not IN_CI, reason="TEST_DATABASE_URL is not set (database tests run in CI)"
)

STUB_SQL = Path(__file__).parent / "fixtures" / "raqib_stub.sql"
EXPECTED_FILES = [
    "0001_yawmi_schema.sql",
    "0002_yawmi_role.sql",
    "0003_yawmi_web.sql",
    "0004_local_goals.sql",
    "0005_accounts_tenancy.sql",
    "0006_owner_only_mirror.sql",
    "0007_tasks_notes_categories.sql",
    "0008_custom_outcomes.sql",
    "0009_goal_child_weights.sql",
    "0010_post_conversion.sql",
    "0012_user_calendar.sql",
    "0013_breath_kind.sql",
    "0015_account_deletion.sql",
    "0016_push_release_own_only.sql",
    "0017_probe_indexes.sql",
    "0019_ai_usage.sql",
    "0020_account_deletion_grants.sql",
    "0021_backup_role.sql",
    "0022_admin_audit.sql",
    "0023_item_notes.sql",
    "0024_rest_days_achievements.sql",
    "0025_appointments.sql",
    "0026_refresh_prev_hash.sql",
]
YAWMI_TABLES_0004 = [
    "ai_insights",
    "breath_sessions",
    "daily_metrics",
    "devices",
    "events",
    "focus_sessions",
    "habit_logs",
    "habit_reminders",
    "habits",
    "pairing_codes",
    "push_subscriptions",
    "reminder_sends",
    "sync_cursor",
    # 0003 (desktop web round)
    "user_settings",
    "ai_consents",
    "ai_memory",
    "journal_entries",
    "mood_logs",
    "goal_tasks",
    "indicators",
    "focus_plans",
    "notice_sends",
    # 0004 (local goals)
    "outcomes",
    "cycles",
    "cards",
    "card_outcomes",
    "milestones",
    "milestone_cards",
    "kpis",
    "kpi_readings",
    "goal_changes",
    "import_runs",
    "import_items",
    "goal_ref_map",
]
YAWMI_TABLES_0009 = [
    *YAWMI_TABLES_0004,
    # 0007 (tasks, notes, habit categories)
    "habit_categories",
    # 0009 (goal child weights)
    "goal_child_weights",
]
# 0019 (the AI meter) is the first table added after 0009; the 0009 fixture checks only its own
# 0022: the operator audit record (no user_id: a system table, insert-only for yawmi_api)
# 0023: the notes thread (V2-P7); 0024: the rest-day changes and the earned milestones (V2-P9); 0025: the appointments (V2-P10)
YAWMI_TABLES = [
    *YAWMI_TABLES_0009,
    "ai_usage",
    "admin_audit",
    "rest_days",
    "achievements",
    "appointments",
    "item_notes",
]
DELETABLE = {
    "pairing_codes",
    "push_subscriptions",
    "ai_memory",
    "indicators",
    # 0004: undoing an import and rewriting relations need DELETE; the logs do not
    "outcomes",
    "cycles",
    "cards",
    "card_outcomes",
    "milestones",
    "milestone_cards",
    "kpis",
    "kpi_readings",
    "goal_ref_map",
    # 0009: clearing a weight and dropping stale weights on card move
    "goal_child_weights",
}
# Tables whose DELETE belongs to yawmi_user only: since 0005 yawmi_api holds nothing on them, so
# the checks of what yawmi_api holds right after 0002 and 0003 are re-applied do not expect it.
DELETABLE_BY_USER_ONLY = {"goal_child_weights"}
# 0023: owned tables the tenant may change only some columns of (a note is never re-pointed or re-dated)
UPDATABLE_COLUMNS_ONLY = {"item_notes": {"body", "edited_at", "deleted_at"}}
# 0005: the accounts tables (system tables, no user_id of their own on users)
ACCOUNT_TABLES = {"users"}
# 0005: the tables row-level security filters by user_id (all of YAWMI_TABLES but these three)
OWNED_TABLES = set(YAWMI_TABLES) - {"devices", "pairing_codes", "sync_cursor", "admin_audit"}
# Read in full (table-level SELECT).
RAQIB_WHOLE = ["notion_milestones", "goals", "cycles", "kpis", "v_journal_daily"]
# Read column by column: every column except the one named here (personal free text).
RAQIB_HIDDEN_COLUMN = {"notion_cards": "props", "kpi_readings": "note"}
NOW = datetime(2026, 11, 9, 12, 0, tzinfo=UTC)


# ---------------------------------------------------------------------------
# Plain tests: runner file handling and static guards (no database)
# ---------------------------------------------------------------------------


def test_strip_transaction_removes_the_wrapper_only():
    sql = "-- header COMMIT;\nBEGIN;\nCREATE TABLE a (x int);\nCOMMIT;\n"
    out = strip_transaction("0001_x.sql", sql)
    assert "BEGIN;" not in out
    assert "\nCOMMIT;" not in out
    assert "-- header COMMIT;" in out
    assert "CREATE TABLE a (x int);" in out


def test_strip_transaction_accepts_unwrapped_files():
    sql = "CREATE TABLE a (x int);\n"
    assert strip_transaction("0001_x.sql", sql) == sql


@pytest.mark.parametrize(
    "sql",
    [
        "BEGIN;\nSELECT 1;\n",  # BEGIN without COMMIT
        "SELECT 1;\nCOMMIT;\n",  # COMMIT without BEGIN
        "COMMIT;\nSELECT 1;\nBEGIN;\n",  # COMMIT before BEGIN
        "BEGIN;\nSELECT 1;\nCOMMIT;\nBEGIN;\nSELECT 2;\nCOMMIT;\n",  # two transactions
        "BEGIN;\nSELECT 1;\nROLLBACK;\nCOMMIT;\n",  # stray transaction control
        "BEGIN;\nSELECT 1;\nSTART TRANSACTION;\nCOMMIT;\n",
    ],
)
def test_strip_transaction_rejects_unsafe_transaction_control(sql):
    with pytest.raises(MigrationError):
        strip_transaction("0001_x.sql", sql)


async def test_migrate_rejects_bad_param_names_before_connecting():
    # The DSN is unreachable on purpose: validation must fail first.
    with pytest.raises(MigrationError):
        await migrate("postgresql://nobody@localhost:1/none", {"Bad Name": "x"})


async def test_migrate_rejects_bad_file_names(tmp_path: Path):
    (tmp_path / "0001_ok.sql").write_text("SELECT 1;\n")
    (tmp_path / "setup.sql").write_text("SELECT 1;\n")
    with pytest.raises(MigrationError):
        await migrate("postgresql://nobody@localhost:1/none", migrations_dir=tmp_path)


async def test_migrate_rejects_duplicate_numbers(tmp_path: Path):
    (tmp_path / "0001_a.sql").write_text("SELECT 1;\n")
    (tmp_path / "0001_b.sql").write_text("SELECT 1;\n")
    with pytest.raises(MigrationError):
        await migrate("postgresql://nobody@localhost:1/none", migrations_dir=tmp_path)


async def test_migrate_rejects_a_missing_directory(tmp_path: Path):
    with pytest.raises(MigrationError, match="not found"):
        await migrate("postgresql://nobody@localhost:1/none", migrations_dir=tmp_path / "nope")


async def test_migrate_rejects_an_empty_directory(tmp_path: Path):
    with pytest.raises(MigrationError, match="no migration files"):
        await migrate("postgresql://nobody@localhost:1/none", migrations_dir=tmp_path)


def test_clean_params_strips_trailing_whitespace_only():
    cleaned = clean_params({"yawmi_api_pw": "  ab c\r\n", "other": "x \t\n"})
    assert cleaned == {"yawmi_api_pw": "  ab c", "other": "x"}


def test_clean_params_rejects_bad_names_and_non_strings():
    with pytest.raises(MigrationError):
        clean_params({"Bad-Name": "x"})
    with pytest.raises(MigrationError):
        clean_params({"ok": 1})  # type: ignore[dict-item]


# ---------------------------------------------------------------------------
# Database tests: migration 0003 (desktop web round)
# ---------------------------------------------------------------------------


@needs_db
async def test_0003_adds_the_four_columns(migrated: asyncpg.Connection):
    rows = await migrated.fetch(
        "SELECT table_name, column_name FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND (table_name, column_name) IN "
        "(('habits', 'polarity'), ('habits', 'identity_text'), "
        "('breath_sessions', 'feeling'), ('ai_insights', 'cards'))"
    )
    assert {(r["table_name"], r["column_name"]) for r in rows} == {
        ("habits", "polarity"),
        ("habits", "identity_text"),
        ("breath_sessions", "feeling"),
        ("ai_insights", "cards"),
    }
    await insert_habit(migrated)
    assert await migrated.fetchval("SELECT polarity FROM yawmi.habits WHERE code = 'h1'") == "build"


@needs_db
async def test_abstain_must_be_a_daily_boolean(migrated: asyncpg.Connection):
    with pytest.raises(pgerr.CheckViolationError):
        await insert_habit(migrated, polarity="abstain", kind="count")
    with pytest.raises(pgerr.CheckViolationError):
        await insert_habit(migrated, polarity="abstain", period="week")
    with pytest.raises(pgerr.CheckViolationError):
        await insert_habit(migrated, polarity="abstain", target_per_period=Decimal(2))
    await insert_habit(
        migrated,
        polarity="abstain",
        kind="boolean",
        period="day",
        target_per_period=Decimal(1),
    )
    with pytest.raises(pgerr.CheckViolationError):
        await insert_habit(migrated, code="h2", polarity="sideways")


@needs_db
async def test_identity_text_and_feeling_and_cards_checks(migrated: asyncpg.Connection):
    await insert_habit(migrated, identity_text="x" * 300)
    with pytest.raises(pgerr.CheckViolationError):
        await insert_habit(migrated, code="h2", identity_text="x" * 301)
    for bad in ("calm", ""):
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(
                "INSERT INTO yawmi.breath_sessions (id, day, started_at, pattern, feeling) "
                "VALUES ($1, $2, $3, 'p', $4)",
                uuid.uuid4(),
                date(2026, 11, 9),
                NOW,
                bad,
            )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.ai_insights (id, kind, day, provider, model, request_hash, lines, "
            "cards) VALUES ($1, 'ask', $2, 'p', 'm', 'h', '[]', '{}')",
            uuid.uuid4(),
            date(2026, 11, 9),
        )


async def _insert_edit(conn: asyncpg.Connection, status: str = "pending") -> uuid.UUID:
    edit_id = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.goal_edits (id, target_kind, page_id, field, new_value, note, status) "
        "VALUES ($1, 'milestone', 'page-1', 'done', 'true', 'n', $2)",
        edit_id,
        status,
    )
    return edit_id


@needs_db
async def test_one_pending_edit_per_page_and_field(migrated_0009: asyncpg.Connection):
    migrated = migrated_0009
    first = await _insert_edit(migrated)
    with pytest.raises(pgerr.UniqueViolationError):
        await _insert_edit(migrated)
    await migrated.execute("UPDATE yawmi.goal_edits SET status = 'superseded' WHERE id = $1", first)
    await _insert_edit(migrated)
    await _insert_edit(migrated, status="applied")  # only pending rows are unique


@needs_db
async def test_a_cancelled_edit_is_a_status_and_frees_the_field(migrated_0009: asyncpg.Connection):
    migrated = migrated_0009
    first = await _insert_edit(migrated)
    await migrated.execute("UPDATE yawmi.goal_edits SET status = 'cancelled' WHERE id = $1", first)
    await _insert_edit(migrated)


@needs_db
async def test_goal_edit_checks(migrated_0009: asyncpg.Connection):
    migrated = migrated_0009
    with pytest.raises(pgerr.CheckViolationError):
        await _insert_edit(migrated, status="done")
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.goal_edits (id, target_kind, page_id, field, new_value, note) "
            "VALUES ($1, 'outcome', 'p', 'f', '1', 'n')",
            uuid.uuid4(),
        )


@needs_db
@pytest.mark.parametrize("score", [0, 6])
async def test_mood_score_is_one_to_five(migrated: asyncpg.Connection, score: int):
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.mood_logs (day, score, logged_at) VALUES ($1, $2, $3)",
            date(2026, 11, 9),
            score,
            NOW,
        )
    await migrated.execute(
        "INSERT INTO yawmi.mood_logs (day, score, logged_at) VALUES ($1, 5, $2)",
        date(2026, 11, 9),
        NOW,
    )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute("UPDATE yawmi.mood_logs SET feelings = '{}'::jsonb")


@needs_db
async def test_notice_is_sent_once_per_kind_ref_and_day(migrated: asyncpg.Connection):
    sql = "INSERT INTO yawmi.notice_sends (kind, ref, day) VALUES ($1, $2, $3)"
    await migrated.execute(sql, "late", "all", date(2026, 11, 9))
    with pytest.raises(pgerr.UniqueViolationError):
        await migrated.execute(sql, "late", "all", date(2026, 11, 9))
    await migrated.execute(sql, "late", "all", date(2026, 11, 10))


@needs_db
async def test_journal_and_memory_and_focus_plan_checks(migrated: asyncpg.Connection):
    ins = (
        "INSERT INTO yawmi.journal_entries (day, part, answers, logged_at) "
        "VALUES ($1, $2, '{}', $3)"
    )
    await migrated.execute(ins, date(2026, 11, 9), "morning", NOW)
    with pytest.raises(pgerr.UniqueViolationError):
        await migrated.execute(ins, date(2026, 11, 9), "morning", NOW)
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(ins, date(2026, 11, 9), "noon", NOW)
    mem = "INSERT INTO yawmi.ai_memory (id, kind, text) VALUES ($1, $2, $3)"
    await migrated.execute(mem, uuid.uuid4(), "rule", "x" * 300)
    for kind, text in (("rule", ""), ("rule", "x" * 301), ("fact", "a")):
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(mem, uuid.uuid4(), kind, text)
    plan = (
        "INSERT INTO yawmi.focus_plans (id, title_ar, minutes, weekday_mask, start_time) "
        "VALUES ($1, 't', $2, $3, $4)"
    )
    await migrated.execute(plan, uuid.uuid4(), 5, None, None)
    await migrated.execute(plan, uuid.uuid4(), 240, 127, time(7, 0))
    bad_plans = ((4, None, None), (241, None, None), (25, 3, None), (25, None, time(7)))
    for minutes, mask, at in bad_plans:
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(plan, uuid.uuid4(), minutes, mask, at)


@needs_db
async def test_indicator_checks(migrated: asyncpg.Connection):
    cols = (
        "INSERT INTO yawmi.indicators (id, subject_kind, subject_ref, source, measure, period, "
        "display, target, reminder_time, reminder_mask) "
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)"
    )
    ok_goal = ("goal", "O1", "milestones", "completion", "all", "ring", None, None, None)
    await migrated.execute(cols, uuid.uuid4(), *ok_goal)
    with pytest.raises(pgerr.UniqueViolationError):
        await migrated.execute(cols, uuid.uuid4(), *ok_goal)
    habit = ("habit", "h1", "habit_logs", "avg_7d", "week", "bar", Decimal(3), None, None)
    await migrated.execute(cols, uuid.uuid4(), *habit)
    bad = [
        ("goal", "O2", "habit_logs", "completion", "all", "ring", None, None, None),
        ("goal", "O2", "tasks", "total", "all", "ring", None, None, None),
        ("habit", "h2", "tasks", "completion", "all", "ring", None, None, None),
        ("habit", "h2", "habit_logs", "completion", "year", "ring", None, None, None),
        ("habit", "h2", "habit_logs", "completion", "all", "pie", None, None, None),
        ("habit", "h2", "habit_logs", "completion", "all", "ring", Decimal(0), None, None),
        ("habit", "h2", "habit_logs", "completion", "all", "ring", None, time(8), 127),
        ("goal", "O2", "tasks", "completion", "all", "ring", None, time(8), None),
        ("thing", "x", "tasks", "completion", "all", "ring", None, None, None),
    ]
    for values in bad:
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(cols, uuid.uuid4(), *values)
    reminded = ("goal", "O3", "tasks", "completion", "all", "ring", None, time(8), 127)
    await migrated.execute(cols, uuid.uuid4(), *reminded)


@needs_db
async def test_card_fields_view_exposes_three_named_columns(migrated_0005: asyncpg.Connection):
    migrated = migrated_0005  # yawmi_api reads the view until 0006
    cols = await migrated.fetch(
        "SELECT column_name FROM information_schema.columns "
        "WHERE table_schema = 'yawmi_ro' AND table_name = 'notion_card_fields' "
        "ORDER BY ordinal_position"
    )
    assert [r["column_name"] for r in cols] == ["page_id", "target_date", "next_step"]
    await migrated.execute("DELETE FROM raqib.notion_cards")
    props_object = {
        "المستهدف": {"start": "2026-12-31", "end": None},
        "الخطوة التالية": "حجز الاختبار",
        "السبب العميق (لماذا؟)": "نص شخصي",
    }
    props_text = {"المستهدف": "2026-12-31"}
    for page_id, props in (("c1", props_object), ("c2", props_text), ("c3", {})):
        await migrated.execute(
            "INSERT INTO raqib.notion_cards (page_id, title, props) VALUES ($1, 't', $2::jsonb)",
            page_id,
            json.dumps(props, ensure_ascii=False),
        )
    try:
        await migrated.execute("SET ROLE yawmi_api")
        rows = {
            r["page_id"]: r
            for r in await migrated.fetch(
                "SELECT page_id, target_date, next_step FROM yawmi_ro.notion_card_fields"
            )
        }
        assert rows["c1"]["target_date"] == "2026-12-31"
        assert rows["c1"]["next_step"] == "حجز الاختبار"
        assert rows["c2"]["target_date"] == "2026-12-31"
        assert rows["c2"]["next_step"] is None
        assert rows["c3"]["target_date"] is None
        assert all("نص شخصي" not in str(tuple(r.values())) for r in rows.values())
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await migrated.fetch("SELECT props FROM raqib.notion_cards")
        for denied in (
            "INSERT INTO yawmi_ro.notion_card_fields (page_id) VALUES ('x')",
            "DELETE FROM yawmi_ro.notion_card_fields",
        ):
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await migrated.execute(denied)
    finally:
        await migrated.execute("RESET ROLE")
        await migrated.execute("DELETE FROM raqib.notion_cards")


@needs_db
async def test_0003_is_recorded_once(conn: asyncpg.Connection, api_pw: str):
    assert DSN
    await migrate(DSN, {"yawmi_api_pw": api_pw})
    assert await migrate(DSN) == []
    count = await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0003_yawmi_web.sql'"
    )
    assert count == 1


@needs_db
async def test_0003_grants_nothing_new_on_raqib(migrated_0005: asyncpg.Connection):
    migrated = migrated_0005
    assert not await migrated.fetchval(
        "SELECT has_column_privilege('yawmi_api', 'raqib.notion_cards', 'props', 'SELECT')"
    )
    assert await _has(migrated, "yawmi_ro.notion_card_fields", "SELECT")
    for privilege in ("INSERT", "UPDATE", "DELETE"):
        assert not await _has(migrated, "yawmi_ro.notion_card_fields", privilege)


def test_ci_provides_a_database_url():
    if IN_CI:
        assert DSN, "CI is set but TEST_DATABASE_URL is not: the database tests cannot run"


def _scram_secret(password: str, salt_b64: str, iterations: int) -> tuple[bytes, bytes, bytes]:
    """(client_key, stored_key, server_key) of a SCRAM-SHA-256 secret (RFC 5802)."""
    salted = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), base64.b64decode(salt_b64), iterations
    )
    client_key = hmac.new(salted, b"Client Key", hashlib.sha256).digest()
    server_key = hmac.new(salted, b"Server Key", hashlib.sha256).digest()
    return client_key, hashlib.sha256(client_key).digest(), server_key


def scram_matches(verifier: str, password: str) -> bool:
    """True if a Postgres ``rolpassword`` verifier was built from ``password``."""
    _, header, keys = verifier.split("$", 2)
    iterations, salt = header.split(":")
    _, stored_key, _ = _scram_secret(password, salt, int(iterations))
    return base64.b64encode(stored_key).decode() == keys.split(":")[0]


def test_scram_helper_reproduces_the_rfc_7677_example():
    # RFC 7677 section 3: user/"pencil", salt W22ZaJ0SNY7soEsUEjb6gQ==, 4096 iterations.
    salt = "W22ZaJ0SNY7soEsUEjb6gQ=="
    auth_message = ",".join(
        [
            "n=user,r=rOprNGfwEbeRWgbNEkqO",
            "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=" + salt + ",i=4096",
            "c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0",
        ]
    )
    client_key, stored_key, server_key = _scram_secret("pencil", salt, 4096)
    signature = hmac.new(stored_key, auth_message.encode(), hashlib.sha256).digest()
    proof = bytes(a ^ b for a, b in zip(client_key, signature, strict=True))
    assert base64.b64encode(proof).decode() == "dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ="
    server_signature = hmac.new(server_key, auth_message.encode(), hashlib.sha256).digest()
    assert (
        base64.b64encode(server_signature).decode()
        == "6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4="
    )
    verifier = (
        f"SCRAM-SHA-256$4096:{salt}${base64.b64encode(stored_key).decode()}"
        f":{base64.b64encode(server_key).decode()}"
    )
    assert scram_matches(verifier, "pencil")
    assert not scram_matches(verifier, "pencil\n")


def test_migration_files_are_the_expected_set_in_order():
    assert sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql")) == EXPECTED_FILES


@pytest.mark.parametrize("name", EXPECTED_FILES)
def test_migration_files_are_lf_and_transaction_wrapped(name: str):
    raw = (MIGRATIONS_DIR / name).read_bytes()
    assert b"\r" not in raw, "migrations must use LF line endings"
    text = raw.decode("utf-8")
    strip_transaction(name, text)  # raises if the BEGIN/COMMIT wrapper is malformed
    assert re.search(r"^BEGIN;$", text, re.MULTILINE)
    assert re.search(r"^COMMIT;$", text, re.MULTILINE)


def test_no_password_literal_in_any_migration():
    for path in MIGRATIONS_DIR.glob("*.sql"):
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"PASSWORD\s+'", text, re.IGNORECASE), f"{path.name}: literal password"
        assert not re.search(r"PASSWORD\s+\$", text, re.IGNORECASE), (
            f"{path.name}: dollar-quoted password"
        )


def test_role_migration_documents_the_password_mechanism():
    header = (MIGRATIONS_DIR / "0002_yawmi_role.sql").read_text(encoding="utf-8").split("BEGIN;")[0]
    assert "/run/yawmi/yawmi_api_pw" in header
    assert "yawmi_migrate.yawmi_api_pw" in header
    # A psql loader must record the files it applies, or a later runner would re-apply them.
    assert "INSERT INTO yawmi.schema_migrations" in header
    assert "ON CONFLICT DO NOTHING" in header


# ---------------------------------------------------------------------------
# Database fixtures
# ---------------------------------------------------------------------------


async def _reset(conn: asyncpg.Connection) -> None:
    await conn.execute("DROP SCHEMA IF EXISTS yawmi CASCADE")
    await conn.execute("DROP SCHEMA IF EXISTS yawmi_ro CASCADE")
    if await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_api'"):
        await conn.execute("DROP OWNED BY yawmi_api")
        await conn.execute("DROP ROLE yawmi_api")


@pytest.fixture
async def conn() -> AsyncIterator[asyncpg.Connection]:
    """Admin connection to a database with the raqib stub applied and yawmi wiped."""
    if not DSN:
        pytest.fail("CI is set but TEST_DATABASE_URL is not: cannot run the database tests")
    c = await asyncpg.connect(DSN)
    try:
        await c.execute(STUB_SQL.read_text(encoding="utf-8"))
        await _reset(c)
        yield c
    finally:
        await c.execute("RESET ROLE")
        await c.close()


@pytest.fixture
def api_pw() -> str:
    # Generated per run so no password literal lives in the repository.
    return secrets.token_hex(16)


@pytest.fixture
async def migrated(conn: asyncpg.Connection, api_pw: str) -> asyncpg.Connection:
    assert DSN
    await migrate(DSN, {"yawmi_api_pw": api_pw})
    # 0005: the admin connection writes its fixture rows as the owner (the session's tenant), as
    # every row was the owner's before 0005; the superuser is not filtered by row-level security
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    return conn


def _migrations_upto(tmp_path: Path, count: int) -> Path:
    """Copy the first ``count`` expected migration files into an isolated directory."""
    upto = tmp_path / f"upto_{count:04d}"
    upto.mkdir()
    for name in EXPECTED_FILES[:count]:
        shutil.copyfile(MIGRATIONS_DIR / name, upto / name)
    return upto


@pytest.fixture
async def migrated_0004(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
) -> asyncpg.Connection:
    """`conn` with 0001 to 0004 only: what those files' grants give yawmi_api before 0005 moves
    the owned tables to the tenant roles (yawmi_user, yawmi_owner)."""
    assert DSN
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=_migrations_upto(tmp_path, 4))
    return conn


@pytest.fixture
async def migrated_0005(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
) -> asyncpg.Connection:
    """`conn` with 0001 to 0005 only: the grants of 0002 and 0003 on the mirror as they stand
    before 0006 takes them from yawmi_api (and leaves them to yawmi_owner)."""
    assert DSN
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=_migrations_upto(tmp_path, 5))
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    return conn


@pytest.fixture
async def migrated_0009(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
) -> asyncpg.Connection:
    """`conn` with 0001 to 0009: the schema as it is before the post-conversion migration, where
    the tables and roles 0010 removes still exist."""
    assert DSN
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=_migrations_upto(tmp_path, 9))
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    return conn


HABIT_DEFAULTS: dict[str, object] = {
    "code": "h1",
    "title_ar": "عادة تجريبية",
    "kind": "boolean",
    "target_per_period": Decimal(1),
    "period": "day",
    "start_day": date(2026, 11, 9),
    "created_by": "user",
}


async def insert_habit(conn: asyncpg.Connection, **overrides: object) -> None:
    row = {**HABIT_DEFAULTS, **overrides}
    cols = ", ".join(row)
    marks = ", ".join(f"${i}" for i in range(1, len(row) + 1))
    await conn.execute(f"INSERT INTO yawmi.habits ({cols}) VALUES ({marks})", *row.values())


async def insert_event(conn: asyncpg.Connection, event_id: uuid.UUID | None = None) -> uuid.UUID:
    event_id = event_id or uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.events (id, type, payload, occurred_at) VALUES ($1, $2, $3, $4)",
        event_id,
        "habit_logged",
        json.dumps({"habit_code": "h1"}),
        NOW,
    )
    return event_id


# ---------------------------------------------------------------------------
# Database tests: the runner
# ---------------------------------------------------------------------------


@needs_db
async def test_migrate_twice_applies_then_does_nothing(conn: asyncpg.Connection, api_pw: str):
    assert DSN
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}) == EXPECTED_FILES
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}) == []
    rows = await conn.fetch("SELECT filename, applied_at FROM yawmi.schema_migrations")
    assert sorted(r["filename"] for r in rows) == EXPECTED_FILES
    assert all(r["applied_at"] is not None for r in rows)


@needs_db
async def test_files_apply_as_plain_sql_without_the_runner(conn: asyncpg.Connection):
    # What a psql loader does: execute each file as it is (its own BEGIN/COMMIT), then
    # record it. 0001 creates yawmi.schema_migrations itself, so 0002's REVOKE can resolve.
    assert DSN
    for name in EXPECTED_FILES:
        await conn.execute((MIGRATIONS_DIR / name).read_text(encoding="utf-8"))
        await conn.execute(
            "INSERT INTO yawmi.schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING",
            name,
        )
    recorded = await conn.fetch("SELECT filename FROM yawmi.schema_migrations ORDER BY filename")
    assert [r["filename"] for r in recorded] == EXPECTED_FILES
    assert await conn.fetchval("SELECT rolcanlogin FROM pg_roles WHERE rolname = 'yawmi_api'")
    assert not await _has(conn, "yawmi.schema_migrations", "SELECT")
    # 0005: the API role keeps its system tables; the owned ones are yawmi_user's
    assert await _has(conn, "yawmi.devices", "SELECT")
    assert not await _has(conn, "yawmi.habits", "SELECT")
    assert await conn.fetchval("SELECT has_table_privilege('yawmi_user', 'yawmi.habits', 'SELECT')")
    # The Python runner then treats both as applied (and its bootstrap is a no-op).
    assert await migrate(DSN) == []


@needs_db
async def test_failed_migration_rolls_back_and_is_not_recorded(
    conn: asyncpg.Connection, tmp_path: Path
):
    assert DSN
    (tmp_path / "0001_ok.sql").write_text("BEGIN;\nCREATE TABLE yawmi.t_ok (x int);\nCOMMIT;\n")
    (tmp_path / "0002_bad.sql").write_text(
        "BEGIN;\nCREATE TABLE yawmi.t_half (x int);\nSELECT 1 / 0;\nCOMMIT;\n"
    )
    with pytest.raises(pgerr.DivisionByZeroError):
        await migrate(DSN, migrations_dir=tmp_path)
    names = await conn.fetch("SELECT filename FROM yawmi.schema_migrations")
    assert [r["filename"] for r in names] == ["0001_ok.sql"]
    assert await conn.fetchval("SELECT to_regclass('yawmi.t_ok')") is not None
    assert await conn.fetchval("SELECT to_regclass('yawmi.t_half')") is None


# ---------------------------------------------------------------------------
# Database tests: schema shape
# ---------------------------------------------------------------------------


@needs_db
async def test_the_expected_tables_exist(migrated: asyncpg.Connection):
    rows = await migrated.fetch(
        "SELECT table_name FROM information_schema.tables "
        "WHERE table_schema = 'yawmi' AND table_type = 'BASE TABLE'"
    )
    names = {r["table_name"] for r in rows}
    assert names == set(YAWMI_TABLES) | {"schema_migrations"} | ACCOUNT_TABLES
    assert (
        len(set(YAWMI_TABLES)) == 42
    )  # 0023 item_notes, 0024 rest_days and achievements, 0025 appointments


@needs_db
async def test_every_timestamp_is_timestamptz_and_nothing_uses_serial(
    migrated: asyncpg.Connection,
):
    naive = await migrated.fetch(
        "SELECT table_name, column_name FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND data_type = 'timestamp without time zone'"
    )
    assert naive == []
    sequences = await migrated.fetch(
        "SELECT table_name, column_name FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND (column_default LIKE 'nextval%' OR is_identity = 'YES')"
    )
    assert sequences == []


@needs_db
async def test_events_indexes(migrated: asyncpg.Connection):
    defs = [
        r["indexdef"]
        for r in await migrated.fetch(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = 'yawmi' AND tablename = 'events'"
        )
    ]
    # 0005: user_id leads every index of an owned table
    assert any(d.endswith("(user_id, occurred_at)") for d in defs), defs
    assert any(d.endswith("(user_id, type, occurred_at)") for d in defs), defs


@needs_db
async def test_events_defaults_and_idempotent_insert(migrated: asyncpg.Connection):
    event_id = await insert_event(migrated)
    row = await migrated.fetchrow(
        "SELECT tz, received_at FROM yawmi.events WHERE id = $1", event_id
    )
    assert row is not None
    assert row["tz"] == "Asia/Riyadh"
    assert abs(row["received_at"] - datetime.now(UTC)) < timedelta(minutes=5)
    status = await migrated.execute(
        "INSERT INTO yawmi.events (id, type, payload, occurred_at) VALUES ($1, 'x', '{}', $2) "
        "ON CONFLICT (user_id, id) DO NOTHING",  # 0005: the key is (user_id, id)
        event_id,
        NOW,
    )
    assert status == "INSERT 0 0"


@needs_db
async def test_after_0005_user_id_is_on_the_owned_tables_and_nowhere_else(
    migrated: asyncpg.Connection,
):
    # Specification change (migration 0005, per-user tenancy): 0004 itself adds no user_id (the
    # test below, at 0004, still says so), but after 0005 the tables with a user_id column are
    # exactly the owned tables, the devices and the pairing codes.
    with_user_id = await migrated.fetch(
        "SELECT table_name FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND column_name = 'user_id'"
    )
    assert {r["table_name"] for r in with_user_id} == OWNED_TABLES | {
        "devices",
        "pairing_codes",
    }


@needs_db
async def test_migration_0004_creates_local_goals_tables_and_grants(
    migrated_0004: asyncpg.Connection,
):
    migrated = migrated_0004
    expected_new = {
        "outcomes",
        "cycles",
        "cards",
        "card_outcomes",
        "milestones",
        "milestone_cards",
        "kpis",
        "kpi_readings",
        "goal_changes",
        "import_runs",
        "import_items",
        "goal_ref_map",
    }
    rows = await migrated.fetch(
        "SELECT table_name FROM information_schema.tables "
        "WHERE table_schema = 'yawmi' AND table_type = 'BASE TABLE'"
    )
    assert expected_new.issubset({r["table_name"] for r in rows})
    no_user_id = await migrated.fetch(
        "SELECT table_name FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND column_name = 'user_id'"
    )
    assert no_user_id == []
    for table in ("goal_changes", "import_runs", "import_items"):
        assert await _has(migrated, f"yawmi.{table}", "SELECT")
        assert await _has(migrated, f"yawmi.{table}", "INSERT")
        assert await _has(migrated, f"yawmi.{table}", "UPDATE")
        assert not await _has(migrated, f"yawmi.{table}", "DELETE"), table
    # domain check allows ('career', 'health', 'mind', 'science') and rejects others including 'learning'
    await migrated.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, domain) "
        "VALUES ('O6', 't', 'tr', $1, 'a', 'science')",
        date(2035, 12, 31),
    )
    for bad_domain in ("invalid_domain", "learning"):
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(
                "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, domain) "
                "VALUES ('O1', 't', 'tr', $1, 'a', $2)",
                date(2035, 12, 31),
                bad_domain,
            )
    # partial unique index allows multiple NULL external_ids, rejects duplicates when non-null
    for i in range(2):
        await migrated.execute(
            "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, $2, NULL)",
            uuid.uuid4(),
            f"local-{i}",
        )
    await migrated.execute(
        "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, 'ext', 'n-1')",
        uuid.uuid4(),
    )
    with pytest.raises(pgerr.UniqueViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, 'dup', 'n-1')",
            uuid.uuid4(),
        )


@needs_db
async def test_migration_0004_import_items_keep_incoming_and_previous_rows_apart(
    migrated_0004: asyncpg.Connection,
):
    migrated = migrated_0004
    """`incoming_row`: what a run writes (set at preview); `previous_row`: the row before it
    (set at apply, NULL for an insert or a skip). Two columns, one meaning each."""
    rows = await migrated.fetch(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND table_name = 'import_items' "
        "AND column_name IN ('incoming_row', 'previous_row')"
    )
    assert {(r["column_name"], r["data_type"], r["is_nullable"]) for r in rows} == {
        ("incoming_row", "jsonb", "YES"),
        ("previous_row", "jsonb", "YES"),
    }
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await migrated.fetchval(
            "SELECT has_column_privilege('yawmi_api', 'yawmi.import_items', 'incoming_row', $1)",
            privilege,
        ), privilege


@needs_db
async def test_migration_0004_goal_changes_keep_the_done_at_a_change_reopened(
    migrated_0004: asyncpg.Connection,
):
    migrated = migrated_0004
    """`old_done_at`: when a milestone a change reopened was done, put back by its undo."""
    row = await migrated.fetchrow(
        "SELECT data_type, is_nullable FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND table_name = 'goal_changes' "
        "AND column_name = 'old_done_at'"
    )
    assert row is not None
    assert (row["data_type"], row["is_nullable"]) == ("timestamp with time zone", "YES")
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await migrated.fetchval(
            "SELECT has_column_privilege('yawmi_api', 'yawmi.goal_changes', 'old_done_at', $1)",
            privilege,
        ), privilege


@needs_db
async def test_migration_0004_keeps_goal_edits_and_raqib_access_for_rollback(
    migrated_0004: asyncpg.Connection,
):
    migrated = migrated_0004
    assert await _has(migrated, "yawmi.goal_edits", "SELECT")
    assert await _has(migrated, "yawmi.goal_edits", "INSERT")
    assert await _has(migrated, "yawmi.goal_edits", "UPDATE")
    assert await _has(migrated, "yawmi_ro.notion_card_fields", "SELECT")
    assert await _has(migrated, "raqib.goals", "SELECT")


@needs_db
async def test_migration_0007_adds_columns_and_grants(migrated: asyncpg.Connection):
    # goal_tasks: goal_ref nullable, note, saved_logged_at, open_due index
    goal_ref_nullable = await migrated.fetchval(
        "SELECT is_nullable FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND table_name = 'goal_tasks' AND column_name = 'goal_ref'"
    )
    assert goal_ref_nullable == "YES"
    added_cols = await migrated.fetch(
        "SELECT table_name, column_name, data_type FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND ("
        "(table_name = 'goal_tasks' AND column_name IN ('note', 'saved_logged_at')) OR "
        "(table_name = 'habit_logs' AND column_name = 'note') OR "
        "(table_name = 'habits' AND column_name = 'category_id'))"
    )
    assert {(r["table_name"], r["column_name"], r["data_type"]) for r in added_cols} == {
        ("goal_tasks", "note", "text"),
        ("goal_tasks", "saved_logged_at", "timestamp with time zone"),
        ("habit_logs", "note", "text"),
        ("habits", "category_id", "uuid"),
    }
    assert (
        await migrated.fetchval(
            "SELECT count(*) FROM pg_indexes WHERE schemaname = 'yawmi' "
            "AND indexname = 'goal_tasks_open_due_idx'"
        )
        == 1
    )

    # habit_categories grants: yawmi_user has SELECT/INSERT/UPDATE, no DELETE; yawmi_api has none
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await migrated.fetchval(
            "SELECT has_table_privilege('yawmi_user', 'yawmi.habit_categories', $1)", privilege
        ), privilege
        assert not await _has(migrated, "yawmi.habit_categories", privilege), privilege
    assert not await migrated.fetchval(
        "SELECT has_table_privilege('yawmi_user', 'yawmi.habit_categories', 'DELETE')"
    )
    assert not await _has(migrated, "yawmi.habit_categories", "DELETE")

    # standalone task + note constraints
    standalone_id = uuid.uuid4()
    await migrated.execute(
        "INSERT INTO yawmi.goal_tasks (id, goal_ref, title, note) "
        "VALUES ($1, NULL, 'مهمة مستقلة', 'ركعتان قبل الفجر')",
        standalone_id,
    )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.goal_tasks (id, title, note) VALUES ($1, 't', '   ')",
            uuid.uuid4(),
        )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.goal_tasks (id, title, note) VALUES ($1, 't', $2)",
            uuid.uuid4(),
            "أ" * 501,
        )

    # per-user category name uniqueness and composite FK on habits.category_id
    other_user = uuid.UUID("00000000-0000-7000-8000-0000000000c3")
    await migrated.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other_user)
    cat_owner = uuid.uuid4()
    cat_other = uuid.uuid4()
    await migrated.execute(
        "INSERT INTO yawmi.habit_categories (user_id, id, name_ar) VALUES ($1, $2, 'صحة')",
        OWNER_ID,
        cat_owner,
    )
    await migrated.execute(
        "INSERT INTO yawmi.habit_categories (user_id, id, name_ar) VALUES ($1, $2, 'صحة')",
        other_user,
        cat_other,
    )
    with pytest.raises(pgerr.UniqueViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.habit_categories (user_id, id, name_ar) VALUES ($1, $2, ' صحة ')",
            OWNER_ID,
            uuid.uuid4(),
        )
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await insert_habit(migrated, code="h_cross", category_id=cat_other)


@needs_db
async def test_0007_on_a_populated_database_and_rolls_back(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    assert DSN
    upto_0006 = _migrations_upto(tmp_path, 6)
    upto_0007 = _migrations_upto(tmp_path, 7)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0006)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))

    # Populate goal_tasks, habits, habit_logs before 0007
    task_id = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.goal_tasks (id, goal_ref, title) VALUES ($1, 'O1', 'مهمة قديمة')",
        task_id,
    )
    await insert_habit(conn, code="h_pop")
    await conn.execute(
        "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at) "
        "VALUES ($1, 'h_pop', $2, 'done', 'web', $3)",
        uuid.uuid4(),
        date(2026, 11, 9),
        NOW,
    )
    before_task = await conn.fetchrow(
        "SELECT id, goal_ref, title FROM yawmi.goal_tasks WHERE id = $1", task_id
    )
    before_habit = await conn.fetchval("SELECT code FROM yawmi.habits WHERE code = 'h_pop'")
    before_log = await conn.fetchval(
        "SELECT status FROM yawmi.habit_logs WHERE habit_code = 'h_pop'"
    )

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0007) == [
        "0007_tasks_notes_categories.sql"
    ]
    assert (
        await conn.fetchrow(
            "SELECT id, goal_ref, title FROM yawmi.goal_tasks WHERE id = $1", task_id
        )
        == before_task
    )
    assert await conn.fetchval("SELECT code FROM yawmi.habits WHERE code = 'h_pop'") == before_habit
    assert (
        await conn.fetchval("SELECT status FROM yawmi.habit_logs WHERE habit_code = 'h_pop'")
        == before_log
    )

    down_sql = (MIGRATIONS_DIR / "down" / "0007_down.sql").read_text(encoding="utf-8")

    # Standalone task refuses rollback cleanly
    standalone_id = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.goal_tasks (id, goal_ref, title) VALUES ($1, NULL, 'مستقلة')",
        standalone_id,
    )
    with pytest.raises(pgerr.RaiseError, match="standalone tasks exist"):
        await conn.execute(down_sql)
    await conn.execute("ROLLBACK")
    await conn.execute("DELETE FROM yawmi.goal_tasks WHERE id = $1", standalone_id)

    # Clean rollback removes 0007 objects and restores NOT NULL, preserving existing rows
    await conn.execute(down_sql)
    assert await conn.fetchval("SELECT to_regclass('yawmi.habit_categories')") is None
    assert (
        await conn.fetchval(
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_schema = 'yawmi' AND table_name = 'goal_tasks' "
            "AND column_name = 'goal_ref'"
        )
        == "NO"
    )
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations "
            "WHERE filename = '0007_tasks_notes_categories.sql'"
        )
        == 0
    )
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0007) == [
        "0007_tasks_notes_categories.sql"
    ]


PROBE_INDEXES = (
    "goal_changes_live_field_idx",
    "goal_tasks_position_idx",
    "goal_tasks_standalone_position_idx",
)


async def _existing_indexes(conn: asyncpg.Connection, names: tuple[str, ...]) -> list[str]:
    rows = await conn.fetch(
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'yawmi' AND indexname = ANY($1)",
        list(names),
    )
    return sorted(r["indexname"] for r in rows)


async def test_0017_runs_again_and_its_down_file_removes_only_its_indexes(
    migrated: asyncpg.Connection, api_pw: str
):
    """The probe indexes: a second run outside the runner is harmless (`IF NOT EXISTS`, as 0013
    and 0019), the down file drops the three and the record and keeps the older index, and the up
    file applies again afterwards."""
    up_sql = (MIGRATIONS_DIR / "0017_probe_indexes.sql").read_text(encoding="utf-8")
    down_sql = (MIGRATIONS_DIR / "down" / "0017_down.sql").read_text(encoding="utf-8")
    assert await _existing_indexes(migrated, PROBE_INDEXES) == sorted(PROBE_INDEXES)
    await migrated.execute(up_sql)  # a second run: nothing to create, nothing raised
    assert await _existing_indexes(migrated, PROBE_INDEXES) == sorted(PROBE_INDEXES)
    await migrated.execute(down_sql)
    assert await _existing_indexes(migrated, PROBE_INDEXES) == []
    assert await _existing_indexes(migrated, ("goal_tasks_goal_ref_idx",)) == [
        "goal_tasks_goal_ref_idx"
    ]
    assert (
        await migrated.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0017_probe_indexes.sql'"
        )
        == 0
    )
    await migrated.execute(down_sql)  # and the down file is safe to run twice
    assert DSN
    # the runner applies it again and records it again
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}) == ["0017_probe_indexes.sql"]
    assert await _existing_indexes(migrated, PROBE_INDEXES) == sorted(PROBE_INDEXES)
    assert (
        await migrated.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0017_probe_indexes.sql'"
        )
        == 1
    )


# ---------------------------------------------------------------------------
# Database tests: constraints
# ---------------------------------------------------------------------------


@needs_db
async def test_habit_log_with_bogus_status_is_rejected(migrated: asyncpg.Connection):
    await insert_habit(migrated)
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at) "
            "VALUES ($1, 'h1', $2, 'bogus', 'web', $3)",
            uuid.uuid4(),
            date(2026, 11, 9),
            NOW,
        )


@needs_db
async def test_weekly_habit_cannot_use_weekday_schedule(migrated: asyncpg.Connection):
    with pytest.raises(pgerr.CheckViolationError) as exc:
        await insert_habit(migrated, period="week", schedule_kind="weekdays", weekday_mask=5)
    assert exc.value.constraint_name == "habits_period_schedule_chk"


@needs_db
async def test_every_n_days_requires_anchor_day(migrated: asyncpg.Connection):
    with pytest.raises(pgerr.CheckViolationError) as exc:
        await insert_habit(migrated, schedule_kind="every_n_days", every_n=3)
    assert exc.value.constraint_name == "habits_every_n_anchor_chk"
    await insert_habit(
        migrated, code="h2", schedule_kind="every_n_days", every_n=3, anchor_day=date(2026, 11, 9)
    )


@needs_db
async def test_weekdays_schedule_requires_mask(migrated: asyncpg.Connection):
    with pytest.raises(pgerr.CheckViolationError) as exc:
        await insert_habit(migrated, schedule_kind="weekdays")
    assert exc.value.constraint_name == "habits_weekdays_mask_chk"
    await insert_habit(migrated, code="h2", schedule_kind="weekdays", weekday_mask=0b0011111)


@needs_db
async def test_habit_end_day_cannot_precede_start_day(migrated: asyncpg.Connection):
    with pytest.raises(pgerr.CheckViolationError) as exc:
        await insert_habit(migrated, end_day=date(2026, 11, 8))
    assert exc.value.constraint_name == "habits_end_after_start_chk"
    await insert_habit(migrated, code="h2", end_day=date(2026, 11, 9))


@needs_db
@pytest.mark.parametrize(
    "overrides",
    [
        {"outcome": "O13"},
        {"outcome": "o1"},
        {"kind": "text"},
        {"unit": "week"},
        {"period": "year"},
        {"anchor": "noon"},
        {"created_by": "robot"},
        {"target_per_period": Decimal(0)},
        {"weekday_mask": 0},
        {"weekday_mask": 128},
        {"every_n": 1},
        {"schedule_kind": "sometimes"},
    ],
)
async def test_habit_column_checks(migrated: asyncpg.Connection, overrides: dict[str, object]):
    with pytest.raises(pgerr.CheckViolationError):
        await insert_habit(migrated, **overrides)


@needs_db
async def test_habit_accepts_boundary_values(migrated: asyncpg.Connection):
    await insert_habit(migrated, code="o1", outcome="G-00000001")
    await insert_habit(migrated, code="o12", outcome="G-ffffffff")
    await insert_habit(migrated, code="m127", schedule_kind="weekdays", weekday_mask=127)
    defaults = await migrated.fetchrow(
        "SELECT schedule_kind, system, active, updated_at FROM yawmi.habits WHERE code = 'o1'"
    )
    assert defaults is not None
    assert defaults["schedule_kind"] == "every_day"
    assert defaults["system"] is False
    assert defaults["active"] is True
    assert defaults["updated_at"] is not None


@needs_db
async def test_device_kind_is_checked(migrated: asyncpg.Connection):
    await migrated.execute(
        "INSERT INTO yawmi.devices (id, name, kind) VALUES ($1, 'phone', 'iphone')", uuid.uuid4()
    )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.devices (id, name, kind) VALUES ($1, 'tv', 'tv')", uuid.uuid4()
        )


@needs_db
async def test_device_refresh_rotated_at_is_a_nullable_timestamptz(migrated: asyncpg.Connection):
    row = await migrated.fetchrow(
        "SELECT data_type, is_nullable FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND table_name = 'devices' "
        "AND column_name = 'refresh_rotated_at'"
    )
    assert row is not None
    assert row["data_type"] == "timestamp with time zone"
    assert row["is_nullable"] == "YES"


@pytest.fixture
async def device_store(migrated: asyncpg.Connection) -> AsyncIterator[AsyncpgDeviceStore]:
    assert DSN
    pool = await asyncpg.create_pool(DSN, min_size=2, max_size=2)
    try:
        yield AsyncpgDeviceStore(pool)
    finally:
        await pool.close()


@needs_db
async def test_pg_two_rotations_with_the_same_old_hash_give_exactly_one_success(
    device_store: AsyncpgDeviceStore,
):
    device_id = await device_store.create_device("هاتف", "iphone", "old-hash", OWNER_ID)
    ttl = timedelta(days=90)
    results = await asyncio.gather(
        device_store.rotate_refresh(device_id, "old-hash", "new-a", max_age=ttl),
        device_store.rotate_refresh(device_id, "old-hash", "new-b", max_age=ttl),
    )
    assert sorted(results) == [False, True]
    device = await device_store.get_device(device_id)
    assert device is not None
    assert device.refresh_hash in {"new-a", "new-b"}


@needs_db
async def test_pg_rotation_sets_the_timestamp_and_refuses_an_expired_token(
    migrated: asyncpg.Connection, device_store: AsyncpgDeviceStore
):
    device_id = await device_store.create_device("هاتف", "iphone", "h0", OWNER_ID)
    created = await migrated.fetchval(
        "SELECT refresh_rotated_at FROM yawmi.devices WHERE id = $1", device_id
    )
    assert created is not None
    ttl = timedelta(days=90)
    assert await device_store.rotate_refresh(device_id, "h0", "h1", max_age=ttl)
    rotated = await migrated.fetchval(
        "SELECT refresh_rotated_at FROM yawmi.devices WHERE id = $1", device_id
    )
    assert rotated >= created

    await migrated.execute(
        "UPDATE yawmi.devices SET refresh_rotated_at = now() - interval '91 days' WHERE id = $1",
        device_id,
    )
    assert not await device_store.rotate_refresh(device_id, "h1", "h2", max_age=ttl)
    device = await device_store.get_device(device_id)
    assert device is not None
    assert device.refresh_hash == "h1"


@needs_db
async def test_pg_admin_lists_devices_and_revokes_one_with_its_subscriptions(
    migrated: asyncpg.Connection, device_store: AsyncpgDeviceStore
):
    phone = await device_store.create_device("هاتف", "iphone", "a" * 64, OWNER_ID)
    web = await device_store.create_device("Safari", "web", "b" * 64, OWNER_ID)
    await migrated.execute(
        "INSERT INTO yawmi.push_subscriptions (endpoint, device_id, p256dh, auth) "
        "VALUES ('https://web.push.apple.com/x', $1, 'k', 'a')",
        web,
    )
    listed = await device_store.list_devices()
    assert {d.id for d in listed} == {phone, web}
    assert all(not hasattr(d, "refresh_hash") for d in listed)

    assert await admin.revoke_device(device_store, web) is True
    assert (
        await migrated.fetchval(
            "SELECT count(*) FROM yawmi.push_subscriptions WHERE device_id = $1", web
        )
        == 0
    )
    revoked = await migrated.fetchrow(
        "SELECT revoked_at, refresh_hash FROM yawmi.devices WHERE id = $1", web
    )
    assert revoked["revoked_at"] is not None
    assert revoked["refresh_hash"] is None
    assert await admin.revoke_device(device_store, uuid.uuid4()) is False


@needs_db
async def test_reminder_defaults_and_foreign_key(migrated: asyncpg.Connection):
    await insert_habit(migrated)
    reminder_id = uuid.uuid4()
    await migrated.execute(
        "INSERT INTO yawmi.habit_reminders (id, habit_code, at_time) VALUES ($1, 'h1', $2)",
        reminder_id,
        time(7, 30),
    )
    row = await migrated.fetchrow(
        "SELECT weekday_mask, active FROM yawmi.habit_reminders WHERE id = $1", reminder_id
    )
    assert row is not None
    assert row["weekday_mask"] == 127
    assert row["active"] is True
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.habit_reminders (id, habit_code, at_time) VALUES ($1, 'nope', $2)",
            uuid.uuid4(),
            time(7, 30),
        )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.habit_reminders (id, habit_code, at_time, weekday_mask) "
            "VALUES ($1, 'h1', $2, 0)",
            uuid.uuid4(),
            time(7, 30),
        )


@needs_db
async def test_reminder_is_sent_once_per_day(migrated: asyncpg.Connection):
    await insert_habit(migrated)
    reminder_id = uuid.uuid4()
    await migrated.execute(
        "INSERT INTO yawmi.habit_reminders (id, habit_code, at_time) VALUES ($1, 'h1', $2)",
        reminder_id,
        time(7, 30),
    )
    await migrated.execute(
        "INSERT INTO yawmi.reminder_sends (reminder_id, day) VALUES ($1, $2)",
        reminder_id,
        date(2026, 11, 9),
    )
    with pytest.raises(pgerr.UniqueViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.reminder_sends (reminder_id, day) VALUES ($1, $2)",
            reminder_id,
            date(2026, 11, 9),
        )
    await migrated.execute(
        "INSERT INTO yawmi.reminder_sends (reminder_id, day) VALUES ($1, $2)",
        reminder_id,
        date(2026, 11, 10),
    )


UPSERT = (
    "INSERT INTO yawmi.habit_logs (id, habit_code, day, value, status, source, logged_at) "
    "VALUES ($1, 'h1', $2, $3, 'done', $5, $4) "
    "ON CONFLICT (user_id, habit_code, day) DO UPDATE "
    "SET value = excluded.value, source = excluded.source, logged_at = excluded.logged_at "
    "WHERE excluded.logged_at >= yawmi.habit_logs.logged_at"
)


@needs_db
async def test_habit_log_is_unique_per_habit_and_day_and_latest_write_wins(
    migrated: asyncpg.Connection,
):
    """One row per habit and day whatever the device kind (I-10); `source` is the last writer."""
    await insert_habit(migrated)
    day = date(2026, 11, 9)
    newer, older = NOW, NOW - timedelta(minutes=5)
    # The newer edit (phone) arrives first, the older one (web) afterwards: the newer stays.
    await migrated.execute(UPSERT, uuid.uuid4(), day, Decimal(45), newer, "iphone")
    await migrated.execute(UPSERT, uuid.uuid4(), day, Decimal(30), older, "web")
    rows = await migrated.fetch("SELECT value, source, logged_at FROM yawmi.habit_logs")
    assert [(r["value"], r["source"], r["logged_at"]) for r in rows] == [
        (Decimal(45), "iphone", newer)
    ]
    # A later edit from another kind replaces the value and becomes the source.
    later = NOW + timedelta(minutes=5)
    await migrated.execute(UPSERT, uuid.uuid4(), day, Decimal(50), later, "watch")
    rows = await migrated.fetch("SELECT value, source FROM yawmi.habit_logs")
    assert [(r["value"], r["source"]) for r in rows] == [(Decimal(50), "watch")]
    # Without ON CONFLICT the same habit and day is a hard error, from any source.
    for source in ("watch", "web"):
        with pytest.raises(pgerr.UniqueViolationError):
            await migrated.execute(
                "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at) "
                "VALUES ($1, 'h1', $2, 'skip', $3, $4)",
                uuid.uuid4(),
                day,
                source,
                NOW,
            )
    # Another day is a separate row.
    await migrated.execute(
        "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at) "
        "VALUES ($1, 'h1', $2, 'done', 'watch', $3)",
        uuid.uuid4(),
        day + timedelta(days=1),
        NOW,
    )


@needs_db
async def test_habit_log_requires_a_habit(migrated: asyncpg.Connection):
    with pytest.raises(pgerr.NotNullViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at) "
            "VALUES ($1, NULL, $2, 'done', 'web', $3)",
            uuid.uuid4(),
            date(2026, 11, 9),
            NOW,
        )


@needs_db
async def test_habit_log_links_to_event_and_habit(migrated: asyncpg.Connection):
    await insert_habit(migrated)
    event_id = await insert_event(migrated)
    await migrated.execute(
        "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, event_id, logged_at) "
        "VALUES ($1, 'h1', $2, 'vacation', 'web', $3, $4)",
        uuid.uuid4(),
        date(2026, 11, 9),
        event_id,
        NOW,
    )
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at) "
            "VALUES ($1, 'missing', $2, 'done', 'web', $3)",
            uuid.uuid4(),
            date(2026, 11, 9),
            NOW,
        )


@needs_db
async def test_daily_metrics_score_ranges(migrated: asyncpg.Connection):
    day = date(2026, 11, 9)
    await migrated.execute(
        "INSERT INTO yawmi.daily_metrics (day, hrv_ms, rhr_bpm, sleep_minutes, steps, active_kcal, "
        "recovery_score, strain_score, sleep_score, stress_score) "
        "VALUES ($1, 48.5, 55, 430, 8123, 512.5, 100, 21.0, 0, 50)",
        day,
    )
    row = await migrated.fetchrow("SELECT data_quality, computed_at FROM yawmi.daily_metrics")
    assert row is not None
    assert row["data_quality"] == "missing"
    assert row["computed_at"] is not None
    out_of_range: list[tuple[str, int | Decimal]] = [
        ("recovery_score", 101),
        ("strain_score", Decimal(22)),
        ("sleep_score", -1),
        ("stress_score", 101),
    ]
    for column, bad in out_of_range:
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(
                f"INSERT INTO yawmi.daily_metrics (day, {column}) VALUES ($1, $2)",
                day + timedelta(days=1),
                bad,
            )


@needs_db
async def test_daily_metrics_data_quality_is_a_label(migrated: asyncpg.Connection):
    insert = "INSERT INTO yawmi.daily_metrics (day, data_quality) VALUES ($1, $2)"
    for offset, label in enumerate(("missing", "low", "ok")):
        await migrated.execute(insert, date(2026, 11, 1) + timedelta(days=offset), label)
    for bad in ("great", "OK", "", "{}"):
        with pytest.raises(pgerr.CheckViolationError):
            await migrated.execute(insert, date(2026, 11, 20), bad)
    with pytest.raises(pgerr.NotNullViolationError):
        await migrated.execute(insert, date(2026, 11, 21), None)


@needs_db
async def test_ai_insight_keeps_two_lines_at_most(migrated: asyncpg.Connection):
    insert = (
        "INSERT INTO yawmi.ai_insights (id, kind, day, provider, model, request_hash, lines) "
        "VALUES ($1, 'day_close', $2, 'anthropic', 'claude-haiku-5-5', 'abc', $3)"
    )
    await migrated.execute(insert, uuid.uuid4(), date(2026, 11, 9), json.dumps(["أ", "ب"]))
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(insert, uuid.uuid4(), date(2026, 11, 9), json.dumps(["أ", "ب", "ج"]))


@needs_db
async def test_session_and_cursor_tables_accept_rows(migrated: asyncpg.Connection):
    device_id = uuid.uuid4()
    await migrated.execute(
        "INSERT INTO yawmi.devices (id, name, kind) VALUES ($1, 'web', 'web')", device_id
    )
    await migrated.execute(
        "INSERT INTO yawmi.focus_sessions (id, device_id, day, started_at, ended_at, focus_rating) "
        "VALUES ($1, $2, $3, $4, $5, 4)",
        uuid.uuid4(),
        device_id,
        date(2026, 11, 9),
        NOW,
        NOW + timedelta(minutes=25),
    )
    with pytest.raises(pgerr.CheckViolationError):
        await migrated.execute(
            "INSERT INTO yawmi.focus_sessions (id, day, started_at, ended_at) "
            "VALUES ($1, $2, $3, $4)",
            uuid.uuid4(),
            date(2026, 11, 9),
            NOW,
            NOW - timedelta(minutes=1),
        )
    await migrated.execute(
        "INSERT INTO yawmi.breath_sessions (id, device_id, day, started_at, pattern, "
        "duration_seconds) VALUES ($1, $2, $3, $4, 'slow', 60)",
        uuid.uuid4(),
        device_id,
        date(2026, 11, 9),
        NOW,
    )
    await migrated.execute(
        "INSERT INTO yawmi.sync_cursor (device_id, stream, cursor_at) VALUES ($1, 'events', $2)",
        device_id,
        NOW,
    )
    await migrated.execute(
        "INSERT INTO yawmi.push_subscriptions (endpoint, device_id, p256dh, auth) "
        "VALUES ('https://push.example/abc', $1, 'k', 'a')",
        device_id,
    )
    await migrated.execute(
        "INSERT INTO yawmi.pairing_codes (code, kind, expires_at) VALUES ('123456', 'web', $1)",
        NOW + timedelta(minutes=10),
    )


# ---------------------------------------------------------------------------
# Database tests: the yawmi_api role
# ---------------------------------------------------------------------------


@needs_db
async def test_role_attributes(migrated: asyncpg.Connection):
    row = await migrated.fetchrow(
        "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, "
        "rolcanlogin, rolconnlimit, rolconfig FROM pg_roles WHERE rolname = 'yawmi_api'"
    )
    assert row is not None
    assert row["rolcanlogin"] is True
    assert row["rolconnlimit"] == 5
    for flag in ("rolsuper", "rolcreatedb", "rolcreaterole", "rolreplication", "rolbypassrls"):
        assert row[flag] is False, flag
    assert "search_path=yawmi" in (row["rolconfig"] or [])


async def _has(conn: asyncpg.Connection, relation: str, privilege: str) -> bool:
    return await conn.fetchval(
        f"SELECT has_table_privilege('yawmi_api', '{relation}', '{privilege}')"
    )


@needs_db
@pytest.mark.parametrize("table", YAWMI_TABLES_0004)
async def test_role_privileges_on_yawmi_tables(migrated_0004: asyncpg.Connection, table: str):
    migrated = migrated_0004  # what 0002 to 0004 grant; 0005's move is the test after this one
    rel = f"yawmi.{table}"
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await _has(migrated, rel, privilege), f"{rel} {privilege}"
    assert await _has(migrated, rel, "DELETE") is (table in DELETABLE), f"{rel} DELETE"
    for privilege in ("TRUNCATE", "REFERENCES", "TRIGGER"):
        assert not await _has(migrated, rel, privilege), f"{rel} {privilege}"


@needs_db
async def test_after_0005_yawmi_api_keeps_the_system_tables_and_yawmi_user_the_owned_ones(
    migrated: asyncpg.Connection,
):
    """Specification change (0005): a transaction that skipped the role switch reaches nothing."""
    system = {
        "devices": {"SELECT", "INSERT", "UPDATE"},
        "pairing_codes": {"SELECT", "INSERT", "UPDATE", "DELETE"},
        "users": {"SELECT", "INSERT", "UPDATE", "DELETE"},
        "owner_claims": {"SELECT", "INSERT", "UPDATE"},
        "admin_audit": {"INSERT"},  # 0022: a record once written is never changed or read back
    }
    every = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER")
    for table in sorted(set(YAWMI_TABLES) | ACCOUNT_TABLES):
        granted = {p for p in every if await _has(migrated, f"yawmi.{table}", p)}
        assert granted == system.get(table, set()), table
        if table in OWNED_TABLES or table == "sync_cursor":
            columns_only = UPDATABLE_COLUMNS_ONLY.get(table)
            wanted = ("SELECT", "INSERT") if columns_only else ("SELECT", "INSERT", "UPDATE")
            for privilege in wanted:
                assert await migrated.fetchval(
                    "SELECT has_table_privilege('yawmi_user', $1, $2)", f"yawmi.{table}", privilege
                ), (table, privilege)
            if columns_only:
                # stricter, not looser: no table-wide UPDATE, and exactly these columns
                assert not await migrated.fetchval(
                    "SELECT has_table_privilege('yawmi_user', $1, 'UPDATE')", f"yawmi.{table}"
                ), table
                updatable = {
                    r["column_name"]
                    for r in await migrated.fetch(
                        "SELECT column_name FROM information_schema.columns"
                        " WHERE table_schema = 'yawmi' AND table_name = $1"
                        " AND has_column_privilege('yawmi_user', 'yawmi.' || table_name,"
                        " column_name, 'UPDATE')",
                        table,
                    )
                }
                assert updatable == columns_only, table
            deletable = table in DELETABLE
            assert (
                await migrated.fetchval(
                    "SELECT has_table_privilege('yawmi_user', $1, 'DELETE')", f"yawmi.{table}"
                )
                is deletable
            ), table


@needs_db
async def test_role_cannot_touch_the_migration_ledger(migrated: asyncpg.Connection):
    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
        assert not await _has(migrated, "yawmi.schema_migrations", privilege)


@needs_db
@pytest.mark.parametrize("relation", RAQIB_WHOLE)
async def test_role_reads_these_raqib_relations_in_full(
    migrated_0005: asyncpg.Connection, relation: str
):
    migrated = migrated_0005  # 0002's grants, before 0006 takes them from yawmi_api
    assert await _has(migrated, f"raqib.{relation}", "SELECT"), relation


@needs_db
@pytest.mark.parametrize(("relation", "hidden"), list(RAQIB_HIDDEN_COLUMN.items()))
async def test_role_reads_every_column_except_the_hidden_one(
    migrated_0005: asyncpg.Connection, relation: str, hidden: str
):
    migrated = migrated_0005  # 0002's grants, before 0006 takes them from yawmi_api
    rel = f"raqib.{relation}"
    columns = [
        r["column_name"]
        for r in await migrated.fetch(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'raqib' AND table_name = $1",
            relation,
        )
    ]
    assert hidden in columns
    assert len(columns) > 1
    assert not await _has(migrated, rel, "SELECT"), f"{rel}: table-level SELECT must be absent"
    for column in columns:
        readable = await migrated.fetchval(
            f"SELECT has_column_privilege('yawmi_api', '{rel}', '{column}', 'SELECT')"
        )
        assert readable is (column != hidden), f"{rel}.{column}"


@needs_db
@pytest.mark.parametrize("relation", [*RAQIB_WHOLE, *RAQIB_HIDDEN_COLUMN])
async def test_role_never_writes_the_raqib_mirror(migrated: asyncpg.Connection, relation: str):
    rel = f"raqib.{relation}"
    for privilege in ("INSERT", "UPDATE", "DELETE", "TRUNCATE"):
        assert not await _has(migrated, rel, privilege), f"{rel} {privilege}"
    for privilege in ("INSERT", "UPDATE"):
        any_column = await migrated.fetchval(
            f"SELECT has_any_column_privilege('yawmi_api', '{rel}', '{privilege}')"
        )
        assert not any_column, f"{rel} column {privilege}"


@needs_db
async def test_role_cannot_read_other_raqib_tables(migrated: asyncpg.Connection):
    assert not await _has(migrated, "raqib.journal_entries", "SELECT")


@needs_db
async def test_role_schema_privileges(migrated_0005: asyncpg.Connection):
    migrated = migrated_0005  # 0002's grants, before 0006 takes the mirror schemas

    async def schema_priv(schema: str, privilege: str) -> bool:
        return await migrated.fetchval(
            f"SELECT has_schema_privilege('yawmi_api', '{schema}', '{privilege}')"
        )

    assert await schema_priv("yawmi", "USAGE")
    assert not await schema_priv("yawmi", "CREATE")
    assert await schema_priv("raqib", "USAGE")
    assert not await schema_priv("raqib", "CREATE")


@needs_db
async def test_role_behaviour_under_set_role(migrated_0004: asyncpg.Connection):
    migrated = migrated_0004  # yawmi_api's own privileges of 0002 to 0004
    await insert_habit(migrated)
    await migrated.execute("SET ROLE yawmi_api")
    try:
        await migrated.execute(
            "INSERT INTO yawmi.pairing_codes (code, kind, expires_at) VALUES ('c1', 'web', $1)",
            NOW,
        )
        await migrated.execute("DELETE FROM yawmi.pairing_codes WHERE code = 'c1'")
        await migrated.execute("UPDATE yawmi.habits SET active = false WHERE code = 'h1'")
        assert await migrated.fetchval("SELECT count(*) FROM raqib.kpis") == 0
        assert await migrated.fetchval("SELECT count(page_id) FROM raqib.notion_cards") == 0
        assert await migrated.fetchval("SELECT count(value) FROM raqib.kpi_readings") == 0
        for hidden_read in (
            "SELECT props FROM raqib.notion_cards",
            "SELECT * FROM raqib.notion_cards",
            "SELECT note FROM raqib.kpi_readings",
            "SELECT * FROM raqib.kpi_readings",
        ):
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await migrated.execute(hidden_read)
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await migrated.execute("DELETE FROM yawmi.habits WHERE code = 'h1'")
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await migrated.execute("SELECT 1 FROM raqib.journal_entries")
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await migrated.execute(
                "INSERT INTO raqib.kpis (code, name, unit, direction, frequency)"
                " VALUES ('x', 'x', 'x', 'up', 'daily')"
            )
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await migrated.execute("CREATE TABLE yawmi.probe (x int)")
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await migrated.execute("SELECT 1 FROM yawmi.schema_migrations")
    finally:
        await migrated.execute("RESET ROLE")


@needs_db
async def test_password_is_set_from_the_supplied_parameter(
    migrated: asyncpg.Connection, api_pw: str
):
    stored = await migrated.fetchval(
        "SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'"
    )
    assert stored is not None
    assert stored.startswith("SCRAM-SHA-256$")
    assert api_pw not in stored
    assert scram_matches(stored, api_pw)
    assert not scram_matches(stored, api_pw + "x")


@needs_db
async def test_trailing_newline_in_the_password_value_is_stripped(
    conn: asyncpg.Connection, api_pw: str
):
    assert DSN
    await migrate(DSN, {"yawmi_api_pw": api_pw + "\n"})  # as read_text() of a secret file
    stored = await conn.fetchval("SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'")
    assert scram_matches(stored, api_pw)
    assert not scram_matches(stored, api_pw + "\n")


@needs_db
async def test_without_a_password_parameter_the_role_has_none(conn: asyncpg.Connection):
    assert DSN
    assert await migrate(DSN) == EXPECTED_FILES
    stored = await conn.fetchval("SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'")
    assert stored is None


@needs_db
async def test_reapplying_the_role_migration_keeps_password_and_grants(
    migrated: asyncpg.Connection,
):
    assert DSN
    before = await migrated.fetchval(
        "SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'"
    )
    await migrated.execute(
        "DELETE FROM yawmi.schema_migrations WHERE filename = '0002_yawmi_role.sql'"
    )
    assert await migrate(DSN) == ["0002_yawmi_role.sql"]  # no password parameter this time
    after = await migrated.fetchval("SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'")
    assert after == before
    assert await _has(migrated, "yawmi.habits", "SELECT")
    assert not await _has(migrated, "yawmi.habits", "DELETE")


@needs_db
async def test_role_can_log_in_with_the_supplied_password(
    migrated: asyncpg.Connection, api_pw: str
):
    assert DSN
    target = urlsplit(DSN)
    if not target.hostname:
        pytest.skip("TEST_DATABASE_URL has no TCP host; cannot test a password login")
    api = await asyncpg.connect(
        user="yawmi_api",
        password=api_pw,
        host=target.hostname,
        port=target.port or 5432,
        database=target.path.lstrip("/"),
    )
    try:
        assert await api.fetchval("SELECT current_user") == "yawmi_api"
        assert await api.fetchval("SHOW search_path") == "yawmi"
        assert await api.fetchval("SELECT count(*) FROM devices") == 0  # resolved via search_path
        # 0005: the owned tables only through a tenant role, which this login may switch to
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await api.fetchval("SELECT count(*) FROM habits")
        # 0006 and 0010: the login holds nothing on the mirror, and no role can read it any more
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await api.fetchval("SELECT count(*) FROM raqib.goals")
        with pytest.raises(pgerr.InvalidParameterValueError):
            async with api.transaction():
                await api.execute("SELECT set_config('role', 'yawmi_owner', true)")
        async with api.transaction():
            await api.execute("SELECT set_config('role', 'yawmi_user', true)")
            assert await api.fetchval("SELECT current_user") == "yawmi_user"
            assert await api.fetchval("SELECT count(*) FROM habits") == 0
        assert await api.fetchval("SELECT current_user") == "yawmi_api"
    finally:
        await api.close()


# ---------------------------------------------------------------------------
# Grant coverage (C-1(b)): every statement of every store, planned as yawmi_api
# ---------------------------------------------------------------------------

STORE_MODULES = (
    "yawmi.events.store",
    "yawmi.habits.store",
    "yawmi.habits.categories",
    "yawmi.today.reader",
    "yawmi.push.store",
    "yawmi.health.store",
    "yawmi.ai.store",
    "yawmi.auth.pg_store",
    "yawmi.journal.store",
    "yawmi.prefs.store",
    "yawmi.indicators.store",
    "yawmi.goals.tasks_store",
    "yawmi.goals.child_weights_store",
    "yawmi.goals.local_store",
    "yawmi.goals.changes_store",
    "yawmi.ai.consent",
    "yawmi.ai.reader",
    "yawmi.ai.memory",
    "yawmi.focus.store",
    "yawmi.ai.quota",
    "yawmi.caps",
)
_SQL_START = re.compile(r"\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b", re.IGNORECASE)


def store_sql() -> dict[str, str]:
    """Every module-level SQL string of the stores, by `module.NAME`."""
    found: dict[str, str] = {}
    for name in STORE_MODULES:
        module = importlib.import_module(name)
        for attr, value in vars(module).items():
            if isinstance(value, str) and _SQL_START.match(value):
                found[f"{name}.{attr}"] = value
    return found


def test_every_store_module_has_named_sql_to_check():
    sql = store_sql()
    for module in STORE_MODULES:
        assert any(key.startswith(module + ".") for key in sql), module
    # the AI store's statements were inline; they are named now so the check can reach them
    for name in ("_LOCK", "_GET_CLOSURE", "_INSERT_INSIGHT", "_LIST_REVIEWS"):
        assert f"yawmi.ai.store.{name}" in sql
    assert "yawmi.auth.pg_store._EXPIRE_PAIRING_CODES" in sql
    assert "yawmi.auth.pg_store._LIST_DEVICES" in sql


@needs_db
async def test_the_api_roles_can_plan_every_store_statement(migrated: asyncpg.Connection):
    """`EXPLAIN (GENERIC_PLAN)` checks privileges (columns included) without running anything.

    Every failure is collected, so one run names every missing grant or misread column.
    Specification change (0005, 0010): the device store (the auth path) runs as yawmi_api itself,
    every other store in a tenant transaction as yawmi_user.
    """
    problems: list[str] = []
    await migrated.execute("SET search_path = yawmi")  # as the pool does
    try:
        for key, sql in sorted(store_sql().items()):
            # the device store's push delete runs in the device user's tenant role (revoke)
            system = (
                key.startswith("yawmi.auth.pg_store.") and key != "yawmi.auth.pg_store._DROP_PUSH"
            )
            role = "yawmi_api" if system else "yawmi_user"
            await migrated.execute(f"SET ROLE {role}")
            try:
                await migrated.execute(f"EXPLAIN (GENERIC_PLAN) {sql}")
            except pgerr.InsufficientPrivilegeError as exc:
                problems.append(f"{key}: insufficient_privilege: {exc}")
            except asyncpg.PostgresError as exc:
                problems.append(f"{key}: {type(exc).__name__}: {exc}")
    finally:
        await migrated.execute("RESET search_path")
        await migrated.execute("RESET ROLE")
    assert problems == []


GRANTS_SECTION = re.compile(
    r"^REVOKE ALL ON ALL TABLES IN SCHEMA yawmi_ro.*", re.MULTILINE | re.DOTALL
)
NEW_TABLES = [
    "user_settings",
    "ai_consents",
    "ai_memory",
    "journal_entries",
    "mood_logs",
    "goal_tasks",
    "goal_edits",
    "indicators",
    "focus_plans",
    "notice_sends",
]


def grants_section() -> str:
    """The re-runnable grants block of 0003 (the file's own BEGIN/COMMIT are not part of it)."""
    text = (MIGRATIONS_DIR / "0003_yawmi_web.sql").read_text(encoding="utf-8")
    section = GRANTS_SECTION.search(text)
    assert section
    return section.group(0).replace("COMMIT;", "")


GRANTS_SECTION_0004 = re.compile(r"^REVOKE ALL ON\nyawmi\.outcomes,.*", re.MULTILINE | re.DOTALL)


def grants_section_0004() -> str:
    """The re-runnable grants block of 0004 (without the file's own COMMIT)."""
    text = (MIGRATIONS_DIR / "0004_local_goals.sql").read_text(encoding="utf-8")
    section = GRANTS_SECTION_0004.search(text)
    assert section
    return section.group(0).replace("COMMIT;", "")


async def _reapply_0002(conn: asyncpg.Connection) -> None:
    """Apply 0002 a second time, alone (a later file, unrecorded on purpose, is not applied)."""
    assert DSN
    await conn.execute("DELETE FROM yawmi.schema_migrations WHERE filename = '0002_yawmi_role.sql'")
    with tempfile.TemporaryDirectory() as only:
        shutil.copyfile(MIGRATIONS_DIR / "0002_yawmi_role.sql", Path(only) / "0002_yawmi_role.sql")
        assert await migrate(DSN, migrations_dir=Path(only)) == ["0002_yawmi_role.sql"]


async def _as_api(conn: asyncpg.Connection, sql: str) -> None:
    await conn.execute("SET ROLE yawmi_api")
    try:
        await conn.execute(sql)
    finally:
        await conn.execute("RESET ROLE")


@needs_db
async def test_view_stays_read_only_after_reapplying_0002(migrated_0005: asyncpg.Connection):
    migrated = migrated_0005  # the view's grant is 0003's, until 0006
    await migrated.execute(
        "INSERT INTO raqib.notion_cards (page_id, title) VALUES ('w1', 't') ON CONFLICT DO NOTHING"
    )
    try:
        await _reapply_0002(migrated)  # 0002 -> 0003 -> 0002, without re-running 0003
        for write in (
            "UPDATE yawmi_ro.notion_card_fields SET page_id = page_id",
            "UPDATE yawmi_ro.notion_card_fields SET page_id = 'hijack'",
            "INSERT INTO yawmi_ro.notion_card_fields (page_id) VALUES ('x')",
            "DELETE FROM yawmi_ro.notion_card_fields",
        ):
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await _as_api(migrated, write)
        await _as_api(migrated, "SELECT * FROM yawmi_ro.notion_card_fields")
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await _as_api(migrated, "SELECT props FROM raqib.notion_cards")
        assert (
            await migrated.fetchval("SELECT count(*) FROM raqib.notion_cards WHERE page_id = 'w1'")
            == 1
        )
        # nothing in yawmi_ro beyond USAGE on the schema and SELECT on the view
        assert await migrated.fetchval(
            "SELECT has_schema_privilege('yawmi_api', 'yawmi_ro', 'USAGE')"
        )
        assert not await migrated.fetchval(
            "SELECT has_schema_privilege('yawmi_api', 'yawmi_ro', 'CREATE')"
        )
        assert await _has(migrated, "yawmi_ro.notion_card_fields", "SELECT")
        for privilege in ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
            assert not await _has(migrated, "yawmi_ro.notion_card_fields", privilege), privilege
        granted = await migrated.fetch(
            "SELECT privilege_type FROM information_schema.role_table_grants "
            "WHERE grantee = 'yawmi_api' AND table_schema = 'yawmi_ro'"
        )
        assert [r["privilege_type"] for r in granted] == ["SELECT"]
    finally:
        await migrated.execute("DELETE FROM raqib.notion_cards WHERE page_id = 'w1'")


@needs_db
async def test_0003_grants_are_reasserted_after_0002(migrated_0009: asyncpg.Connection):
    migrated = migrated_0009
    await _reapply_0002(migrated)
    # the state right after 0002 -> 0003 -> 0002, loader 3 not yet re-run
    assert not await _has(migrated, "yawmi.ai_memory", "DELETE")
    assert not await _has(migrated, "yawmi.indicators", "DELETE")
    assert not await _has(migrated, "yawmi.outcomes", "DELETE")  # 0004's grants reset too
    for _ in range(2):  # two runs in a row, no error, same end state
        await migrated.execute(grants_section())
        await migrated.execute(grants_section_0004())
    assert await _has(migrated, "yawmi.ai_memory", "DELETE")
    assert await _has(migrated, "yawmi.indicators", "DELETE")
    await _as_api(migrated, "DELETE FROM yawmi.ai_memory WHERE false")
    await _as_api(migrated, "DELETE FROM yawmi.indicators WHERE false")
    await _as_api(migrated, "SELECT * FROM yawmi_ro.notion_card_fields")
    for table in YAWMI_TABLES_0009:
        for privilege in ("SELECT", "INSERT", "UPDATE"):
            assert await _has(migrated, f"yawmi.{table}", privilege), (table, privilege)
        api_deletes = table in DELETABLE - DELETABLE_BY_USER_ONLY
        assert await _has(migrated, f"yawmi.{table}", "DELETE") is api_deletes, table
    assert not await _has(migrated, "yawmi_ro.notion_card_fields", "UPDATE")


@needs_db
async def test_grants_block_is_a_full_reset_of_the_ten_tables_and_yawmi_ro(
    migrated_0009: asyncpg.Connection,
):
    migrated = migrated_0009
    # wrong grants planted by hand: DELETE and TRUNCATE where the design allows neither,
    # and a write on the view
    await migrated.execute(
        "GRANT DELETE, TRUNCATE ON yawmi.goal_edits, yawmi.mood_logs TO yawmi_api"
    )
    await migrated.execute("GRANT UPDATE ON yawmi_ro.notion_card_fields TO yawmi_api")
    await migrated.execute("GRANT CREATE ON SCHEMA yawmi_ro TO yawmi_api")
    await migrated.execute("REVOKE UPDATE ON yawmi.journal_entries FROM yawmi_api")
    assert await _has(migrated, "yawmi.goal_edits", "DELETE")
    await migrated.execute(grants_section())
    for table in NEW_TABLES:
        for privilege in ("SELECT", "INSERT", "UPDATE"):
            assert await _has(migrated, f"yawmi.{table}", privilege), (table, privilege)
        assert await _has(migrated, f"yawmi.{table}", "DELETE") is (table in DELETABLE), table
        assert not await _has(migrated, f"yawmi.{table}", "TRUNCATE"), table
    assert not await _has(migrated, "yawmi_ro.notion_card_fields", "UPDATE")
    assert not await migrated.fetchval(
        "SELECT has_schema_privilege('yawmi_api', 'yawmi_ro', 'CREATE')"
    )


@needs_db
async def test_0008_custom_outcomes_constraints_and_down_script(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """0008 migrates populated 0007 outcomes, adds description/code checks, and rolls back."""
    assert DSN
    upto_0007 = _migrations_upto(tmp_path, 7)
    upto_0008 = _migrations_upto(tmp_path, 8)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0007)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))

    await conn.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, domain, position)"
        " VALUES ('O1', 'الصحة البدنية', 'الصحة', '2028-12-31', 'معيار 1', 'health', 1),"
        "        ('O12', 'التأمل', 'النفس', '2029-06-30', 'معيار 12', 'mind', 12)"
    )
    before_outcomes = await conn.fetch(
        "SELECT code, title, track, target_date, acceptance, status, domain, position"
        " FROM yawmi.outcomes WHERE code IN ('O1', 'O12') ORDER BY code"
    )

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0008) == [
        "0008_custom_outcomes.sql"
    ]
    after_outcomes = await conn.fetch(
        "SELECT code, title, track, target_date, acceptance, status, domain, position"
        " FROM yawmi.outcomes WHERE code IN ('O1', 'O12') ORDER BY code"
    )
    assert after_outcomes == before_outcomes
    assert await conn.fetchval("SELECT description FROM yawmi.outcomes WHERE code = 'O1'") is None

    custom_code = "G-a1b2c3d4"
    await conn.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, description)"
        " VALUES ($1, 'هدف مخصص', 'مخصص', '2028-12-31', '', $2)",
        custom_code,
        "وصف الهدف",
    )
    stored = await conn.fetchval(
        "SELECT description FROM yawmi.outcomes WHERE code = $1", custom_code
    )
    assert stored == "وصف الهدف"

    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, description)"
            " VALUES ('G-00000001', 'طويل', 'مخصص', '2028-12-31', '', $1)",
            "ص" * 2001,
        )
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
            " VALUES ('G99', 'رمز خاطئ', 'مخصص', '2028-12-31', '')"
        )
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
            " VALUES ('G-AABBCCDD', 'أحرف كبيرة', 'مخصص', '2028-12-31', '')"
        )
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
            " VALUES ('O13', 'خارج النطاق', 'مخصص', '2028-12-31', '')"
        )

    await conn.execute("DELETE FROM yawmi.outcomes WHERE code = $1", custom_code)
    down_sql = (MIGRATIONS_DIR / "down" / "0008_down.sql").read_text(encoding="utf-8")
    await conn.execute(down_sql)

    has_col = await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns"
        " WHERE table_schema = 'yawmi' AND table_name = 'outcomes'"
        " AND column_name = 'description')"
    )
    assert has_col is False
    has_code_chk = await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'outcomes_code_chk')"
    )
    assert has_code_chk is False
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations"
            " WHERE filename = '0008_custom_outcomes.sql'"
        )
        == 0
    )
    assert (
        await conn.fetch(
            "SELECT code, title, track, target_date, acceptance, status, domain, position"
            " FROM yawmi.outcomes WHERE code IN ('O1', 'O12') ORDER BY code"
        )
        == before_outcomes
    )
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0008) == [
        "0008_custom_outcomes.sql"
    ]


@needs_db
async def test_0009_goal_child_weights_on_populated_db_and_down_script(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """0009 creates owned goal_child_weights over populated 0008 data and rolls back cleanly."""
    assert DSN
    upto_0008 = _migrations_upto(tmp_path, 8)
    upto_0009 = _migrations_upto(tmp_path, 9)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0008)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))

    other_user = uuid.UUID("00000000-0000-7000-8000-0000000000d9")
    await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other_user)

    owner_card = uuid.uuid4()
    other_card = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.outcomes (user_id, code, title, track, target_date, acceptance)"
        " VALUES ($1, 'O1', 'الصحة', 'المسار', '2028-12-31', 'معيار'),"
        "        ($2, 'O2', 'الآخر', 'المسار', '2028-12-31', 'معيار')",
        OWNER_ID,
        other_user,
    )
    await conn.execute(
        "INSERT INTO yawmi.cards (user_id, id, title) VALUES ($1, $2, 'بطاقة المالك'),"
        "        ($3, $4, 'بطاقة الآخر')",
        OWNER_ID,
        owner_card,
        other_user,
        other_card,
    )
    await conn.execute(
        "INSERT INTO yawmi.card_outcomes (user_id, card_id, outcome)"
        " VALUES ($1, $2, 'O1'), ($3, $4, 'O2')",
        OWNER_ID,
        owner_card,
        other_user,
        other_card,
    )
    before_links = await conn.fetch(
        "SELECT user_id, card_id, outcome FROM yawmi.card_outcomes ORDER BY outcome"
    )

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0009) == [
        "0009_goal_child_weights.sql"
    ]
    assert (
        await conn.fetch(
            "SELECT user_id, card_id, outcome FROM yawmi.card_outcomes ORDER BY outcome"
        )
        == before_links
    )

    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
        assert await conn.fetchval(
            "SELECT has_table_privilege('yawmi_user', 'yawmi.goal_child_weights', $1)",
            privilege,
        ), privilege
        assert not await _has(conn, "yawmi.goal_child_weights", privilege), privilege

    await conn.execute(
        "INSERT INTO yawmi.goal_child_weights (user_id, outcome, card_id, weight)"
        " VALUES ($1, 'O1', $2, 3.5)",
        OWNER_ID,
        owner_card,
    )
    assert await conn.fetchval(
        "SELECT weight FROM yawmi.goal_child_weights WHERE outcome = 'O1' AND card_id = $1",
        owner_card,
    ) == Decimal("3.5")

    async with conn.transaction():
        await conn.execute("SET LOCAL ROLE yawmi_user")
        await conn.execute("SELECT set_config('yawmi.user_id', $1, true)", str(other_user))
        assert await conn.fetchval("SELECT count(*) FROM yawmi.goal_child_weights") == 0
    async with conn.transaction():
        await conn.execute("SET LOCAL ROLE yawmi_owner")
        await conn.execute("SELECT set_config('yawmi.user_id', $1, true)", str(OWNER_ID))
        assert await conn.fetchval("SELECT count(*) FROM yawmi.goal_child_weights") == 1

    for bad_weight in (Decimal(0), Decimal(-1), Decimal("100.5"), Decimal("NaN")):
        with pytest.raises(pgerr.CheckViolationError):
            await conn.execute(
                "INSERT INTO yawmi.goal_child_weights (user_id, outcome, card_id, weight)"
                " VALUES ($1, 'O2', $2, $3)",
                other_user,
                other_card,
                bad_weight,
            )

    with pytest.raises(pgerr.ForeignKeyViolationError):
        await conn.execute(
            "INSERT INTO yawmi.goal_child_weights (user_id, outcome, card_id, weight)"
            " VALUES ($1, 'O2', $2, 2)",
            OWNER_ID,
            owner_card,
        )
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await conn.execute(
            "INSERT INTO yawmi.goal_child_weights (user_id, outcome, card_id, weight)"
            " VALUES ($1, 'O1', $2, 2)",
            OWNER_ID,
            other_card,
        )

    down_sql = (MIGRATIONS_DIR / "down" / "0009_down.sql").read_text(encoding="utf-8")
    await conn.execute(down_sql)
    assert await conn.fetchval("SELECT to_regclass('yawmi.goal_child_weights')") is None
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations"
            " WHERE filename = '0009_goal_child_weights.sql'"
        )
        == 0
    )
    assert (
        await conn.fetch(
            "SELECT user_id, card_id, outcome FROM yawmi.card_outcomes ORDER BY outcome"
        )
        == before_links
    )
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=upto_0009) == [
        "0009_goal_child_weights.sql"
    ]


@needs_db
async def test_0012_user_calendar_guards_the_two_keys_and_rolls_back(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """0012 puts a CHECK on `time_zone` and `week_start` of `user_settings`, over a populated 0010
    database, and its down script removes only that."""
    assert DSN
    count = EXPECTED_FILES.index("0012_user_calendar.sql")
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    await conn.execute(
        "INSERT INTO yawmi.user_settings (key, value) VALUES ('digits', '\"arab\"'::jsonb)"
    )
    kept = await conn.fetch("SELECT key, value FROM yawmi.user_settings")

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0012_user_calendar.sql"
    ]
    assert await conn.fetch("SELECT key, value FROM yawmi.user_settings") == kept

    # the file can be run again outside the runner (the psql loaders its header describes)
    up_sql = (MIGRATIONS_DIR / "0012_user_calendar.sql").read_text(encoding="utf-8")
    await conn.execute(up_sql)
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM pg_constraint WHERE conname = 'user_settings_calendar_check'"
        )
        == 1
    )

    async def put(key: str, value: str) -> None:
        await conn.execute(
            "INSERT INTO yawmi.user_settings (key, value) VALUES ($1, $2::jsonb)"
            " ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
            key,
            value,
        )

    await put("time_zone", '"America/Los_Angeles"')
    await put("week_start", '"mon"')
    for key, bad in [
        ("time_zone", "5"),
        ("time_zone", '""'),
        ("time_zone", '"' + "A" * 65 + '"'),
        ("time_zone", "null"),
        ("week_start", '"fri"'),
        ("week_start", "1"),
    ]:
        with pytest.raises(pgerr.CheckViolationError):
            await put(key, bad)
    await put("mission", "5")  # the guard names its two keys only

    down_sql = (MIGRATIONS_DIR / "down" / "0012_down.sql").read_text(encoding="utf-8")
    await conn.execute(down_sql)
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0012_user_calendar.sql'"
        )
        == 0
    )
    await put("week_start", '"fri"')  # no guard any more
    await conn.execute("DELETE FROM yawmi.user_settings WHERE key = 'week_start'")
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0012_user_calendar.sql"
    ]
    # the rows are the owner's: later database tests share them, so none stays behind
    await conn.execute("DELETE FROM yawmi.user_settings")


@needs_db
async def test_0013_breath_kind_defaults_to_breath_guards_the_values_and_rolls_back(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """0013 adds `kind` to `breath_sessions` over a populated 0012 database: every existing row is a
    breath session, a meditation is limited to an hour, and the down script removes the column
    and the meditation rows."""
    assert DSN
    count = EXPECTED_FILES.index("0013_breath_kind.sql")
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    old = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.breath_sessions (id, day, started_at, pattern, duration_seconds) "
        "VALUES ($1, $2, $3, 'box', 240)",
        old,
        date(2026, 11, 9),
        NOW,
    )

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0013_breath_kind.sql"
    ]
    assert await conn.fetchval("SELECT kind FROM yawmi.breath_sessions WHERE id = $1", old) == (
        "breath"
    )

    # the file can be run again outside the runner (the psql loaders its header describes)
    await conn.execute((MIGRATIONS_DIR / "0013_breath_kind.sql").read_text(encoding="utf-8"))

    async def put(kind: str, seconds: int | None) -> uuid.UUID:
        row = uuid.uuid4()
        await conn.execute(
            "INSERT INTO yawmi.breath_sessions (id, day, started_at, pattern, duration_seconds, kind)"
            " VALUES ($1, $2, $3, 'silent', $4, $5)",
            row,
            date(2026, 11, 9),
            NOW,
            seconds,
            kind,
        )
        return row

    await put("meditation", 0)
    kept = await put("meditation", 3600)
    await put("breath", 7200)  # a breath row has no such limit here
    for kind, seconds in [("meditation", 3601), ("meditation", -1), ("meditation", None)]:
        with pytest.raises(pgerr.CheckViolationError):
            await put(kind, seconds)
    for bad in ("calm", "", "Meditation"):
        with pytest.raises(pgerr.CheckViolationError):
            await put(bad, 60)

    # another user's rows: the rollback is an owner operation and reaches every user's meditation
    # (a row left behind would read as a breath session once the column is gone)
    other = uuid.uuid4()
    await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
    theirs, their_breath = uuid.uuid4(), uuid.uuid4()
    for row, kind in ((theirs, "meditation"), (their_breath, "breath")):
        await conn.execute(
            "INSERT INTO yawmi.breath_sessions"
            " (user_id, id, day, started_at, pattern, duration_seconds, kind)"
            " VALUES ($1, $2, $3, $4, 'silent', 120, $5)",
            other,
            row,
            date(2026, 11, 9),
            NOW,
            kind,
        )

    down_sql = (MIGRATIONS_DIR / "down" / "0013_down.sql").read_text(encoding="utf-8")
    await conn.execute(down_sql)
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0013_breath_kind.sql'"
        )
        == 0
    )
    assert not await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND table_name = 'breath_sessions' AND column_name = 'kind')"
    )
    assert (
        await conn.fetchval("SELECT count(*) FROM yawmi.breath_sessions WHERE id = $1", kept) == 0
    )
    count_of = "SELECT count(*) FROM yawmi.breath_sessions WHERE id = $1"
    assert await conn.fetchval(count_of, theirs) == 0  # another user's meditation goes too
    assert await conn.fetchval(count_of, their_breath) == 1  # and their breath row stays
    assert await conn.fetchval("SELECT count(*) FROM yawmi.breath_sessions WHERE id = $1", old) == 1
    # the script is safe to run again (a retried rollback after the column is gone must not fail)
    await conn.execute(down_sql)
    assert await conn.fetchval(count_of, their_breath) == 1
    assert await conn.fetchval(count_of, old) == 1
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0013_breath_kind.sql"
    ]
    # the rows are the owner's: later database tests share them, so none stays behind
    await conn.execute("DELETE FROM yawmi.breath_sessions")
    await conn.execute("DELETE FROM yawmi.users WHERE id = $1", other)


async def test_0019_ai_usage_over_a_populated_database_and_rolls_back(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """0019 adds the AI meter table over a populated database without touching a row, can be run
    again, and its down script removes the table and its ledger line and nothing else."""
    assert DSN
    count = EXPECTED_FILES.index("0019_ai_usage.sql")
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    other = uuid.uuid4()
    await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    await conn.execute(
        "INSERT INTO yawmi.user_settings (key, value) VALUES ('digits', '\"arab\"'::jsonb)"
    )
    await conn.execute(
        "INSERT INTO yawmi.ai_memory (id, kind, text) VALUES ($1, 'note', 'ملاحظة')", uuid.uuid4()
    )
    kept_sql = (
        "SELECT 'settings', key FROM yawmi.user_settings UNION ALL"
        " SELECT 'memory', text FROM yawmi.ai_memory ORDER BY 1, 2"
    )
    kept = await conn.fetch(kept_sql)
    assert kept

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0019_ai_usage.sql"
    ]
    assert await conn.fetch(kept_sql) == kept

    insert = (
        "INSERT INTO yawmi.ai_usage (user_id, bucket, day, used, window_end) VALUES"
        " ($1, 'closure', '2026-11-20', 1, NULL),"
        " ($1, 'user', '2026-11-20', 2, '2026-11-20T21:00:00Z')"
    )
    await conn.execute(insert, OWNER_ID)
    await conn.execute(insert, other)
    # the table's own guards: a window needs its end, a free bucket must not carry one
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.ai_usage (user_id, bucket, day) VALUES ($1, 'user', '2026-11-21')",
            OWNER_ID,
        )
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.ai_usage (user_id, bucket, day, window_end)"
            " VALUES ($1, 'insight', '2026-11-21', now())",
            OWNER_ID,
        )
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.ai_usage (user_id, bucket, day) VALUES ($1, 'other', '2026-11-21')",
            OWNER_ID,
        )

    # the file can be run again outside the runner, with rows in the table
    up_sql = (MIGRATIONS_DIR / "0019_ai_usage.sql").read_text(encoding="utf-8")
    await conn.execute(up_sql)
    assert await conn.fetchval("SELECT count(*) FROM yawmi.ai_usage") == 4
    policies = await conn.fetch(
        "SELECT policyname FROM pg_policies WHERE schemaname = 'yawmi' AND tablename = 'ai_usage'"
    )
    assert [p["policyname"] for p in policies] == ["tenant_rows"]
    assert await conn.fetchval(
        "SELECT relrowsecurity FROM pg_class WHERE oid = 'yawmi.ai_usage'::regclass"
    )
    assert await conn.fetchval("SELECT obj_description('yawmi.ai_usage'::regclass)")
    user_has = "SELECT has_table_privilege('yawmi_user', 'yawmi.ai_usage', $1)"
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await conn.fetchval(user_has, privilege), privilege
    assert not await conn.fetchval(user_has, "DELETE")  # a refund is an UPDATE; no reset by delete
    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
        assert not await _has(conn, "yawmi.ai_usage", privilege), privilege  # yawmi_api: nothing

    down_sql = (MIGRATIONS_DIR / "down" / "0019_down.sql").read_text(encoding="utf-8")
    await conn.execute(down_sql)
    assert await conn.fetchval("SELECT to_regclass('yawmi.ai_usage') IS NULL")
    assert not await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0019_ai_usage.sql'"
    )
    assert await conn.fetch(kept_sql) == kept
    assert await conn.fetchval("SELECT count(*) FROM yawmi.users WHERE id = $1", other) == 1
    await conn.execute(down_sql)  # the down file can be run again too

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0019_ai_usage.sql"
    ]
    assert await conn.fetchval("SELECT to_regclass('yawmi.ai_usage') IS NOT NULL")
    # the rows are the owner's: later database tests share them, so none stays behind
    await conn.execute("DELETE FROM yawmi.user_settings")
    await conn.execute("DELETE FROM yawmi.ai_memory")


@needs_db
async def test_0015_down_restores_previous_shape(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """0015 over a populated 0013 database: the tombstone status and column, the narrow role, its
    function and its two `devices` policies appear and leave every existing row as it was; the file
    can be run again; the down script refuses while a tombstone exists, and otherwise puts the
    previous shape back (two statuses, no column, no role, no function, no policy)."""
    assert DSN
    count = EXPECTED_FILES.index("0015_account_deletion.sql")
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    person = uuid.uuid4()
    await conn.execute("INSERT INTO yawmi.users (id, email) VALUES ($1, 'p@example.test')", person)
    device = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, 'd', 'web', $2)",
        device,
        person,
    )
    kept = await conn.fetch("SELECT id, email, status FROM yawmi.users ORDER BY id")
    # (the role is cluster-wide: an earlier database of this server may have left it behind)

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0015_account_deletion.sql"
    ]
    assert await conn.fetch("SELECT id, email, status FROM yawmi.users ORDER BY id") == kept
    assert await conn.fetchval("SELECT count(*) FROM yawmi.devices WHERE id = $1", device) == 1
    assert await conn.fetchval("SELECT to_regprocedure('yawmi.delete_my_account()') IS NOT NULL")
    assert (
        await conn.fetchval("SELECT deletion_requested_at FROM yawmi.users WHERE id = $1", person)
        is None
    )

    # the file can be run again outside the runner (the psql loaders its header describes)
    await conn.execute((MIGRATIONS_DIR / "0015_account_deletion.sql").read_text(encoding="utf-8"))
    assert (
        await conn.fetchval("SELECT count(*) FROM pg_policy WHERE polname LIKE 'devices_account_%'")
        == 2
    )

    # the third status is accepted, a fourth is not
    await conn.execute("UPDATE yawmi.users SET status = 'deleting' WHERE id = $1", person)
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute("UPDATE yawmi.users SET status = 'gone' WHERE id = $1", person)

    down_sql = (MIGRATIONS_DIR / "down" / "0015_down.sql").read_text(encoding="utf-8")
    with pytest.raises(pgerr.RaiseError, match="unfinished"):
        await conn.execute(down_sql)  # a tombstone exists: nothing changes
    await conn.execute("ROLLBACK")  # the script's BEGIN was left open by the refusal
    assert await conn.fetchval("SELECT to_regprocedure('yawmi.delete_my_account()') IS NOT NULL")
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0015_account_deletion.sql'"
        )
        == 1
    )

    await conn.execute("UPDATE yawmi.users SET status = 'active' WHERE id = $1", person)
    await conn.execute(down_sql)
    assert await conn.fetchval("SELECT to_regprocedure('yawmi.delete_my_account()') IS NULL")
    assert await conn.fetchval("SELECT to_regprocedure('yawmi.account_data_tables()') IS NULL")
    assert not await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_account_delete'")
    assert (
        await conn.fetchval("SELECT count(*) FROM pg_policy WHERE polname LIKE 'devices_account_%'")
        == 0
    )
    assert not await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'yawmi'"
        " AND table_name = 'users' AND column_name = 'deletion_requested_at')"
    )
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute("UPDATE yawmi.users SET status = 'deleting' WHERE id = $1", person)
    assert await conn.fetch("SELECT id, email, status FROM yawmi.users ORDER BY id") == kept
    assert await conn.fetchval("SELECT count(*) FROM yawmi.devices WHERE id = $1", device) == 1
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0015_account_deletion.sql'"
        )
        == 0
    )
    await conn.execute(down_sql)  # a retried rollback must not fail
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0015_account_deletion.sql"
    ]
    # the rows are shared with later database tests: none stays behind
    await conn.execute("DELETE FROM yawmi.devices WHERE id = $1", device)
    await conn.execute("DELETE FROM yawmi.users WHERE id = $1", person)


@needs_db
async def test_0020_gives_the_deletion_role_the_tables_added_after_0015(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    """In filename order 0015 runs before 0019, so its grant loop never saw `ai_usage` and an account
    deletion would be refused on that table. 0020 grants it (and any owned table added since), can be
    run again, and its down script takes back that one table's grants and its ledger line."""
    assert DSN
    count = EXPECTED_FILES.index("0020_account_deletion_grants.sql")
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    role_has = "SELECT has_table_privilege('yawmi_account_delete', 'yawmi.ai_usage', 'DELETE')"
    column_has = (
        "SELECT has_column_privilege('yawmi_account_delete', 'yawmi.ai_usage', 'user_id', 'SELECT')"
    )
    assert not await conn.fetchval(role_has)  # the gap this migration closes
    assert not await conn.fetchval(column_has)

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0020_account_deletion_grants.sql"
    ]
    assert await conn.fetchval(role_has)
    assert await conn.fetchval(column_has)
    # it grants no more than the deletion needs on that table
    for privilege in ("INSERT", "UPDATE", "TRUNCATE", "REFERENCES", "TRIGGER"):
        assert not await conn.fetchval(
            "SELECT has_table_privilege('yawmi_account_delete', 'yawmi.ai_usage', $1)", privilege
        ), privilege

    up_sql = (MIGRATIONS_DIR / "0020_account_deletion_grants.sql").read_text(encoding="utf-8")
    await conn.execute(up_sql)  # run again: nothing changes
    assert await conn.fetchval(role_has)

    down_sql = (MIGRATIONS_DIR / "down" / "0020_down.sql").read_text(encoding="utf-8")
    # it refuses while a deletion is unfinished: the data step of that account still needs the grants
    person = uuid.uuid4()
    await conn.execute("INSERT INTO yawmi.users (id, status) VALUES ($1, 'deleting')", person)
    try:
        with pytest.raises(asyncpg.RaiseError, match="unfinished"):
            await conn.execute(down_sql)
        await conn.execute("ROLLBACK")  # the script's BEGIN was left open by the refusal
        assert await conn.fetchval(role_has)  # nothing was taken back
        assert await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations"
            " WHERE filename = '0020_account_deletion_grants.sql'"
        )
    finally:
        await conn.execute("DELETE FROM yawmi.users WHERE id = $1", person)
    await conn.execute(down_sql)
    assert not await conn.fetchval(role_has)
    assert not await conn.fetchval(column_has)
    assert not await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations"
        " WHERE filename = '0020_account_deletion_grants.sql'"
    )
    await conn.execute(down_sql)  # the down file can be run again too
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [
        "0020_account_deletion_grants.sql"
    ]
    assert await conn.fetchval(role_has)


# --- 0021: the read-only backup role (C-13, D-151) ------------------------------------------------

_BACKUP_RELATIONS = """
SELECT format('%I.%I', n.nspname, c.relname) AS name, n.nspname = 'yawmi' AS mine,
  CASE WHEN c.relkind = 'S' THEN has_sequence_privilege('yawmi_backup', c.oid, 'SELECT')
       ELSE has_table_privilege('yawmi_backup', c.oid, 'SELECT') END AS can_read,
  CASE WHEN c.relkind = 'S' THEN has_sequence_privilege('yawmi_backup', c.oid, 'USAGE, UPDATE')
       ELSE has_table_privilege('yawmi_backup', c.oid,
              'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
         OR has_any_column_privilege('yawmi_backup', c.oid, 'INSERT, UPDATE') END AS can_write
FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
ORDER BY 1
"""


async def _backup_role_privileges(conn: asyncpg.Connection) -> dict[str, list[str]]:
    """What yawmi_backup holds in this database, as lists of offending names (empty is right)."""
    rows = await conn.fetch(_BACKUP_RELATIONS)
    definer = await conn.fetch(
        "SELECT p.oid::regprocedure::text AS name FROM pg_proc AS p"
        " WHERE p.pronamespace = 'yawmi'::regnamespace AND p.prosecdef"
        " AND has_function_privilege('yawmi_backup', p.oid, 'EXECUTE') ORDER BY 1"
    )
    creates = await conn.fetch(
        "SELECT s FROM unnest(ARRAY['yawmi', 'public']) AS s"
        " WHERE has_schema_privilege('yawmi_backup', s, 'CREATE')"
    )
    return {
        "unreadable in yawmi": [r["name"] for r in rows if r["mine"] and not r["can_read"]],
        "writable": [r["name"] for r in rows if r["can_write"]],
        "readable outside yawmi": [r["name"] for r in rows if not r["mine"] and r["can_read"]],
        "security definer it may call": [r["name"] for r in definer],
        "schemas it may create in": [r["s"] for r in creates],
    }


@needs_db
async def test_0021_makes_a_read_only_backup_role_that_reads_all_of_yawmi(
    migrated: asyncpg.Connection,
):
    """C-13: the backup logs in as yawmi_backup, not as the admin. It reads every table and sequence
    of yawmi (pg_dump -n yawmi, row security off), writes nothing anywhere, reads nothing of the
    other product's schema, and has CREATEDB only for its scratch restore-check database."""
    conn = migrated
    role = await conn.fetchrow(
        "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,"
        " rolinherit, rolconnlimit FROM pg_roles WHERE rolname = 'yawmi_backup'"
    )
    assert role is not None
    assert dict(role) == {
        "rolcanlogin": True,
        "rolsuper": False,
        "rolcreatedb": True,  # the restore check makes and drops its own scratch database
        "rolcreaterole": False,
        "rolreplication": False,
        "rolbypassrls": True,  # pg_dump refuses a table its policy would filter
        "rolinherit": False,
        "rolconnlimit": 3,
    }
    assert not await conn.fetchval(
        "SELECT count(*) FROM pg_auth_members AS m JOIN pg_roles AS r ON r.oid = m.member"
        " WHERE r.rolname = 'yawmi_backup'"
    )  # a member of no role, so it inherits nothing
    assert await conn.fetchval(
        "SELECT has_database_privilege('yawmi_backup', current_database(), 'CONNECT')"
    )
    assert await conn.fetchval("SELECT has_schema_privilege('yawmi_backup', 'yawmi', 'USAGE')")
    found = await _backup_role_privileges(conn)
    assert found == {key: [] for key in found}, found
    # the stub of the other product's schema is in this database, so "outside" was checked
    assert await conn.fetchval("SELECT count(*) FROM pg_tables WHERE schemaname = 'raqib'")
    # the file sets no password: the operator does, from a file (RUNBOOK appendix و)
    text = (MIGRATIONS_DIR / "0021_backup_role.sql").read_text(encoding="utf-8")
    assert not re.search(r"^[^-\n]*PASSWORD", text, re.MULTILINE)


@needs_db
async def test_0021_backup_role_is_refused_every_write_and_reads_with_row_security_off(
    migrated: asyncpg.Connection,
):
    conn = migrated
    person = uuid.uuid4()
    await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", person)
    as_backup = await asyncpg.connect(DSN, user="yawmi_backup")
    try:
        # what pg_dump does: row security off, every row of a table with a tenant policy
        await as_backup.execute("SET row_security = off")
        assert await as_backup.fetchval("SELECT count(*) FROM yawmi.users WHERE id = $1", person)
        await as_backup.fetchval("SELECT count(*) FROM yawmi.events")
        writes = [
            "INSERT INTO yawmi.users (id) VALUES (gen_random_uuid())",
            "UPDATE yawmi.users SET status = 'disabled'",
            "DELETE FROM yawmi.users",
            "TRUNCATE yawmi.events",
            "INSERT INTO yawmi.schema_migrations (filename) VALUES ('9999_x.sql')",
            "CREATE TABLE yawmi.backup_probe (id int)",
            "CREATE TABLE public.backup_probe (id int)",
            "ALTER TABLE yawmi.users ADD COLUMN backup_probe int",
            "DROP TABLE yawmi.events",
            "SELECT yawmi.delete_my_account()",
            "SELECT count(*) FROM raqib.goals",
        ]
        for statement in writes:
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await as_backup.execute(statement)
    finally:
        await as_backup.close()
    assert await conn.fetchval("SELECT status FROM yawmi.users WHERE id = $1", person) == "active"


@needs_db
async def test_0021_grants_follow_a_table_added_later_and_its_down_file_takes_them_back(
    tmp_path: Path,
):
    """The grant section is replayed after every `yawmi-admin migrate`, so the backup reads a table
    a later migration adds without a migration of its own; the down file takes every privilege
    of the role in this database back and removes its ledger line, and can run twice."""
    async with fresh_database("yawmi_bk_role") as dsn:
        sha, backup = backup_file(tmp_path)
        await run_migrate(dsn, backup_sha256=sha, backup_file=backup, baseline=True)
        conn = await asyncpg.connect(dsn)
        try:
            await conn.execute("CREATE TABLE yawmi.later_table (id uuid PRIMARY KEY)")
            readable = "SELECT has_table_privilege('yawmi_backup', 'yawmi.later_table', 'SELECT')"
            assert not await conn.fetchval(readable)
            await run_migrate(dsn, backup_sha256=sha, backup_file=backup)  # nothing to apply
            assert await conn.fetchval(readable)
            await conn.execute("DROP TABLE yawmi.later_table")

            down = (MIGRATIONS_DIR / "down" / "0021_down.sql").read_text(encoding="utf-8")
            await conn.execute(down)
            # the role is cluster-wide: it may stay (with a warning) while it holds CONNECT on
            # another database of the test cluster, but then disarmed, and with nothing here
            left = await conn.fetchrow(
                "SELECT rolcanlogin, rolbypassrls, rolcreatedb, rolpassword IS NULL AS nopw"
                " FROM pg_authid WHERE rolname = 'yawmi_backup'"
            )
            if left is not None:
                assert dict(left) == {
                    "rolcanlogin": False,
                    "rolbypassrls": False,
                    "rolcreatedb": False,
                    "nopw": True,
                }
                assert not await conn.fetchval(
                    "SELECT has_schema_privilege('yawmi_backup', 'yawmi', 'USAGE')"
                    " OR has_table_privilege('yawmi_backup', 'yawmi.users', 'SELECT')"
                )
            assert not await conn.fetchval(
                "SELECT count(*) FROM yawmi.schema_migrations"
                " WHERE filename = '0021_backup_role.sql'"
            )
            await conn.execute(down)  # again: nothing left to take, no error
            await run_migrate(dsn, backup_sha256=sha, backup_file=backup)  # back up again
            assert await conn.fetchval(
                "SELECT has_table_privilege('yawmi_backup', 'yawmi.users', 'SELECT')"
            )
        finally:
            await conn.close()


# --- 0022: the durable operator audit record (C-50) -----------------------------------------------

_AUDIT_ROW = (
    "INSERT INTO yawmi.admin_audit (command, ended_at, outcome, exit_code) VALUES ($1, $2, $3, $4)"
)


@needs_db
async def test_0022_yawmi_api_may_insert_an_audit_record_and_never_change_or_remove_one(
    migrated: asyncpg.Connection, api_pw: str
):
    """C-50: the login `yawmi-admin` uses writes a record and can do nothing else with the table:
    no UPDATE, no DELETE, no TRUNCATE, and no reading it back (SELECT, RETURNING)."""
    as_api = await asyncpg.connect(DSN, user="yawmi_api", password=api_pw)
    try:
        await as_api.execute(_AUDIT_ROW, "revoke", NOW, "ok", 0)
        await as_api.execute(_AUDIT_ROW, "convert-mirror", NOW, "error", None)
        refused = (
            "UPDATE yawmi.admin_audit SET outcome = 'failed', exit_code = 1",
            "DELETE FROM yawmi.admin_audit",
            "TRUNCATE yawmi.admin_audit",
            "SELECT count(*) FROM yawmi.admin_audit",
            _AUDIT_ROW.replace("$4)", "$4) RETURNING id"),
        )
        for sql in refused:
            args = ("devices", NOW, "ok", 0) if "$1" in sql else ()
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await as_api.execute(sql, *args)
        # through the tenant role the API switches to, nothing at all
        async with as_api.transaction():
            await as_api.execute("SET LOCAL ROLE yawmi_user")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await as_api.execute(_AUDIT_ROW, "devices", NOW, "ok", 0)
    finally:
        await as_api.close()
    rows = await migrated.fetch(
        "SELECT command, ended_at, outcome, exit_code FROM yawmi.admin_audit ORDER BY command"
    )
    assert [tuple(r) for r in rows] == [
        ("convert-mirror", NOW, "error", None),
        ("revoke", NOW, "ok", 0),
    ]
    for role in ("yawmi_user", "yawmi_push_release", "yawmi_account_delete"):
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"):
            assert not await migrated.fetchval(
                "SELECT has_table_privilege($1, 'yawmi.admin_audit', $2)", role, privilege
            ), (role, privilege)
    assert await migrated.fetchval(
        "SELECT has_table_privilege('yawmi_backup', 'yawmi.admin_audit', 'SELECT')"
    )  # 0021's grants reach it: the backup keeps the record


@needs_db
@pytest.mark.parametrize(
    ("command", "outcome", "exit_code"),
    [
        ("revoke --id x", "ok", 0),  # never an argument
        ("Revoke", "ok", 0),
        ("revoke", "done", 0),
        ("revoke", "ok", 1),
        ("revoke", "failed", 0),
        ("revoke", "error", 1),
        ("revoke", "ok", None),
        ("revoke", "failed", 256),
    ],
)
async def test_0022_an_audit_record_holds_a_command_kind_and_a_coherent_outcome_only(
    migrated: asyncpg.Connection, command: str, outcome: str, exit_code: int | None
):
    with pytest.raises(asyncpg.CheckViolationError):
        await migrated.execute(_AUDIT_ROW, command, NOW, outcome, exit_code)


@needs_db
async def test_0022_down_file_removes_the_table_and_its_ledger_line(migrated: asyncpg.Connection):
    down = (MIGRATIONS_DIR / "down" / "0022_down.sql").read_text(encoding="utf-8")
    await migrated.execute(down)
    assert await migrated.fetchval("SELECT to_regclass('yawmi.admin_audit')") is None
    assert not await migrated.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0022_admin_audit.sql'"
    )
    await migrated.execute(down)  # again: nothing left, no error


@needs_db
async def test_0022_on_a_baseline_built_to_0020_admin_reports_stored_false_until_it_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The rehearsal and RUNBOOK step 15.2 build with `--baseline --to 0020`. Until 0022 runs the
    table is not there: the record is not stored and `yawmi-admin` says so, without failing. Once
    the rest is applied, the next command's record is in the table."""
    from yawmi import admin

    async with fresh_database("yawmi_audit_0020") as dsn:
        sha, backup = backup_file(tmp_path)
        await run_migrate(dsn, backup_sha256=sha, backup_file=backup, baseline=True, to="0020")
        monkeypatch.setenv("YAWMI_DATABASE_URL", dsn)
        conn = await asyncpg.connect(dsn)
        try:
            assert await conn.fetchval("SELECT to_regclass('yawmi.admin_audit')") is None
            assert not await asyncio.to_thread(admin.store_audit, "migrate", 0, NOW)
            await run_migrate(dsn, backup_sha256=sha, backup_file=backup)
            assert await asyncio.to_thread(admin.store_audit, "migrate", 0, NOW)
            assert await asyncio.to_thread(admin.store_audit, "revoke", None, NOW)
            rows = await conn.fetch(
                "SELECT command, ended_at, outcome, exit_code FROM yawmi.admin_audit"
                " ORDER BY command"
            )
            assert [tuple(r) for r in rows] == [
                ("migrate", NOW, "ok", 0),
                ("revoke", NOW, "error", None),
            ]
        finally:
            await conn.close()


# --- 0026: the hash a rotation replaced (C-27 fix) -------------------------------------------------


@needs_db
async def test_0026_devices_keep_a_nullable_previous_refresh_hash_the_api_may_write(
    migrated: asyncpg.Connection,
):
    """Reuse is a rotated token presented again: the store compares with this column (C-27 fix).
    The API's login writes it as it writes `refresh_hash`; a tenant role may change neither."""
    row = await migrated.fetchrow(
        "SELECT data_type, is_nullable, column_default FROM information_schema.columns "
        "WHERE table_schema = 'yawmi' AND table_name = 'devices' "
        "AND column_name = 'prev_refresh_hash'"
    )
    assert row is not None
    assert (row["data_type"], row["is_nullable"], row["column_default"]) == ("text", "YES", None)
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await migrated.fetchval(
            "SELECT has_column_privilege('yawmi_api', 'yawmi.devices', 'prev_refresh_hash', $1)",
            privilege,
        ), privilege
    for role in ("yawmi_user", "yawmi_push_release", "yawmi_account_delete"):
        for privilege in ("INSERT", "UPDATE"):
            assert not await migrated.fetchval(
                "SELECT has_column_privilege($1, 'yawmi.devices', 'prev_refresh_hash', $2)",
                role,
                privilege,
            ), (role, privilege)


@needs_db
async def test_0026_on_a_populated_database_leaves_every_device_as_it_was(tmp_path: Path):
    """Built to 0022 with a live device, then migrated: the device keeps its hash, its clock and its
    pairing, and has no previous hash until its next rotation. The down file drops the column and
    the ledger line, twice without error, and the up file can run again."""
    async with fresh_database("yawmi_prev_hash_0022") as dsn:
        sha, backup = backup_file(tmp_path)
        await run_migrate(dsn, backup_sha256=sha, backup_file=backup, baseline=True, to="0022")
        conn = await asyncpg.connect(dsn)
        try:
            user, device = uuid.uuid4(), uuid.uuid4()
            await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", user)
            await conn.execute(
                "INSERT INTO yawmi.devices (id, name, kind, refresh_hash, paired_at,"
                " refresh_rotated_at, user_id) VALUES ($1, 'phone', 'iphone', 'h1', $2, $2, $3)",
                device,
                NOW,
                user,
            )
            before = await conn.fetchrow("SELECT * FROM yawmi.devices WHERE id = $1", device)
            await run_migrate(dsn, backup_sha256=sha, backup_file=backup)
            after = dict(await conn.fetchrow("SELECT * FROM yawmi.devices WHERE id = $1", device))
            assert after.pop("prev_refresh_hash") is None
            assert after == dict(before)
            assert await conn.fetchval(
                "SELECT count(*) FROM yawmi.schema_migrations"
                " WHERE filename = '0026_refresh_prev_hash.sql'"
            )

            down = (MIGRATIONS_DIR / "down" / "0026_down.sql").read_text(encoding="utf-8")
            await conn.execute(down)
            await conn.execute(down)  # again: nothing left, no error
            assert not await conn.fetchval(
                "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'yawmi'"
                " AND table_name = 'devices' AND column_name = 'prev_refresh_hash'"
            )
            assert not await conn.fetchval(
                "SELECT count(*) FROM yawmi.schema_migrations"
                " WHERE filename = '0026_refresh_prev_hash.sql'"
            )
            assert dict(
                await conn.fetchrow("SELECT * FROM yawmi.devices WHERE id = $1", device)
            ) == (dict(before))
            await run_migrate(dsn, backup_sha256=sha, backup_file=backup)  # up again
            assert await conn.fetchval(
                "SELECT prev_refresh_hash IS NULL FROM yawmi.devices WHERE id = $1", device
            )
        finally:
            await conn.close()
