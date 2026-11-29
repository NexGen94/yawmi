"""Migration 0005 (per-user tenancy) in the database: the catalog, row-level security, the roles,
the composite foreign keys, the push endpoint release, and the migration on a populated database
with its rollback (`db/migrations/down/0005_down.sql`).

Postgres only (design T3 section 7, "Database tests"): skipped without `TEST_DATABASE_URL`, a
failure under CI. The tests connect as the superuser, which row-level security does not filter, so
every check that a row is hidden runs after `SET ROLE yawmi_user` or `yawmi_owner`, as `TenantPool`
does in the app.

The function `yawmi.release_push_endpoint` is tested here. The end-to-end push case of the design
(a browser that moved from A to B gets none of A's notifications) is step T4's, and is tested with
the push store in `test_push.py` (`test_a_browser_that_changes_account_moves_its_endpoint_...`).
"""

import json
import os
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, cast
from urllib.parse import urlsplit

import asyncpg
import pytest
from asyncpg import exceptions as pgerr
from test_migrations import STUB_SQL, _reset, store_sql  # type: ignore[import-not-found]

from yawmi.db.migrate import MIGRATIONS_DIR, migrate
from yawmi.db.seed import seed_habits
from yawmi.db.tenant import OWNER_ID, Tenant, TenantPool
from yawmi.goals.local_store import LocalGoalsSource

DSN = os.environ.get("TEST_DATABASE_URL")
IN_CI = bool(os.environ.get("CI"))
pytestmark = pytest.mark.skipif(
    not DSN and not IN_CI, reason="TEST_DATABASE_URL is not set (database tests run in CI)"
)

DOWN_SQL = MIGRATIONS_DIR / "down" / "0005_down.sql"
OTHER_ID = uuid.UUID("00000000-0000-7000-8000-0000000000b2")
NOW = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)
DAY = date(2026, 11, 20)

# design section 2: the tables with no user_id filter of their own
SYSTEM = {"schema_migrations", "users", "owner_claims", "devices", "pairing_codes", "sync_cursor"}
OWNED_0005 = {
    "events",
    "habits",
    "habit_reminders",
    "habit_logs",
    "push_subscriptions",
    "reminder_sends",
    "daily_metrics",
    "focus_sessions",
    "breath_sessions",
    "ai_insights",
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
OWNED = OWNED_0005 | {"habit_categories", "goal_child_weights"}
MIRROR_SCHEMAS = ("raqib.", "yawmi_ro.")
# the auth path (devices, pairing codes) runs as yawmi_api itself, never in a tenant role
SYSTEM_STORES = ("yawmi.auth.pg_store.",)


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
        await c.close()


@pytest.fixture
async def db(conn: asyncpg.Connection) -> asyncpg.Connection:
    """`conn` with every migration applied, 0005 included."""
    assert DSN
    await migrate(DSN)
    return conn


async def _upto(dsn: str, tmp_path: Path, last: str) -> None:
    upto = tmp_path / "migrations"
    upto.mkdir()
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        if path.name <= last:
            (upto / path.name).write_bytes(path.read_bytes())
    await migrate(dsn, migrations_dir=upto)


async def _apply_through_0005(dsn: str, tmp_path: Path, name: str) -> list[str]:
    """Run the migrations up to and including 0005 only: this suite is 0005's, and 0006 (which
    takes the mirror from yawmi_api, and which 0005_down does not undo) has its own tests."""
    upto = tmp_path / name
    upto.mkdir()
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        if path.name <= "0005_accounts_tenancy.sql":
            (upto / path.name).write_bytes(path.read_bytes())
    return await migrate(dsn, migrations_dir=upto)


@asynccontextmanager
async def _in_role(conn: asyncpg.Connection, role: str) -> AsyncIterator[None]:
    """One transaction on `conn` with `role` set (`SET LOCAL`), rolled back afterwards, so the
    statement under test is the only call inside a `pytest.raises` block."""
    transaction = conn.transaction()
    await transaction.start()
    try:
        await conn.execute("SELECT set_config('role', $1, true)", role)
        yield
    finally:
        await transaction.rollback()


async def _add_user(conn: asyncpg.Connection, user_id: uuid.UUID) -> None:
    await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", user_id)


async def _habit(conn: asyncpg.Connection, code: str, user_id: uuid.UUID = OWNER_ID) -> None:
    await conn.execute(
        "INSERT INTO yawmi.habits (user_id, code, title_ar, kind, target_per_period, period,"
        " start_day, created_by) VALUES ($1, $2, 'عادة', 'boolean', 1, 'day', $3, 'user')",
        user_id,
        code,
        DAY,
    )


# ---------------------------------------------------------------------------
# The catalog
# ---------------------------------------------------------------------------


async def test_every_table_is_system_or_owned_with_a_user_key_rls_and_the_tenant_policy(
    db: asyncpg.Connection,
) -> None:
    """The rule for every table of schema yawmi, today's and any later migration's: a table is in
    the SYSTEM allowlist, or it is owned, and then its key starts with user_id, row-level security
    is on (not forced), tenant_rows is its one policy (permissive, every command, every role, both
    clauses on the tenant), user_id is NOT NULL with the tenant as its default, every foreign key
    to an owned table or to devices leads with user_id, and yawmi_api holds nothing on it. A 33rd
    table (a partitioned one included) fails here until it is classified and protected."""
    tables = {
        r["relname"]
        for r in await db.fetch(
            "SELECT relname FROM pg_class WHERE relnamespace = 'yawmi'::regnamespace"
            " AND relkind IN ('r', 'p')"
        )
    }
    owned = tables - SYSTEM
    assert owned == OWNED
    assert len(OWNED) == 34
    for table in sorted(owned):
        row = await db.fetchrow(
            "SELECT r.relrowsecurity, r.relforcerowsecurity,"
            " (SELECT a.attname FROM pg_constraint c"
            "  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]"
            "  WHERE c.conrelid = r.oid AND c.contype = 'p') AS first_key,"
            " (SELECT a.attnotnull FROM pg_attribute a"
            "  WHERE a.attrelid = r.oid AND a.attname = 'user_id') AS not_null,"
            " (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a"
            "  ON a.attrelid = d.adrelid AND a.attnum = d.adnum"
            "  WHERE d.adrelid = r.oid AND a.attname = 'user_id') AS user_default,"
            " (SELECT count(*) FROM aclexplode(r.relacl) x"
            "  WHERE x.grantee = 'yawmi_api'::regrole) AS api_grants"
            " FROM pg_class r WHERE r.oid = $1::regclass",
            f"yawmi.{table}",
        )
        assert row["relrowsecurity"] is True, table
        assert row["relforcerowsecurity"] is False, table  # design section 6: no FORCE
        expected_key = "endpoint" if table == "push_subscriptions" else "user_id"
        assert row["first_key"] == expected_key, table
        assert row["not_null"] is True, table
        assert row["user_default"] == "yawmi.tenant_id()", table
        assert row["api_grants"] == 0, table  # a skipped role switch reaches nothing
        policies = {
            r["polname"]: r
            for r in await db.fetch(
                "SELECT polname, polcmd::text AS polcmd, polpermissive, polroles::regrole[]::text[] AS roles,"
                " pg_get_expr(polqual, polrelid) AS qual,"
                " pg_get_expr(polwithcheck, polrelid) AS checked"
                " FROM pg_policy WHERE polrelid = $1::regclass",
                f"yawmi.{table}",
            )
        }
        expected = (
            {"tenant_rows", "push_release"} if table == "push_subscriptions" else {"tenant_rows"}
        )
        assert set(policies) == expected, table
        tenant = policies["tenant_rows"]
        assert tenant["polcmd"] == "*" and tenant["polpermissive"] is True, table
        assert tenant["roles"] == ["-"], table  # PUBLIC
        assert tenant["qual"] == "(user_id = yawmi.tenant_id())", table
        assert tenant["checked"] == "(user_id = yawmi.tenant_id())", table
        if table == "push_subscriptions":  # the release function's owner, and nobody else
            assert policies["push_release"]["roles"] == ["yawmi_push_release"]
    # every foreign key from an owned table to an owned table or to devices leads with user_id
    keys = await db.fetch(
        "SELECT c.conname, r.relname AS child, p.relname AS parent, a.attname AS first"
        " FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid"
        " JOIN pg_class p ON p.oid = c.confrelid"
        " JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]"
        " WHERE c.contype = 'f' AND r.relnamespace = 'yawmi'::regnamespace"
        " AND r.relname = ANY($1::text[])",
        sorted(OWNED),
    )
    to_tenant_rows = [k for k in keys if k["parent"] in OWNED or k["parent"] == "devices"]
    assert len(to_tenant_rows) == 27
    assert [k["conname"] for k in to_tenant_rows if k["first"] != "user_id"] == []
    assert {k["parent"] for k in keys if k not in to_tenant_rows} == {"users"}
    # every secondary index of an owned table starts with user_id too (push: its endpoint key)
    indexes = await db.fetch(
        "SELECT i.indexrelid::regclass::text AS name, a.attname AS first FROM pg_index i"
        " JOIN pg_class r ON r.oid = i.indrelid"
        " JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]"
        " WHERE r.relnamespace = 'yawmi'::regnamespace AND r.relname = ANY($1::text[])",
        sorted(OWNED),
    )
    assert [r["name"] for r in indexes if r["first"] != "user_id"] == [
        "yawmi.push_subscriptions_pkey"
    ]


async def test_devices_and_sync_cursor_have_row_level_security_and_the_others_none(
    db: asyncpg.Connection,
) -> None:
    rls = {
        r["relname"]: r["relrowsecurity"]
        for r in await db.fetch(
            "SELECT relname, relrowsecurity FROM pg_class"
            " WHERE relnamespace = 'yawmi'::regnamespace AND relname = ANY($1::text[])",
            sorted(SYSTEM),
        )
    }
    assert rls == {
        "schema_migrations": False,
        "users": False,
        "owner_claims": False,
        "pairing_codes": False,
        "devices": True,
        "sync_cursor": True,
    }


async def test_the_owner_row_is_reserved_and_alone_and_the_roles_bypass_nothing(
    db: asyncpg.Connection,
) -> None:
    rows = await db.fetch("SELECT id, auth_sub, is_owner, status FROM yawmi.users")
    assert [tuple(r) for r in rows] == [(OWNER_ID, None, True, "active")]
    with pytest.raises(pgerr.UniqueViolationError):  # one owner at most
        await db.execute("INSERT INTO yawmi.users (id, is_owner) VALUES ($1, TRUE)", OTHER_ID)
    for role in ("yawmi_user", "yawmi_owner"):
        flags = await db.fetchrow(
            "SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles"
            " WHERE rolname = $1",
            role,
        )
        assert tuple(flags) == (False, False, False, False), role
    member = await db.fetchrow(
        "SELECT m.inherit_option, m.set_option FROM pg_auth_members m"
        " WHERE m.roleid = 'yawmi_owner'::regrole AND m.member = 'yawmi_api'::regrole"
    )
    assert tuple(member) == (False, True)  # yawmi_api may switch to it, inherits nothing


# ---------------------------------------------------------------------------
# Row-level security
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("role", ["yawmi_user", "yawmi_owner"])
async def test_without_a_tenant_reads_return_nothing_and_an_insert_is_refused(
    db: asyncpg.Connection, role: str
) -> None:
    await _habit(db, "h1")
    async with db.transaction():
        await db.execute(f"SET LOCAL ROLE {role}")
        assert await db.fetchval("SELECT count(*) FROM yawmi.habits") == 0
        assert await db.fetchval("SELECT count(*) FROM yawmi.devices") == 0
    insert = "INSERT INTO yawmi.ai_memory (id, kind, text) VALUES ($1, 'note', 'x')"
    # in a tenant role the policy's check refuses the row (user_id NULL is not the tenant)...
    async with _in_role(db, role):
        with pytest.raises(pgerr.InsufficientPrivilegeError, match="row-level security"):
            await db.execute(insert, uuid.uuid4())
    # ... and where no policy applies (the table owner, a superuser) NOT NULL does
    with pytest.raises(pgerr.NotNullViolationError):
        await db.execute(insert, uuid.uuid4())


async def test_a_tenant_sees_and_writes_only_its_own_rows(db: asyncpg.Connection) -> None:
    await _add_user(db, OTHER_ID)
    await _habit(db, "mine")
    await _habit(db, "theirs", OTHER_ID)
    pool = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
    try:
        owner = TenantPool(pool, Tenant(OWNER_ID))
        other = TenantPool(pool, Tenant(OTHER_ID))
        assert [r["code"] for r in await owner.fetch("SELECT code FROM yawmi.habits")] == ["mine"]
        assert [r["code"] for r in await other.fetch("SELECT code FROM yawmi.habits")] == ["theirs"]
        # an update aimed at the other user's row touches nothing
        assert await other.execute("UPDATE yawmi.habits SET active = FALSE") == "UPDATE 1"
        assert await db.fetchval("SELECT active FROM yawmi.habits WHERE code = 'mine'") is True
        # a row written for another user is refused by the policy's check
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await other.execute(
                "INSERT INTO yawmi.ai_memory (user_id, id, kind, text) VALUES ($1, $2, 'note', 'x')",
                OWNER_ID,
                uuid.uuid4(),
            )
        # the default is the tenant: the same code for two users is two rows
        await other.execute(
            "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period,"
            " start_day, created_by) VALUES ('mine', 'عادة', 'boolean', 1, 'day', $1, 'user')",
            DAY,
        )
        assert await db.fetchval("SELECT count(*) FROM yawmi.habits WHERE code = 'mine'") == 2
    finally:
        await pool.close()


async def test_the_tenant_pool_switches_the_role_even_on_a_superusers_connection(
    db: asyncpg.Connection,
) -> None:
    pool = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
    try:
        assert await pool.fetchval("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")
        assert await TenantPool(pool, Tenant(OWNER_ID)).fetchval("SELECT current_user") == (
            "yawmi_owner"
        )
        assert await TenantPool(pool, Tenant(OTHER_ID)).fetchval("SELECT current_user") == (
            "yawmi_user"
        )
    finally:
        await pool.close()


async def test_yawmi_user_is_denied_the_mirror_and_yawmi_owner_reads_it(
    db: asyncpg.Connection,
) -> None:
    for denied in ("SELECT 1 FROM raqib.goals", "SELECT 1 FROM yawmi_ro.notion_card_fields"):
        async with _in_role(db, "yawmi_user"):
            with pytest.raises(pgerr.InsufficientPrivilegeError):
                await db.execute(denied)
    async with db.transaction():
        await db.execute("SET LOCAL ROLE yawmi_owner")
        await db.execute("SELECT 1 FROM raqib.goals")
        await db.execute("SELECT page_id FROM raqib.notion_cards")
        await db.execute("SELECT 1 FROM yawmi_ro.notion_card_fields")
        with pytest.raises(pgerr.InsufficientPrivilegeError):  # 0002's column-level rule holds
            await db.execute("SELECT props FROM raqib.notion_cards")


async def test_neither_tenant_role_reaches_the_system_tables(db: asyncpg.Connection) -> None:
    for role in ("yawmi_user", "yawmi_owner"):
        for denied in (
            "SELECT 1 FROM yawmi.users",
            "SELECT 1 FROM yawmi.owner_claims",
            "SELECT 1 FROM yawmi.pairing_codes",
            "SELECT 1 FROM yawmi.schema_migrations",
            "UPDATE yawmi.devices SET name = name",
            "DELETE FROM yawmi.habits",
        ):
            async with _in_role(db, role):
                with pytest.raises(pgerr.InsufficientPrivilegeError):
                    await db.execute(denied)


async def test_the_tenant_roles_can_plan_every_store_statement(db: asyncpg.Connection) -> None:
    """Grant coverage for the roles the app now runs as: every statement of every store plans as
    yawmi_owner, and every one but the mirror's plans as yawmi_user."""
    problems: list[str] = []
    for role in ("yawmi_owner", "yawmi_user"):
        for key, sql in sorted(store_sql().items()):
            if key.startswith(SYSTEM_STORES):
                continue
            if role == "yawmi_user" and any(schema in sql for schema in MIRROR_SCHEMAS):
                continue
            try:
                async with db.transaction():
                    await db.execute(f"SET LOCAL ROLE {role}")
                    await db.execute("SET LOCAL search_path = yawmi")
                    await db.execute(f"EXPLAIN (GENERIC_PLAN) {sql}")
            except asyncpg.PostgresError as exc:
                problems.append(f"{role} {key}: {type(exc).__name__}: {exc}")
    assert problems == []


# ---------------------------------------------------------------------------
# Composite foreign keys, outcome codes, the seed
# ---------------------------------------------------------------------------


async def test_a_child_row_cannot_point_at_another_users_parent(db: asyncpg.Connection) -> None:
    await _add_user(db, OTHER_ID)
    await _habit(db, "h1")  # the owner's
    with pytest.raises(pgerr.ForeignKeyViolationError):
        await db.execute(
            "INSERT INTO yawmi.habit_logs (user_id, id, habit_code, day, status, source,"
            " logged_at) VALUES ($1, $2, 'h1', $3, 'done', 'web', $4)",
            OTHER_ID,
            uuid.uuid4(),
            DAY,
            NOW,
        )
    device = uuid.uuid4()
    await db.execute(
        "INSERT INTO yawmi.devices (user_id, id, name, kind) VALUES ($1, $2, 'w', 'web')",
        OWNER_ID,
        device,
    )
    with pytest.raises(pgerr.ForeignKeyViolationError):  # the device is the owner's
        await db.execute(
            "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
            " VALUES ($1, 'https://push.example/x', $2, 'k', 'a')",
            OTHER_ID,
            device,
        )


async def test_an_app_outcome_code_is_accepted_next_to_the_twelve(db: asyncpg.Connection) -> None:
    await db.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    for code, outcome in (("a", "O12"), ("b", "G-0a1b2c3d")):
        await db.execute(
            "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period,"
            " start_day, created_by, outcome) VALUES ($1, 'ع', 'boolean', 1, 'day', $2, 'user', $3)",
            code,
            DAY,
            outcome,
        )
    for bad in ("O13", "G-0A1B2C3D", "G-123"):
        with pytest.raises(pgerr.CheckViolationError):
            await db.execute(
                "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period,"
                " start_day, created_by, outcome) VALUES ('x', 'ع', 'boolean', 1, 'day', $1,"
                " 'user', $2)",
                DAY,
                bad,
            )


async def test_the_seed_runs_without_a_tenant_and_its_habits_are_the_owners(
    db: asyncpg.Connection,
) -> None:
    first = await seed_habits(db)  # as the loader runs it: no tenant set
    assert first == await seed_habits(db)  # and again: an upsert on (user_id, code)
    owners = await db.fetch("SELECT DISTINCT user_id FROM yawmi.habits")
    assert [r["user_id"] for r in owners] == [OWNER_ID]


async def test_devices_and_pairing_codes_name_their_user_and_no_default_picks_the_owner(
    db: asyncpg.Connection,
) -> None:
    """Without a tenant (the auth path) a device or a pairing code with no user_id fails: the
    default is the tenant, never the owner, so a path that forgets the user cannot hand a new
    device to the owner. The device store names the user itself (the owner, until T3)."""
    with pytest.raises(pgerr.NotNullViolationError):
        await db.execute(
            "INSERT INTO yawmi.devices (id, name, kind) VALUES ($1, 'w', 'web')", uuid.uuid4()
        )
    with pytest.raises(pgerr.NotNullViolationError):
        await db.execute(
            "INSERT INTO yawmi.pairing_codes (code, kind, expires_at) VALUES ('c', 'web', $1)", NOW
        )
    for table in ("devices", "pairing_codes"):
        default = await db.fetchval(
            "SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a"
            " ON a.attrelid = d.adrelid AND a.attnum = d.adnum"
            " WHERE d.adrelid = $1::regclass AND a.attname = 'user_id'",
            f"yawmi.{table}",
        )
        assert default == "yawmi.tenant_id()", table
    from yawmi.auth.pg_store import AsyncpgDeviceStore

    pool = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
    try:
        store = AsyncpgDeviceStore(pool)
        device = await store.create_device("w", "web", "h" * 64, OWNER_ID)
        assert await store.add_pairing_code("12345678", "web", NOW)
    finally:
        await pool.close()
    assert await db.fetchval("SELECT user_id FROM yawmi.devices WHERE id = $1", device) == OWNER_ID
    assert await db.fetchval("SELECT user_id FROM yawmi.pairing_codes") == OWNER_ID


# ---------------------------------------------------------------------------
# The push endpoint release (the end-to-end case is T4's)
# ---------------------------------------------------------------------------


async def test_release_push_endpoint_frees_another_users_endpoint_only(
    db: asyncpg.Connection,
) -> None:
    await _add_user(db, OTHER_ID)
    for user, endpoint in (
        (OWNER_ID, "https://push.example/a"),
        (OTHER_ID, "https://push.example/b"),
    ):
        await db.execute(
            "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, p256dh, auth)"
            " VALUES ($1, $2, 'k', 'a')",
            user,
            endpoint,
        )
    pool = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
    try:
        other = TenantPool(pool, Tenant(OTHER_ID))
        await other.execute("SELECT yawmi.release_push_endpoint($1)", "https://push.example/b")
        await other.execute("SELECT yawmi.release_push_endpoint($1)", "https://push.example/a")
        # B's own endpoint stays, A's (taken over by B's browser) is gone
        endpoints = [
            r["endpoint"] for r in await db.fetch("SELECT endpoint FROM yawmi.push_subscriptions")
        ]
        assert endpoints == ["https://push.example/b"]
        # without a tenant the function deletes nothing
        async with db.transaction():
            await db.execute("SET LOCAL ROLE yawmi_user")
            await db.execute("SELECT yawmi.release_push_endpoint('https://push.example/b')")
        assert await db.fetchval("SELECT count(*) FROM yawmi.push_subscriptions") == 1
    finally:
        await pool.close()
    assert not await db.fetchval(
        "SELECT has_function_privilege('public', 'yawmi.release_push_endpoint(text)', 'EXECUTE')"
    )


# ---------------------------------------------------------------------------
# The local KPI readings split (design section 4)
# ---------------------------------------------------------------------------


async def test_local_goals_read_the_mirrors_readings_for_the_owner_only(
    db: asyncpg.Connection,
) -> None:
    await _add_user(db, OTHER_ID)
    await db.execute(
        "INSERT INTO raqib.kpis (code, name, unit, direction, frequency)"
        " VALUES ('t2_mirror', 'm', 'u', 'up', 'weekly') ON CONFLICT DO NOTHING"
    )
    await db.execute(
        "INSERT INTO raqib.kpi_readings (kpi_code, reading_date, value, source)"
        " VALUES ('t2_mirror', $1, 7, 'manual') ON CONFLICT DO NOTHING",
        DAY,
    )
    for user, code in ((OWNER_ID, "t2_owner"), (OTHER_ID, "t2_other")):
        await db.execute(
            "INSERT INTO yawmi.kpis (user_id, code, name, unit, direction, frequency)"
            " VALUES ($1, $2, 'k', 'u', 'up', 'weekly')",
            user,
            code,
        )
        await db.execute(
            "INSERT INTO yawmi.kpi_readings (user_id, id, kpi_code, reading_date, value)"
            " VALUES ($1, $2, $3, $4, 3)",
            user,
            uuid.uuid4(),
            code,
            DAY,
        )
    pool = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
    try:
        owner = cast(asyncpg.Pool, TenantPool(pool, Tenant(OWNER_ID)))
        other = cast(asyncpg.Pool, TenantPool(pool, Tenant(OTHER_ID)))
        assert set(await LocalGoalsSource(owner, mirror_readings=True).latest_readings()) == {
            "t2_owner",
            "t2_mirror",
        }
        # the default is the safe one: the user's own rows, the owner's included
        assert set(await LocalGoalsSource(owner).latest_readings()) == {"t2_owner"}
        assert set(await LocalGoalsSource(owner, mirror_readings=False).latest_readings()) == {
            "t2_owner"
        }
        local = LocalGoalsSource(other, mirror_readings=False)
        assert set(await local.latest_readings()) == {"t2_other"}
        assert [r.value for r in await local.readings("t2_mirror", DAY, DAY)] == []
        assert await local.latest_reading("t2_other", DAY) == Decimal(3)
        assert await local.latest_reading("t2_mirror", DAY) is None
        # the union, for anyone but the owner, fails closed: yawmi_user has no grant on raqib
        union = LocalGoalsSource(other, mirror_readings=True)
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await union.latest_readings()
    finally:
        await pool.close()
        await db.execute("DELETE FROM raqib.kpi_readings WHERE kpi_code = 't2_mirror'")
        await db.execute("DELETE FROM raqib.kpis WHERE code = 't2_mirror'")


# ---------------------------------------------------------------------------
# The migration on a populated database, and its rollback
# ---------------------------------------------------------------------------


async def _fill_all_tables(conn: asyncpg.Connection) -> None:
    """One row in each of the 32 owned tables (and in devices, pairing_codes, sync_cursor), under
    the schema of 0004: no user_id anywhere yet."""
    device, event, reminder = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    card, milestone, run = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    statements: list[tuple[str, tuple[Any, ...]]] = [
        ("INSERT INTO yawmi.devices (id, name, kind) VALUES ($1, 'w', 'web')", (device,)),
        (
            "INSERT INTO yawmi.pairing_codes (code, kind, expires_at) VALUES ('p', 'web', $1)",
            (NOW,),
        ),
        ("INSERT INTO yawmi.sync_cursor (device_id, stream) VALUES ($1, 'events')", (device,)),
        (
            (
                "INSERT INTO yawmi.events (id, device_id, type, payload, occurred_at)"
                " VALUES ($1, $2, 'habit_logged', '{}', $3)"
            ),
            (event, device, NOW),
        ),
        (
            (
                "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period,"
                " start_day, created_by, outcome) VALUES ('h1', 'ع', 'boolean', 1, 'day', $1,"
                " 'user', 'O1')"
            ),
            (DAY,),
        ),
        (
            "INSERT INTO yawmi.habit_reminders (id, habit_code, at_time) VALUES ($1, 'h1', '07:00')",
            (reminder,),
        ),
        (
            (
                "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, event_id,"
                " logged_at) VALUES ($1, 'h1', $2, 'done', 'web', $3, $4)"
            ),
            (uuid.uuid4(), DAY, event, NOW),
        ),
        (
            (
                "INSERT INTO yawmi.push_subscriptions (endpoint, device_id, p256dh, auth)"
                " VALUES ('https://push.example/e', $1, 'k', 'a')"
            ),
            (device,),
        ),
        ("INSERT INTO yawmi.reminder_sends (reminder_id, day) VALUES ($1, $2)", (reminder, DAY)),
        ("INSERT INTO yawmi.daily_metrics (day, steps) VALUES ($1, 1000)", (DAY,)),
        (
            (
                "INSERT INTO yawmi.focus_sessions (id, device_id, habit_code, day, started_at,"
                " event_id) VALUES ($1, $2, 'h1', $3, $4, $5)"
            ),
            (uuid.uuid4(), device, DAY, NOW, event),
        ),
        (
            (
                "INSERT INTO yawmi.breath_sessions (id, device_id, day, started_at, pattern,"
                " event_id) VALUES ($1, $2, $3, $4, 'slow', $5)"
            ),
            (uuid.uuid4(), device, DAY, NOW, event),
        ),
        (
            (
                "INSERT INTO yawmi.ai_insights (id, kind, day, provider, model, request_hash, lines)"
                " VALUES ($1, 'day_close', $2, 'p', 'm', 'h', $3)"
            ),
            (uuid.uuid4(), DAY, json.dumps(["س"])),
        ),
        ("INSERT INTO yawmi.user_settings (key, value) VALUES ('k', '1')", ()),
        (
            (
                "INSERT INTO yawmi.ai_consents (provider, granted_at, device_id)"
                " VALUES ('anthropic', $1, $2)"
            ),
            (NOW, device),
        ),
        (
            "INSERT INTO yawmi.ai_memory (id, kind, text) VALUES ($1, 'note', 'ملاحظة')",
            (uuid.uuid4(),),
        ),
        (
            (
                "INSERT INTO yawmi.journal_entries (day, part, answers, event_id, logged_at)"
                " VALUES ($1, 'morning', '{}', $2, $3)"
            ),
            (DAY, event, NOW),
        ),
        ("INSERT INTO yawmi.mood_logs (day, score, logged_at) VALUES ($1, 3, $2)", (DAY, NOW)),
        (
            "INSERT INTO yawmi.goal_tasks (id, goal_ref, title) VALUES ($1, 'O1', 'مهمة')",
            (uuid.uuid4(),),
        ),
        (
            (
                "INSERT INTO yawmi.goal_edits (id, target_kind, page_id, field, new_value, note)"
                " VALUES ($1, 'card', 'p1', 'title', '\"t\"', 'n')"
            ),
            (uuid.uuid4(),),
        ),
        (
            (
                "INSERT INTO yawmi.indicators (id, subject_kind, subject_ref, source, measure, period,"
                " display) VALUES ($1, 'habit', 'h1', 'habit_logs', 'completion', 'week', 'ring')"
            ),
            (uuid.uuid4(),),
        ),
        (
            (
                "INSERT INTO yawmi.focus_plans (id, title_ar, minutes, habit_code)"
                " VALUES ($1, 'خطة', 25, 'h1')"
            ),
            (uuid.uuid4(),),
        ),
        ("INSERT INTO yawmi.notice_sends (kind, ref, day) VALUES ('k', 'r', $1)", (DAY,)),
        (
            (
                "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, external_id)"
                " VALUES ('O1', 't', 'tr', $1, 'a', 'n-o1')"
            ),
            (date(2031, 12, 31),),
        ),
        (
            (
                "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
                " review_end, theme, gate) VALUES (1, 1, $1, $1, $1, $1, 't', 'g')"
            ),
            (DAY,),
        ),
        (
            "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, 'بطاقة', 'n-c1')",
            (card,),
        ),
        ("INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'O1')", (card,)),
        (
            (
                "INSERT INTO yawmi.milestones (id, title, outcome, cycle_no, external_id)"
                " VALUES ($1, 'محطة', 'O1', 1, 'n-m1')"
            ),
            (milestone,),
        ),
        (
            "INSERT INTO yawmi.milestone_cards (milestone_id, card_id) VALUES ($1, $2)",
            (milestone, card),
        ),
        (
            (
                "INSERT INTO yawmi.kpis (code, name, unit, direction, frequency, goal_code)"
                " VALUES ('k1', 'k', 'u', 'up', 'weekly', 'O1')"
            ),
            (),
        ),
        (
            (
                "INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value)"
                " VALUES ($1, 'k1', $2, 5)"
            ),
            (uuid.uuid4(), DAY),
        ),
        (
            (
                "INSERT INTO yawmi.goal_changes (id, target_kind, target_id, field, new_value, note,"
                " device_id) VALUES ($1, 'card', 'n-c1', 'title', '\"t\"', 'n', $2)"
            ),
            (uuid.uuid4(), device),
        ),
        ("INSERT INTO yawmi.import_runs (id, source) VALUES ($1, 'mirror')", (run,)),
        (
            (
                "INSERT INTO yawmi.import_items (id, run_id, table_name, record_id, action)"
                " VALUES ($1, $2, 'cards', 'n-c1', 'insert')"
            ),
            (uuid.uuid4(), run),
        ),
        (
            (
                "INSERT INTO yawmi.goal_ref_map (old_ref, target_kind, new_ref)"
                " VALUES ('old', 'card', 'n-c1')"
            ),
            (),
        ),
    ]
    for sql, args in statements:
        await conn.execute(sql, *args)


async def _counts(conn: asyncpg.Connection, tables: set[str]) -> dict[str, int]:
    return {t: await conn.fetchval(f"SELECT count(*) FROM yawmi.{t}") for t in sorted(tables)}


async def _snapshot(conn: asyncpg.Connection) -> dict[str, Any]:
    """The shape and the content of schema yawmi, by name (column positions aside: a dropped
    column leaves a gap in them)."""
    columns = await conn.fetch(
        "SELECT table_name, column_name, data_type, is_nullable, column_default"
        " FROM information_schema.columns WHERE table_schema = 'yawmi'"
        " ORDER BY table_name, column_name"
    )
    constraints = await conn.fetch(
        "SELECT r.relname, c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c"
        " JOIN pg_class r ON r.oid = c.conrelid WHERE r.relnamespace = 'yawmi'::regnamespace"
        " ORDER BY 1, 2"
    )
    indexes = await conn.fetch(
        "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'yawmi'"
        " ORDER BY 1, 2"
    )
    tables = await conn.fetch(
        "SELECT relname, relrowsecurity,"
        " (SELECT array_agg(a::text ORDER BY a::text) FROM unnest(relacl) a) AS acl"
        " FROM pg_class WHERE relnamespace = 'yawmi'::regnamespace AND relkind = 'r' ORDER BY 1"
    )
    functions = await conn.fetch(
        "SELECT proname FROM pg_proc WHERE pronamespace = 'yawmi'::regnamespace ORDER BY 1"
    )
    rows = {}
    for t in tables:
        name = t["relname"]
        data = await conn.fetch(f"SELECT to_jsonb(x)::text AS j FROM yawmi.{name} x ORDER BY 1")
        rows[name] = [r["j"] for r in data]
    return {
        "columns": [tuple(r) for r in columns],
        "constraints": [tuple(r) for r in constraints],
        "indexes": [tuple(r) for r in indexes],
        "tables": [tuple(r) for r in tables],
        "functions": [tuple(r) for r in functions],
        "rows": rows,
        "roles": await conn.fetchval(
            "SELECT count(*) FROM pg_roles WHERE rolname IN ('yawmi_user', 'yawmi_owner')"
        ),
    }


async def _drop_tenant_roles(conn: asyncpg.Connection) -> None:
    for role in ("yawmi_owner", "yawmi_user"):
        if await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = $1", role):
            await conn.execute(f"DROP OWNED BY {role}")
            await conn.execute(f"DROP ROLE {role}")


async def test_0005_on_a_populated_database_keeps_every_row_for_the_owner_and_rolls_back(
    conn: asyncpg.Connection, tmp_path: Path
) -> None:
    assert DSN
    await _drop_tenant_roles(conn)  # the state of a server before 0005 ever ran
    await _upto(DSN, tmp_path, "0004_local_goals.sql")
    await _fill_all_tables(conn)
    everything = OWNED_0005 | {"devices", "pairing_codes", "sync_cursor"}
    before_counts = await _counts(conn, everything)
    assert all(n == 1 for n in before_counts.values()), before_counts
    before = await _snapshot(conn)

    assert await _apply_through_0005(DSN, tmp_path, "first") == ["0005_accounts_tenancy.sql"]
    assert await _counts(conn, everything) == before_counts
    for table in sorted(OWNED_0005 | {"devices", "pairing_codes"}):
        owners = await conn.fetch(f"SELECT DISTINCT user_id FROM yawmi.{table}")
        assert [r["user_id"] for r in owners] == [OWNER_ID], table
    # the owner, through the app's path, sees every row; nobody else sees any
    pool = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
    try:
        for table in sorted(OWNED_0005):
            owner = TenantPool(pool, Tenant(OWNER_ID))
            other = TenantPool(pool, Tenant(OTHER_ID))
            assert await owner.fetchval(f"SELECT count(*) FROM yawmi.{table}") == 1, table
            assert await other.fetchval(f"SELECT count(*) FROM yawmi.{table}") == 0, table
    finally:
        await pool.close()

    await conn.execute(DOWN_SQL.read_text(encoding="utf-8"))
    after = await _snapshot(conn)
    for part in before:
        assert after[part] == before[part], part
    # and 0005 applies again on the rolled-back database
    assert await _apply_through_0005(DSN, tmp_path, "again") == ["0005_accounts_tenancy.sql"]


async def test_0005_down_refuses_once_another_user_exists_or_owns_a_row(
    db: asyncpg.Connection,
) -> None:
    down = DOWN_SQL.read_text(encoding="utf-8")
    await _add_user(db, OTHER_ID)
    with pytest.raises(pgerr.RaiseError, match="more than the owner"):
        await db.execute(down)
    await db.execute("ROLLBACK")  # the file's own BEGIN is left open by the error
    await db.execute("DELETE FROM yawmi.users WHERE id = $1", OTHER_ID)
    # a row of a user who is gone is refused too (no users row needed for the check to bite)
    await db.execute("ALTER TABLE yawmi.ai_memory DROP CONSTRAINT ai_memory_user_id_fk")
    await db.execute(
        "INSERT INTO yawmi.ai_memory (user_id, id, kind, text) VALUES ($1, $2, 'note', 'x')",
        OTHER_ID,
        uuid.uuid4(),
    )
    with pytest.raises(pgerr.RaiseError, match="ai_memory are not the owner"):
        await db.execute(down)
    await db.execute("ROLLBACK")
    assert await db.fetchval(
        "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0005_accounts_tenancy.sql'"
    )


# ---------------------------------------------------------------------------
# The auth path runs as plain yawmi_api: revoking a device still drops its subscriptions
# ---------------------------------------------------------------------------


async def _as_yawmi_api(connection: asyncpg.Connection) -> None:
    await connection.execute("SET ROLE yawmi_api")


async def test_revoking_a_device_as_yawmi_api_deletes_its_subscriptions(
    db: asyncpg.Connection,
) -> None:
    from yawmi.auth.pg_store import _DROP_PUSH, AsyncpgDeviceStore

    pool = await asyncpg.create_pool(
        DSN,
        min_size=1,
        max_size=1,
        setup=_as_yawmi_api,
        server_settings={"search_path": "yawmi", "timezone": "UTC"},
    )
    try:
        assert await pool.fetchval("SELECT current_user") == "yawmi_api"
        store = AsyncpgDeviceStore(pool)
        device = await store.create_device("Safari", "web", "h" * 64, OWNER_ID)
        await db.execute(
            "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
            " VALUES ($1, 'https://push.example/r', $2, 'k', 'a')",
            OWNER_ID,
            device,
        )
        # the negative control: yawmi_api itself holds no privilege on the subscriptions
        with pytest.raises(pgerr.InsufficientPrivilegeError):
            await pool.execute(_DROP_PUSH, device)
        assert await store.revoke(device) is True
        assert await db.fetchval("SELECT count(*) FROM yawmi.push_subscriptions") == 0
        assert await db.fetchval("SELECT revoked_at FROM yawmi.devices WHERE id = $1", device)
    finally:
        await pool.close()


# ---------------------------------------------------------------------------
# Through a real login of yawmi_api: not a superuser session that SET ROLE would never check
# ---------------------------------------------------------------------------


@pytest.fixture
async def api_login(db: asyncpg.Connection) -> AsyncIterator[asyncpg.Pool]:
    """A pool that logs in as yawmi_api itself, as the API does in production: `session_user`
    is yawmi_api, so every switch to yawmi_owner or yawmi_user is checked against its real
    membership (INHERIT FALSE, SET TRUE). The test databases (CI, tools/local_pg.py) accept
    local logins without a credential; `test_migrations` covers the credential itself."""
    assert DSN
    target = urlsplit(DSN)
    if not target.hostname:
        pytest.skip("TEST_DATABASE_URL has no TCP host; cannot log in as yawmi_api")
    try:
        pool = await asyncpg.create_pool(
            user="yawmi_api",
            host=target.hostname,
            port=target.port or 5432,
            database=target.path.lstrip("/"),
            min_size=1,
            max_size=2,
            server_settings={"search_path": "yawmi", "timezone": "UTC"},
        )
    except asyncpg.InvalidAuthorizationSpecificationError:
        if IN_CI:
            raise
        pytest.skip("this test database does not accept a yawmi_api login without a credential")
    try:
        yield pool
    finally:
        await pool.close()


async def test_a_real_yawmi_api_login_switches_to_each_tenant_role(
    api_login: asyncpg.Pool,
) -> None:
    who = (
        "SELECT session_user::text, current_user::text,"
        " (SELECT rolsuper FROM pg_roles WHERE rolname = session_user)"
    )
    assert tuple(await api_login.fetchrow(who)) == ("yawmi_api", "yawmi_api", False)
    owner = TenantPool(api_login, Tenant(OWNER_ID))
    other = TenantPool(api_login, Tenant(OTHER_ID))
    assert tuple(await owner.fetchrow(who)) == ("yawmi_api", "yawmi_owner", False)
    assert tuple(await other.fetchrow(who)) == ("yawmi_api", "yawmi_user", False)
    assert await api_login.fetchval("SELECT current_user::text") == "yawmi_api"  # gone after


# (the columns of one row besides user_id, their values) per key shape of the owned tables
SHAPES = {
    "habits": (  # (user_id, code): a text key
        "code, title_ar, kind, target_per_period, period, start_day, created_by",
        "'same', 'عادة', 'boolean', 1, 'day', '2026-11-20', 'user'",
    ),
    "user_settings": ("key, value", "'same', '1'"),  # (user_id, key)
    "daily_metrics": ("day, steps", "'2026-11-20', 1"),  # (user_id, day): a date key
    "journal_entries": (  # (user_id, day, part): a composite key
        "day, part, answers, logged_at",
        "'2026-11-20', 'morning', '{}', now()",
    ),
    "ai_memory": ("id, kind, text", "gen_random_uuid(), 'note', 'x'"),  # (user_id, id): a uuid
    "habit_categories": ("id, name_ar", "gen_random_uuid(), 'فئة'"),  # (user_id, id): a uuid
    "push_subscriptions": (  # endpoint: the one global key
        "endpoint, p256dh, auth",
        "'https://push.example/' || gen_random_uuid(), 'k', 'a'",
    ),
}
DELETABLE_HERE = {"ai_memory", "push_subscriptions"}


@pytest.mark.parametrize("table", sorted(SHAPES))
async def test_through_a_real_login_one_tenant_never_reaches_anothers_rows(
    db: asyncpg.Connection, api_login: asyncpg.Pool, table: str
) -> None:
    columns, values = SHAPES[table]
    insert = f"INSERT INTO yawmi.{table} (user_id, {columns}) VALUES ($1, {values})"
    await _add_user(db, OTHER_ID)
    for user in (OWNER_ID, OTHER_ID):
        await db.execute(insert, user)
    first = columns.split(",")[0]
    for me, them in ((OWNER_ID, OTHER_ID), (OTHER_ID, OWNER_ID)):
        mine = TenantPool(api_login, Tenant(me))
        rows = await mine.fetch(f"SELECT user_id FROM yawmi.{table}")
        assert [r["user_id"] for r in rows] == [me], table
        # an update or a delete with no WHERE touches the tenant's own row only
        assert await mine.execute(f"UPDATE yawmi.{table} SET {first} = {first}") == "UPDATE 1"
        if table in DELETABLE_HERE:
            assert await mine.execute(f"DELETE FROM yawmi.{table}") == "DELETE 1"
            await db.execute(insert, me)
        # a row written for the other user is refused, whatever its key
        with pytest.raises(pgerr.InsufficientPrivilegeError, match="row-level security"):
            await mine.execute(insert, them)
    owners = await db.fetch(f"SELECT user_id, count(*) AS n FROM yawmi.{table} GROUP BY 1")
    assert {r["user_id"]: r["n"] for r in owners} == {OWNER_ID: 1, OTHER_ID: 1}, table


async def test_through_a_real_login_an_upsert_on_the_same_key_leaves_the_other_users_row(
    db: asyncpg.Connection, api_login: asyncpg.Pool
) -> None:
    from yawmi.prefs.store import UPSERT_SETTING

    await _add_user(db, OTHER_ID)
    await db.execute(
        "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'ai_lines', '1')",
        OTHER_ID,
    )
    await TenantPool(api_login, Tenant(OWNER_ID)).execute(UPSERT_SETTING, "ai_lines", "2")
    rows = await db.fetch("SELECT user_id, value FROM yawmi.user_settings ORDER BY value")
    assert [(r["user_id"], r["value"]) for r in rows] == [(OTHER_ID, "1"), (OWNER_ID, "2")]


async def test_through_a_real_login_without_a_tenant_nothing_is_read_or_written(
    db: asyncpg.Connection, api_login: asyncpg.Pool
) -> None:
    await _habit(db, "h1")
    memory = "INSERT INTO yawmi.ai_memory (id, kind, text) VALUES ($1, 'note', 'x')"
    # no role switch at all: yawmi_api itself holds nothing on the owned tables
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await api_login.fetchval("SELECT count(*) FROM yawmi.habits")
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await api_login.execute(memory, uuid.uuid4())
    # the role switched, the tenant missing: no row, and a write is refused
    async with api_login.acquire() as conn:
        async with conn.transaction():
            await conn.execute("SELECT set_config('role', 'yawmi_user', true)")
            assert await conn.fetchval("SELECT count(*) FROM yawmi.habits") == 0
        async with _in_role(conn, "yawmi_owner"):
            with pytest.raises(pgerr.InsufficientPrivilegeError, match="row-level security"):
                await conn.execute(memory, uuid.uuid4())


async def test_through_a_real_login_yawmi_user_cannot_read_the_mirror(
    api_login: asyncpg.Pool,
) -> None:
    other = TenantPool(api_login, Tenant(OTHER_ID))
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await other.fetchval("SELECT count(*) FROM raqib.goals")
    with pytest.raises(pgerr.InsufficientPrivilegeError):
        await other.fetchval("SELECT count(*) FROM yawmi_ro.notion_card_fields")
    owner = TenantPool(api_login, Tenant(OWNER_ID))
    assert await owner.fetchval("SELECT count(*) FROM raqib.goals") is not None


async def test_the_release_function_runs_as_a_narrow_role_not_the_table_owner(
    db: asyncpg.Connection,
) -> None:
    owner = await db.fetchval(
        "SELECT proowner::regrole::text FROM pg_proc"
        " WHERE oid = 'yawmi.release_push_endpoint(text)'::regprocedure"
    )
    assert owner == "yawmi_push_release"
    flags = await db.fetchrow(
        "SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = $1", owner
    )
    assert tuple(flags) == (False, False, False)
    granted = await db.fetch(
        "SELECT table_name::text, privilege_type::text FROM information_schema.role_table_grants"
        " WHERE grantee = 'yawmi_push_release' ORDER BY 1, 2"
    )
    assert [tuple(r) for r in granted] == [
        ("push_subscriptions", "DELETE"),
        ("push_subscriptions", "SELECT"),
    ]


async def test_0005_down_refuses_while_a_habit_names_an_app_outcome(
    db: asyncpg.Connection,
) -> None:
    await db.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    await db.execute(
        "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period, start_day,"
        " created_by, outcome) VALUES ('g', 'ع', 'boolean', 1, 'day', $1, 'user', 'G-0a1b2c3d')",
        DAY,
    )
    down = DOWN_SQL.read_text(encoding="utf-8")
    with pytest.raises(pgerr.RaiseError, match="G- outcome"):
        await db.execute(down)
    await db.execute("ROLLBACK")
    assert await db.fetchval("SELECT to_regclass('yawmi.users')") is not None
