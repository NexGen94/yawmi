"""asyncpg connection pool: created in the app lifespan, read through `get_pool()`."""

import asyncio

import asyncpg

_pool: asyncpg.Pool | None = None


async def create_pool(dsn: str, *, min_size: int = 1, max_size: int = 4) -> asyncpg.Pool:
    """Open a pool whose connections use schema `yawmi` and UTC (`timestamptz` always).

    `max_size` stays below the role's `CONNECTION LIMIT 5` (0002): the fifth connection is kept
    for `yawmi-admin` and for loader 2's checks while the API is up.
    """
    return await asyncpg.create_pool(
        dsn,
        min_size=min_size,
        max_size=max_size,
        server_settings={"search_path": "yawmi", "timezone": "UTC"},
    )


def set_pool(pool: asyncpg.Pool | None) -> None:
    """Store (or clear, with `None`) the pool created in the app lifespan."""
    global _pool
    _pool = pool


def get_pool() -> asyncpg.Pool:
    """Return the pool stored by `set_pool`; fail loudly if the lifespan has not set one."""
    if _pool is None:
        raise RuntimeError("database pool is not initialised: call set_pool() in the app lifespan")
    return _pool


async def ping(timeout: float) -> bool:
    """Whether the stored pool answers a `SELECT 1` within `timeout` seconds.

    The readiness probe's question, asked here because only this module and `db/tenant.py` may
    reach the pool (`tests/test_tenant_pool.py`). Any failure (no pool yet, no connection, a
    refused login, a hung query) is `False`; the answer carries no detail.
    """
    try:
        async with asyncio.timeout(timeout), get_pool().acquire() as conn:
            await conn.fetchval("SELECT 1")
    except Exception:  # noqa: BLE001  # any failure means not ready; nothing about it is returned
        return False
    return True
