"""The users backends of the account tests (W15): in memory, or Postgres through a real
`yawmi_api` login. `backend` is the fixture both of `test_account_delete_api` and `test_signup` use
(registered in `conftest`)."""

import uuid
from collections.abc import AsyncIterator
from typing import Any

import asyncpg
import pytest
from api_harness import open_api_login, open_pool

from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import AsyncpgUsersStore, InMemoryUsersStore, UsersStore
from yawmi.db.pool import get_pool

# ---------------------------------------------------------------------------
# Backends
# ---------------------------------------------------------------------------


class MemoryBackend:
    kind = "memory"

    def __init__(self) -> None:
        self.devices = InMemoryDeviceStore()
        self.users = InMemoryUsersStore(devices=self.devices)
        self.rows: dict[uuid.UUID, int] = {}  # a stand-in for the owned rows of a user
        self.users.on_delete_data = lambda user_id: self.rows.pop(user_id, None)

    def track(self, sub: uuid.UUID) -> uuid.UUID:
        return sub

    async def give_data(self, user_id: uuid.UUID) -> None:
        self.rows[user_id] = 3

    async def data_rows(self, user_id: uuid.UUID) -> int:
        return self.rows.get(user_id, 0)

    async def user_row(self, sub: uuid.UUID) -> dict[str, Any] | None:
        user = await self.users.find_by_sub(sub)
        return None if user is None else {"status": user.status, "email": user.email}

    async def users_with_sub(self, sub: uuid.UUID) -> int:
        return 0 if await self.users.find_by_sub(sub) is None else 1

    async def device_rows(self, user_id: uuid.UUID) -> int:
        return len([d for d in await self.devices.list_devices() if d.user_id == user_id])

    async def cleanup(self) -> None:
        pass


class PostgresUsers(MemoryBackend):
    kind = "postgres"

    def __init__(self, fixtures: asyncpg.Pool) -> None:
        self.fixtures = fixtures
        pool = get_pool()
        self.devices = AsyncpgDeviceStore(pool)  # type: ignore[assignment]
        self.users: UsersStore = AsyncpgUsersStore(pool)  # type: ignore[assignment]
        self._subs: list[uuid.UUID] = []

    def track(self, sub: uuid.UUID) -> uuid.UUID:
        self._subs.append(sub)
        return sub

    async def give_data(self, user_id: uuid.UUID) -> None:
        await self.fixtures.execute(
            "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'ai_lines', '1')",
            user_id,
        )

    async def data_rows(self, user_id: uuid.UUID) -> int:
        return await self.fixtures.fetchval(
            "SELECT count(*) FROM yawmi.user_settings WHERE user_id = $1", user_id
        )

    async def user_row(self, sub: uuid.UUID) -> dict[str, Any] | None:
        row = await self.fixtures.fetchrow(
            "SELECT status, email FROM yawmi.users WHERE auth_sub = $1", sub
        )
        return None if row is None else dict(row)

    async def users_with_sub(self, sub: uuid.UUID) -> int:
        return await self.fixtures.fetchval(
            "SELECT count(*) FROM yawmi.users WHERE auth_sub = $1", sub
        )

    async def device_rows(self, user_id: uuid.UUID) -> int:
        return await self.fixtures.fetchval(
            "SELECT count(*) FROM yawmi.devices WHERE user_id = $1", user_id
        )

    async def cleanup(self) -> None:
        db = self.fixtures
        users = "(SELECT id FROM yawmi.users WHERE auth_sub = ANY($1::uuid[]) AND NOT is_owner)"
        for sql in (
            f"DELETE FROM yawmi.user_settings WHERE user_id IN {users}",
            f"DELETE FROM yawmi.devices WHERE user_id IN {users}",
            f"DELETE FROM yawmi.pairing_codes WHERE user_id IN {users}",
            "DELETE FROM yawmi.users WHERE auth_sub = ANY($1::uuid[]) AND NOT is_owner",
        ):
            await db.execute(sql, self._subs)


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Any]:
    if request.param == "memory":
        yield MemoryBackend()
        return
    async with open_pool() as fixtures, open_api_login():
        pg = PostgresUsers(fixtures)
        await pg.cleanup()
        try:
            yield pg
        finally:
            await pg.cleanup()
