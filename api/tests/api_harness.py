"""Shared pieces of the API tests that run on both the in-memory and the Postgres backend.

`open_backend` yields a backend of either kind (the Postgres one is skipped without
`TEST_DATABASE_URL`, and is a failure in CI), `build_app` and `http_client` make the app and a
client over it, and `auth_header` is a user device's bearer token (the owner's unless `user_id`
says otherwise). `open_api_login` installs a pool that logs in as `yawmi_api` itself.
"""

import os
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

import asyncpg
import httpx
import pytest
from db_schema import create_api_pool, create_owner_pool, ensure_latest_schema
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.deps import Device
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.tokens import issue_access
from yawmi.db.pool import get_pool, set_pool
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
IN_CI = bool(os.environ.get("CI"))


class TokenDevices(InMemoryDeviceStore):
    """For route tests, not device-auth tests: their tokens name random device ids, so a device
    this store has not seen is taken as a live device of the owner (of kind `service`, which
    every route accepts the token's own kind for). Registered devices behave exactly as in
    `InMemoryDeviceStore`, revocation included. Since step T3 every request reads its device
    (`current_tenant`); the auth tests (`test_auth`, `test_account`, `test_tenant_pool`) keep the
    strict store, where an unknown device is a 401."""

    async def get_device(self, device_id: UUID) -> Device | None:
        known = await super().get_device(device_id)
        if known is not None:
            return known
        return Device(
            id=device_id,
            name="route test device",
            kind="service",
            refresh_hash=None,
            paired_at=self.clock(),
            revoked_at=None,
            user_id=OWNER_ID,
        )


def auth_header(device_id: UUID, kind: str = "web", user_id: UUID = OWNER_ID) -> dict[str, str]:
    token = issue_access(device_id, kind, SECRET, 3600, user_id=user_id)
    return {"Authorization": f"Bearer {token}"}


@asynccontextmanager
async def open_pool() -> AsyncIterator[asyncpg.Pool]:
    """The fixture pool on the test database (rows written as the owner), with a `yawmi_api`
    pool installed as the app's pool (`db_schema.create_api_pool`); skip or fail when there is
    no database."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not")
        pytest.skip("TEST_DATABASE_URL is not set (database tests run in CI)")
    pool = await create_owner_pool(url)
    await ensure_latest_schema(pool)
    api = await create_api_pool(url)
    set_pool(api)
    try:
        yield pool
    finally:
        set_pool(None)
        await api.close()
        await pool.close()


@asynccontextmanager
async def open_api_login() -> AsyncIterator[asyncpg.Pool]:
    """A pool that logs in as `yawmi_api` itself, as the API does in production (`session_user` is
    yawmi_api, so every role switch is checked against its real membership), installed as the
    app's pool for the block. The test databases (CI, `tools/local_pg.py`) accept a local login
    without a credential; one that does not is a skip locally and a failure in CI."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not")
        pytest.skip("TEST_DATABASE_URL is not set (database tests run in CI)")
    target = urlsplit(url)
    if not target.hostname:
        pytest.skip("TEST_DATABASE_URL has no TCP host; cannot log in as yawmi_api")
    try:
        pool = await asyncpg.create_pool(
            user="yawmi_api",
            host=target.hostname,
            port=target.port or 5432,
            database=target.path.lstrip("/"),
            min_size=1,
            max_size=4,
            server_settings={"search_path": "yawmi", "timezone": "UTC"},
        )
    except asyncpg.InvalidAuthorizationSpecificationError:
        if IN_CI:
            raise
        pytest.skip("this test database does not accept a yawmi_api login without a credential")
    try:
        previous = get_pool()
    except RuntimeError:
        previous = None
    set_pool(pool)
    try:
        yield pool
    finally:
        set_pool(previous)
        await pool.close()


@asynccontextmanager
async def open_backend(
    kind: str, memory: Callable[[], Any], postgres: Callable[[asyncpg.Pool], Any]
) -> AsyncIterator[Any]:
    """A set-up backend of `kind` (`memory` or `postgres`), cleaned up afterwards."""
    if kind == "memory":
        backend = memory()
        await backend.setup()
        try:
            yield backend
        finally:
            await backend.cleanup()
        return
    async with open_pool() as pool:
        backend = postgres(pool)
        await backend.setup()
        try:
            yield backend
        finally:
            await backend.cleanup()


def build_app(install: Callable[[FastAPI], None]) -> FastAPI:
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
    )
    app = create_app(settings=settings, devices=TokenDevices())
    install(app)
    return app


@asynccontextmanager
async def http_client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
