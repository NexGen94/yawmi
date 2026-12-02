"""Migration 0006 (the legacy mirror is the owner's alone) in the database.

After it, the API login `yawmi_api` and the tenant role `yawmi_user` hold nothing on schema
`raqib` or `yawmi_ro`: not USAGE, not a table, not a column. `yawmi_owner` holds exactly what
0002 and 0003 once gave `yawmi_api` (design T3 sections 4 and 6, step T4), and the file takes the
grants back every time it runs, whatever re-ran 0002 or 0003 in between.

Postgres only: skipped without `TEST_DATABASE_URL`, a failure under CI.
"""

import os
import re
from collections.abc import AsyncIterator
from pathlib import Path

import asyncpg
import pytest
from asyncpg import exceptions as pgerr
from test_migrations import (  # type: ignore[import-not-found]
    EXPECTED_FILES,
    MIGRATIONS_DIR,
    STUB_SQL,
    _reapply_0002,
    _reset,
    grants_section,
)

from yawmi.db.migrate import migrate

DSN = os.environ.get("TEST_DATABASE_URL")
IN_CI = bool(os.environ.get("CI"))
pytestmark = pytest.mark.skipif(
    not DSN and not IN_CI, reason="TEST_DATABASE_URL is not set (database tests run in CI)"
)

MIGRATION = MIGRATIONS_DIR / "0006_owner_only_mirror.sql"
DOWN = MIGRATIONS_DIR / "down" / "0006_down.sql"
MIRROR = ("raqib", "yawmi_ro")

# 0002 and 0003: the tables yawmi_api read whole, the two it read column by column (every column
# but the hidden one), and the one view
WHOLE = {"raqib.notion_milestones", "raqib.goals", "raqib.cycles", "raqib.kpis"}
WHOLE |= {"raqib.v_journal_daily", "yawmi_ro.notion_card_fields"}
HIDDEN = {"raqib.notion_cards": "props", "raqib.kpi_readings": "note"}

_RELATION_ACL = """
SELECT n.nspname || '.' || c.relname AS relation, a.privilege_type
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) AS a
JOIN pg_roles AS r ON r.oid = a.grantee
WHERE n.nspname = ANY($1) AND c.relkind IN ('r', 'p', 'v', 'm') AND r.rolname = $2
ORDER BY 1, 2
"""
_COLUMN_ACL = """
SELECT n.nspname || '.' || c.relname AS relation, t.attname, a.privilege_type
FROM pg_attribute AS t
JOIN pg_class AS c ON c.oid = t.attrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL aclexplode(t.attacl) AS a
JOIN pg_roles AS r ON r.oid = a.grantee
WHERE n.nspname = ANY($1) AND t.attacl IS NOT NULL AND r.rolname = $2
ORDER BY 1, 2, 3
"""


@pytest.fixture
async def conn() -> AsyncIterator[asyncpg.Connection]:
    """Admin connection with the raqib stub applied and yawmi wiped (nothing migrated yet)."""
    if not DSN:
        pytest.fail("CI is set but TEST_DATABASE_URL is not: cannot run the database tests")
    c = await asyncpg.connect(DSN)
    try:
        await c.execute(STUB_SQL.read_text(encoding="utf-8"))
        await _reset(c)
        yield c
    finally:
        await c.execute("RESET ROLE")
        # a test here re-applies 0002 or stops at an earlier file: leave no half-granted schema
        # for the next suite, which rebuilds one (`ensure_latest_schema`) when none is recorded
        await _reset(c)
        await c.close()


@pytest.fixture
async def db(conn: asyncpg.Connection, tmp_path: Path) -> asyncpg.Connection:
    """`conn` with migrations 0001 to 0009: the schema this suite describes. 0010 takes the owner
    role and every mirror grant away (`test_post_conversion.py`)."""
    assert DSN
    upto = tmp_path / "upto_0009"
    upto.mkdir()
    for name in EXPECTED_FILES[:9]:
        (upto / name).write_bytes((MIGRATIONS_DIR / name).read_bytes())
    await migrate(DSN, migrations_dir=upto)
    return conn


async def relation_grants(db: asyncpg.Connection, role: str) -> list[tuple[str, str]]:
    rows = await db.fetch(_RELATION_ACL, list(MIRROR), role)
    return [(r["relation"], r["privilege_type"]) for r in rows]


async def column_grants(db: asyncpg.Connection, role: str) -> list[tuple[str, str, str]]:
    rows = await db.fetch(_COLUMN_ACL, list(MIRROR), role)
    return [(r["relation"], r["attname"], r["privilege_type"]) for r in rows]


async def schema_usage(db: asyncpg.Connection, role: str) -> dict[str, bool]:
    return {
        schema: await db.fetchval("SELECT has_schema_privilege($1, $2, 'USAGE')", role, schema)
        for schema in MIRROR
    }


async def test_the_file_is_the_sixth_and_records_itself_once(
    db: asyncpg.Connection, tmp_path: Path
) -> None:
    assert EXPECTED_FILES[5] == MIGRATION.name
    # nothing is pending up to 0009 (0010 is the one file the suite leaves unapplied)
    assert await migrate(DSN, migrations_dir=tmp_path / "upto_0009") == []  # type: ignore[arg-type]
    assert (
        await db.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1", MIGRATION.name
        )
        == 1
    )


@pytest.mark.parametrize("role", ["yawmi_api", "yawmi_user"])
async def test_after_0006_the_api_login_and_the_tenant_role_hold_nothing_on_the_mirror(
    db: asyncpg.Connection, role: str
) -> None:
    assert await relation_grants(db, role) == []
    assert await column_grants(db, role) == []
    assert await schema_usage(db, role) == {"raqib": False, "yawmi_ro": False}
    for schema in MIRROR:
        assert not await db.fetchval("SELECT has_schema_privilege($1, $2, 'CREATE')", role, schema)
    relations = await db.fetch(
        "SELECT n.nspname || '.' || c.relname AS name, c.oid FROM pg_class AS c"
        " JOIN pg_namespace AS n ON n.oid = c.relnamespace"
        " WHERE n.nspname = ANY($1) AND c.relkind IN ('r', 'p', 'v', 'm')",
        list(MIRROR),
    )
    assert len(relations) >= 7  # the stub's tables, and the view of 0003
    for relation in relations:
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES"):
            granted = await db.fetchval(
                "SELECT has_table_privilege($1, $2::oid, $3)", role, relation["oid"], privilege
            )
            assert not granted, (role, relation["name"], privilege)
        for privilege in ("SELECT", "INSERT", "UPDATE", "REFERENCES"):
            granted = await db.fetchval(
                "SELECT has_any_column_privilege($1, $2::oid, $3)",
                role,
                relation["oid"],
                privilege,
            )
            assert not granted, (role, relation["name"], privilege)


async def test_after_0006_the_owner_role_reads_exactly_what_0002_listed(
    db: asyncpg.Connection,
) -> None:
    role = "yawmi_owner"
    assert await relation_grants(db, role) == sorted((relation, "SELECT") for relation in WHOLE)
    expected_columns: list[tuple[str, str, str]] = []
    for relation, hidden in HIDDEN.items():
        schema, name = relation.split(".")
        names = await db.fetch(
            "SELECT column_name FROM information_schema.columns"
            " WHERE table_schema = $1 AND table_name = $2",
            schema,
            name,
        )
        assert hidden in {r["column_name"] for r in names}
        expected_columns += [
            (relation, r["column_name"], "SELECT") for r in names if r["column_name"] != hidden
        ]
    assert await column_grants(db, role) == sorted(expected_columns)
    assert await schema_usage(db, role) == {"raqib": True, "yawmi_ro": True}
    for schema in MIRROR:
        assert not await db.fetchval("SELECT has_schema_privilege($1, $2, 'CREATE')", role, schema)


async def test_the_owner_role_reads_the_mirror_and_the_others_are_denied(
    db: asyncpg.Connection,
) -> None:
    await db.execute("SELECT set_config('role', 'yawmi_owner', false)")
    try:
        assert await db.fetchval("SELECT count(*) FROM raqib.goals") == 0
        assert await db.fetchval("SELECT count(*) FROM yawmi_ro.notion_card_fields") == 0
        assert await db.fetchval("SELECT count(page_id) FROM raqib.notion_cards") == 0
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await db.fetch("SELECT props FROM raqib.notion_cards")
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await db.execute("DELETE FROM raqib.goals")
    finally:
        await db.execute("RESET ROLE")
    for role in ("yawmi_api", "yawmi_user"):
        await db.execute("SELECT set_config('role', $1, false)", role)
        try:
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await db.fetchval("SELECT count(*) FROM raqib.goals")
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await db.fetchval("SELECT count(*) FROM yawmi_ro.notion_card_fields")
        finally:
            await db.execute("RESET ROLE")


async def test_the_login_reaches_the_mirror_only_through_the_owner_role(
    db: asyncpg.Connection,
) -> None:
    """A real `yawmi_api` login (not a superuser's `SET ROLE`): the switch to yawmi_owner is
    what gives the mirror, and the login alone has none."""
    from api_harness import open_api_login

    async with open_api_login() as pool:
        async with pool.acquire() as login:
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await login.fetchval("SELECT count(*) FROM raqib.goals")
        async with pool.acquire() as login, login.transaction():
            await login.execute("SELECT set_config('role', 'yawmi_owner', true)")
            assert await login.fetchval("SELECT count(*) FROM raqib.goals") == 0


async def test_0006_takes_back_what_a_reapplied_0002_and_0003_give_yawmi_api(
    db: asyncpg.Connection,
) -> None:
    await _reapply_0002(db)  # 0002 grants the mirror to yawmi_api again
    await db.execute(grants_section())  # and so does 0003's grants block (the view)
    assert await relation_grants(db, "yawmi_api")  # the loaders' state before loader 6 runs
    sql = MIGRATION.read_text(encoding="utf-8")
    for _ in range(2):  # twice in a row: no error, the same end state
        await db.execute(sql)
        assert await relation_grants(db, "yawmi_api") == []
        assert await column_grants(db, "yawmi_api") == []
        assert await schema_usage(db, "yawmi_api") == {"raqib": False, "yawmi_ro": False}
    # and what the owner role holds is untouched by it
    assert len(await relation_grants(db, "yawmi_owner")) == len(WHOLE)


def _migrations_upto(tmp_path: Path, count: int) -> Path:
    """Copy the first ``count`` expected migrations into an isolated directory."""
    upto = tmp_path / f"upto_{count:04d}"
    upto.mkdir()
    for name in EXPECTED_FILES[:count]:
        (upto / name).write_bytes((MIGRATIONS_DIR / name).read_bytes())
    return upto


async def test_0006_refuses_without_0005(conn: asyncpg.Connection, tmp_path: Path) -> None:
    upto = _migrations_upto(tmp_path, 4)
    assert DSN
    await migrate(DSN, migrations_dir=upto)
    for role in ("yawmi_owner", "yawmi_user"):
        if await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = $1", role):
            await conn.execute(f"DROP OWNED BY {role}")
            await conn.execute(f"DROP ROLE {role}")
    with pytest.raises(pgerr.RaiseError, match="apply 0005 first"):
        await conn.execute(MIGRATION.read_text(encoding="utf-8"))
    await conn.execute("ROLLBACK")  # the file's own BEGIN is left open by the error


async def test_0006_down_gives_yawmi_api_the_grants_of_0002_and_0003_back(
    conn: asyncpg.Connection, tmp_path: Path
) -> None:
    assert DSN
    upto_0005 = _migrations_upto(tmp_path, 5)
    upto_0006 = _migrations_upto(tmp_path, 6)
    await migrate(DSN, migrations_dir=upto_0005)
    before = (
        await relation_grants(conn, "yawmi_api"),
        await column_grants(conn, "yawmi_api"),
        await schema_usage(conn, "yawmi_api"),
    )
    assert before[0], "the state after 0005 still has yawmi_api's mirror grants"

    assert await migrate(DSN, migrations_dir=upto_0006) == [MIGRATION.name]
    assert await relation_grants(conn, "yawmi_api") == []

    await conn.execute(DOWN.read_text(encoding="utf-8"))
    after = (
        await relation_grants(conn, "yawmi_api"),
        await column_grants(conn, "yawmi_api"),
        await schema_usage(conn, "yawmi_api"),
    )
    assert after == before
    assert not await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1", MIGRATION.name
    )
    assert await migrate(DSN, migrations_dir=upto_0006) == [MIGRATION.name]  # and it applies again


def test_the_migration_is_idempotent_sql_with_no_other_statement_than_revokes_and_its_guard() -> (
    None
):
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("--"))
    assert "GRANT " not in code  # it only takes away: the owner's grants stay 0005's
    assert re.search(r"^BEGIN;$", code, re.MULTILINE) and re.search(
        r"^COMMIT;$", code, re.MULTILINE
    )
    assert code.count("REVOKE ALL ON") == 2
    assert "FROM yawmi_api, yawmi_user;" in code
