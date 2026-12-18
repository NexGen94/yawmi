"""Migration 0023: `yawmi.item_notes`, the dated notes thread on a task or a habit (V2-P7, D-158).

Over a populated database, on its own file so the shared `test_migrations.py` only gains the two
registry lines. The table's guards are checked at the SQL level, as the tenant role the API runs
as: a note can only point at an item of the same person (composite foreign keys, which row-level
security cannot loosen), a note cannot be re-pointed or re-dated (column grants), and a deleted
note keeps no text.
"""

import uuid

import asyncpg
import pytest
from asyncpg import exceptions as pgerr
from test_migrations import (  # noqa: F401  # conn and api_pw are fixtures
    DSN,
    EXPECTED_FILES,
    MIGRATIONS_DIR,
    _migrations_upto,
    api_pw,
    conn,
    insert_habit,
    needs_db,
)

from yawmi.db.tenant import OWNER_ID

FILE = "0023_item_notes.sql"
INSERT_NOTE = "INSERT INTO yawmi.item_notes (user_id, id, item_kind, item_id, body) VALUES ($1, $2, $3, $4, $5)"


async def _as_tenant(db: asyncpg.Connection, user: uuid.UUID, sql: str, *args: object) -> str:
    """Run one statement as `yawmi_user` bound to `user`, as `TenantPool` does."""
    async with db.transaction():
        await db.execute("SET LOCAL ROLE yawmi_user")
        await db.execute("SELECT set_config('yawmi.user_id', $1, true)", str(user))
        return await db.execute(sql, *args)


async def _populate(db: asyncpg.Connection, other: uuid.UUID) -> tuple[uuid.UUID, uuid.UUID]:
    """A task and a habit for the owner and for `other`; returns the two task ids."""
    await db.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
    tasks = []
    for user in (OWNER_ID, other):
        task = uuid.uuid4()
        await db.execute(
            "INSERT INTO yawmi.goal_tasks (user_id, id, goal_ref, title) VALUES ($1, $2, NULL, 'مهمة')",
            user,
            task,
        )
        await insert_habit(db, user_id=user, code="h_note")
        tasks.append(task)
    return tasks[0], tasks[1]


@needs_db
async def test_0023_item_notes_on_a_populated_database_guards_and_rolls_back(
    conn: asyncpg.Connection,  # noqa: F811  # the fixture imported above
    api_pw: str,  # noqa: F811
    tmp_path,
):
    assert DSN
    from yawmi.db.migrate import migrate

    count = EXPECTED_FILES.index(FILE)
    before, after = _migrations_upto(tmp_path, count), _migrations_upto(tmp_path, count + 1)
    await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=before)
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    other = uuid.uuid4()
    owner_task, other_task = await _populate(conn, other)
    kept_sql = "SELECT user_id, id, title, note FROM yawmi.goal_tasks ORDER BY id"
    kept = await conn.fetch(kept_sql)

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [FILE]
    assert await conn.fetch(kept_sql) == kept

    # shape: row-level security with the one tenant policy, a comment, the thread index
    assert await conn.fetchval(
        "SELECT relrowsecurity FROM pg_class WHERE oid = 'yawmi.item_notes'::regclass"
    )
    policies = await conn.fetch(
        "SELECT policyname FROM pg_policies WHERE schemaname = 'yawmi' AND tablename = 'item_notes'"
    )
    assert [p["policyname"] for p in policies] == ["tenant_rows"]
    assert await conn.fetchval("SELECT obj_description('yawmi.item_notes'::regclass)")
    index = await conn.fetchval(
        "SELECT pg_get_indexdef(indexrelid) FROM pg_index"
        " WHERE indexrelid = 'yawmi.item_notes_thread_idx'::regclass"
    )
    assert "(user_id, item_kind, item_id, created_at)" in index
    # the two foreign keys each have an index, so deleting a task or a habit finds its notes at once
    defs = {
        r["def"]
        for r in await conn.fetch(
            "SELECT pg_get_indexdef(indexrelid) AS def FROM pg_index"
            " WHERE indrelid = 'yawmi.item_notes'::regclass"
        )
    }
    assert any(d.endswith("(user_id, task_id)") for d in defs), defs
    assert any(d.endswith("(user_id, habit_code)") for d in defs), defs

    # grants: read and add; change only the text and the two dates; never a hard delete
    table_has = "SELECT has_table_privilege($1, 'yawmi.item_notes', $2)"
    column_has = "SELECT has_column_privilege('yawmi_user', 'yawmi.item_notes', $1, 'UPDATE')"
    for privilege in ("SELECT", "INSERT"):
        assert await conn.fetchval(table_has, "yawmi_user", privilege), privilege
    assert not await conn.fetchval(table_has, "yawmi_user", "DELETE")
    for column in ("body", "edited_at", "deleted_at"):
        assert await conn.fetchval(column_has, column), column
    for column in ("user_id", "id", "item_kind", "item_id", "created_at"):
        assert not await conn.fetchval(column_has, column), column
    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
        assert not await conn.fetchval(table_has, "yawmi_api", privilege), privilege
    # the account deletion role empties it (0020's loop ran before this table existed)
    assert await conn.fetchval(table_has, "yawmi_account_delete", "DELETE")
    assert await conn.fetchval(
        "SELECT has_column_privilege('yawmi_account_delete', 'yawmi.item_notes', 'user_id',"
        " 'SELECT')"
    )
    assert "item_notes" in await conn.fetchval("SELECT yawmi.account_data_tables()")
    # the backup reads it, and writes nothing (0021)
    assert await conn.fetchval(table_has, "yawmi_backup", "SELECT")
    for privilege in ("INSERT", "UPDATE", "DELETE"):
        assert not await conn.fetchval(table_has, "yawmi_backup", privilege), privilege

    # the tenant writes notes on its own task and habit
    note = uuid.uuid4()
    assert await _as_tenant(conn, other, INSERT_NOTE, other, note, "task", str(other_task), "x")
    assert await _as_tenant(
        conn, other, INSERT_NOTE, other, uuid.uuid4(), "habit", "h_note", "عادة"
    )
    # ... never on another person's item: the composite key finds no (other, item) row
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await _as_tenant(
            conn, other, INSERT_NOTE, other, uuid.uuid4(), "task", str(owner_task), "x"
        )
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await _as_tenant(
            conn, other, INSERT_NOTE, other, uuid.uuid4(), "task", str(uuid.uuid4()), "x"
        )
    # ... and never as another person
    with pytest.raises(pgerr.InsufficientPrivilegeError, match="row-level security"):
        await _as_tenant(
            conn, other, INSERT_NOTE, OWNER_ID, uuid.uuid4(), "task", str(owner_task), "x"
        )
    # a note cannot be moved to another item or re-dated
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await _as_tenant(conn, other, "UPDATE yawmi.item_notes SET item_id = 'h_note'")
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await _as_tenant(conn, other, "UPDATE yawmi.item_notes SET created_at = now()")
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await _as_tenant(conn, other, "DELETE FROM yawmi.item_notes")
    # the owner sees none of them
    assert await _as_tenant(conn, OWNER_ID, "UPDATE yawmi.item_notes SET body = 'y'") == "UPDATE 0"

    # the table's own checks
    bad_rows = [
        ("goal", "h_note", "x"),  # an unknown kind
        ("habit", "h_note", ""),  # empty text
        ("habit", "h_note", "   "),  # blank text
        ("habit", "h_note", "a" * 2001),  # past the length cap
        ("habit", "", "x"),  # an empty item reference
    ]
    for kind, item, body in bad_rows:
        with pytest.raises(pgerr.CheckViolationError):
            await conn.execute(INSERT_NOTE, other, uuid.uuid4(), kind, item, body)
    assert await conn.execute(INSERT_NOTE, other, uuid.uuid4(), "habit", "h_note", "a" * 2000)
    # a deleted note keeps no text, and a live one keeps some
    with pytest.raises(pgerr.CheckViolationError):
        await conn.execute("UPDATE yawmi.item_notes SET deleted_at = now() WHERE id = $1", note)
    await conn.execute(
        "UPDATE yawmi.item_notes SET deleted_at = now(), body = '' WHERE id = $1", note
    )

    # an item removed takes its notes with it
    await conn.execute("DELETE FROM yawmi.habits WHERE user_id = $1 AND code = 'h_note'", other)
    assert (
        await conn.fetchval(
            "SELECT count(*) FROM yawmi.item_notes WHERE item_kind = 'habit' AND user_id = $1",
            other,
        )
        == 0
    )

    # the file runs again with rows in the table
    up_sql = (MIGRATIONS_DIR / FILE).read_text(encoding="utf-8")
    await conn.execute(up_sql)
    assert await conn.fetchval("SELECT count(*) FROM yawmi.item_notes") == 1

    down_sql = (MIGRATIONS_DIR / "down" / "0023_down.sql").read_text(encoding="utf-8")
    await conn.execute(down_sql)
    assert await conn.fetchval("SELECT to_regclass('yawmi.item_notes') IS NULL")
    assert not await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1", FILE
    )
    assert await conn.fetch(kept_sql) == kept
    await conn.execute(down_sql)  # again: nothing left, no error

    assert await migrate(DSN, {"yawmi_api_pw": api_pw}, migrations_dir=after) == [FILE]
    assert await conn.fetchval("SELECT to_regclass('yawmi.item_notes') IS NOT NULL")
    # later database tests share this database: leave none of the rows behind
    await conn.execute("DELETE FROM yawmi.goal_tasks")
    await conn.execute("DELETE FROM yawmi.habits WHERE code = 'h_note'")
