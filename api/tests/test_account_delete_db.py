"""Account deletion in the database (W15, S1): migration 0015, `yawmi.delete_my_account()` and the
`UsersStore` steps around it.

Postgres only: skipped without `TEST_DATABASE_URL`, a failure under CI. The function is run the way
the app runs it: as `yawmi_api` itself (a real login), switched to the tenant role by `bind_tenant`,
with every foreign key enforced. The fixtures (users, devices, one row in each owned table) are
written by a superuser pool; the seed rows of `owned_rows` are written with foreign keys unchecked, so
the deletion's own ordering is what the test proves, not the seed's.
"""

import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass

import asyncpg
import pytest
import pytest_asyncio
from api_harness import open_api_login, open_pool
from owned_rows import NOW, SEED, seed_row

from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import OWNED_TABLES, AsyncpgUsersStore
from yawmi.db.tenant import OWNER_ID, Tenant, bind_tenant

ROLE = "yawmi_account_delete"
FUNCTION = "yawmi.delete_my_account()"
# the user-keyed tables outside the owned catalog that the deletion empties too
SYSTEM_EMPTIED = ("devices", "pairing_codes", "sync_cursor")
ALL_EMPTIED = (*OWNED_TABLES, *SYSTEM_EMPTIED)
ON_THE_MODULE = pytest.mark.asyncio(loop_scope="module")


# ---------------------------------------------------------------------------
# The world: two ordinary users, each with a device, a pairing code, a sync cursor and one row of
# every owned table
# ---------------------------------------------------------------------------


@dataclass
class World:
    fixtures: asyncpg.Pool  # a superuser, for scene setting and counting
    api: asyncpg.Pool  # a real `yawmi_api` login, as the app's pool
    users: AsyncpgUsersStore
    a: uuid.UUID
    b: uuid.UUID
    before: dict[str, dict[uuid.UUID, int]]
    after: dict[str, dict[uuid.UUID, int]]


async def counts(db: asyncpg.Pool, users: tuple[uuid.UUID, ...]) -> dict[str, dict[uuid.UUID, int]]:
    """Rows per user in every emptied table (a superuser reads past row-level security)."""
    found: dict[str, dict[uuid.UUID, int]] = {}
    for table in ALL_EMPTIED:
        if table == "sync_cursor":
            sql = (
                "SELECT d.user_id, count(*) FROM yawmi.sync_cursor s"
                " JOIN yawmi.devices d ON d.id = s.device_id GROUP BY d.user_id"
            )
        else:
            sql = f"SELECT user_id, count(*) FROM yawmi.{table} GROUP BY user_id"
        got = {r[0]: r[1] for r in await db.fetch(sql)}
        found[table] = {u: got.get(u, 0) for u in users}
    return found


async def seed_user(db: asyncpg.Pool, user_id: uuid.UUID, tag: str) -> None:
    await db.execute(
        "INSERT INTO yawmi.users (id, email) VALUES ($1, $2)", user_id, f"{tag}@x.test"
    )
    device = uuid.uuid4()
    await db.execute(
        "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, $2, 'web', $3)",
        device,
        f"dev {tag}",
        user_id,
    )
    await db.execute(
        "INSERT INTO yawmi.pairing_codes (code, kind, expires_at, user_id)"
        " VALUES ($1, 'web', now() + interval '1 day', $2)",
        tag[:8].ljust(8, "0"),
        user_id,
    )
    await db.execute(
        "INSERT INTO yawmi.sync_cursor (device_id, stream, cursor_at) VALUES ($1, 'events', $2)",
        device,
        NOW,
    )
    for table in OWNED_TABLES:
        await seed(db, table, user_id, tag)


async def seed(db: asyncpg.Pool, table: str, user_id: uuid.UUID, tag: str) -> None:
    """`owned_rows.seed_row`, except that the push endpoint (a global key) is made unique."""
    if table != "push_subscriptions":
        await seed_row(db, table, user_id)
        return
    sql, args = SEED[table]
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("SET LOCAL session_replication_role = replica")
        await conn.execute(sql.replace("push.example/e", f"push.example/{tag}"), user_id, *args)


async def wipe(db: asyncpg.Pool, users: tuple[uuid.UUID, ...]) -> None:
    """Whatever a failed run left behind (a superuser deletes with foreign keys unchecked)."""
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("SET LOCAL session_replication_role = replica")
        for table in OWNED_TABLES:
            await conn.execute(f"DELETE FROM yawmi.{table} WHERE user_id = ANY($1)", list(users))
        await conn.execute(
            "DELETE FROM yawmi.sync_cursor WHERE device_id IN"
            " (SELECT id FROM yawmi.devices WHERE user_id = ANY($1))",
            list(users),
        )
        await conn.execute("DELETE FROM yawmi.devices WHERE user_id = ANY($1)", list(users))
        await conn.execute("DELETE FROM yawmi.pairing_codes WHERE user_id = ANY($1)", list(users))
        await conn.execute("DELETE FROM yawmi.users WHERE id = ANY($1)", list(users))


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def world() -> AsyncIterator[World]:
    async with open_pool() as fixtures, open_api_login() as api:
        a, b = uuid.uuid4(), uuid.uuid4()
        await wipe(fixtures, (a, b))
        await seed_user(fixtures, a, "aaaa1111")
        await seed_user(fixtures, b, "bbbb2222")
        before = await counts(fixtures, (a, b))
        users = AsyncpgUsersStore(api)
        tombstone = await users.begin_deletion(a)
        assert tombstone is not None
        await users.delete_data(a)
        after = await counts(fixtures, (a, b))
        try:
            yield World(fixtures, api, users, a, b, before, after)
        finally:
            await wipe(fixtures, (a, b))


# ---------------------------------------------------------------------------
# The deletion leaves nothing of the user, and nothing of anyone else is touched
# ---------------------------------------------------------------------------


@ON_THE_MODULE
@pytest.mark.parametrize("table", ALL_EMPTIED)
async def test_delete_account_leaves_no_row_in_any_owned_or_user_keyed_table(
    world: World, table: str
) -> None:
    assert world.before[table][world.a] >= 1, f"{table}: the seed put no row in it for the user"
    assert world.before[table][world.b] >= 1
    assert world.after[table][world.a] == 0, table
    assert world.after[table][world.b] == world.before[table][world.b], table


@ON_THE_MODULE
async def test_the_users_row_is_a_tombstone_after_the_data_steps(world: World) -> None:
    row = await world.fixtures.fetchrow(
        "SELECT status, email, auth_sub, deletion_requested_at FROM yawmi.users WHERE id = $1",
        world.a,
    )
    assert row["status"] == "deleting" and row["email"] is None
    assert row["deletion_requested_at"] is not None
    other = await world.fixtures.fetchrow(
        "SELECT status, email FROM yawmi.users WHERE id = $1", world.b
    )
    assert (other["status"], other["email"]) == ("active", "bbbb2222@x.test")


@ON_THE_MODULE
async def test_finishing_deletes_the_users_row_only_of_a_tombstone(world: World) -> None:
    assert await world.users.finish_deletion(world.b) is False  # active: not a tombstone
    assert (
        await world.fixtures.fetchval("SELECT count(*) FROM yawmi.users WHERE id = $1", world.b)
        == 1
    )
    assert await world.users.finish_deletion(world.a) is True
    assert await world.users.finish_deletion(world.a) is False  # a second run changes nothing
    assert (
        await world.fixtures.fetchval("SELECT count(*) FROM yawmi.users WHERE id = $1", world.a)
        == 0
    )


async def test_the_owner_cannot_be_tombstoned() -> None:
    async with open_pool() as fixtures, open_api_login() as api:
        users = AsyncpgUsersStore(api)
        assert await users.begin_deletion(OWNER_ID) is None
        status = await fixtures.fetchval("SELECT status FROM yawmi.users WHERE id = $1", OWNER_ID)
        assert status == "active"
        assert await users.begin_deletion(uuid.uuid4()) is None  # nobody


# ---------------------------------------------------------------------------
# The function: its shape, its guards, and the set of tables it empties
# ---------------------------------------------------------------------------


async def test_delete_function_shape() -> None:
    async with open_pool() as db:
        flags = await db.fetchrow(
            "SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = $1", ROLE
        )
        assert tuple(flags) == (False, False, False)
        owned = await db.fetchval(
            "SELECT count(*) FROM pg_class WHERE relowner = $1::regrole"
            " AND relkind IN ('r', 'p', 'v', 'm', 'S', 'f')",
            ROLE,
        )
        assert owned == 0  # the role owns no table: it only holds what the function needs
        # nobody is a member: no session can SET ROLE into its grants without the guarded function
        assert (
            await db.fetchval(
                "SELECT count(*) FROM pg_auth_members WHERE roleid = $1::regrole", ROLE
            )
            == 0
        )

        fn = await db.fetchrow(
            "SELECT p.prosecdef, p.proowner::regrole::text AS owner, p.proconfig, p.pronargs,"
            " p.proacl::text AS acl FROM pg_proc p WHERE p.oid = $1::regprocedure",
            FUNCTION,
        )
        assert fn["prosecdef"] is True and fn["owner"] == ROLE
        assert fn["pronargs"] == 0  # it takes no user id: it acts on the tenant only
        assert any(c.startswith("search_path=") and "pg_temp" in c for c in fn["proconfig"])

        # EXECUTE goes to the tenant role and to nobody else (not public, not yawmi_api)
        grantees = {
            r["grantee"]
            for r in await db.fetch(
                "SELECT CASE WHEN x.grantee = 0 THEN 'public' ELSE x.grantee::regrole::text END"
                " AS grantee FROM pg_proc p, aclexplode(p.proacl) x"
                " WHERE p.oid = $1::regprocedure AND x.privilege_type = 'EXECUTE'",
                FUNCTION,
            )
        }
        assert grantees == {ROLE, "yawmi_user"}
        assert await db.fetchval(
            "SELECT has_function_privilege('yawmi_user', $1, 'EXECUTE')", FUNCTION
        )
        assert not await db.fetchval(
            "SELECT has_function_privilege('yawmi_api', $1, 'EXECUTE')", FUNCTION
        )

        # no policy of its own is open: each one is scoped to the tenant (never USING (TRUE))
        policies = await db.fetch(
            "SELECT c.relname, p.polname, pg_get_expr(p.polqual, p.polrelid) AS qual,"
            " pg_get_expr(p.polwithcheck, p.polrelid) AS checked FROM pg_policy p"
            " JOIN pg_class c ON c.oid = p.polrelid WHERE $1::regrole::oid = ANY(p.polroles)",
            ROLE,
        )
        assert {r["relname"] for r in policies} == {"devices"}
        # the pool's search_path is `yawmi`, so the function name may print without its schema
        assert all(
            r["qual"].replace("yawmi.", "") == "(user_id = tenant_id())" for r in policies
        ), policies
        assert all(r["checked"] is None for r in policies)  # it never inserts


async def _grants(db: asyncpg.Pool) -> dict[str, set[str]]:
    """What the role holds: `table: {DELETE, SELECT(col), ...}`, schema privileges as `schema:`."""
    found: dict[str, set[str]] = {}
    for r in await db.fetch(
        "SELECT c.relname, x.privilege_type FROM pg_class c, aclexplode(c.relacl) x"
        " WHERE c.relnamespace = 'yawmi'::regnamespace AND x.grantee = $1::regrole::oid",
        ROLE,
    ):
        found.setdefault(r["relname"], set()).add(r["privilege_type"])
    for r in await db.fetch(
        "SELECT c.relname, a.attname, x.privilege_type FROM pg_class c"
        " JOIN pg_attribute a ON a.attrelid = c.oid, aclexplode(a.attacl) x"
        " WHERE c.relnamespace = 'yawmi'::regnamespace AND x.grantee = $1::regrole::oid",
        ROLE,
    ):
        found.setdefault(r["relname"], set()).add(f"{r['privilege_type']}({r['attname']})")
    for r in await db.fetch(
        "SELECT n.nspname, x.privilege_type FROM pg_namespace n, aclexplode(n.nspacl) x"
        " WHERE x.grantee = $1::regrole::oid",
        ROLE,
    ):
        found.setdefault(f"schema:{r['nspname']}", set()).add(r["privilege_type"])
    return found


async def test_delete_function_grants_are_exactly_what_it_empties() -> None:
    expected: dict[str, set[str]] = {t: {"DELETE", "SELECT(user_id)"} for t in OWNED_TABLES}
    expected |= {
        "devices": {"DELETE", "SELECT(id)", "SELECT(user_id)"},
        "pairing_codes": {"DELETE", "SELECT(user_id)"},
        "sync_cursor": {"DELETE", "SELECT(device_id)"},
        "users": {"SELECT(id)", "SELECT(is_owner)", "SELECT(status)"},
        "schema:yawmi": {"USAGE"},
    }
    async with open_pool() as db:
        assert await _grants(db) == expected


async def test_delete_function_catalog_matches_owned_tables() -> None:
    """The tables the function iterates are the ones that carry `tenant_rows` and a `user_id`
    (`sync_cursor` shares the policy name but has no `user_id`): they must be `OWNED_TABLES`. A new
    owned table without a policy, a `user_id` or a grant fails here (or in the grants test)."""
    async with open_pool() as db:
        found = await db.fetchval("SELECT yawmi.account_data_tables()")
        assert set(found) == set(OWNED_TABLES)
        assert len(found) == len(OWNED_TABLES)


async def test_without_a_tenant_the_function_deletes_nothing() -> None:
    async with open_pool() as fixtures, open_api_login() as api:
        user = uuid.uuid4()
        await wipe(fixtures, (user,))
        await seed_user(fixtures, user, "cccc3333")
        await fixtures.execute("UPDATE yawmi.users SET status = 'deleting' WHERE id = $1", user)
        try:
            before = await counts(fixtures, (user,))
            async with api.acquire() as conn, conn.transaction():
                await conn.execute("SELECT set_config('role', 'yawmi_user', true)")  # no tenant
                assert await conn.fetchval("SELECT yawmi.delete_my_account()") == 0
            assert await counts(fixtures, (user,)) == before
        finally:
            await wipe(fixtures, (user,))


async def test_an_active_user_is_not_deleted_by_the_function() -> None:
    """The tombstone comes first: a request that merely holds a tenant cannot empty its account."""
    async with open_pool() as fixtures, open_api_login() as api:
        user = uuid.uuid4()
        await wipe(fixtures, (user,))
        await seed_user(fixtures, user, "dddd4444")
        try:
            before = await counts(fixtures, (user,))
            async with api.acquire() as conn, conn.transaction():
                await bind_tenant(conn, Tenant(user))
                assert await conn.fetchval("SELECT yawmi.delete_my_account()") == 0
            assert await counts(fixtures, (user,)) == before
        finally:
            await wipe(fixtures, (user,))


async def test_with_the_owner_as_tenant_the_function_deletes_nothing() -> None:
    """A DB-level owner guard, whatever the status: the owner's rows survive even a tombstone put
    there by hand."""
    async with open_pool() as fixtures, open_api_login() as api:
        await fixtures.execute(
            "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'w15-guard', '1')"
            " ON CONFLICT DO NOTHING",
            OWNER_ID,
        )
        try:
            before = await fixtures.fetchval(
                "SELECT count(*) FROM yawmi.user_settings WHERE user_id = $1", OWNER_ID
            )
            await fixtures.execute(
                "UPDATE yawmi.users SET status = 'deleting' WHERE id = $1", OWNER_ID
            )
            async with api.acquire() as conn, conn.transaction():
                await bind_tenant(conn, Tenant(OWNER_ID))
                assert await conn.fetchval("SELECT yawmi.delete_my_account()") == 0
            after = await fixtures.fetchval(
                "SELECT count(*) FROM yawmi.user_settings WHERE user_id = $1", OWNER_ID
            )
            assert before >= 1 and after == before
        finally:
            await fixtures.execute(
                "UPDATE yawmi.users SET status = 'active' WHERE id = $1", OWNER_ID
            )
            await fixtures.execute(
                "DELETE FROM yawmi.user_settings WHERE user_id = $1 AND key = 'w15-guard'", OWNER_ID
            )


async def test_the_function_runs_as_a_narrow_role_not_the_table_owner() -> None:
    """Row-level security binds it: as the tenant role of another user it empties nothing of the
    other user's, even when asked from inside that user's own transaction."""
    async with open_pool() as fixtures, open_api_login() as api:
        mine, theirs = uuid.uuid4(), uuid.uuid4()
        await wipe(fixtures, (mine, theirs))
        await seed_user(fixtures, mine, "eeee5555")
        await seed_user(fixtures, theirs, "ffff6666")
        await fixtures.execute("UPDATE yawmi.users SET status = 'deleting' WHERE id = $1", mine)
        try:
            before = await counts(fixtures, (mine, theirs))
            async with api.acquire() as conn, conn.transaction():
                await bind_tenant(conn, Tenant(mine))
                await conn.fetchval("SELECT yawmi.delete_my_account()")
            after = await counts(fixtures, (mine, theirs))
            assert all(after[t][theirs] == before[t][theirs] for t in ALL_EMPTIED)
            assert all(after[t][mine] == 0 for t in ALL_EMPTIED)
        finally:
            await wipe(fixtures, (mine, theirs))


async def test_a_code_of_an_account_that_is_not_active_is_not_consumed() -> None:
    """A tombstoned account (a data step still pending) cannot be paired from an old code: the code
    is refused and stays unused, while an active account's code is still consumed once."""
    async with open_pool() as fixtures, open_api_login() as api:
        gone, kept = uuid.uuid4(), uuid.uuid4()
        await wipe(fixtures, (gone, kept))
        await seed_user(fixtures, gone, "eeee5555")
        await seed_user(fixtures, kept, "ffff6666")
        await fixtures.execute("UPDATE yawmi.users SET status = 'deleting' WHERE id = $1", gone)
        try:
            devices = AsyncpgDeviceStore(api)
            assert await devices.consume_pairing_code("eeee5555") is None
            used = await fixtures.fetchval(
                "SELECT used_at FROM yawmi.pairing_codes WHERE code = 'eeee5555'"
            )
            assert used is None  # untouched: the deletion removes it with the rest
            consumed = await devices.consume_pairing_code("ffff6666")
            assert consumed is not None and consumed.user_id == kept
            assert await devices.consume_pairing_code("ffff6666") is None  # one use
        finally:
            await wipe(fixtures, (gone, kept))
