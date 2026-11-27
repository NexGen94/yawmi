"""The tenant plumbing: `Tenant`, `TenantPool`, `PerUser`/`scoped` and `current_tenant`.

T1 of the tenancy design changed nothing a user can see: every request is the owner's, and
`yawmi.user_id` is set in the transaction of each pool call. Since T2 (migration 0005) that
setting is what row-level security reads, and the role is switched with it (`SWITCH_ROLE`). The database-backed tests skip
without `TEST_DATABASE_URL` (CI sets it); the rest run on small fakes.
"""

import asyncio
import dataclasses
import os
import re
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import asyncpg
import pytest
from api_harness import SECRET, auth_header, build_app, http_client, open_pool
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

import yawmi
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.tenant import TenantDep, current_tenant
from yawmi.auth.tokens import issue_access
from yawmi.auth.users import InMemoryUsersStore
from yawmi.db import tenant as tenant_module
from yawmi.db.pool import set_pool
from yawmi.db.tenant import OWNER_ID, PerUser, Tenant, TenantPool, scoped, tenant_db
from yawmi.imports.mirror import read_mirror_bundle
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings

OTHER_ID = UUID("00000000-0000-7000-8000-000000000002")
THIRD_ID = UUID("00000000-0000-7000-8000-000000000003")

# raises (division by zero) unless the tenant setting of the transaction equals $1
EXPECT_TENANT = "SELECT 1 / coalesce((current_setting('yawmi.user_id', true) = $1)::int, 0)"
READ_TENANT = "SELECT current_setting('yawmi.user_id', true)"
# the third argument of set_config is `is_local`: `false` would make the setting last for the
# whole session, so it would leak to the next user of a pooled connection
LOCAL_USER_SETTING = re.compile(r"set_config\('yawmi\.user_id',\s*\$1,\s*true\)")
LOCAL_ROLE_SETTING = re.compile(r"set_config\('role',\s*\$2,\s*true\)")


# ---------------------------------------------------------------------------
# Tenant and the owner
# ---------------------------------------------------------------------------


def test_the_owner_id_is_the_reserved_literal() -> None:
    assert OWNER_ID == UUID("00000000-0000-7000-8000-000000000001")


def test_a_tenant_is_the_owner_only_with_the_reserved_id() -> None:
    assert Tenant(OWNER_ID).is_owner is True
    assert Tenant(OTHER_ID).is_owner is False


def test_a_tenant_is_frozen_and_compares_by_user() -> None:
    tenant = Tenant(OTHER_ID)
    with pytest.raises(dataclasses.FrozenInstanceError):
        tenant.user_id = OWNER_ID  # type: ignore[misc]
    assert Tenant(OTHER_ID) == tenant
    assert Tenant(OWNER_ID) != tenant


def test_the_role_switch_is_on_since_migration_0005() -> None:
    """Specification change (T2): the roles exist since 0005, so every tenant transaction now
    switches to `yawmi_owner` or `yawmi_user` (it was off in T1)."""
    assert tenant_module.SWITCH_ROLE is True


# ---------------------------------------------------------------------------
# PerUser and scoped
# ---------------------------------------------------------------------------


class _Store:
    pass


def test_per_user_builds_one_instance_per_user() -> None:
    made: list[_Store] = []

    def factory() -> _Store:
        made.append(_Store())
        return made[-1]

    per_user = PerUser(factory)
    first = per_user.for_user(OWNER_ID)
    assert per_user.for_user(OWNER_ID) is first
    second = per_user.for_user(OTHER_ID)
    assert second is not first
    assert per_user.for_user(OTHER_ID) is second
    assert made == [first, second]  # built lazily: once for each user that asked


def test_scoped_resolves_a_per_user_store_to_the_tenants_instance() -> None:
    per_user = PerUser(_Store)
    assert scoped(per_user, Tenant(OWNER_ID)) is per_user.for_user(OWNER_ID)
    assert scoped(per_user, Tenant(OTHER_ID)) is per_user.for_user(OTHER_ID)
    assert scoped(per_user, Tenant(OWNER_ID)) is not scoped(per_user, Tenant(OTHER_ID))


def test_scoped_passes_any_other_store_through_unchanged() -> None:
    store = _Store()
    assert scoped(store, Tenant(OWNER_ID)) is store
    assert scoped(store, Tenant(OTHER_ID)) is store
    assert scoped(None, Tenant(OWNER_ID)) is None


def test_scoped_keeps_a_falsy_store_a_store() -> None:
    class Empty(list[int]):
        pass

    empty = Empty()
    assert not empty
    assert scoped(empty, Tenant(OWNER_ID)) is empty


# ---------------------------------------------------------------------------
# TenantPool on a fake pool: what it sends, in which order
# ---------------------------------------------------------------------------


class _Transaction:
    def __init__(self, log: list[tuple[Any, ...]]) -> None:
        self._log = log

    async def __aenter__(self) -> None:
        self._log.append(("begin",))

    async def __aexit__(self, *exc: object) -> None:
        self._log.append(("rollback" if exc[0] else "commit",))


class _Conn:
    def __init__(self, log: list[tuple[Any, ...]]) -> None:
        self.log = log

    def transaction(self, **_options: Any) -> _Transaction:
        return _Transaction(self.log)

    async def execute(self, query: str, *args: Any, **kwargs: Any) -> str:
        self.log.append(("execute", query, args, kwargs))
        return "OK"

    async def executemany(self, query: str, args: Any, **kwargs: Any) -> None:
        self.log.append(("executemany", query, list(args), kwargs))

    async def fetch(self, query: str, *args: Any, **kwargs: Any) -> list[Any]:
        self.log.append(("fetch", query, args, kwargs))
        return ["row"]

    async def fetchrow(self, query: str, *args: Any, **kwargs: Any) -> Any:
        self.log.append(("fetchrow", query, args, kwargs))
        return "row"

    async def fetchval(self, query: str, *args: Any, **kwargs: Any) -> Any:
        self.log.append(("fetchval", query, args, kwargs))
        return 42


class _FakePool:
    def __init__(self) -> None:
        self.log: list[tuple[Any, ...]] = []
        self.lent = 0

    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[_Conn]:
        self.lent += 1
        self.log.append(("acquire",))
        try:
            yield _Conn(self.log)
        finally:
            self.log.append(("release",))


def _kinds(log: list[tuple[Any, ...]]) -> list[str]:
    return [entry[0] for entry in log]


async def test_acquire_lends_one_connection_in_one_transaction_with_the_tenant_set_first() -> None:
    pool = _FakePool()
    async with TenantPool(pool, Tenant(OTHER_ID)).acquire() as conn:  # type: ignore[arg-type]
        await conn.fetchval("SELECT 1")
    assert _kinds(pool.log) == ["acquire", "begin", "execute", "fetchval", "commit", "release"]
    _, query, args, _kw = pool.log[2]
    assert LOCAL_USER_SETTING.search(query), query  # `true`: local to the transaction
    assert args == (str(OTHER_ID), "yawmi_user")  # T2: the role is switched with the tenant
    assert pool.lent == 1


async def test_a_failing_block_rolls_the_transaction_back_and_releases_the_connection() -> None:
    pool = _FakePool()
    with pytest.raises(RuntimeError):
        async with TenantPool(pool, Tenant(OWNER_ID)).acquire():  # type: ignore[arg-type]
            raise RuntimeError("boom")
    assert _kinds(pool.log)[-2:] == ["rollback", "release"]


@pytest.mark.parametrize(
    ("method", "args", "expected"),
    [
        ("fetch", ("SELECT 1", 1), ["row"]),
        ("fetchrow", ("SELECT 1", 1), "row"),
        ("fetchval", ("SELECT 1", 1), 42),
        ("execute", ("DELETE FROM t WHERE a = $1", 1), "OK"),
    ],
)
async def test_each_shortcut_runs_through_acquire_and_returns_the_result(
    method: str, args: tuple[Any, ...], expected: Any
) -> None:
    pool = _FakePool()
    result = await getattr(TenantPool(pool, Tenant(OWNER_ID)), method)(*args)  # type: ignore[arg-type]
    assert result == expected
    assert _kinds(pool.log) == ["acquire", "begin", "execute", method, "commit", "release"]
    assert pool.log[3][1:3] == (args[0], args[1:])


async def test_executemany_runs_through_acquire() -> None:
    pool = _FakePool()
    await TenantPool(pool, Tenant(OWNER_ID)).executemany(  # type: ignore[arg-type]
        "INSERT INTO t VALUES ($1)", [(1,), (2,)]
    )
    assert _kinds(pool.log) == ["acquire", "begin", "execute", "executemany", "commit", "release"]
    assert pool.log[3][1:3] == ("INSERT INTO t VALUES ($1)", [(1,), (2,)])


async def test_the_timeout_keyword_reaches_the_connection() -> None:
    pool = _FakePool()
    await TenantPool(pool, Tenant(OWNER_ID)).fetch("SELECT 1", timeout=5.0)  # type: ignore[arg-type]
    assert pool.log[3][3] == {"timeout": 5.0}


async def test_the_role_is_not_set_while_the_flag_is_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tenant_module, "SWITCH_ROLE", False)
    pool = _FakePool()
    await TenantPool(pool, Tenant(OWNER_ID)).fetchval("SELECT 1")  # type: ignore[arg-type]
    _, query, args, _kw = pool.log[2]
    assert LOCAL_USER_SETTING.search(query), query
    assert "role" not in query
    assert args == (str(OWNER_ID),)


@pytest.mark.parametrize(("user", "role"), [(OWNER_ID, "yawmi_owner"), (OTHER_ID, "yawmi_user")])
async def test_with_the_flag_on_the_role_follows_the_tenant(
    monkeypatch: pytest.MonkeyPatch, user: UUID, role: str
) -> None:
    monkeypatch.setattr(tenant_module, "SWITCH_ROLE", True)
    pool = _FakePool()
    await TenantPool(pool, Tenant(user)).fetchval("SELECT 1")  # type: ignore[arg-type]
    _, query, args, _kw = pool.log[2]
    assert LOCAL_USER_SETTING.search(query), query
    assert LOCAL_ROLE_SETTING.search(query), query
    assert args == (str(user), role)


async def test_tenant_db_wraps_the_app_pool(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = _FakePool()
    monkeypatch.setattr(tenant_module, "get_pool", lambda: fake)
    wrapped = tenant_db(Tenant(OTHER_ID))
    assert isinstance(wrapped, TenantPool)
    await wrapped.fetchval("SELECT 1")
    assert fake.lent == 1


def test_tenant_db_fails_loudly_without_a_pool() -> None:
    with pytest.raises(RuntimeError, match="not initialised"):
        tenant_db(Tenant(OWNER_ID))


# ---------------------------------------------------------------------------
# TenantPool on Postgres: the setting really is there, and really goes away
# ---------------------------------------------------------------------------


async def _keep_session(connection: asyncpg.Connection) -> None:
    """The pool's `reset` hook, doing nothing."""


@asynccontextmanager
async def _sized_pool(size: int) -> AsyncIterator[asyncpg.Pool]:
    """A pool of exactly `size` connections (1 forces every call onto the same one).

    asyncpg resets a connection when the pool takes it back (`RESET ALL`), which would hide a
    session-level setting that leaked out of a block. The tests turn that reset off, as a
    connection pooler that shares sessions would: only a transaction-local setting survives
    this, which is what `TenantPool` relies on.
    """
    async with open_pool():
        pool = await asyncpg.create_pool(
            os.environ["TEST_DATABASE_URL"],
            min_size=size,
            max_size=size,
            server_settings={"search_path": "yawmi", "timezone": "UTC"},
            reset=_keep_session,
        )
        try:
            yield pool
        finally:
            await pool.close()


def _single_connection_pool() -> AbstractAsyncContextManager[asyncpg.Pool]:
    return _sized_pool(1)


async def test_the_setting_is_visible_inside_acquire_and_gone_after_it() -> None:
    async with _single_connection_pool() as pool:
        db = TenantPool(pool, Tenant(OTHER_ID))
        async with db.acquire() as conn:
            assert await conn.fetchval(READ_TENANT) == str(OTHER_ID)
        assert await pool.fetchval(READ_TENANT) in (None, "")


async def test_the_setting_is_visible_inside_each_shortcut_method() -> None:
    async with _single_connection_pool() as pool:
        db = TenantPool(pool, Tenant(OTHER_ID))
        uid = str(OTHER_ID)
        assert await db.fetchval(READ_TENANT) == uid
        assert (await db.fetchrow(READ_TENANT))[0] == uid
        assert [r[0] for r in await db.fetch(READ_TENANT)] == [uid]
        await db.execute(EXPECT_TENANT, uid)
        await db.executemany(EXPECT_TENANT, [(uid,), (uid,)])
        assert await pool.fetchval(READ_TENANT) in (None, "")  # and none of them leaked


async def test_the_negative_control_fails_without_the_tenant() -> None:
    """`EXPECT_TENANT` really raises when the setting is missing (the tests above could not
    fail otherwise)."""
    async with _single_connection_pool() as pool:
        with pytest.raises(asyncpg.DivisionByZeroError):
            await pool.execute(EXPECT_TENANT, str(OTHER_ID))


async def test_the_setting_is_gone_after_a_failing_block_too() -> None:
    async with _single_connection_pool() as pool:
        db = TenantPool(pool, Tenant(OTHER_ID))
        with pytest.raises(RuntimeError):
            async with db.acquire() as conn:
                assert await conn.fetchval(READ_TENANT) == str(OTHER_ID)
                raise RuntimeError("boom")
        assert await pool.fetchval(READ_TENANT) in (None, "")


@pytest.mark.parametrize(("user", "role"), [(OWNER_ID, "yawmi_owner"), (OTHER_ID, "yawmi_user")])
async def test_the_database_role_follows_the_tenant_and_ends_with_the_block(
    user: UUID, role: str
) -> None:
    """Specification change (T2): the role is switched inside `acquire()`, even on a superuser's
    connection (which row-level security would not filter), and is back to plain after it."""
    async with _single_connection_pool() as pool:
        plain = await pool.fetchval("SELECT current_user")
        async with TenantPool(pool, Tenant(user)).acquire() as conn:
            assert await conn.fetchval("SELECT current_user") == role
        assert await pool.fetchval("SELECT current_user") == plain


async def test_a_nested_transaction_inside_acquire_is_a_savepoint() -> None:
    async with _single_connection_pool() as pool:
        db = TenantPool(pool, Tenant(OTHER_ID))
        async with db.acquire() as conn:
            await conn.execute("CREATE TEMP TABLE tenant_probe (x int) ON COMMIT DROP")
            await conn.execute("INSERT INTO tenant_probe VALUES (1)")
            outer = await conn.fetchval("SELECT txid_current()")
            async with conn.transaction():  # the stores' own transaction: a savepoint here
                assert await conn.fetchval("SELECT txid_current()") == outer
                await conn.execute("INSERT INTO tenant_probe VALUES (2)")
            with pytest.raises(RuntimeError):
                async with conn.transaction():
                    await conn.execute("INSERT INTO tenant_probe VALUES (3)")
                    raise RuntimeError("roll the savepoint back")
            assert await conn.fetchval(READ_TENANT) == str(OTHER_ID)  # still set after both
            rows = await conn.fetch("SELECT x FROM tenant_probe ORDER BY x")
            assert [r["x"] for r in rows] == [1, 2]  # 3 went with its savepoint, 1 and 2 stayed


@pytest.mark.parametrize("size", [1, 2])
async def test_interleaved_tenants_leave_no_setting_on_the_pooled_connection(size: int) -> None:
    """Two tenants work in turns, and a plain reader (no tenant) runs between and during their
    blocks: whatever connection it gets, it must never see a tenant's setting. With a session
    level setting (`set_config(..., false)`) the reader sees the last tenant's id."""
    async with _sized_pool(size) as pool, asyncio.timeout(30):
        rounds = 25
        stop = asyncio.Event()

        async def tenant_work(user: UUID) -> list[str]:
            seen: list[str] = []
            db = TenantPool(pool, Tenant(user))
            for _ in range(rounds):
                async with db.acquire() as conn:
                    seen.append(await conn.fetchval(READ_TENANT))
                    await conn.execute("SELECT pg_sleep(0.002)")
                    seen.append(await conn.fetchval(READ_TENANT))
                await asyncio.sleep(0)  # let the other tenant and the reader in
            return seen

        async def plain_reader() -> list[str | None]:
            seen: list[str | None] = []
            while not stop.is_set():
                seen.append(await pool.fetchval(READ_TENANT))
                await asyncio.sleep(0)
            return seen

        reader = asyncio.create_task(plain_reader())
        first, second = await asyncio.gather(tenant_work(OWNER_ID), tenant_work(OTHER_ID))
        stop.set()
        outside = await reader
        assert set(first) == {str(OWNER_ID)}
        assert set(second) == {str(OTHER_ID)}
        assert outside, "the reader never ran"
        assert set(outside) <= {None, ""}, f"a tenant setting leaked out of its block: {outside}"
        assert await pool.fetchval(READ_TENANT) in (None, "")


async def test_two_tenants_inside_acquire_at_the_same_time_see_only_their_own() -> None:
    async with _sized_pool(2) as pool, asyncio.timeout(30):
        barrier = asyncio.Barrier(2)  # both are inside `acquire()` at the same moment

        async def work(user: UUID) -> list[str]:
            seen: list[str] = []
            db = TenantPool(pool, Tenant(user))
            for _ in range(15):
                async with db.acquire() as conn:
                    await barrier.wait()
                    seen.append(await conn.fetchval(READ_TENANT))
                    await conn.execute("SELECT pg_sleep(0.005)")
                    seen.append(await conn.fetchval(READ_TENANT))
                    await barrier.wait()
            return seen

        first, second = await asyncio.gather(work(OWNER_ID), work(OTHER_ID))
        assert set(first) == {str(OWNER_ID)}
        assert set(second) == {str(OTHER_ID)}


async def test_a_task_cancelled_inside_acquire_leaves_no_setting_behind() -> None:
    async with _single_connection_pool() as pool, asyncio.timeout(30):
        inside = asyncio.Event()

        async def hold() -> None:
            async with TenantPool(pool, Tenant(OTHER_ID)).acquire() as conn:
                assert await conn.fetchval(READ_TENANT) == str(OTHER_ID)
                inside.set()
                await asyncio.sleep(60)

        task = asyncio.create_task(hold())
        await inside.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert await pool.fetchval(READ_TENANT) in (None, "")


async def test_tenant_db_runs_on_the_app_pool_for_that_tenant() -> None:
    async with open_pool():
        assert await tenant_db(Tenant(THIRD_ID)).fetchval(READ_TENANT) == str(THIRD_ID)


# ---------------------------------------------------------------------------
# current_tenant
# ---------------------------------------------------------------------------


def _tenant_app() -> FastAPI:
    app = FastAPI()
    app.state.devices = InMemoryDeviceStore()
    app.state.users = InMemoryUsersStore()  # since step T3 the tenant's user must exist
    app.state.settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
    )

    @app.get("/who")
    async def who(tenant: TenantDep) -> dict[str, Any]:
        return {"user": str(tenant.user_id), "owner": tenant.is_owner}

    return app


@asynccontextmanager
async def _client(app: FastAPI) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.mark.parametrize("kind", ["web", "iphone", "watch"])
async def test_current_tenant_is_the_owner_for_every_kind_of_user_device(kind: str) -> None:
    app = _tenant_app()
    # step T3 (S8): every request reads its device, so the device must exist (it is the owner's)
    device_id = await app.state.devices.create_device("phone", kind, "hash", OWNER_ID)
    async with _client(app) as client:
        response = await client.get("/who", headers=auth_header(device_id, kind))
    assert response.status_code == 200
    assert response.json() == {"user": str(OWNER_ID), "owner": True}


async def test_current_tenant_refuses_a_user_device_it_does_not_know() -> None:
    async with _client(_tenant_app()) as client:
        response = await client.get("/who", headers=auth_header(uuid4(), "web"))
    assert response.status_code == 401


async def test_current_tenant_is_the_owner_for_a_live_service_token() -> None:
    app = _tenant_app()
    device_id = await app.state.devices.create_device("tool", "service", "hash", OWNER_ID)
    async with _client(app) as client:
        response = await client.get("/who", headers=auth_header(device_id, "service"))
    assert response.status_code == 200
    assert response.json() == {"user": str(OWNER_ID), "owner": True}


async def test_current_tenant_refuses_a_revoked_service_token() -> None:
    """The check `current_device` makes (a service token has no refresh, so revocation is
    looked up on every request) holds on a route that carries only `TenantDep`."""
    app = _tenant_app()
    device_id = await app.state.devices.create_device("tool", "service", "hash", OWNER_ID)
    headers = auth_header(device_id, "service")
    async with _client(app) as client:
        assert (await client.get("/who", headers=headers)).status_code == 200
        await app.state.devices.revoke(device_id)
        response = await client.get("/who", headers=headers)
    assert response.status_code == 401
    assert response.json() == {"detail": "غير مصرّح"}


async def test_current_tenant_refuses_a_service_token_of_an_unknown_device() -> None:
    async with _client(_tenant_app()) as client:
        response = await client.get("/who", headers=auth_header(uuid4(), "service"))
    assert response.status_code == 401


async def test_current_tenant_rejects_a_request_without_a_token() -> None:
    async with _client(_tenant_app()) as client:
        response = await client.get("/who")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json() == {"detail": "غير مصرّح"}


@pytest.mark.parametrize(
    "token",
    [
        "not-a-jwt",
        issue_access(uuid4(), "web", "a-different-secret-0123456789-0123456789", 3600),
        issue_access(uuid4(), "web", SECRET, -10),  # expired
    ],
)
async def test_current_tenant_rejects_a_bad_token_like_every_other_route(token: str) -> None:
    async with _client(_tenant_app()) as client:
        response = await client.get("/who", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert response.json() == {"detail": "غير مصرّح"}


def test_tenant_dep_is_the_current_tenant_dependency() -> None:
    assert current_tenant.__name__ == "current_tenant"


# ---------------------------------------------------------------------------
# The factories use `scoped`
# ---------------------------------------------------------------------------


async def test_a_route_gets_the_per_user_store_of_the_requests_tenant() -> None:
    made: list[InMemoryPrefsStore] = []

    def factory() -> InMemoryPrefsStore:
        made.append(InMemoryPrefsStore())
        return made[-1]

    app = build_app(lambda a: setattr(a.state, "prefs", PerUser(factory)))
    headers = auth_header(uuid4(), "web")
    async with http_client(app) as client:
        patched = await client.patch("/v1/settings", json={"mission": "x"}, headers=headers)
        assert patched.status_code == 200, patched.text
        again = await client.get("/v1/settings", headers=headers)
    assert again.status_code == 200
    assert len(made) == 1  # one store, the owner's, behind both requests
    assert (await made[0].get()).model_dump() == again.json()


# ---------------------------------------------------------------------------
# The mirror read binds the owner tenant for the goal edits it reads
# ---------------------------------------------------------------------------


class _EmptyConn(_Conn):
    async def fetch(self, query: str, *args: Any, **kwargs: Any) -> list[Any]:
        self.log.append(("fetch", query, args, kwargs))
        return []


class _EmptyMirrorPool(_FakePool):
    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[_Conn]:
        self.log.append(("acquire",))
        yield _EmptyConn(self.log)


async def test_the_mirror_read_sets_the_owner_before_it_reads_the_goal_edits() -> None:
    """`goal_edits` is an owned table: its read inside the snapshot of `read_mirror_bundle` must
    run with the owner's tenant set (the `raqib.*` reads need none)."""
    pool = _EmptyMirrorPool()
    await read_mirror_bundle(pool)  # type: ignore[arg-type]
    kinds = _kinds(pool.log)
    first_fetch = kinds.index("fetch")
    bound = [
        i for i, e in enumerate(pool.log) if e[0] == "execute" and LOCAL_USER_SETTING.search(e[1])
    ]
    assert bound, "the tenant was never set"
    assert bound[0] < first_fetch
    assert pool.log[bound[0]][2] == (str(OWNER_ID), "yawmi_owner")  # T2: and the owner's role
    assert "goal_edits" in pool.log[first_fetch][1]  # the first read is the edits, under the tenant


# ---------------------------------------------------------------------------
# No request-scoped store is built on the raw pool
# ---------------------------------------------------------------------------

YAWMI_ROOT = Path(yawmi.__file__).parent
# the only files that may call `get_pool()`: its definition, the tenant helper that wraps it, and
# the parity check, which reads the pool only to put it back afterwards
GET_POOL_ALLOWED = {"db/pool.py", "db/tenant.py", "imports/parity.py"}
# `Asyncpg*(pool)` outside a tenant pool: the device store (device auth, pairing, revoke: system
# paths with no tenant) and the goals source composing readers over the pool it was given
RAW_POOL_ALLOWED = {
    ("admin.py", "AsyncpgDeviceStore"),
    ("admin.py", "AsyncpgUsersStore"),  # step T3: users and owner claims are system tables
    ("main.py", "AsyncpgDeviceStore"),
    ("main.py", "AsyncpgUsersStore"),
    ("goals/source.py", "AsyncpgGoalsReader"),
    ("goals/source.py", "AsyncpgTodayReader"),
    ("goals/source.py", "AsyncpgMirrorReader"),
}


def test_get_pool_is_called_only_by_the_allowed_system_paths() -> None:
    callers = {
        path.relative_to(YAWMI_ROOT).as_posix()
        for path in YAWMI_ROOT.rglob("*.py")
        if re.search(r"\bget_pool\(", path.read_text(encoding="utf-8"))
    }
    assert callers == GET_POOL_ALLOWED


def test_no_store_is_built_on_a_raw_pool_outside_the_system_paths() -> None:
    found = {
        (path.relative_to(YAWMI_ROOT).as_posix(), match)
        for path in YAWMI_ROOT.rglob("*.py")
        for match in re.findall(
            r"\b(Asyncpg\w+)\(\s*(?:pool|self\._pool|get_pool\(\))",
            path.read_text(encoding="utf-8"),
        )
    }
    assert found == RAW_POOL_ALLOWED


class _GuardConn:
    def __init__(self, pool: "_GuardPool") -> None:
        self._pool = pool
        self._tenant: str | None = None

    def transaction(self, **_options: Any) -> _Transaction:
        return _Transaction([])

    async def execute(self, query: str, *args: Any, **_kw: Any) -> str:
        if LOCAL_USER_SETTING.search(query):
            self._tenant = args[0]
            self._pool.tenants.add(args[0])
        elif self._tenant is None:
            self._pool.raw.append(query)
        return "OK"

    async def _read(self, query: str) -> None:
        if self._tenant is None:
            self._pool.raw.append(query)
        else:
            self._pool.reads += 1

    async def fetch(self, query: str, *args: Any, **_kw: Any) -> list[Any]:
        await self._read(query)
        return []

    async def fetchrow(self, query: str, *args: Any, **_kw: Any) -> Any:
        await self._read(query)

    async def fetchval(self, query: str, *args: Any, **_kw: Any) -> Any:
        await self._read(query)


class _GuardPool:
    """The app's pool for one test: every statement that does not run on a connection with the
    tenant set is recorded in `raw`."""

    def __init__(self) -> None:
        self.raw: list[str] = []
        self.tenants: set[str] = set()
        self.reads = 0

    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[_GuardConn]:
        yield _GuardConn(self)

    async def _raw(self, query: str) -> None:
        self.raw.append(query)

    async def fetch(self, query: str, *args: Any, **_kw: Any) -> list[Any]:
        await self._raw(query)
        return []

    async def fetchrow(self, query: str, *args: Any, **_kw: Any) -> Any:
        await self._raw(query)

    async def fetchval(self, query: str, *args: Any, **_kw: Any) -> Any:
        await self._raw(query)

    async def execute(self, query: str, *args: Any, **_kw: Any) -> str:
        await self._raw(query)
        return "OK"


async def test_every_get_route_reaches_the_database_only_through_a_tenant() -> None:
    """The routes run on a pool that records any statement sent without the tenant set: the
    factories must all build their stores on `tenant_db(...)`, never on the raw pool."""
    guard = _GuardPool()
    app = build_app(lambda a: None)  # no store injected: every factory takes its Postgres branch
    paths = sorted(
        path for path, ops in app.openapi()["paths"].items() if "get" in ops and "{" not in path
    )
    assert len(paths) >= 15, paths
    set_pool(cast(Any, guard))
    try:
        headers = auth_header(uuid4(), "web")
        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            for path in paths:
                await client.get(path, headers=headers)
    finally:
        set_pool(None)
    assert guard.raw == []
    assert guard.tenants == {str(OWNER_ID)}
    assert guard.reads >= 10  # the routes did reach the (guarded) database
