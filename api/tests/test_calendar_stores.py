"""W4: a store that needs the user's day deep inside a write asks for the user's own zone.

A task due on 2026-11-10 is one day overdue for a user whose day is already 2026-11-11 (Riyadh at
22:00 UTC) and not overdue for one whose day is still 2026-11-10 (Los Angeles).
"""

import json
import os
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from typing import Any

import pytest
from db_schema import (
    create_owner_pool,
    ensure_latest_schema,
    install_api_pool,
    owner_db,
    uninstall_api_pool,
)

from yawmi.domain.calendar import UserCalendar
from yawmi.goals.memory import InMemoryGoalTaskStore
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore

IN_CI = bool(os.environ.get("CI"))
NOW = datetime(2026, 11, 10, 22, 0, tzinfo=UTC)
DUE = date(2026, 11, 10)


class Memory:
    def __init__(self) -> None:
        self.store = InMemoryGoalTaskStore()

    async def zone(self, name: str) -> None:
        self.store.calendar = UserCalendar(name)


class Postgres:
    def __init__(self, pool: Any) -> None:
        self.pool = pool
        self.store = AsyncpgGoalTaskStore(owner_db())

    async def zone(self, name: str) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.user_settings (key, value) VALUES ('time_zone', $1::jsonb)"
            " ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
            json.dumps(name),
        )

    async def clear(self) -> None:
        await self.pool.execute("DELETE FROM yawmi.goal_tasks")
        await self.pool.execute("DELETE FROM yawmi.user_settings")


@pytest.fixture(params=["memory", "postgres"])
async def world(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator:
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: NOW)
    if request.param == "memory":
        yield Memory()
        return
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    pool = await create_owner_pool(url)
    await ensure_latest_schema(pool)
    api = await install_api_pool()
    pg = Postgres(pool)
    await pg.clear()
    try:
        yield pg
    finally:
        await pg.clear()
        await uninstall_api_pool(api)
        await pool.close()


async def test_overdue_days_count_in_the_users_own_zone(world: Any) -> None:
    created = await world.store.create(None, "مهمة", DUE, NOW)
    assert created.overdue_days == 1  # the default zone, Riyadh: already 2026-11-11

    await world.zone("America/Los_Angeles")
    assert [t.overdue_days for t in await world.store.list_filtered()] == [None]
    created = await world.store.create(None, "مهمة ثانية", DUE, NOW)
    assert created.overdue_days is None  # in Los Angeles it is still 2026-11-10

    await world.zone("Pacific/Kiritimati")  # UTC+14: 2026-11-11, 12:00
    assert sorted(t.overdue_days or 0 for t in await world.store.list_filtered()) == [1, 1]
