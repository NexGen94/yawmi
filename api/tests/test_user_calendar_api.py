"""W4 over HTTP: the day a route answers for is the day in the caller's own time zone.

Two users hold different zones; at one instant `GET /v1/today` names a different day for each.
"""

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from uuid import uuid4

import httpx
import pytest
from api_harness import TokenDevices, http_client
from fastapi import FastAPI
from pydantic import SecretStr

from yawmi.auth.tokens import issue_access
from yawmi.auth.users import InMemoryUsersStore
from yawmi.db.tenant import OWNER_ID, PerUser
from yawmi.habits.memory import InMemoryHabitStore
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings
from yawmi.today.memory import InMemoryTodayReader

SECRET = "test-secret-for-unit-tests-only-0123456789"
# 22:00Z on Tuesday 2026-11-10: already 01:00 on Wednesday in Riyadh, still 14:00 Tuesday in LA
INSTANT = datetime(2026, 11, 10, 22, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def late_evening_utc(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: INSTANT)


@pytest.fixture
async def world() -> AsyncIterator[tuple[httpx.AsyncClient, dict[str, dict[str, str]]]]:
    devices = TokenDevices()
    users = InMemoryUsersStore(devices=devices)
    other = (await users.ensure(uuid4(), None)).id
    headers: dict[str, dict[str, str]] = {}
    for label, user_id in (("A", OWNER_ID), ("B", other)):
        device = uuid4()
        devices.add_device(device, "web", f"calendar {label}", user_id)
        token = issue_access(device, "web", SECRET, 900, user_id=user_id)
        headers[label] = {"Authorization": f"Bearer {token}"}
    app: FastAPI = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        ),
        devices=devices,
        users=users,
    )
    app.state.prefs = PerUser(InMemoryPrefsStore)
    app.state.habits = PerUser(InMemoryHabitStore)
    app.state.today = InMemoryTodayReader()
    async with http_client(app) as client:
        yield client, headers


async def day_of(client: httpx.AsyncClient, headers: dict[str, str]) -> str:
    resp = await client.get("/v1/today", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["day"]


async def test_a_user_who_set_nothing_gets_the_riyadh_day(world) -> None:
    client, headers = world
    assert await day_of(client, headers["A"]) == "2026-11-11"
    assert await day_of(client, headers["B"]) == "2026-11-11"


async def test_two_users_with_different_zones_see_a_different_today(world) -> None:
    client, headers = world
    patched = await client.patch(
        "/v1/settings", json={"time_zone": "America/Los_Angeles"}, headers=headers["B"]
    )
    assert patched.status_code == 200, patched.text
    assert await day_of(client, headers["A"]) == "2026-11-11"  # Riyadh, nothing set
    assert await day_of(client, headers["B"]) == "2026-11-10"  # Los Angeles


async def test_overview_and_habit_progress_follow_the_callers_zone(world) -> None:
    client, headers = world
    await client.patch(
        "/v1/settings", json={"time_zone": "Pacific/Kiritimati"}, headers=headers["A"]
    )
    # the user's habit lives in the memory habit store of the app; a habit created today starts
    # on the caller's own day
    created = await client.post(
        "/v1/habits",
        json={"title_ar": "عادة", "kind": "boolean", "target_per_period": 1, "period": "day"},
        headers=headers["B"],
    )
    assert created.status_code == 201, created.text
    assert created.json()["start_day"] == "2026-11-11"
    await client.patch(
        "/v1/settings", json={"time_zone": "America/Los_Angeles"}, headers=headers["B"]
    )
    created = await client.post(
        "/v1/habits",
        json={"title_ar": "عادة ثانية", "kind": "boolean", "target_per_period": 1, "period": "day"},
        headers=headers["B"],
    )
    assert created.json()["start_day"] == "2026-11-10"
