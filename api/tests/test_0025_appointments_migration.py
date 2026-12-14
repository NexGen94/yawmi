"""0025: the appointments table and the time and alerts of a task (V2-P10).

Database tests (skipped without `TEST_DATABASE_URL`, never in CI): the migration over a populated
0022 database, its guards, its grants, tenant isolation at the row level, and its down file.
"""

import re
import uuid
from datetime import UTC, date, datetime, time
from pathlib import Path

import asyncpg
import pytest
import test_migrations
from asyncpg import exceptions as pgerr
from test_migrations import DSN, EXPECTED_FILES, _migrations_upto, needs_db

from yawmi.db.migrate import MIGRATIONS_DIR, grant_section, migrate, strip_transaction
from yawmi.db.tenant import OWNER_ID

pytestmark = needs_db

# the fixtures of the migration suite, under the names the tests ask for
conn = test_migrations.conn
api_pw = test_migrations.api_pw

FILE = "0025_appointments.sql"
DOWN = MIGRATIONS_DIR / "down" / "0025_down.sql"
START = datetime(2026, 12, 20, 9, 0, tzinfo=UTC)
END = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)

INSERT_APPT = (
    "INSERT INTO yawmi.appointments (user_id, id, title, starts_at, ends_at, all_day,"
    " alert_minutes) VALUES ($1, $2, $3, $4, $5, $6, $7)"
)
INSERT_TASK = (
    "INSERT INTO yawmi.goal_tasks (user_id, id, title, due_day, due_time, alert_minutes,"
    " position) VALUES ($1, $2, 'مهمة', $3, $4, $5, 0)"
)


async def _apply_before_and_0025(conn: asyncpg.Connection, api_pw: str, tmp_path: Path):
    """Migrate to the file before 0025, add a task, then apply 0025: the populated path."""
    assert DSN
    count = EXPECTED_FILES.index(FILE)
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    task = uuid.uuid4()
    await conn.execute(
        "INSERT INTO yawmi.goal_tasks (id, title, due_day, position) VALUES ($1, 'قائمة', $2, 0)",
        task,
        date(2026, 12, 20),
    )
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [FILE]
    return task


async def test_0025_over_a_populated_database_keeps_tasks_and_gives_them_no_time(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    task = await _apply_before_and_0025(conn, api_pw, tmp_path)
    row = await conn.fetchrow(
        "SELECT title, due_day, due_time, alert_minutes FROM yawmi.goal_tasks WHERE id = $1", task
    )
    assert row["title"] == "قائمة"
    assert row["due_day"] == date(2026, 12, 20)
    assert row["due_time"] is None
    assert row["alert_minutes"] == []
    # the file can run again outside the runner, with rows in place
    await conn.execute((MIGRATIONS_DIR / FILE).read_text(encoding="utf-8"))
    assert await conn.fetchval("SELECT count(*) FROM yawmi.goal_tasks") == 1
    await conn.execute("DELETE FROM yawmi.goal_tasks")


async def test_0025_appointments_is_an_owned_table_with_tenant_rows(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    await _apply_before_and_0025(conn, api_pw, tmp_path)
    policies = await conn.fetch(
        "SELECT policyname FROM pg_policies WHERE schemaname = 'yawmi'"
        " AND tablename = 'appointments'"
    )
    assert [p["policyname"] for p in policies] == ["tenant_rows"]
    assert await conn.fetchval(
        "SELECT relrowsecurity FROM pg_class WHERE oid = 'yawmi.appointments'::regclass"
    )
    assert await conn.fetchval("SELECT obj_description('yawmi.appointments'::regclass)")
    assert "appointments" in await conn.fetchval("SELECT yawmi.account_data_tables()")
    types = {
        r["column_name"]: r["data_type"]
        for r in await conn.fetch(
            "SELECT column_name, data_type FROM information_schema.columns"
            " WHERE table_schema = 'yawmi' AND table_name = 'appointments'"
        )
    }
    assert types["starts_at"] == "timestamp with time zone"
    assert types["ends_at"] == "timestamp with time zone"
    assert types["deleted_at"] == "timestamp with time zone"
    assert types["alert_minutes"] == "ARRAY"
    pk = await conn.fetchval(
        "SELECT pg_get_constraintdef(oid) FROM pg_constraint"
        " WHERE conrelid = 'yawmi.appointments'::regclass AND contype = 'p'"
    )
    assert pk == "PRIMARY KEY (user_id, id)"
    await conn.execute("DELETE FROM yawmi.goal_tasks")


async def test_0025_grants_user_writes_without_delete_and_deletion_and_backup_roles(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    await _apply_before_and_0025(conn, api_pw, tmp_path)
    user_has = "SELECT has_table_privilege('yawmi_user', 'yawmi.appointments', $1)"
    for privilege in ("SELECT", "INSERT", "UPDATE"):
        assert await conn.fetchval(user_has, privilege), privilege
    assert not await conn.fetchval(user_has, "DELETE")  # deletion is soft: deleted_at
    api_has = "SELECT has_table_privilege('yawmi_api', 'yawmi.appointments', $1)"
    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
        assert not await conn.fetchval(api_has, privilege), privilege
    assert await conn.fetchval(
        "SELECT has_table_privilege('yawmi_account_delete', 'yawmi.appointments', 'DELETE')"
    )
    assert await conn.fetchval(
        "SELECT has_column_privilege('yawmi_account_delete', 'yawmi.appointments', 'user_id',"
        " 'SELECT')"
    )
    assert await conn.fetchval(
        "SELECT has_table_privilege('yawmi_backup', 'yawmi.appointments', 'SELECT')"
    )
    await conn.execute("DELETE FROM yawmi.goal_tasks")


async def test_0025_appointment_guards(conn: asyncpg.Connection, api_pw: str, tmp_path: Path):
    await _apply_before_and_0025(conn, api_pw, tmp_path)
    ok = (OWNER_ID, uuid.uuid4(), "موعد", START, END, False, [0, 15])
    await conn.execute(INSERT_APPT, *ok)
    bad = [
        ("   ", START, END, [0]),  # blank title
        ("م" * 121, START, END, [0]),  # title over 120
        ("موعد", START, START, [0]),  # ends at its start
        ("موعد", END, START, [0]),  # ends before its start
        ("موعد", START, END, [0, 5, 10]),  # three alerts
        ("موعد", START, END, [-1]),  # an alert after the start
        ("موعد", START, END, [40321]),  # beyond four weeks
        ("موعد", START, END, [None]),  # a NULL alert
        ("موعد", START, END, [5, 5]),  # the same alert twice
    ]
    for title, starts, ends, alerts in bad:
        with pytest.raises(pgerr.CheckViolationError):
            await conn.execute(
                INSERT_APPT, OWNER_ID, uuid.uuid4(), title, starts, ends, False, alerts
            )
    with pytest.raises(pgerr.NotNullViolationError):
        await conn.execute(INSERT_APPT, OWNER_ID, uuid.uuid4(), "موعد", START, END, False, None)
    await conn.execute("DELETE FROM yawmi.appointments")
    await conn.execute("DELETE FROM yawmi.goal_tasks")


async def test_0025_task_time_and_alert_guards(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    await _apply_before_and_0025(conn, api_pw, tmp_path)
    day = date(2026, 12, 21)
    await conn.execute(INSERT_TASK, OWNER_ID, uuid.uuid4(), day, time(9, 30), [0, 60])
    await conn.execute(INSERT_TASK, OWNER_ID, uuid.uuid4(), day, None, [0])  # a day alert
    bad = [
        (None, time(9, 30), []),  # a time without a day
        (None, None, [0]),  # an alert without a day
        (day, time(9), [1, 2, 3]),  # three alerts
        (day, time(9), [-5]),
        (day, time(9), [40321]),
        (day, time(9), [None]),
        (day, time(9), [30, 30]),
    ]
    for due_day, due_time, alerts in bad:
        with pytest.raises(pgerr.CheckViolationError):
            await conn.execute(INSERT_TASK, OWNER_ID, uuid.uuid4(), due_day, due_time, alerts)
    await conn.execute("DELETE FROM yawmi.goal_tasks")


async def test_0025_rows_of_one_user_are_invisible_to_another(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    await _apply_before_and_0025(conn, api_pw, tmp_path)
    other = uuid.uuid4()
    await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
    shared_id = uuid.uuid4()  # the same client id under two users: two rows
    await conn.execute(INSERT_APPT, OWNER_ID, shared_id, "للمالك", START, END, False, [])
    await conn.execute(INSERT_APPT, other, shared_id, "للآخر", START, END, False, [])
    try:
        await conn.execute("SET ROLE yawmi_user")
        await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(other))
        titles = [r["title"] for r in await conn.fetch("SELECT title FROM yawmi.appointments")]
        assert titles == ["للآخر"]
        updated = await conn.execute(
            "UPDATE yawmi.appointments SET title = 'مسروق' WHERE user_id = $1", OWNER_ID
        )
        assert updated == "UPDATE 0"
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await conn.execute(INSERT_APPT, OWNER_ID, uuid.uuid4(), "دسّ", START, END, False, [])
    finally:
        await conn.execute("RESET ROLE")
        await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    assert await conn.fetchval(
        "SELECT title FROM yawmi.appointments WHERE user_id = $1", OWNER_ID
    ) == ("للمالك")
    await conn.execute("DELETE FROM yawmi.appointments")
    await conn.execute("DELETE FROM yawmi.users WHERE id = $1", other)
    await conn.execute("DELETE FROM yawmi.goal_tasks")


async def test_0025_down_removes_the_table_and_the_task_columns_and_can_run_twice(
    conn: asyncpg.Connection, api_pw: str, tmp_path: Path
):
    task = await _apply_before_and_0025(conn, api_pw, tmp_path)
    await conn.execute(INSERT_APPT, OWNER_ID, uuid.uuid4(), "موعد", START, END, False, [0])
    await conn.execute(
        "UPDATE yawmi.goal_tasks SET due_time = '08:00', alert_minutes = '{15}' WHERE id = $1",
        task,
    )
    down = DOWN.read_text(encoding="utf-8")
    await conn.execute(down)
    assert await conn.fetchval("SELECT to_regclass('yawmi.appointments') IS NULL")
    columns = {
        r["column_name"]
        for r in await conn.fetch(
            "SELECT column_name FROM information_schema.columns"
            " WHERE table_schema = 'yawmi' AND table_name = 'goal_tasks'"
        )
    }
    assert "due_time" not in columns and "alert_minutes" not in columns
    assert await conn.fetchval("SELECT title FROM yawmi.goal_tasks WHERE id = $1", task) == "قائمة"
    assert not await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1", FILE
    )
    await conn.execute(down)  # twice: no error
    await conn.execute("DELETE FROM yawmi.goal_tasks")


def test_0025_grant_tail_holds_only_grants_and_comments():
    """`migrate` reruns an applied post-baseline file from its first `REVOKE ALL ON` line to its
    end on every run (guard e): the goal_tasks columns and checks must sit above that line."""
    sql = strip_transaction(FILE, (MIGRATIONS_DIR / FILE).read_text(encoding="utf-8"))
    tail = grant_section(sql)
    assert tail is not None
    code = re.sub(r"'(?:[^']|'')*'", "''", tail)  # the COMMENT text aside
    code = re.sub(r"--[^\n]*", "", code)
    statements = [s.strip() for s in code.split(";") if s.strip()]
    assert statements
    for statement in statements:
        assert re.match(r"(REVOKE|GRANT|COMMENT ON)\b", statement), statement
        assert not re.search(r"\b(ALTER|ADD|DROP|CHECK|CREATE)\b", statement), statement
