"""W3: migration 0010, the post-conversion one, and the order it must run in.

The sequence a deployment follows, run here on a fresh database: migrations 0001 to 0009, the
synthetic mirror and the owner's rows, `convert-mirror`, then 0010. After it nobody can read the
mirror, the role `yawmi_owner` is gone, and a reference of the mirror's kind is refused by the
database itself. 0010 refuses to run on a database that was not converted, or whose mirror the
Raqib sync wrote to after the conversion. The Raqib sync is stopped before `convert-mirror`.
"""

import asyncio
import json
import os
import shutil
import tempfile
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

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
from isolation_harness import with_database

from yawmi.convert_mirror import ConversionRefused, convert_mirror
from yawmi.db.migrate import migrate
from yawmi.db.selfcheck import LEGACY_OPEN_SQL
from yawmi.db.tenant import OWNER_ID

DSN = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not DSN and not os.environ.get("CI"), reason="TEST_DATABASE_URL is not set"
)

POST = "0010_post_conversion.sql"
DOWN = MIGRATIONS / "down" / "0010_down.sql"
REVOKE_SCRIPT = MIGRATIONS.parent / "ops" / "post_conversion_revoke.sql"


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


async def test_the_file_can_be_applied_again_when_its_ledger_line_was_never_written(
    world: asyncpg.Connection,
) -> None:
    """A psql loader that commits the file and dies before it records its line retries the whole
    file: the second pass must do nothing, not stop at a table or a constraint that is gone."""
    conn = world
    await convert(conn)
    assert await apply_post() == [POST]
    for _ in range(2):
        await conn.execute((MIGRATIONS / POST).read_text(encoding="utf-8"))
    assert await conn.fetchval("SELECT to_regclass('yawmi.goal_edits')") is None
    assert await conn.fetchval("SELECT to_regclass('yawmi.owner_claims')") is None
    assert await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") is None
    async with open_api_login() as pool, pool.acquire() as c, c.transaction():
        await c.execute(
            "SELECT set_config('yawmi.user_id', $1, true), set_config('role', 'yawmi_user', true)",
            str(OWNER_ID),
        )
        assert await c.fetchval("SELECT count(*) FROM yawmi.outcomes") == 3
    # the narrowed pattern is still the one in force
    with pytest.raises(asyncpg.CheckViolationError):
        await conn.execute("UPDATE yawmi.habits SET outcome = 'O1' WHERE code = 'h-card'")


async def test_a_stored_column_choice_of_the_mirror_era_is_carried_over(
    world: asyncpg.Connection,
) -> None:
    """The milestones and cards tables used to offer the mirror's `notion_edited_at` (now
    `updated_at`) and a `pending` column. A person's stored choice would no longer validate, and
    the whole preference would fall back to the default; 0010 rewrites it for every user."""
    conn = world
    stranger = uuid4()
    await conn.execute(
        "INSERT INTO yawmi.users (id, email) VALUES ($1, 's@example.test')", stranger
    )
    legacy = {
        "outcomes": ["code", "title"],
        "milestones": ["title", "pending", "notion_edited_at", "due_date"],
        "cards": ["notion_edited_at", "title", "pending"],
    }
    modern = {"milestones": ["title", "updated_at"]}
    for user, value in ((OWNER_ID, legacy), (stranger, modern)):
        await conn.execute(
            "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'goal_columns', $2)",
            user,
            json.dumps(value),
        )
    await convert(conn)
    assert await apply_post() == [POST]
    await conn.execute((MIGRATIONS / POST).read_text(encoding="utf-8"))  # and again: no change

    async def stored(user: UUID) -> Any:
        return json.loads(
            await conn.fetchval(
                "SELECT value::text FROM yawmi.user_settings"
                " WHERE user_id = $1 AND key = 'goal_columns'",
                user,
            )
        )

    assert await stored(OWNER_ID) == {
        "outcomes": ["code", "title"],
        "milestones": ["title", "updated_at", "due_date"],
        "cards": ["updated_at", "title"],
    }
    assert await stored(stranger) == modern


async def test_a_run_after_the_post_conversion_migration_says_it_is_done(
    world: asyncpg.Connection,
) -> None:
    """The role the command switches to is gone after 0010: a re-run must answer "already
    converted", not fail on the missing role. A user who is not the owner is still refused."""
    conn = world
    await convert(conn)
    await apply_post()
    async with open_api_login() as pool:
        for dry_run in (False, True):
            report = await convert_mirror(pool, OWNER_ID, dry_run=dry_run)
            assert report.already_converted and not report.changed
        stranger = uuid4()
        await conn.execute(
            "INSERT INTO yawmi.users (id, email) VALUES ($1, 's@example.test')", stranger
        )
        with pytest.raises(ConversionRefused) as refused:
            await convert_mirror(pool, stranger)
        assert refused.value.reason == "not_owner"
        with pytest.raises(ConversionRefused) as missing:
            await convert_mirror(pool, uuid4())
        assert missing.value.reason == "not_found"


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


@pytest.mark.parametrize(
    "change",
    [
        "INSERT INTO raqib.notion_cards (page_id, title) VALUES ('late-card', 'late')",
        "INSERT INTO raqib.notion_milestones (page_id, title) VALUES ('late-ms', 'late')",
        "UPDATE raqib.notion_cards SET synced_at = now() + interval '1 minute'",
        (
            "INSERT INTO raqib.goals (code, title, track, target_date, acceptance)"
            " VALUES ('O9', 'x', 't', '2027-01-01', 'a')"
        ),
    ],
    ids=["new card", "new milestone", "resynced card", "new goal"],
)
async def test_it_refuses_when_the_sync_wrote_to_the_mirror_after_the_conversion(
    world: asyncpg.Connection, change: str
) -> None:
    """The Raqib sync keeps writing to the mirror until it is stopped. A row it wrote after
    `convert-mirror` is in no local table, and 0010 would strand it where nobody can read it."""
    conn = world
    await convert(conn)
    await conn.execute(change)
    with pytest.raises(Exception, match="synced after"):
        await apply_post()
    assert await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") == 1
    assert await conn.fetchval("SELECT to_regclass('yawmi.goal_edits')") is not None


async def test_a_non_owner_habit_with_a_mirror_code_loses_only_the_link(
    world: asyncpg.Connection,
) -> None:
    """Before W3 the API took `O1`..`O12` as a habit's outcome from any user, with no check. Such
    a code never resolved for anyone but the owner (the mirror was the owner's), so 0010 clears it
    instead of being blocked for ever by a row no tool can fix; the habit stays."""
    conn = world
    stranger = uuid4()
    await conn.execute(
        "INSERT INTO yawmi.users (id, email) VALUES ($1, 'n@example.test')", stranger
    )
    await conn.execute(
        "INSERT INTO yawmi.habits (user_id, code, title_ar, outcome, kind, target_per_period,"
        " period, start_day, created_by) VALUES ($1, 'n-habit', 'x', 'O3', 'boolean', 1, 'day',"
        " '2026-11-20', 'user')",
        stranger,
    )
    await convert(conn)
    assert await apply_post() == [POST]
    row = await conn.fetchrow(
        "SELECT outcome FROM yawmi.habits WHERE user_id = $1 AND code = 'n-habit'", stranger
    )
    assert row is not None and row["outcome"] is None
    # the owner's habits were converted by the command, not cleared
    owner_outcomes = await conn.fetch(
        "SELECT outcome FROM yawmi.habits WHERE user_id = $1 AND outcome IS NOT NULL", OWNER_ID
    )
    assert owner_outcomes and all(r["outcome"].startswith("G-") for r in owner_outcomes)


async def test_the_refusal_names_the_user_whose_rows_block_it(world: asyncpg.Connection) -> None:
    conn = world
    await seed_mirror(conn)
    await seed_refs(conn)  # the owner's habits still hold O codes: not converted
    with pytest.raises(Exception, match=str(OWNER_ID)):
        await apply_post()


async def test_a_role_that_still_owns_something_in_this_database_is_not_swallowed(
    world: asyncpg.Connection,
) -> None:
    """`DROP ROLE` fails while the role owns an object here. That must stop 0010 (the role would
    stay while the migration reports success); only a dependency held in ANOTHER database is the
    case the warning is for."""
    conn = world
    await conn.execute("CREATE TABLE public.w3_owned (x int)")
    await conn.execute("ALTER TABLE public.w3_owned OWNER TO yawmi_owner")
    try:
        with pytest.raises(Exception, match="yawmi_owner"):
            await apply_post()
        assert await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") == 1
        assert await conn.fetchval("SELECT to_regclass('yawmi.goal_edits')") is not None
    finally:
        await conn.execute("DROP TABLE IF EXISTS public.w3_owned")


async def test_a_privilege_held_in_another_database_only_keeps_the_role(
    world: asyncpg.Connection,
) -> None:
    assert DSN
    await convert(world)
    other = "yawmi_t5_walk_w3_" + uuid4().hex[:8]  # the name pattern `build_pre_conversion` sweeps
    await world.execute(f'CREATE DATABASE "{other}"')
    try:
        side = await asyncpg.connect(with_database(DSN, other))
        try:
            await side.execute("CREATE TABLE t (x int)")
            await side.execute("GRANT SELECT ON t TO yawmi_owner")
        finally:
            await side.close()
        assert await apply_post() == [POST]
        assert await world.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'") == 1
        # ... but it holds nothing here, and 0010 did its work
        assert not await can_read(world, "yawmi_owner", "SELECT code FROM raqib.goals")
        assert await world.fetchval("SELECT to_regclass('yawmi.goal_edits')") is None
        # a re-run of convert-mirror finds the role still in pg_roles but cannot switch to it any
        # more (0010 revoked the membership): it says "already converted", it does not fail
        async with open_api_login() as pool:
            for dry_run in (False, True):
                report = await convert_mirror(pool, OWNER_ID, dry_run=dry_run)
                assert report.already_converted and not report.changed
    finally:
        # no FORCE (it kills backends, which a loaded machine does not need): the side connection
        # is closed, and the server may need a moment to let go of it. A database left over here
        # is swept by `build_pre_conversion` (the name pattern above).
        for _ in range(20):
            try:
                await world.execute(f'DROP DATABASE IF EXISTS "{other}"')
                break
            except asyncpg.ObjectInUseError:
                await asyncio.sleep(0.25)


async def test_the_revoke_script_closes_what_a_loader_reopens_after_0010(
    world: asyncpg.Connection,
) -> None:
    """Loader 2 (and 3) re-apply grants on the mirror, and loader 6 needs the role 0010 dropped.
    The script is what runs instead, and it runs any number of times."""
    conn = world
    await convert(conn)
    await apply_post()
    assert not await conn.fetchval(LEGACY_OPEN_SQL)
    await conn.execute((MIGRATIONS / "0002_yawmi_role.sql").read_text(encoding="utf-8"))
    assert await can_read(conn, "yawmi_api", "SELECT code FROM raqib.goals")  # the regression
    assert await conn.fetchval(LEGACY_OPEN_SQL)  # what the start-up self-check would report
    for _ in range(2):  # idempotent
        await conn.execute(REVOKE_SCRIPT.read_text(encoding="utf-8"))
        assert not await can_read(conn, "yawmi_api", "SELECT code FROM raqib.goals")
        assert not await conn.fetchval(LEGACY_OPEN_SQL)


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
