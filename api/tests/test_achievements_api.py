"""`/v1/rest-days` and `/v1/achievements` (V2-P9) over the in-memory stores.

The clock is pinned by conftest: 2026-11-10T12:00Z, 15:00 in Riyadh, a Tuesday. The rest day
defaults to Friday (2026-11-06 is one). What the routes must hold:

* a rest-day change is in force from the caller's own today, never from a client date, so a past
  day keeps its judgement (`past days are never recomputed`);
* two grace days a month, used oldest first; the third lapse starts a new streak;
* a milestone, once kept, is never taken back, even when the logs that earned it are gone;
* a milestone is shown only once kept (dated before today), so nothing shown can be undone;
* at most one celebration, of a milestone kept yesterday.

Postgres coverage: `test_migration_0024` (the tables, the grants and the store's own statements),
and the isolation walk (both routes, every pair of users: one user's rest day and milestones
are never another's).
"""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from api_harness import TokenDevices
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.tokens import issue_access
from yawmi.db.tenant import OWNER_ID, PerUser
from yawmi.habits.achievements import assemble
from yawmi.habits.kept_store import Earned, InMemoryKeptStore
from yawmi.habits.memory import InMemoryHabitStore
from yawmi.habits.models import domain_logs
from yawmi.habits.store import StoredHabit
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings
from yawmi.today.reader import LogRow

SECRET = "test-secret-for-unit-tests-only-0123456789"
TODAY = date(2026, 11, 10)
NOV = date(2026, 11, 1)
FRIDAY = date(2026, 11, 6)


def habit(code: str, period: str = "day", start: date = NOV) -> StoredHabit:
    return StoredHabit(
        code=code,
        title_ar=f"عادة {code}",
        goal_ref=None,
        outcome=None,
        ac_ref=None,
        kind="boolean",
        unit=None,
        target_per_period=Decimal(1),
        period=period,
        schedule_kind="every_day",
        weekday_mask=None,
        every_n=None,
        anchor_day=None,
        anchor="free",
        start_day=start,
        end_day=None,
        system=False,
        created_by="user",
        active=True,
    )


def days(first: date, last: date, *, but: tuple[date, ...] = ()) -> list[date]:
    out = []
    day = first
    while day <= last:
        if day not in but:
            out.append(day)
        day += timedelta(days=1)
    return out


class World:
    def __init__(self) -> None:
        self.habits = InMemoryHabitStore()
        self.kept: PerUser[InMemoryKeptStore] = PerUser(InMemoryKeptStore)
        self.prefs: PerUser[InMemoryPrefsStore] = PerUser(InMemoryPrefsStore)

    def add(self, stored: StoredHabit, done: list[date]) -> None:
        self.habits.habits[stored.code] = stored
        self.habits.log_rows += [LogRow(stored.code, d, None, "done") for d in done]


@pytest.fixture
def world() -> World:
    return World()


@pytest.fixture
async def client(world: World) -> AsyncIterator[httpx.AsyncClient]:
    app: FastAPI = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        ),
        devices=TokenDevices(),
    )
    app.state.habits = world.habits
    app.state.kept = world.kept
    app.state.prefs = world.prefs
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


def auth(user: UUID = OWNER_ID, kind: str = "web") -> dict[str, str]:
    return {"Authorization": f"Bearer {issue_access(uuid4(), kind, SECRET, 900, user_id=user)}"}


async def achievements(client: httpx.AsyncClient, *, keep: bool = False) -> dict[str, Any]:
    if keep:
        response = await client.post("/v1/achievements/keep", headers=auth())
    else:
        response = await client.get("/v1/achievements", headers=auth())
    assert response.status_code == 200, response.text
    return response.json()


def one(out: dict[str, Any], code: str) -> dict[str, Any]:
    [row] = [h for h in out["habits"] if h["code"] == code]
    return row


# --- the rest day ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/v1/rest-days"),
        ("PUT", "/v1/rest-days"),
        ("GET", "/v1/achievements"),
        ("POST", "/v1/achievements/keep"),
    ],
)
async def test_the_routes_need_a_user_device(
    client: httpx.AsyncClient, method: str, path: str
) -> None:
    assert (await client.request(method, path)).status_code == 401


async def test_the_rest_day_is_friday_until_changed(client: httpx.AsyncClient) -> None:
    response = await client.get("/v1/rest-days", headers=auth(kind="watch"))
    assert response.status_code == 200, response.text
    assert response.json() == {"weekday": 5, "changes": []}


async def test_a_change_is_in_force_from_the_callers_today(client: httpx.AsyncClient) -> None:
    response = await client.put(
        "/v1/rest-days", json={"id": str(uuid4()), "weekday": 6}, headers=auth()
    )
    assert response.status_code == 200, response.text
    assert response.json() == {
        "weekday": 6,
        "changes": [{"weekday": 6, "effective_from": TODAY.isoformat()}],
    }


async def test_a_second_change_the_same_day_replaces_it(client: httpx.AsyncClient) -> None:
    for weekday in (6, None):
        response = await client.put(
            "/v1/rest-days", json={"id": str(uuid4()), "weekday": weekday}, headers=auth()
        )
        assert response.status_code == 200, response.text
    assert response.json() == {
        "weekday": None,
        "changes": [{"weekday": None, "effective_from": TODAY.isoformat()}],
    }


async def test_a_change_never_lands_before_the_latest_one(
    client: httpx.AsyncClient, world: World
) -> None:
    # A change already in force from tomorrow (made from a zone east of this one): a change made
    # now replaces that day's, and never writes today, which would re-judge a day already passed.
    store = world.kept.for_user(OWNER_ID)
    await store.set_rest(uuid4(), 6, TODAY + timedelta(days=1))
    response = await client.put(
        "/v1/rest-days", json={"id": str(uuid4()), "weekday": 2}, headers=auth()
    )
    assert response.status_code == 200, response.text
    assert response.json() == {
        "weekday": 5,
        "changes": [{"weekday": 2, "effective_from": (TODAY + timedelta(days=1)).isoformat()}],
    }


async def test_a_replayed_change_changes_nothing(client: httpx.AsyncClient) -> None:
    change = str(uuid4())
    first = await client.put("/v1/rest-days", json={"id": change, "weekday": 6}, headers=auth())
    again = await client.put("/v1/rest-days", json={"id": change, "weekday": 0}, headers=auth())
    assert again.status_code == 200, again.text
    assert again.json() == first.json()


@pytest.mark.parametrize(
    "body",
    [
        {"weekday": 7},
        {"weekday": -1},
        {"weekday": "friday"},
        # the day is the server's: a client date (past or future) is refused, never applied
        {"weekday": 6, "effective_from": "2026-11-01"},
        {"weekday": 6, "id": "not-a-uuid"},
    ],
)
async def test_a_bad_rest_change_is_refused(
    client: httpx.AsyncClient, body: dict[str, Any]
) -> None:
    payload = {"id": str(uuid4()), **body}
    response = await client.put("/v1/rest-days", json=payload, headers=auth())
    assert response.status_code == 422, response.text
    after = await client.get("/v1/rest-days", headers=auth())
    assert after.json() == {"weekday": 5, "changes": []}


async def test_a_change_never_rejudges_a_past_day(client: httpx.AsyncClient, world: World) -> None:
    # Friday 6 November: no log, a rest day when it passed. Changing the rest day to Saturday
    # today must not turn it into a lapse.
    world.add(habit("walk"), days(NOV, TODAY - timedelta(days=1), but=(FRIDAY,)))
    before = one(await achievements(client), "walk")
    assert before["grace_used"] == []
    response = await client.put(
        "/v1/rest-days", json={"id": str(uuid4()), "weekday": 6}, headers=auth()
    )
    assert response.status_code == 200, response.text
    after = one(await achievements(client), "walk")
    assert (after["streak"], after["grace_used"]) == (before["streak"], before["grace_used"])
    assert after["streak"] == 8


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


async def test_an_app_without_a_settings_store_reads_the_zone_as_never_changed(
    world: World,
) -> None:
    # No database and no settings store (a test of another route): the change is in force today.
    app: FastAPI = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        ),
        devices=TokenDevices(),
    )
    app.state.kept = world.kept
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        out = await put_rest(c, 6)
    assert out["changes"] == [{"weekday": 6, "effective_from": TODAY.isoformat()}]


async def test_a_zone_moved_west_never_turns_a_past_lapse_into_rest(
    client: httpx.AsyncClient, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 10:30 UTC on 10 November: 11 November at UTC+14, still 9 November at UTC-12. Tuesday 10
    # November has passed unlogged at +14 (a grace day). Moving the zone to -12 brings "today" back
    # two days; a rest change made there must not reach back and make that Tuesday a rest day.
    at(monkeypatch, datetime(2026, 11, 5, 9, 0, tzinfo=UTC))
    await set_zone(client, "Pacific/Kiritimati")
    world.add(habit("walk"), days(NOV, date(2026, 11, 9)))
    at(monkeypatch, datetime(2026, 11, 10, 10, 30, tzinfo=UTC))
    before = one(await achievements(client), "walk")
    assert before["grace_used"] == ["2026-11-10"]
    await set_zone(client, "Etc/GMT+12")
    out = await put_rest(client, 2)  # Tuesday
    # the zone changed less than 48 h ago: in force from the latest day on Earth, not from -12's
    assert out["changes"] == [{"weekday": 2, "effective_from": "2026-11-11"}]
    await set_zone(client, "Pacific/Kiritimati")
    after = one(await achievements(client), "walk")
    assert (after["streak"], after["grace_used"]) == (before["streak"], before["grace_used"])


async def test_a_same_day_change_replaces_only_one_made_after_the_last_zone_change(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A change made after the zone change replaces the same day's change: today is the caller's.
    at(monkeypatch, datetime(2026, 11, 10, 8, 0, tzinfo=UTC))
    await set_zone(client, "Asia/Dubai")  # 10 November there
    at(monkeypatch, datetime(2026, 11, 10, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 6))["changes"] == [
        {"weekday": 6, "effective_from": "2026-11-10"}
    ]
    at(monkeypatch, datetime(2026, 11, 10, 11, 0, tzinfo=UTC))
    out = await put_rest(client, 1)
    assert out["changes"] == [{"weekday": 1, "effective_from": "2026-11-10"}]


async def test_a_same_day_change_made_before_a_recent_zone_change_is_not_replaced(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The change of 10 November came before the zone change of less than 48 hours: the floor holds,
    # and with the week between changes the new one waits for 17 November.
    at(monkeypatch, datetime(2026, 11, 10, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 6))["changes"] == [
        {"weekday": 6, "effective_from": "2026-11-10"}
    ]
    await set_zone(client, "Asia/Dubai")  # still 10 November there
    at(monkeypatch, datetime(2026, 11, 10, 11, 0, tzinfo=UTC))
    out = await put_rest(client, 1)
    assert out["changes"] == [
        {"weekday": 6, "effective_from": "2026-11-10"},
        {"weekday": 1, "effective_from": "2026-11-17"},
    ]


async def test_a_west_move_cannot_turn_a_lapse_into_rest_through_a_same_day_change(
    client: httpx.AsyncClient, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The review's probe: UTC+14 from 11-05; a rest change in force from 11-10 (Saturday there);
    # 11-10 passes unlogged (a grace day); the zone moves to Honolulu, where it is 11-10 again; a
    # PUT of Tuesday must not replace the change of 11-10 and make the lapse a rest day.
    at(monkeypatch, datetime(2026, 11, 5, 9, 0, tzinfo=UTC))
    await set_zone(client, "Pacific/Kiritimati")
    world.add(habit("walk"), days(NOV, date(2026, 11, 9)))
    at(monkeypatch, datetime(2026, 11, 9, 12, 0, tzinfo=UTC))  # 11-10 02:00 at +14
    assert (await put_rest(client, 6))["changes"][-1] == {
        "weekday": 6,
        "effective_from": "2026-11-10",
    }
    at(monkeypatch, datetime(2026, 11, 10, 10, 30, tzinfo=UTC))  # 11-11 at +14
    before = one(await achievements(client), "walk")
    assert before["grace_used"] == ["2026-11-10"]
    await set_zone(client, "Pacific/Honolulu")  # 11-10 00:30 there
    out = await put_rest(client, 2)  # Tuesday, the weekday of 11-10
    assert {"weekday": 6, "effective_from": "2026-11-10"} in out["changes"]
    assert all(c["effective_from"] != "2026-11-10" or c["weekday"] == 6 for c in out["changes"])
    await set_zone(client, "Pacific/Kiritimati")
    after = one(await achievements(client), "walk")
    assert (after["streak"], after["grace_used"]) == (before["streak"], before["grace_used"])


async def test_a_zone_change_older_than_48_hours_no_longer_floors(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    at(monkeypatch, datetime(2026, 11, 10, 10, 30, tzinfo=UTC))
    await set_zone(client, "Etc/GMT+12")
    # 49 h later: 11 November 23:30 at -12, already 13 November at +14
    at(monkeypatch, datetime(2026, 11, 12, 11, 30, tzinfo=UTC))
    out = await put_rest(client, 6)
    assert out["changes"] == [{"weekday": 6, "effective_from": "2026-11-11"}]


async def test_daily_rest_changes_cannot_cancel_the_missed_days(
    client: httpx.AsyncClient, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Done every day to 7 November, then nothing for twenty days, while each day's rest day is set
    # to that very day. A change within 7 days of the last one waits for (last change + 7 days), so
    # only one day a week can be a rest day and the other missed days still count.
    world.add(habit("walk"), days(NOV, date(2026, 11, 7)))
    for offset in range(20):
        day = date(2026, 11, 8) + timedelta(days=offset)
        at(monkeypatch, datetime(day.year, day.month, day.day, 9, 0, tzinfo=UTC))
        await put_rest(client, (day.weekday() + 1) % 7)
    changes = (await client.get("/v1/rest-days", headers=auth())).json()["changes"]
    starts = [date.fromisoformat(c["effective_from"]) for c in changes]
    assert starts == [date(2026, 11, 8), date(2026, 11, 15), date(2026, 11, 22), date(2026, 11, 29)]
    at(monkeypatch, datetime(2026, 11, 28, 9, 0, tzinfo=UTC))
    walk = one(await achievements(client), "walk")
    assert walk["streak"] == 0
    assert walk["grace_used"] == ["2026-11-09", "2026-11-10"]


async def test_a_change_soon_after_the_last_waits_a_week(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    at(monkeypatch, datetime(2026, 11, 3, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 6))["changes"][-1]["effective_from"] == "2026-11-03"
    at(monkeypatch, datetime(2026, 11, 5, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 1))["changes"][-1]["effective_from"] == "2026-11-10"
    # seven days or more after the last change in force: from today again
    at(monkeypatch, datetime(2026, 11, 17, 9, 0, tzinfo=UTC))
    assert (await put_rest(client, 2))["changes"][-1]["effective_from"] == "2026-11-17"


async def test_in_auckland_the_local_day_rules(
    client: httpx.AsyncClient, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 12:00 UTC on 10 November is 01:00 on 11 November in Auckland (UTC+13): the rest change and
    # the milestone go by Auckland's day, not by UTC's.
    at(monkeypatch, datetime(2026, 11, 1, 9, 0, tzinfo=UTC))
    await set_zone(client, "Pacific/Auckland")
    at(monkeypatch, datetime(2026, 11, 10, 12, 0, tzinfo=UTC))
    assert (await put_rest(client, None))["changes"] == [
        {"weekday": None, "effective_from": "2026-11-11"}
    ]
    # seven counted days ending on Auckland's today (11-05..11-11): it waits for tomorrow
    world.add(habit("walk", start=date(2026, 11, 5)), days(date(2026, 11, 5), date(2026, 11, 11)))
    today = one(await achievements(client, keep=True), "walk")
    assert today["earned"] == []
    assert today["upcoming"] == {"kind": "week", "have": 7, "need": 7}
    at(monkeypatch, datetime(2026, 11, 11, 12, 0, tzinfo=UTC))
    kept = one(await achievements(client, keep=True), "walk")
    assert kept["earned"] == [{"kind": "week", "earned_on": "2026-11-11"}]


# --- grace days --------------------------------------------------------------------------------


async def test_two_grace_days_keep_the_streak(client: httpx.AsyncClient, world: World) -> None:
    missed = (date(2026, 11, 3), date(2026, 11, 4))
    world.add(habit("read"), days(NOV, TODAY - timedelta(days=1), but=(*missed, FRIDAY)))
    row = one(await achievements(client), "read")
    assert row["grace_used"] == [d.isoformat() for d in missed]
    assert row["grace_left"] == 0
    assert row["streak"] == 6
    assert row["unit"] == "day"


async def test_the_third_lapse_starts_a_new_streak(client: httpx.AsyncClient, world: World) -> None:
    missed = (date(2026, 11, 2), date(2026, 11, 3), date(2026, 11, 4))
    world.add(habit("read"), days(NOV, TODAY - timedelta(days=1), but=(*missed, FRIDAY)))
    row = one(await achievements(client), "read")
    assert row["streak"] == 4  # 5, 7, 8, 9 (6 is Friday)
    assert row["best"] == 4
    assert row["grace_left"] == 0


@pytest.mark.parametrize(
    ("missed", "streak", "grace"),
    [
        ((FRIDAY,), 8, []),  # Friday 6 November unlogged: the rest day in force
        ((date(2026, 11, 4), FRIDAY), 7, ["2026-11-04"]),  # Wednesday 4 November: a grace day
    ],
)
async def test_progress_answers_the_kept_streak_of_achievements(
    client: httpx.AsyncClient,
    world: World,
    missed: tuple[date, ...],
    streak: int,
    grace: list[str],
) -> None:
    # V2-F9 (D-163): the kept streak is a habit's one streak, so `/progress` answers the number
    # «إنجازاتي» does, on a rest day and on a grace day alike (the strict count would be 3).
    world.add(habit("walk"), days(NOV, TODAY - timedelta(days=1), but=missed))
    kept = one(await achievements(client), "walk")
    response = await client.get("/v1/habits/walk/progress", headers=auth())
    assert response.status_code == 200, response.text
    assert (kept["streak"], kept["grace_used"]) == (streak, grace)
    assert response.json()["streak"] == kept["streak"]


@pytest.mark.parametrize(
    ("today", "streak"),
    [
        (NOV - timedelta(days=3), 0),  # before the habit starts: nothing kept yet
        # tomorrow: 1..9 November without Friday (8 days), the 10th a grace day, the 11th pending
        (TODAY + timedelta(days=1), 8),
    ],
)
async def test_progress_takes_the_callers_today_into_the_kept_streak(
    client: httpx.AsyncClient, world: World, today: date, streak: int
) -> None:
    # V2-F9 review: `?today=` reaches `kept_on`; a day before `start_day` and tomorrow both answer
    # a streak, never a 500.
    world.add(habit("walk"), days(NOV, TODAY - timedelta(days=1), but=(FRIDAY,)))
    response = await client.get(
        "/v1/habits/walk/progress", headers=auth(), params={"today": today.isoformat()}
    )
    assert response.status_code == 200, response.text
    assert response.json()["streak"] == streak


# --- milestones --------------------------------------------------------------------------------


async def test_a_kept_milestone_is_never_taken_back(
    client: httpx.AsyncClient, world: World
) -> None:
    # 1..8 November without Friday: the seventh counted day is the 8th.
    world.add(habit("walk"), days(NOV, date(2026, 11, 8), but=(FRIDAY,)))
    first = one(await achievements(client, keep=True), "walk")
    assert first["earned"] == [{"kind": "week", "earned_on": "2026-11-08"}]
    assert first["upcoming"] == {"kind": "month", "have": first["streak"], "need": 30}
    world.habits.log_rows.clear()  # every log gone: the walk finds nothing now
    for keep in (False, True):
        again = one(await achievements(client, keep=keep), "walk")
        assert again["streak"] == 0
        assert again["earned"] == [{"kind": "week", "earned_on": "2026-11-08"}]


async def test_a_read_keeps_nothing(client: httpx.AsyncClient, world: World) -> None:
    # GET is safe: the same milestone, only read, is gone with its logs (it was never kept).
    world.add(habit("walk"), days(NOV, date(2026, 11, 8), but=(FRIDAY,)))
    shown = one(await achievements(client), "walk")
    assert shown["earned"] == [{"kind": "week", "earned_on": "2026-11-08"}]
    world.habits.log_rows.clear()
    assert one(await achievements(client), "walk")["earned"] == []
    assert await world.kept.for_user(OWNER_ID).earned() == []


async def test_keeping_twice_keeps_the_first_date(client: httpx.AsyncClient, world: World) -> None:
    world.add(habit("walk"), days(NOV, date(2026, 11, 8), but=(FRIDAY,)))
    await achievements(client, keep=True)
    # a back-filled Friday moves the walk's seventh day to the 7th: the kept date stays the 8th
    world.habits.log_rows.append(LogRow("walk", FRIDAY, None, "done"))
    out = one(await achievements(client, keep=True), "walk")
    assert out["earned"] == [{"kind": "week", "earned_on": "2026-11-08"}]
    assert len(await world.kept.for_user(OWNER_ID).earned()) == 1


async def test_each_break_is_kept_as_its_own_return(
    client: httpx.AsyncClient, world: World
) -> None:
    # No rest day; three breaks of seven days or more: three returns, each kept with its date,
    # and a log taken away later takes none of them back.
    await world.kept.for_user(OWNER_ID).set_rest(uuid4(), None, date(2026, 10, 1))
    oct1 = date(2026, 10, 1)
    world.add(habit("walk", start=oct1), [oct1, date(2026, 10, 10), NOV, date(2026, 11, 9)])
    returns = [
        {"kind": "return", "earned_on": day} for day in ("2026-10-10", "2026-11-01", "2026-11-09")
    ]
    assert one(await achievements(client, keep=True), "walk")["earned"] == returns
    world.habits.log_rows = [r for r in world.habits.log_rows if r.day != NOV]
    assert one(await achievements(client, keep=True), "walk")["earned"] == returns
    assert len(await world.kept.for_user(OWNER_ID).earned()) == 3


async def test_a_back_filled_day_does_not_make_a_second_return_for_one_break(
    client: httpx.AsyncClient, world: World
) -> None:
    # One break, its «عودة» kept on 11-01. A day logged later inside the break (10-25) moves the
    # walk's return to that day: it is the same break, so no second «عودة» is shown or kept.
    await world.kept.for_user(OWNER_ID).set_rest(uuid4(), None, date(2026, 10, 1))
    oct1 = date(2026, 10, 1)
    world.add(habit("walk", start=oct1), [*days(oct1, date(2026, 10, 3)), NOV])
    kept = [{"kind": "return", "earned_on": "2026-11-01"}]
    assert one(await achievements(client, keep=True), "walk")["earned"] == kept
    world.habits.log_rows.append(LogRow("walk", date(2026, 10, 25), None, "done"))
    assert one(await achievements(client, keep=True), "walk")["earned"] == kept
    assert len(await world.kept.for_user(OWNER_ID).earned()) == 1


async def test_a_milestone_of_today_waits_for_tomorrow(
    client: httpx.AsyncClient, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Seven counted days ending today: not shown, not kept and not celebrated while today can still be
    # undone, so nothing is ever shown that could be taken back. The next day it is kept with its date.
    world.add(habit("walk", start=date(2026, 11, 3)), days(date(2026, 11, 3), TODAY, but=(FRIDAY,)))
    today = await achievements(client, keep=True)
    shown = one(today, "walk")
    assert shown["earned"] == []
    assert shown["upcoming"] == {"kind": "week", "have": 7, "need": 7}
    assert today["celebrate"] is None
    tomorrow = datetime(2026, 11, 11, 9, 0, tzinfo=UTC)
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: tomorrow)
    kept = await achievements(client, keep=True)
    assert one(kept, "walk")["earned"] == [{"kind": "week", "earned_on": TODAY.isoformat()}]
    assert kept["celebrate"] == {
        "code": "walk",
        "title_ar": "عادة walk",
        "kind": "week",
        "earned_on": TODAY.isoformat(),
    }
    # kept: the log of that day undone later takes nothing back
    world.habits.log_rows = [r for r in world.habits.log_rows if r.day != TODAY]
    assert one(await achievements(client), "walk")["earned"] == [
        {"kind": "week", "earned_on": TODAY.isoformat()}
    ]


async def test_at_most_one_celebration(client: httpx.AsyncClient, world: World) -> None:
    # Both habits reach seven counted days yesterday (2..9 November without Friday).
    for code in ("b_read", "a_walk"):
        world.add(
            habit(code, start=date(2026, 11, 2)),
            days(date(2026, 11, 2), TODAY - timedelta(days=1), but=(FRIDAY,)),
        )
    out = await achievements(client)
    assert out["celebrate"] == {
        "code": "a_walk",
        "title_ar": "عادة a_walk",
        "kind": "week",
        "earned_on": "2026-11-09",
    }


async def test_no_celebration_for_an_older_milestone(
    client: httpx.AsyncClient, world: World
) -> None:
    world.add(habit("walk"), days(NOV, date(2026, 11, 8), but=(FRIDAY,)))
    assert (await achievements(client))["celebrate"] is None


async def test_a_weekly_habit_counts_weeks(client: httpx.AsyncClient, world: World) -> None:
    world.add(habit("swim", period="week"), [])
    out = await achievements(client)
    row = one(out, "swim")
    assert (row["unit"], row["streak"], row["best"], row["grace_left"]) == ("week", 0, None, None)
    assert row["upcoming"] == {"kind": "week", "have": 0, "need": 4}
    assert out["rest_weekday"] == 5
    assert out["grace_per_month"] == 2


async def test_the_logs_of_every_habit_are_read_at_once(
    client: httpx.AsyncClient, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.add(habit("walk"), days(NOV, date(2026, 11, 9)))
    world.add(habit("read"), days(date(2026, 11, 8), date(2026, 11, 9)))

    async def one_habit_at_a_time(*_: object) -> None:
        raise AssertionError("one query per habit")

    monkeypatch.setattr(world.habits, "logs", one_habit_at_a_time)
    out = await achievements(client)
    assert (one(out, "walk")["streak"], one(out, "read")["streak"]) == (9, 2)


async def test_a_log_before_a_habits_own_start_is_not_counted(
    client: httpx.AsyncClient, world: World
) -> None:
    # The one read starts at the earliest start of all habits; each habit still walks from its own.
    world.add(habit("walk"), days(NOV, date(2026, 11, 9)))
    world.add(habit("read", start=date(2026, 11, 8)), days(date(2026, 11, 2), date(2026, 11, 9)))
    assert one(await achievements(client), "read")["streak"] == 2


async def test_no_habit_no_milestone(client: httpx.AsyncClient) -> None:
    out = await achievements(client)
    assert out == {
        "today": TODAY.isoformat(),
        "grace_per_month": 2,
        "rest_weekday": 5,
        "habits": [],
        "celebrate": None,
    }


# --- weekly milestones (no day history: the closed weeks) ---------------------------------------

SUNDAYS = [date(2026, 10, 11) + timedelta(weeks=i) for i in range(5)]  # 10-11 ... 11-08


def weekly(today: date, done: list[date], kept: list[Earned] | None = None) -> dict[str, Any]:
    swim = habit("swim", period="week", start=SUNDAYS[0])
    logs = {"swim": domain_logs([LogRow("swim", d, None, "done") for d in done])}
    out, to_keep = assemble([swim], logs, kept or [], [], today, "sun")
    data = out.model_dump(mode="json")
    data["to_keep"] = [(e.kind, e.earned_on.isoformat()) for e in to_keep]
    return data


def test_a_weekly_milestone_has_one_date_and_one_celebration() -> None:
    # Four closed weeks reached by Saturday 7 November: the milestone is the 7th on every later read.
    four = SUNDAYS[:4]
    week = [{"kind": "week", "earned_on": "2026-11-07"}]
    on_sunday = weekly(date(2026, 11, 8), four)
    assert on_sunday["habits"][0]["earned"] == week
    assert on_sunday["celebrate"] is not None
    assert on_sunday["to_keep"] == [("week", "2026-11-07")]
    on_tuesday = weekly(date(2026, 11, 10), four)
    assert on_tuesday["habits"][0]["earned"] == week
    assert on_tuesday["celebrate"] is None
    # a fifth closed week moves the run and its end together: still the 7th
    assert weekly(date(2026, 11, 15), SUNDAYS)["habits"][0]["earned"] == week


def test_a_weekly_milestone_waits_for_its_week_to_close() -> None:
    out = weekly(date(2026, 11, 7), SUNDAYS[:4])
    assert out["habits"][0]["earned"] == []
    assert out["habits"][0]["upcoming"] == {"kind": "week", "have": 4, "need": 4}


def test_a_kept_weekly_milestone_outlives_its_run() -> None:
    kept = [Earned("swim", "week", date(2026, 11, 7))]
    out = weekly(date(2026, 11, 30), SUNDAYS[:4], kept)
    row = out["habits"][0]
    assert row["streak"] == 0
    assert row["earned"] == [{"kind": "week", "earned_on": "2026-11-07"}]
    assert out["to_keep"] == []


def test_a_weekly_milestone_reached_between_visits_is_not_lost() -> None:
    # Four weeks reached (10-11 ... 11-07), then two weeks missed, and no visit until 11-30: the
    # run is broken by then, yet the four weeks were reached once, so the milestone is found.
    out = weekly(date(2026, 11, 30), SUNDAYS[:4])
    row = out["habits"][0]
    assert row["streak"] == 0
    assert row["earned"] == [{"kind": "week", "earned_on": "2026-11-07"}]
    assert out["to_keep"] == [("week", "2026-11-07")]


def test_a_second_weekly_run_earns_nothing_new() -> None:
    # A run of four, a missed week, then another run of four: the milestone keeps the first date.
    first = SUNDAYS[:4]
    second = [date(2026, 11, 15) + timedelta(weeks=i) for i in range(4)]  # 11-15 ... 12-06
    out = weekly(date(2026, 12, 13), first + second)
    assert out["habits"][0]["earned"] == [{"kind": "week", "earned_on": "2026-11-07"}]
