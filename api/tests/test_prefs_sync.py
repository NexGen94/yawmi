"""V2-P8: the preferences the devices keep and the server merges (quick rail, favorites, home
layout, smart nudges).

They are written only through the event queue (`prefs_saved {key, value}`), the newest change
(`occurred_at`) wins, and `GET /v1/settings` returns each as `{value, updated_at}` or `null`. The
memory tests pin the contract; the Postgres tests run the real stores behind the real tenant login:
one user never reads another's, the rows go with the account and they are in the export.
"""

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any

import asyncpg
import httpx
import pytest
from api_harness import (
    SECRET,
    auth_header,
    build_app,
    http_client,
    open_api_login,
    open_pool,
)
from fastapi import FastAPI
from pydantic import SecretStr, ValidationError
from test_account_delete_db import seed_user, wipe

from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import AsyncpgUsersStore
from yawmi.db.pool import get_pool
from yawmi.events.memory_store import InMemoryEventStore
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.prefs.synced import SYNCED_KEYS, merged_home_layout, synced_value
from yawmi.settings import Settings

DEVICE_ID = uuid.UUID("00000000-0000-7000-8000-000000000881")
# the server refuses a change from the future: the moments are counted back from its pinned "now"
# (`SERVER_NOW` in conftest.py)
_NOW = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)


def _ago(hours: int) -> str:
    return (_NOW - timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


EARLY, LATE, LATER, LATEST = _ago(4), _ago(3), _ago(2), _ago(1)


def at(stamp: str) -> datetime:
    return datetime.fromisoformat(stamp)


RAIL = ["focus", "habit", "mood"]
FAVORITES = [
    {"kind": "goal", "id": "G-1a2b3c4d", "title": "هدف اللياقة"},
    {"kind": "habit", "id": "read", "title": "القراءة"},
    {"kind": "task", "id": "0193a2f0-0000-7000-8000-000000000001", "title": "مهمة"},
]
LAYOUT = {"order": ["tasks", "indicators", "habits", "late"], "hidden": ["late", "summary"]}
NUDGES = {"tone": "direct", "daily_limit": 3, "quiet_from": "22:00", "quiet_to": "07:00"}
GOOD = {"quick_rail": RAIL, "favorites": FAVORITES, "home_layout": LAYOUT, "nudges": NUDGES}


def _iso(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def saved(key: str, value: Any, *, at: str = LATE, **extra: Any) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "type": "prefs_saved",
        "payload": {"key": key, "value": value, **extra},
        "occurred_at": at,
    }


# --- the shape of each key ---------------------------------------------------------------------


def test_the_synced_keys_are_the_four_of_the_task() -> None:
    assert set(SYNCED_KEYS) == {"quick_rail", "favorites", "home_layout", "nudges"}


@pytest.mark.parametrize("key", sorted(GOOD))
def test_a_good_value_of_each_key_is_taken_as_it_is(key: str) -> None:
    assert synced_value({"key": key, "value": GOOD[key]}) == (key, GOOD[key])


def test_the_v3_home_cards_are_taken_and_the_old_late_card_still_is() -> None:
    # V3-04: the home board of v3 adds the weekly review, the closed day, the plan of the day and the
    # goals; «late» stays accepted, so a layout saved by an older page is still taken.
    layout = {
        "order": ["indicators", "tasks", "habits", "review", "closed", "plan", "goals", "late"],
        "hidden": ["plan", "late"],
    }
    assert synced_value({"key": "home_layout", "value": layout}) == ("home_layout", layout)


BAD: list[tuple[str, dict[str, Any]]] = [
    ("unknown key", {"key": "theme", "value": "dark"}),
    ("no key", {"value": RAIL}),
    ("no value", {"key": "quick_rail"}),
    ("extra field", {"key": "quick_rail", "value": RAIL, "device": "x"}),
    ("rail not a list", {"key": "quick_rail", "value": "focus"}),
    ("rail unknown id", {"key": "quick_rail", "value": ["focus", "pray"]}),
    ("rail twice", {"key": "quick_rail", "value": ["focus", "focus"]}),
    (
        "rail too long",
        {
            "key": "quick_rail",
            "value": [*RAIL, "task", "calendar", "breath", "morning", "evening", "habit"],
        },
    ),
    ("favorites not a list", {"key": "favorites", "value": FAVORITES[0]}),
    ("favorite bad kind", {"key": "favorites", "value": [{**FAVORITES[0], "kind": "card"}]}),
    ("favorite empty title", {"key": "favorites", "value": [{**FAVORITES[0], "title": ""}]}),
    ("favorite long title", {"key": "favorites", "value": [{**FAVORITES[0], "title": "ع" * 121}]}),
    ("favorite NUL title", {"key": "favorites", "value": [{**FAVORITES[0], "title": "a\x00b"}]}),
    ("favorite empty id", {"key": "favorites", "value": [{**FAVORITES[0], "id": ""}]}),
    ("favorite long id", {"key": "favorites", "value": [{**FAVORITES[0], "id": "x" * 65}]}),
    ("favorite extra field", {"key": "favorites", "value": [{**FAVORITES[0], "ref": "G-1"}]}),
    (
        "favorite twice",
        {"key": "favorites", "value": [FAVORITES[0], {**FAVORITES[0], "title": "آخر"}]},
    ),
    (
        "favorites too many",
        {
            "key": "favorites",
            "value": [{"kind": "habit", "id": f"h{i}", "title": "ع"} for i in range(51)],
        },
    ),
    ("layout hides a core card", {"key": "home_layout", "value": {**LAYOUT, "hidden": ["tasks"]}}),
    (
        "layout unknown card",
        {"key": "home_layout", "value": {**LAYOUT, "order": ["tasks", "weather"]}},
    ),
    ("layout card twice", {"key": "home_layout", "value": {**LAYOUT, "order": ["tasks", "tasks"]}}),
    (
        "layout hidden twice",
        {"key": "home_layout", "value": {**LAYOUT, "hidden": ["late", "late"]}},
    ),
    ("layout device field", {"key": "home_layout", "value": {**LAYOUT, "compact": True}}),
    ("layout no order", {"key": "home_layout", "value": {"hidden": []}}),
    ("nudges tone", {"key": "nudges", "value": {**NUDGES, "tone": "loud"}}),
    ("nudges limit high", {"key": "nudges", "value": {**NUDGES, "daily_limit": 6}}),
    ("nudges limit low", {"key": "nudges", "value": {**NUDGES, "daily_limit": -1}}),
    ("nudges limit bool", {"key": "nudges", "value": {**NUDGES, "daily_limit": True}}),
    ("nudges limit text", {"key": "nudges", "value": {**NUDGES, "daily_limit": "3"}}),
    ("nudges clock", {"key": "nudges", "value": {**NUDGES, "quiet_from": "25:00"}}),
    ("nudges missing", {"key": "nudges", "value": {"tone": "calm"}}),
    ("nudges extra", {"key": "nudges", "value": {**NUDGES, "push": True}}),
]


@pytest.mark.parametrize(("case", "payload"), BAD, ids=[c for c, _ in BAD])
def test_a_wrong_shape_or_size_or_key_is_refused(case: str, payload: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        synced_value(payload)


def test_fifty_favorites_with_the_longest_title_are_taken() -> None:
    value = [{"kind": "habit", "id": f"h{i}", "title": "ع" * 120} for i in range(50)]
    assert synced_value({"key": "favorites", "value": value}) == ("favorites", value)


def test_the_same_id_under_two_kinds_is_two_favorites() -> None:
    value = [{"kind": "habit", "id": "x", "title": "أ"}, {"kind": "task", "id": "x", "title": "ب"}]
    assert synced_value({"key": "favorites", "value": value})[1] == value


def test_an_empty_rail_and_an_empty_list_of_favorites_are_values() -> None:
    assert synced_value({"key": "quick_rail", "value": []}) == ("quick_rail", [])
    assert synced_value({"key": "favorites", "value": []}) == ("favorites", [])


# --- through the routes, in memory -------------------------------------------------------------


@pytest.fixture
def memory_app() -> FastAPI:
    prefs = InMemoryPrefsStore()

    def install(app: FastAPI) -> None:
        app.state.prefs = prefs
        app.state.events = InMemoryEventStore(prefs=prefs)

    return build_app(install)


@pytest.fixture
async def client(memory_app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(memory_app) as c:
        yield c


def headers() -> dict[str, str]:
    return auth_header(DEVICE_ID)


async def post(client: httpx.AsyncClient, *events: dict[str, Any]) -> httpx.Response:
    return await client.post("/v1/events", json={"events": list(events)}, headers=headers())


async def settings(client: httpx.AsyncClient, h: dict[str, str] | None = None) -> dict[str, Any]:
    response = await client.get("/v1/settings", headers=h or headers())
    assert response.status_code == 200, response.text
    return response.json()


async def test_nothing_saved_reads_null_for_every_synced_key(client: httpx.AsyncClient) -> None:
    body = await settings(client)
    for key in SYNCED_KEYS:
        assert body[key] is None, key


async def test_a_saved_value_reads_back_with_the_moment_it_was_made(
    client: httpx.AsyncClient,
) -> None:
    response = await post(client, *(saved(key, value) for key, value in GOOD.items()))
    assert response.status_code == 200, response.text
    body = await settings(client)
    for key, value in GOOD.items():
        assert body[key]["value"] == value, key
        assert at(body[key]["updated_at"]) == at(LATE), key


async def test_an_older_change_that_arrives_late_does_not_replace_a_newer_one(
    client: httpx.AsyncClient,
) -> None:
    assert (await post(client, saved("quick_rail", ["mood"], at=LATE))).status_code == 200
    assert (await post(client, saved("quick_rail", ["habit"], at=EARLY))).status_code == 200
    body = await settings(client)
    assert body["quick_rail"]["value"] == ["mood"]
    assert at(body["quick_rail"]["updated_at"]) == at(LATE)


async def test_a_change_from_a_fast_clock_is_kept_at_five_minutes_ahead_at_most(
    client: httpx.AsyncClient,
) -> None:
    """A device whose clock runs hours ahead cannot pin a key: its moment is kept as the server's
    now plus five minutes, so a later change from a right clock replaces it. The other event types
    keep their 24 h window."""
    ahead = (_NOW + timedelta(hours=20)).isoformat().replace("+00:00", "Z")
    assert (await post(client, saved("quick_rail", ["mood"], at=ahead))).status_code == 200
    stored = (await settings(client))["quick_rail"]
    assert stored["value"] == ["mood"]
    assert at(stored["updated_at"]) == _NOW + timedelta(minutes=5)
    # a right clock, ten minutes later
    later = (_NOW + timedelta(minutes=10)).isoformat().replace("+00:00", "Z")
    assert (await post(client, saved("quick_rail", ["habit"], at=later))).status_code == 200
    assert (await settings(client))["quick_rail"]["value"] == ["habit"]
    # inside the five minutes the device's own moment stands
    near = (_NOW + timedelta(minutes=4)).isoformat().replace("+00:00", "Z")
    await post(client, saved("nudges", NUDGES, at=near))
    assert at((await settings(client))["nudges"]["updated_at"]) == at(near)
    # past the 24 h every event type has, it is refused as any event is, and nothing is kept
    beyond = saved("favorites", FAVORITES, at=_iso(_NOW + timedelta(hours=25)))
    response = await post(client, beyond)
    assert response.status_code == 422, response.text
    assert "occurred_at_in_future" in response.text
    assert (await settings(client))["favorites"] is None


async def test_a_fast_clock_change_sent_again_does_not_come_back_on_top(
    client: httpx.AsyncClient,
) -> None:
    fast = saved("quick_rail", ["mood"], at=_iso(_NOW + timedelta(hours=20)))
    assert (await post(client, fast)).status_code == 200
    later = saved("quick_rail", ["habit"], at=_iso(_NOW + timedelta(minutes=10)))
    assert (await post(client, later)).status_code == 200
    assert (await post(client, fast)).status_code == 200
    assert (await settings(client))["quick_rail"]["value"] == ["habit"]


async def test_a_newer_change_replaces_the_older_one(client: httpx.AsyncClient) -> None:
    await post(client, saved("nudges", NUDGES, at=EARLY))
    calm = {**NUDGES, "tone": "calm", "daily_limit": 0}
    await post(client, saved("nudges", calm, at=LATE))
    assert (await settings(client))["nudges"]["value"] == calm


async def test_a_bad_value_refuses_the_batch_and_stores_nothing(client: httpx.AsyncClient) -> None:
    response = await post(
        client,
        saved("quick_rail", RAIL),
        saved("home_layout", {**LAYOUT, "hidden": ["habits"]}),
    )
    assert response.status_code == 422, response.text
    body = await settings(client)
    assert body["quick_rail"] is None and body["home_layout"] is None


async def test_an_unknown_key_in_the_event_is_refused(client: httpx.AsyncClient) -> None:
    assert (await post(client, saved("theme", "dark"))).status_code == 422


@pytest.mark.parametrize("key", sorted(GOOD))
async def test_the_synced_keys_are_not_written_by_patch(
    client: httpx.AsyncClient, key: str
) -> None:
    response = await client.patch("/v1/settings", json={key: GOOD[key]}, headers=headers())
    assert response.status_code == 422, response.text
    assert (await settings(client))[key] is None


async def test_the_other_settings_stay_as_they_were(client: httpx.AsyncClient) -> None:
    await client.patch("/v1/settings", json={"mission": "رسالة"}, headers=headers())
    await post(client, saved("favorites", FAVORITES))
    body = await settings(client)
    assert body["mission"] == "رسالة"
    assert body["favorites"]["value"] == FAVORITES


# --- V3-04: a page from before v3 cannot drop the v3 cards ------------------------------------
# A page from before v3 knows nine cards: it keeps the layout whole as it knows it, so it writes the
# nine and nothing else. The server keeps the cards the stored layout has and the write omits, at
# their stored place and with their stored visibility; a card in neither is left to the page that
# reads it (its default place, as for any layout kept before v3).

V3_STORED = {
    "order": [
        "indicators", "tasks", "habits", "goals", "mission", "review", "quick",
        "entries", "summary", "domains", "closed", "plan", "late",
    ],
    "hidden": ["plan", "late", "mission", "entries", "domains", "summary"],
}  # fmt: skip
OLD_NINE = {
    "order": [
        "indicators", "tasks", "habits", "quick", "mission", "entries", "summary", "domains", "late",
    ],
    "hidden": ["late", "entries", "domains", "summary"],
}  # fmt: skip
# the old page moved «quick» up and turned «mission» on: its choices stand for the cards it names
MERGED = {
    "order": [
        "indicators", "tasks", "habits", "goals", "quick", "mission", "review",
        "entries", "summary", "domains", "closed", "plan", "late",
    ],
    "hidden": ["late", "entries", "domains", "summary", "plan"],
}  # fmt: skip


async def test_an_old_page_keeps_the_v3_cards_where_they_were(client: httpx.AsyncClient) -> None:
    assert (await post(client, saved("home_layout", V3_STORED, at=LATE))).status_code == 200
    assert (await post(client, saved("home_layout", OLD_NINE, at=LATER))).status_code == 200
    stored = (await settings(client))["home_layout"]
    assert stored["value"] == MERGED
    assert at(stored["updated_at"]) == at(LATER)


async def test_two_layouts_in_one_batch_merge_in_their_order(client: httpx.AsyncClient) -> None:
    response = await post(
        client, saved("home_layout", V3_STORED, at=LATE), saved("home_layout", OLD_NINE, at=LATER)
    )
    assert response.status_code == 200, response.text
    assert (await settings(client))["home_layout"]["value"] == MERGED


async def test_a_v3_layout_is_taken_as_it_is_and_can_turn_a_card_back_on(
    client: httpx.AsyncClient,
) -> None:
    assert (await post(client, saved("home_layout", V3_STORED, at=EARLY))).status_code == 200
    assert (await settings(client))["home_layout"]["value"] == V3_STORED
    assert (await post(client, saved("home_layout", OLD_NINE, at=LATE))).status_code == 200
    plan_on = {**MERGED, "hidden": ["late", "entries", "domains", "summary"]}
    assert (await post(client, saved("home_layout", plan_on, at=LATER))).status_code == 200
    assert (await settings(client))["home_layout"]["value"] == plan_on


async def test_an_old_layout_that_arrives_late_changes_nothing(client: httpx.AsyncClient) -> None:
    assert (await post(client, saved("home_layout", V3_STORED, at=LATER))).status_code == 200
    assert (await post(client, saved("home_layout", OLD_NINE, at=EARLY))).status_code == 200
    stored = (await settings(client))["home_layout"]
    assert stored["value"] == V3_STORED
    assert at(stored["updated_at"]) == at(LATER)


async def test_an_old_layout_with_nothing_stored_is_kept_as_it_came(
    client: httpx.AsyncClient,
) -> None:
    # no v3 card is added: the v3 page puts them at their default places when it reads the layout
    assert (await post(client, saved("home_layout", OLD_NINE))).status_code == 200
    assert (await settings(client))["home_layout"]["value"] == OLD_NINE


# a partial layout that hides a card it does not order: the card is put back once, never hidden twice
PARTIAL_STORED = {"order": ["tasks", "plan"], "hidden": ["plan"]}
PARTIAL_NEWER = {"order": ["tasks"], "hidden": ["plan"]}
PARTIAL_MERGED = {"order": ["tasks", "plan"], "hidden": ["plan"]}


@pytest.mark.parametrize(
    ("stored", "incoming"),
    [
        (PARTIAL_STORED, PARTIAL_NEWER),
        (
            {"order": ["tasks", "plan", "goals"], "hidden": ["goals", "plan"]},
            {"order": [], "hidden": ["plan"]},
        ),
        ({"order": [], "hidden": ["plan", "goals"]}, {"order": ["tasks"], "hidden": ["goals"]}),
        (V3_STORED, {"order": [], "hidden": []}),
        ("not a layout", OLD_NINE),
    ],
)
def test_the_merge_of_two_valid_layouts_is_always_a_valid_layout(
    stored: Any, incoming: Any
) -> None:
    merged = merged_home_layout(stored, incoming)
    assert synced_value({"key": "home_layout", "value": merged}) == ("home_layout", merged)
    assert set(incoming["order"]) <= set(merged["order"])
    assert set(incoming["hidden"]) <= set(merged["hidden"])


async def test_a_partial_layout_that_hides_a_card_it_does_not_order_is_taken(
    client: httpx.AsyncClient,
) -> None:
    assert (await post(client, saved("home_layout", PARTIAL_STORED, at=LATE))).status_code == 200
    newer = saved("home_layout", PARTIAL_NEWER, at=LATER)
    assert (await post(client, newer)).status_code == 200
    assert (await settings(client))["home_layout"]["value"] == PARTIAL_MERGED
    # the same batch sent again (its answer was lost) is answered and leaves the layout as it is
    assert (await post(client, newer)).status_code == 200
    assert (await settings(client))["home_layout"]["value"] == PARTIAL_MERGED


# --- Postgres: the real tenant login -----------------------------------------------------------


class Pg:
    """Two ordinary users on the shared test database (as in `test_export`)."""

    def __init__(self, fixtures: asyncpg.Pool) -> None:
        self.fixtures = fixtures
        self.a, self.b = uuid.uuid4(), uuid.uuid4()
        self.headers: dict[uuid.UUID, dict[str, str]] = {}

    async def setup(self) -> None:
        await wipe(self.fixtures, (self.a, self.b))
        await seed_user(self.fixtures, self.a, "aaaa8888")
        await seed_user(self.fixtures, self.b, "bbbb8888")
        for user in (self.a, self.b):
            device = await self.fixtures.fetchval(
                "SELECT id FROM yawmi.devices WHERE user_id = $1", user
            )
            self.headers[user] = auth_header(device, "web", user)

    async def rows(self, user: uuid.UUID) -> dict[str, Any]:
        found = await self.fixtures.fetch(
            "SELECT key, value::text AS value FROM yawmi.user_settings"
            " WHERE user_id = $1 AND key = ANY($2)",
            user,
            list(SYNCED_KEYS),
        )
        return {row["key"]: row["value"] for row in found}


@pytest.fixture
async def pg() -> AsyncIterator[Pg]:
    async with open_pool() as fixtures, open_api_login():
        world = Pg(fixtures)
        await world.setup()
        try:
            yield world
        finally:
            await wipe(fixtures, (world.a, world.b))


@pytest.fixture
async def pg_client(pg: Pg) -> AsyncIterator[httpx.AsyncClient]:
    pool = get_pool()
    config = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib", jwt_secret=SecretStr(SECRET)
    )
    app = create_app(
        settings=config, devices=AsyncpgDeviceStore(pool), users=AsyncpgUsersStore(pool)
    )
    app.state.use_db = True
    async with http_client(app) as c:
        yield c


async def pg_post(
    client: httpx.AsyncClient, h: dict[str, str], *events: dict[str, Any]
) -> httpx.Response:
    return await client.post("/v1/events", json={"events": list(events)}, headers=h)


async def test_postgres_keeps_the_newest_change_and_reads_it_back(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    h = pg.headers[pg.a]
    response = await pg_post(pg_client, h, *(saved(key, value) for key, value in GOOD.items()))
    assert response.status_code == 200, response.text
    assert (
        await pg_post(pg_client, h, saved("quick_rail", ["habit"], at=EARLY))
    ).status_code == 200
    body = await settings(pg_client, h)
    for key, value in GOOD.items():
        assert body[key]["value"] == value, key
        assert at(body[key]["updated_at"]) == at(LATE), key
    newer = {**NUDGES, "tone": "calm"}
    assert (await pg_post(pg_client, h, saved("nudges", newer, at=LATER))).status_code == 200
    assert (await settings(pg_client, h))["nudges"]["value"] == newer


async def test_postgres_keeps_a_fast_clock_change_at_five_minutes_ahead_and_a_retry_changes_nothing(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    h = pg.headers[pg.a]
    fast = saved("quick_rail", ["mood"], at=_iso(_NOW + timedelta(hours=20)))
    assert (await pg_post(pg_client, h, fast)).status_code == 200
    stored = (await settings(pg_client, h))["quick_rail"]
    assert at(stored["updated_at"]) == _NOW + timedelta(minutes=5)
    right = saved("quick_rail", ["habit"], at=_iso(_NOW + timedelta(minutes=10)))
    assert (await pg_post(pg_client, h, right)).status_code == 200
    # the fast event sent again (its answer was lost) is a duplicate: it does not come back on top
    assert (await pg_post(pg_client, h, fast)).status_code == 200
    assert (await settings(pg_client, h))["quick_rail"]["value"] == ["habit"]


async def test_postgres_refuses_a_bad_value_and_writes_nothing(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    h = pg.headers[pg.a]
    bad = saved("favorites", [{**FAVORITES[0], "title": "ع" * 121}])
    assert (await pg_post(pg_client, h, saved("quick_rail", RAIL), bad)).status_code == 422
    assert await pg.rows(pg.a) == {}


async def test_one_user_never_reads_or_overwrites_anothers_preferences(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    mine = [{"kind": "habit", "id": "mine", "title": "عادتي aaaa8888"}]
    theirs = [{"kind": "habit", "id": "theirs", "title": "عادتهم bbbb8888"}]
    assert (await pg_post(pg_client, pg.headers[pg.a], saved("favorites", mine))).status_code == 200
    # B's change is newer: on a shared key it would win, but the keys are each user's own
    response = await pg_post(pg_client, pg.headers[pg.b], saved("favorites", theirs, at=LATEST))
    assert response.status_code == 200
    a_body = await settings(pg_client, pg.headers[pg.a])
    b_body = await settings(pg_client, pg.headers[pg.b])
    assert a_body["favorites"]["value"] == mine
    assert b_body["favorites"]["value"] == theirs
    assert "bbbb8888" not in str(a_body) and "aaaa8888" not in str(b_body)
    assert b_body["quick_rail"] is None


async def test_the_preferences_are_in_the_export_of_their_owner_only(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    await pg_post(pg_client, pg.headers[pg.a], saved("nudges", NUDGES))
    mine = (await pg_client.get("/v1/export", headers=pg.headers[pg.a])).json()["tables"]
    theirs = (await pg_client.get("/v1/export", headers=pg.headers[pg.b])).json()["tables"]
    assert {"key": "nudges", "value": NUDGES} in [
        {"key": r["key"], "value": r["value"]} for r in mine["user_settings"]
    ]
    assert all(r["key"] != "nudges" for r in theirs["user_settings"])


async def test_the_preferences_go_with_the_account(pg_client: httpx.AsyncClient, pg: Pg) -> None:
    for user in (pg.a, pg.b):
        await pg_post(pg_client, pg.headers[user], saved("quick_rail", RAIL))
    assert set(await pg.rows(pg.a)) == {"quick_rail"}
    async with open_api_login() as api:
        users = AsyncpgUsersStore(api)
        assert await users.begin_deletion(pg.a) is not None
        await users.delete_data(pg.a)
    left = await pg.fixtures.fetchval(
        "SELECT count(*) FROM yawmi.user_settings WHERE user_id = $1", pg.a
    )
    assert left == 0
    assert set(await pg.rows(pg.b)) == {"quick_rail"}


async def test_postgres_keeps_the_v3_cards_an_old_page_does_not_know(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    h = pg.headers[pg.a]
    assert (
        await pg_post(pg_client, h, saved("home_layout", V3_STORED, at=LATE))
    ).status_code == 200
    assert (
        await pg_post(pg_client, h, saved("home_layout", OLD_NINE, at=LATER))
    ).status_code == 200
    assert (await settings(pg_client, h))["home_layout"]["value"] == MERGED
    # a stale old layout changes nothing; a v3 layout is taken as it is
    assert (
        await pg_post(pg_client, h, saved("home_layout", OLD_NINE, at=EARLY))
    ).status_code == 200
    assert (await settings(pg_client, h))["home_layout"]["value"] == MERGED
    assert (
        await pg_post(pg_client, h, saved("home_layout", V3_STORED, at=LATEST))
    ).status_code == 200
    assert (await settings(pg_client, h))["home_layout"]["value"] == V3_STORED


async def test_postgres_merges_a_layout_with_its_owners_layout_only(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    a, b = pg.headers[pg.a], pg.headers[pg.b]
    assert (
        await pg_post(pg_client, a, saved("home_layout", V3_STORED, at=LATE))
    ).status_code == 200
    # B's old page writes later: it is merged with B's own (empty) layout, never with A's
    assert (
        await pg_post(pg_client, b, saved("home_layout", OLD_NINE, at=LATER))
    ).status_code == 200
    assert (await settings(pg_client, b))["home_layout"]["value"] == OLD_NINE
    assert (await settings(pg_client, a))["home_layout"]["value"] == V3_STORED


async def test_postgres_takes_a_partial_layout_and_its_retry(
    pg_client: httpx.AsyncClient, pg: Pg
) -> None:
    h = pg.headers[pg.a]
    first = saved("home_layout", PARTIAL_STORED, at=LATE)
    assert (await pg_post(pg_client, h, first)).status_code == 200
    newer = saved("home_layout", PARTIAL_NEWER, at=LATER)
    assert (await pg_post(pg_client, h, newer)).status_code == 200
    assert (await settings(pg_client, h))["home_layout"]["value"] == PARTIAL_MERGED
    assert (await pg_post(pg_client, h, newer)).status_code == 200
    assert (await settings(pg_client, h))["home_layout"]["value"] == PARTIAL_MERGED
