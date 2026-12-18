"""The rest-day rules of V2-P9 through the routes over Postgres (V2-F9).

`test_achievements_api` runs the same rules over the in-memory stores, whose clock is the one
`server_now`. Here the stamps are Postgres' own `now()`: `rest_days.updated_at` (when the change of
a day was last written) and `user_settings.updated_at` of `time_zone` (when the zone last changed).
The pinned clock of conftest (2026-11-10T12:00Z) moves `today` and the UTC+14 floor, never those
stamps, so their order is the order of the requests (checked first in each test), and a zone
changed here is always «less than 48 hours ago» (the real clock is ahead of the pinned one).

`TEST_DATABASE_URL` must point at a throwaway database: the owner's rest days, milestones and time
zone are deleted before and after each test.
"""

import os
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import uuid4

import asyncpg
import httpx
import pytest
from api_harness import TokenDevices
from db_schema import create_owner_pool, ensure_latest_schema, install_api_pool, uninstall_api_pool
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.tokens import issue_access
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
IN_CI = bool(os.environ.get("CI"))


TITLE = "t-f9-"


async def _clean(pool: asyncpg.Pool) -> None:
    """The owner's rest days, milestones, time zone and `t-f9-` habits: no other user's rows."""
    owner = OWNER_ID
    await pool.execute("DELETE FROM yawmi.achievements WHERE user_id = $1", owner)
    await pool.execute("DELETE FROM yawmi.rest_days WHERE user_id = $1", owner)
    await pool.execute(
        "DELETE FROM yawmi.user_settings WHERE user_id = $1 AND key = 'time_zone'", owner
    )
    habits = "SELECT code FROM yawmi.habits WHERE user_id = $1 AND title_ar LIKE $2"
    await pool.execute(
        f"DELETE FROM yawmi.habit_logs WHERE user_id = $1 AND habit_code IN ({habits})",
        owner,
        TITLE + "%",
    )
    await pool.execute(
        "DELETE FROM yawmi.habits WHERE user_id = $1 AND title_ar LIKE $2", owner, TITLE + "%"
    )


@pytest.fixture
async def pool() -> AsyncIterator[asyncpg.Pool]:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    owner = await create_owner_pool(url)
    await ensure_latest_schema(owner)
    await _clean(owner)
    api = await install_api_pool()
    try:
        yield owner
    finally:
        await uninstall_api_pool(api)
        await _clean(owner)
        await owner.close()


@pytest.fixture
async def client(pool: asyncpg.Pool) -> AsyncIterator[httpx.AsyncClient]:
    app: FastAPI = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        ),
        devices=TokenDevices(),
    )
    # an injected device store switches the database off; every store here is the production one
    # over the API's pool, the calendar and the zone stamp included (as `isolation_harness`)
    app.state.use_db = True
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


def auth() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {issue_access(uuid4(), 'web', SECRET, 900, user_id=OWNER_ID)}"
    }


def at(monkeypatch: pytest.MonkeyPatch, instant: datetime) -> None:
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: instant)


async def set_zone(client: httpx.AsyncClient, zone: str) -> None:
    response = await client.patch("/v1/settings", json={"time_zone": zone}, headers=auth())
    assert response.status_code == 200, response.text


async def put_rest(client: httpx.AsyncClient, weekday: int | None) -> dict[str, Any]:
    response = await client.put(
        "/v1/rest-days", json={"id": str(uuid4()), "weekday": weekday}, headers=auth()
    )
    assert response.status_code == 200, response.text
    return response.json()


async def stamps(pool: asyncpg.Pool) -> tuple[datetime, datetime]:
    """When the change of 10 November was last written, and when the zone last changed."""
    rest = await pool.fetchval("SELECT updated_at FROM yawmi.rest_days")
    zone = await pool.fetchval("SELECT updated_at FROM yawmi.user_settings WHERE key = 'time_zone'")
    return rest, zone


async def test_a_change_then_a_zone_change_then_a_change_keeps_the_first(
    client: httpx.AsyncClient, pool: asyncpg.Pool, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The change of 10 November was written before the zone changed (less than 48 hours ago): the
    # same-day change does not replace it; the UTC+14 floor (11 November) and the week between
    # changes put the new one at 17 November.
    at(monkeypatch, datetime(2026, 11, 10, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 6))["changes"] == [
        {"weekday": 6, "effective_from": "2026-11-10"}
    ]
    await set_zone(client, "Asia/Dubai")  # still 10 November there
    rest, zone = await stamps(pool)
    assert rest < zone
    at(monkeypatch, datetime(2026, 11, 10, 11, 0, tzinfo=UTC))
    out = await put_rest(client, 1)
    assert out["changes"] == [
        {"weekday": 6, "effective_from": "2026-11-10"},
        {"weekday": 1, "effective_from": "2026-11-17"},
    ]


async def test_a_zone_change_then_two_changes_the_same_day_replaces_the_first(
    client: httpx.AsyncClient, pool: asyncpg.Pool, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The change of 10 November was written after the zone changed: today is the caller's own,
    # and a second change that day replaces it.
    at(monkeypatch, datetime(2026, 11, 10, 8, 0, tzinfo=UTC))
    await set_zone(client, "Asia/Dubai")  # 10 November there
    at(monkeypatch, datetime(2026, 11, 10, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 6))["changes"] == [
        {"weekday": 6, "effective_from": "2026-11-10"}
    ]
    rest, zone = await stamps(pool)
    assert zone < rest
    at(monkeypatch, datetime(2026, 11, 10, 11, 0, tzinfo=UTC))
    out = await put_rest(client, 1)
    assert out["changes"] == [{"weekday": 1, "effective_from": "2026-11-10"}]


# --- the one streak (D-163) ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("missed", "streak", "grace"),
    [
        ((date(2026, 11, 6),), 8, []),  # Friday 6 November unlogged: the rest day in force
        ((date(2026, 11, 4), date(2026, 11, 6)), 7, ["2026-11-04"]),  # a grace day on the 4th
    ],
)
async def test_progress_answers_the_kept_streak_of_achievements(
    client: httpx.AsyncClient,
    pool: asyncpg.Pool,
    missed: tuple[date, ...],
    streak: int,
    grace: list[str],
) -> None:
    # The habit's one streak is the kept one: `/progress` answers the number «إنجازاتي» does, on a
    # rest day and on a grace day alike (the strict count of the period streak would be 3).
    created = await client.post(
        "/v1/habits",
        json={
            "title_ar": TITLE + "مشي",
            "kind": "boolean",
            "period": "day",
            "target_per_period": 1,
            "start_day": "2026-11-01",
        },
        headers=auth(),
    )
    assert created.status_code == 201, created.text
    code = created.json()["code"]
    day = date(2026, 11, 1)
    while day < date(2026, 11, 10):
        if day not in missed:
            await pool.execute(
                "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at)"
                " VALUES ($1, $2, $3, 'done', $4, now())",
                uuid4(),
                code,
                day,
                f"src-{uuid4().hex[:6]}",
            )
        day += timedelta(days=1)
    response = await client.get("/v1/achievements", headers=auth())
    assert response.status_code == 200, response.text
    [kept] = [h for h in response.json()["habits"] if h["code"] == code]
    progress = await client.get(f"/v1/habits/{code}/progress", headers=auth())
    assert progress.status_code == 200, progress.text
    assert (kept["streak"], kept["grace_used"]) == (streak, grace)
    assert progress.json()["streak"] == kept["streak"]
