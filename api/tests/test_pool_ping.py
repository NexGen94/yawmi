"""The readiness probe asks the database through `db/pool.py` (W16, CI round 2).

`get_pool()` may be called only from `db/pool.py` and `db/tenant.py` (the tenant isolation guard in
`tests/test_tenant_pool.py`), so `main.py` no longer reaches for the pool: `database_ready` calls
`ping`, which does the `SELECT 1` inside the pool module and tells nothing but yes or no.
"""

import asyncio
import os
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from typing import Any

import asyncpg
import pytest
from fastapi import FastAPI

from yawmi.db import pool as pool_module
from yawmi.db.pool import create_pool, ping, set_pool
from yawmi.main import database_ready


class _Conn:
    def __init__(self, behaviour: str) -> None:
        self.behaviour = behaviour
        self.queries: list[str] = []

    async def fetchval(self, query: str, *args: Any) -> Any:
        self.queries.append(query)
        if self.behaviour == "hang":
            await asyncio.sleep(30)
        if self.behaviour == "fail":
            raise asyncpg.PostgresError("password authentication failed for user yawmi_api")
        return 1


class _Pool:
    def __init__(self, behaviour: str = "ok") -> None:
        self.conn = _Conn(behaviour)
        self.behaviour = behaviour

    @asynccontextmanager
    async def _acquire(self) -> AsyncIterator[_Conn]:
        if self.behaviour == "no-connection":
            raise OSError("the database is not reachable at db.example.test:5432")
        yield self.conn

    def acquire(self) -> Any:
        return self._acquire()


@contextmanager
def installed(pool: object | None) -> Iterator[None]:
    previous = pool_module._pool
    set_pool(pool)  # type: ignore[arg-type]
    try:
        yield
    finally:
        set_pool(previous)


async def test_ping_is_true_when_the_database_answers_select_1() -> None:
    fake = _Pool()
    with installed(fake):
        assert await ping(2.0) is True
    assert fake.conn.queries == ["SELECT 1"]


async def test_ping_is_false_with_no_pool_instead_of_raising() -> None:
    with installed(None):
        assert await ping(2.0) is False


@pytest.mark.parametrize("behaviour", ["fail", "no-connection"])
async def test_ping_is_false_on_any_failure_and_returns_only_a_bool(behaviour: str) -> None:
    with installed(_Pool(behaviour)):
        answer = await ping(2.0)
    assert answer is False  # a plain bool: no exception, no message, no detail leaks out


async def test_ping_gives_up_within_its_timeout() -> None:
    with installed(_Pool("hang")):
        loop = asyncio.get_running_loop()
        started = loop.time()
        assert await ping(0.1) is False
        assert loop.time() - started < 5  # the hanging query was cut off, not waited for


def _app(*, use_db: bool) -> FastAPI:
    app = FastAPI()
    app.state.use_db = use_db
    return app


async def test_database_ready_is_true_for_an_app_with_no_database() -> None:
    with installed(None):
        assert await database_ready(_app(use_db=False)) is True


async def test_database_ready_follows_the_pool_ping() -> None:
    app = _app(use_db=True)
    with installed(_Pool()):
        assert await database_ready(app) is True
    with installed(_Pool("fail")):
        assert await database_ready(app) is False
    with installed(None):
        assert await database_ready(app) is False


async def test_ping_against_a_real_server() -> None:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("no TEST_DATABASE_URL")
    real = await create_pool(url)
    try:
        with installed(real):
            assert await ping(2.0) is True
    finally:
        await real.close()
