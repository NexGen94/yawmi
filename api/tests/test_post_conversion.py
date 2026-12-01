"""W3: migration 0010, the post-conversion one, and the order it must run in.

The sequence a deployment follows, run here on a fresh database: migrations 0001 to 0009, the
synthetic mirror and the owner's rows, `convert-mirror`, then 0010. After it nobody can read the
mirror, the role `yawmi_owner` is gone, and a reference of the mirror's kind is refused by the
database itself. 0010 refuses to run on a database that was not converted.
"""

import os
import shutil
import tempfile
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import asyncpg
import pytest
from api_harness import open_api_login
from conversion_world import (
    build_pre_conversion,
    drop_world,
    seed_imported,
    seed_mirror,
    seed_refs,
)
from db_schema import MIGRATIONS

from yawmi.convert_mirror import convert_mirror
from yawmi.db.migrate import migrate
from yawmi.db.tenant import OWNER_ID

DSN = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not DSN and not os.environ.get("CI"), reason="TEST_DATABASE_URL is not set"
)

POST = "0010_post_conversion.sql"
DOWN = MIGRATIONS / "down" / "0010_down.sql"


@pytest.fixture
async def world() -> AsyncIterator[asyncpg.Connection]:
    assert DSN
    conn = await build_pre_conversion(DSN)
    try:
        yield conn
    finally:
        await drop_world(conn)
        await conn.close()


async def convert(conn: asyncpg.Connection) -> None:
    await seed_mirror(conn)
    await seed_refs(conn)
    async with open_api_login() as pool:
        await convert_mirror(pool, OWNER_ID)


async def apply_post() -> list[str]:
    """Run the runner with every file up to and including 0010 (0001 to 0009 are recorded)."""
    assert DSN
    here = Path(tempfile.mkdtemp(prefix="yawmi-post-"))
    try:
        for path in MIGRATIONS.glob("*.sql"):
            if path.name <= POST:
                shutil.copyfile(path, here / path.name)
        return await migrate(DSN, {"yawmi_api_pw": "x" * 24}, migrations_dir=here)
    finally:
        shutil.rmtree(here, ignore_errors=True)


async def can_read(conn: asyncpg.Connection, role: str, sql: str) -> bool:
    """Whether `role` (a plain SET ROLE from the superuser) may run `sql`."""
    await conn.execute(f"SET ROLE {role}")
    try:
        await conn.fetch(sql)
        return True
    except asyncpg.InsufficientPrivilegeError:
        return False
    finally:
        await conn.execute("RESET ROLE")


async def test_the_whole_sequence_on_a_fresh_database(world: asyncpg.Connection) -> None:
    conn = world
    await convert(conn)
    assert await apply_post() == [POST]
    assert await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") is None
    for role in ("yawmi_api", "yawmi_user"):
        for table in (
            "raqib.goals",
            "raqib.notion_cards",
            "raqib.notion_milestones",
            "raqib.cycles",
            "raqib.kpis",
            "raqib.kpi_readings",
            "yawmi_ro.notion_card_fields",
        ):
            assert not await can_read(conn, role, f"SELECT * FROM {table}"), (role, table)
    assert await conn.fetchval("SELECT to_regclass('yawmi.goal_edits')") is None
    assert await conn.fetchval("SELECT to_regclass('yawmi.owner_claims')") is None
    # converted data is there, and the owner is served as any user: through yawmi_user
    async with open_api_login() as pool, pool.acquire() as c, c.transaction():
        await c.execute(
            "SELECT set_config('yawmi.user_id', $1, true), set_config('role', 'yawmi_user', true)",
            str(OWNER_ID),
        )
        assert await c.fetchval("SELECT count(*) FROM yawmi.outcomes") == 3
        assert await c.fetchval("SELECT count(*) FROM yawmi.cards") == 4


async def test_a_mirror_style_reference_is_refused_by_the_database(
    world: asyncpg.Connection,
) -> None:
    conn = world
    await convert(conn)
    await apply_post()
    with pytest.raises(asyncpg.CheckViolationError):
        await conn.execute("UPDATE yawmi.habits SET outcome = 'O1' WHERE code = 'h-card'")
    with pytest.raises(asyncpg.CheckViolationError):
        await conn.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
            " VALUES ('O2', 'x', 't', '2027-01-01', 'a')"
        )
    await conn.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-0a1b2c3d', 'x', 't', '2027-01-01', 'a')"
    )


async def test_it_refuses_while_a_mirror_coded_outcome_remains(world: asyncpg.Connection) -> None:
    conn = world
    await seed_mirror(conn)
    await seed_imported(conn)  # local outcomes O1 and O3: not converted
    with pytest.raises(Exception, match="convert-mirror"):
        await apply_post()
    assert await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") == 1


async def test_it_refuses_while_the_mirror_has_goals_and_was_never_converted(
    world: asyncpg.Connection,
) -> None:
    conn = world
    await seed_mirror(conn)
    with pytest.raises(Exception, match="convert-mirror"):
        await apply_post()
    assert await conn.fetchval("SELECT to_regclass('yawmi.goal_edits')") is not None


async def test_it_applies_to_a_database_that_never_had_a_mirror(world: asyncpg.Connection) -> None:
    assert await apply_post() == [POST]
    assert await world.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") is None


async def test_every_user_still_reaches_the_tenant_role_after_the_owner_role_goes(
    world: asyncpg.Connection,
) -> None:
    """`yawmi_api` reached `yawmi_user` through `yawmi_owner` before: 0010 gives it the role
    directly, or every request of every user would fail."""
    conn = world
    await apply_post()
    other = uuid4()
    await conn.execute("INSERT INTO yawmi.users (id, email) VALUES ($1, 'u@example.test')", other)
    async with open_api_login() as pool, pool.acquire() as c, c.transaction():
        await c.execute(
            "SELECT set_config('yawmi.user_id', $1, true), set_config('role', 'yawmi_user', true)",
            str(other),
        )
        assert await c.fetchval("SELECT count(*) FROM yawmi.habits") == 0
        # and the login does not inherit the tenant role's privileges
    async with open_api_login() as pool, pool.acquire() as c:
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await c.fetch("SELECT * FROM yawmi.habits")


async def test_the_down_file_puts_the_roles_grants_and_tables_back(
    world: asyncpg.Connection,
) -> None:
    conn = world
    await convert(conn)
    await apply_post()
    await conn.execute(DOWN.read_text(encoding="utf-8"))
    assert await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") == 1
    assert await can_read(conn, "yawmi_owner", "SELECT code FROM raqib.goals")
    assert not await can_read(conn, "yawmi_owner", "SELECT props FROM raqib.notion_cards")
    assert not await can_read(conn, "yawmi_user", "SELECT code FROM raqib.goals")
    assert await conn.fetchval("SELECT to_regclass('yawmi.goal_edits')") is not None
    assert await conn.fetchval("SELECT to_regclass('yawmi.owner_claims')") is not None
    # the owner role is reachable by the API login again, and the O codes are accepted again
    async with open_api_login() as pool, pool.acquire() as c, c.transaction():
        await c.execute("SELECT set_config('role', 'yawmi_owner', true)")
    await conn.execute("UPDATE yawmi.habits SET outcome = 'O1' WHERE code = 'h-card'")
    recorded: Any = await conn.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1", POST
    )
    assert recorded == 0
