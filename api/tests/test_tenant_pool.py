"""The tenant plumbing: `Tenant`, `TenantPool`, `PerUser`/`scoped` and `current_tenant`.

T1 of the tenancy design changes nothing a user can see: every request is the owner's, the
database role is not switched yet, and `yawmi.user_id` is only set (in the transaction of each
pool call) for the row-level security of the next step to read. The database-backed tests skip
without `TEST_DATABASE_URL` (CI sets it); the rest run on small fakes.
"""

import asyncio
import dataclasses
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import pytest
from api_harness import SECRET, auth_header, build_app, http_client, open_pool
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from yawmi.auth.tenant import TenantDep, current_tenant
from yawmi.auth.tokens import issue_access
from yawmi.db import tenant as tenant_module
from yawmi.db.pool import create_pool
from yawmi.db.tenant import OWNER_ID, PerUser, Tenant, TenantPool, scoped, tenant_db
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings

OTHER_ID = UUID("00000000-0000-7000-8000-000000000002")
THIRD_ID = UUID("00000000-0000-7000-8000-000000000003")

# raises (division by zero) unless the tenant setting of the transaction equals $1
EXPECT_TENANT = "SELECT 1 / coalesce((current_setting('yawmi.user_id', true) = $1)::int, 0)"
READ_TENANT = "SELECT current_setting('yawmi.user_id', true)"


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


def test_the_role_switch_is_off_in_this_step() -> None:
    assert tenant_module.SWITCH_ROLE is False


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

    def transaction(self) -> _Transaction:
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
    assert "set_config('yawmi.user_id'" in query
    assert args == (str(OTHER_ID),)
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


async def test_the_role_is_not_set_while_the_flag_is_off() -> None:
    pool = _FakePool()
    await TenantPool(pool, Tenant(OWNER_ID)).fetchval("SELECT 1")  # type: ignore[arg-type]
    _, query, args, _kw = pool.log[2]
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
    assert "set_config('role'" in query
    assert args == (str(user), role)


async def test_a_single_connection_standing_in_for_the_pool_is_used_as_it_is() -> None:
    """The events tests swap the app's pool for one connection that already sits in a
    transaction (it has no `acquire`): the tenant is set on it and the work runs there."""
    log: list[tuple[Any, ...]] = []
    result = await TenantPool(_Conn(log), Tenant(OWNER_ID)).fetch("SELECT 1")  # type: ignore[arg-type]
    assert result == ["row"]
    assert _kinds(log) == ["begin", "execute", "fetch", "commit"]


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


@asynccontextmanager
async def _single_connection_pool() -> AsyncIterator[asyncpg.Pool]:
    """A pool of one connection: every call reuses it, so a leaked setting could not hide."""
    async with open_pool():
        pool = await create_pool(os.environ["TEST_DATABASE_URL"], min_size=1, max_size=1)
        try:
            yield pool
        finally:
            await pool.close()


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


async def test_the_database_role_is_not_switched_in_this_step() -> None:
    async with _single_connection_pool() as pool:
        plain = await pool.fetchval("SELECT current_user")
        async with TenantPool(pool, Tenant(OTHER_ID)).acquire() as conn:
            assert await conn.fetchval("SELECT current_user") == plain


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


async def test_two_tenants_at_once_never_see_each_others_setting() -> None:
    async with open_pool() as pool:
        rounds = 15
        barrier = asyncio.Barrier(2)  # both are inside `acquire()` at the same moment

        async def work(user: UUID) -> list[str]:
            seen: list[str] = []
            db = TenantPool(pool, Tenant(user))
            for _ in range(rounds):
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


async def test_tenant_db_runs_on_the_app_pool_for_that_tenant() -> None:
    async with open_pool():
        assert await tenant_db(Tenant(THIRD_ID)).fetchval(READ_TENANT) == str(THIRD_ID)


# ---------------------------------------------------------------------------
# current_tenant
# ---------------------------------------------------------------------------


def _tenant_app() -> FastAPI:
    app = FastAPI()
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


@pytest.mark.parametrize("kind", ["web", "iphone", "watch", "service"])
async def test_current_tenant_is_the_owner_for_every_kind_of_device(kind: str) -> None:
    async with _client(_tenant_app()) as client:
        response = await client.get("/who", headers=auth_header(uuid4(), kind))
    assert response.status_code == 200
    assert response.json() == {"user": str(OWNER_ID), "owner": True}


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
