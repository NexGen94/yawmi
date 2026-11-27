"""The test database at the latest migration, and pools that write fixtures as the owner.

Since migration 0005 every data table carries `user_id`, defaults it to `yawmi.tenant_id()` (the
transaction's `yawmi.user_id` setting) and refuses a row without one. The app sets the tenant in
every transaction (`TenantPool`); the tests' own fixture writes (rows inserted straight through a
pool to set a scene) do not go through it. `create_owner_pool` gives them the owner as the
session's default tenant, set once at connection start-up, so those rows are the owner's, as every
row was before 0005. The app's transactions set their tenant (and their role) on top of it, so a
route still runs exactly as in production; only fixture code relies on the default.

`create_api_pool` is the other side: a pool whose sessions run as `yawmi_api` (`SET SESSION
AUTHORIZATION`, so `session_user` is the API role, not the superuser the tests connect as), with
no default tenant, as the app's pool is in production. The route test harnesses install it as
the app's pool and build their Postgres stores on `owner_db()` (a `TenantPool` over it for the
owner), so every statement a store runs goes through the real role switch: `yawmi_api` holds no
privilege on the owned tables since 0005, so a statement that bypassed `TenantPool` would fail.

`ensure_latest_schema` replaces the per-file helpers that applied 0001 to 0003 (or 0004) by hand
when a table was missing: a schema below the latest migration is rebuilt from scratch with every
file, as a psql loader applies them, so no test runs on a schema without row-level security.
"""

import os
from pathlib import Path
from typing import Any

import asyncpg

from yawmi.db.pool import get_pool, set_pool
from yawmi.db.tenant import OWNER_ID, Tenant, TenantPool

MIGRATIONS = Path(__file__).resolve().parents[1] / "db" / "migrations"
STUB_SQL = Path(__file__).parent / "fixtures" / "raqib_stub.sql"
LATEST = max(p.name for p in MIGRATIONS.glob("*.sql"))

OWNER_SETTINGS = {"search_path": "yawmi", "timezone": "UTC", "yawmi.user_id": str(OWNER_ID)}


async def create_owner_pool(dsn: str, **kwargs: Any) -> asyncpg.Pool:
    """A pool like the app's (`yawmi.db.pool.create_pool`) whose sessions default to the owner."""
    kwargs.setdefault("min_size", 1)
    kwargs.setdefault("max_size", 4)
    return await asyncpg.create_pool(dsn, server_settings=OWNER_SETTINGS, **kwargs)


async def _as_api(connection: asyncpg.Connection) -> None:
    await connection.execute("SET SESSION AUTHORIZATION yawmi_api")


async def create_api_pool(dsn: str, **kwargs: Any) -> asyncpg.Pool:
    """A pool like the app's in production: sessions of `yawmi_api`, no tenant set."""
    kwargs.setdefault("min_size", 1)
    kwargs.setdefault("max_size", 4)
    return await asyncpg.create_pool(
        dsn, setup=_as_api, server_settings={"search_path": "yawmi", "timezone": "UTC"}, **kwargs
    )


async def install_api_pool() -> asyncpg.Pool:
    """A `create_api_pool` on `TEST_DATABASE_URL`, set as the app's pool (`set_pool`)."""
    pool = await create_api_pool(os.environ["TEST_DATABASE_URL"])
    set_pool(pool)
    return pool


async def uninstall_api_pool(pool: asyncpg.Pool) -> None:
    set_pool(None)
    await pool.close()


def owner_db(fallback: asyncpg.Pool | None = None) -> TenantPool:
    """The owner's tenant over the app's pool (`set_pool`): what the app's factories build. A
    suite that installs no app pool (the admin import, the parity check: system paths over the
    pool they are handed) passes its own pool as `fallback`."""
    try:
        pool = get_pool()
    except RuntimeError:
        if fallback is None:
            raise
        pool = fallback
    return TenantPool(pool, Tenant(OWNER_ID))


async def is_latest(db: asyncpg.Pool | asyncpg.Connection) -> bool:
    if not await db.fetchval("SELECT to_regclass('yawmi.schema_migrations') IS NOT NULL"):
        return False
    return bool(
        await db.fetchval("SELECT 1 FROM yawmi.schema_migrations WHERE filename = $1", LATEST)
    )


async def ensure_latest_schema(db: asyncpg.Pool | asyncpg.Connection) -> None:
    """The raqib stub, and every migration when the latest one is not recorded yet."""
    await db.execute(STUB_SQL.read_text(encoding="utf-8"))
    if await is_latest(db):
        return
    await db.execute("DROP SCHEMA IF EXISTS yawmi CASCADE")
    await db.execute("DROP SCHEMA IF EXISTS yawmi_ro CASCADE")
    for path in sorted(MIGRATIONS.glob("*.sql")):
        await db.execute(path.read_text(encoding="utf-8"))
        await db.execute(
            "INSERT INTO yawmi.schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING",
            path.name,
        )
