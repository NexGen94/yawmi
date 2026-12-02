"""W4 over HTTP: the day a route answers for is the day in the caller's own time zone.

Two users hold different zones; at one instant `GET /v1/today` names a different day for each.
"""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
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
from yawmi.today.reader import LogRow

SECRET = "test-secret-for-unit-tests-only-0123456789"
# 22:00Z on Tuesday 2026-11-10: already 01:00 on Wednesday in Riyadh, still 14:00 Tuesday in LA
INSTANT = datetime(2026, 11, 10, 22, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def late_evening_utc(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: INSTANT)


@pytest.fixture
async def world() -> AsyncIterator[
    tuple[httpx.AsyncClient, dict[str, dict[str, str]], dict[str, InMemoryHabitStore]]
]:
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
    habits = PerUser(InMemoryHabitStore)
    app.state.habits = habits
    app.state.today = InMemoryTodayReader()
    stores = {"A": habits.for_user(OWNER_ID), "B": habits.for_user(other)}
    async with http_client(app) as client:
        yield client, headers, stores


async def day_of(client: httpx.AsyncClient, headers: dict[str, str]) -> str:
    resp = await client.get("/v1/today", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["day"]


async def test_a_user_who_set_nothing_gets_the_riyadh_day(world) -> None:
    client, headers, _ = world
    assert await day_of(client, headers["A"]) == "2026-11-11"
    assert await day_of(client, headers["B"]) == "2026-11-11"


async def test_two_users_with_different_zones_see_a_different_today(world) -> None:
    client, headers, _ = world
    patched = await client.patch(
        "/v1/settings", json={"time_zone": "America/Los_Angeles"}, headers=headers["B"]
    )
    assert patched.status_code == 200, patched.text
    assert await day_of(client, headers["A"]) == "2026-11-11"  # Riyadh, nothing set
    assert await day_of(client, headers["B"]) == "2026-11-10"  # Los Angeles


async def test_a_habit_created_today_starts_on_the_callers_own_day(world) -> None:
    client, headers, _ = world
    await client.patch(
        "/v1/settings", json={"time_zone": "Pacific/Kiritimati"}, headers=headers["A"]
    )
    # 22:00Z is 12:00 on Wednesday in Kiritimati (UTC+14), 14:00 on Tuesday in Los Angeles
    assert await day_of(client, headers["A"]) == "2026-11-11"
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


async def test_habit_progress_and_overview_follow_the_callers_week_start(world) -> None:
    client, headers, stores = world
    await client.patch("/v1/settings", json={"week_start": "mon"}, headers=headers["B"])
    codes: dict[str, str] = {}
    for label in ("A", "B"):
        created = await client.post(
            "/v1/habits",
            json={
                "title_ar": "عادة أسبوعية",
                "kind": "boolean",
                "target_per_period": 2,
                "period": "week",
                "start_day": "2026-11-01",
            },
            headers=headers[label],
        )
        assert created.status_code == 201, created.text
        code = codes[label] = created.json()["code"]
        # a log on Sunday the 8th and one on Monday the 9th: one week when it starts on Sunday,
        # two weeks when it starts on Monday
        for day in (date(2026, 11, 8), date(2026, 11, 9)):
            stores[label].log_rows.append(LogRow(code, day, None, "done"))

    async def done(label: str) -> float:
        resp = await client.get(
            f"/v1/habits/{codes[label]}/progress",
            params={"today": "2026-11-10"},
            headers=headers[label],
        )
        assert resp.status_code == 200, resp.text
        return resp.json()["period_progress"]["done"]

    assert await done("A") == 2.0  # Sunday-start week: 8th and 9th together
    assert await done("B") == 1.0  # Monday-start week: only the 9th
    for label in ("A", "B"):
        resp = await client.get("/v1/overview", headers=headers[label])
        assert resp.status_code == 200, resp.text
