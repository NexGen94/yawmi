"""The tenant of a request, and the pool that carries it into the database.

Step T1 of the tenancy design only lays the pipes; nothing a user sees changes. Every store of a
request is built on a `TenantPool`, a stand-in for the asyncpg pool (the stores only call
`fetch`, `fetchrow`, `fetchval`, `execute`, `executemany` and `acquire` on it, as they do on
`admin._Borrowed`). It lends one connection, inside one transaction, and sets `yawmi.user_id`
for that transaction first (`set_config(..., true)` is `SET LOCAL`): the setting is there for
every statement of the call and gone when the transaction ends. Row-level security (a later
step) reads it through `yawmi.tenant_id()`.

The store's own `async with conn.transaction():` inside `acquire()` is a savepoint of the
transaction opened here, so no store changes. Do not await anything but the database inside an
`acquire()` block (an AI or push provider, say): the connection would stay in a transaction for
as long, and the pool holds only four of them.

`SWITCH_ROLE` stays off until the migration that creates the roles `yawmi_owner` and
`yawmi_user` has shipped; with it on, `acquire()` also runs `set_config('role', ...)`, so the
rows are filtered even when the connection is a superuser's.
"""

from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager, nullcontext
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import asyncpg

from yawmi.db.pool import get_pool

OWNER_ID = UUID("00000000-0000-7000-8000-000000000001")  # same literal as in migration 0005

SWITCH_ROLE = False  # turned on with the roles of migration 0005 (design T3, step T2)
OWNER_ROLE = "yawmi_owner"
USER_ROLE = "yawmi_user"

_SET_TENANT = "SELECT set_config('yawmi.user_id', $1, true)"
_SET_TENANT_AND_ROLE = "SELECT set_config('yawmi.user_id', $1, true), set_config('role', $2, true)"


@dataclass(frozen=True)
class Tenant:
    """The user a request acts for."""

    user_id: UUID

    @property
    def is_owner(self) -> bool:
        return self.user_id == OWNER_ID


async def bind_tenant(conn: asyncpg.Connection, tenant: Tenant) -> None:
    """Set the tenant for the transaction `conn` is in (`SET LOCAL`): gone when it ends."""
    if SWITCH_ROLE:
        role = OWNER_ROLE if tenant.is_owner else USER_ROLE
        await conn.execute(_SET_TENANT_AND_ROLE, str(tenant.user_id), role)
    else:
        await conn.execute(_SET_TENANT, str(tenant.user_id))


class TenantPool:
    """Duck-types `asyncpg.Pool` for the stores, with `tenant` set in every transaction."""

    def __init__(self, pool: asyncpg.Pool, tenant: Tenant) -> None:
        self._pool = pool
        self._tenant = tenant

    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[asyncpg.Connection]:
        """One connection in one transaction with the tenant set before anything else runs."""
        lent: AbstractAsyncContextManager[asyncpg.Connection]
        lend = getattr(self._pool, "acquire", None)
        # a single connection standing in for the pool (the events tests) is used as it is
        lent = lend() if lend is not None else nullcontext(self._pool)  # type: ignore[arg-type]
        async with lent as conn, conn.transaction():
            await bind_tenant(conn, self._tenant)
            yield conn

    async def fetch(self, query: str, *args: Any, **kwargs: Any) -> list[asyncpg.Record]:
        async with self.acquire() as conn:
            return await conn.fetch(query, *args, **kwargs)

    async def fetchrow(self, query: str, *args: Any, **kwargs: Any) -> asyncpg.Record | None:
        async with self.acquire() as conn:
            return await conn.fetchrow(query, *args, **kwargs)

    async def fetchval(self, query: str, *args: Any, **kwargs: Any) -> Any:
        async with self.acquire() as conn:
            return await conn.fetchval(query, *args, **kwargs)

    async def execute(self, query: str, *args: Any, **kwargs: Any) -> str:
        async with self.acquire() as conn:
            return await conn.execute(query, *args, **kwargs)

    async def executemany(self, command: str, args: Any, **kwargs: Any) -> None:
        async with self.acquire() as conn:
            await conn.executemany(command, args, **kwargs)


def tenant_db(tenant: Tenant, *, pool: asyncpg.Pool | None = None) -> TenantPool:
    """A `TenantPool` for `tenant` over the app's pool (or over `pool`, for code that was handed
    one: the reminder loop, the admin commands)."""
    return TenantPool(pool if pool is not None else get_pool(), tenant)


class PerUser[T]:
    """Tests: one store per user, made by `factory` on first use, so users never share state."""

    def __init__(self, factory: Callable[[], T]) -> None:
        self._factory = factory
        self._stores: dict[UUID, T] = {}

    def for_user(self, user_id: UUID) -> T:
        if user_id not in self._stores:
            self._stores[user_id] = self._factory()
        return self._stores[user_id]


def scoped[T](injected: T | PerUser[T] | None, tenant: Tenant) -> T | None:
    """A store injected into the app, for `tenant`: a `PerUser` yields that user's instance, any
    other store (or `None`, nothing injected) is returned as it is."""
    if isinstance(injected, PerUser):
        return injected.for_user(tenant.user_id)
    return injected
