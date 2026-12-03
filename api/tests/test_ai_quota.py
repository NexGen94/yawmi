"""SEC-6 (F5): the per-user AI meter. Every provider call of a non-owner is counted or held under a
cap, and the count is reserved before the call.

Two backends where the harness offers both: `memory` (a `PerUser` store per user) and `postgres`
(the real `AsyncpgAiUsageStore` over the app's `yawmi_api` pool, `yawmi_user` role and RLS). The
users are real non-owner users (the owner is the one user without a daily quota). Time is pinned
with `server_now`, and the minute guards run on a fake clock so that 2 a minute never masks a
daily test.
"""

import ast
import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import pytest
import respx
from ai_harness import RecordingProvider
from api_harness import SECRET, TokenDevices, open_pool
from conftest import SERVER_NOW
from fastapi import FastAPI
from httpx import ASGITransport
from isolation_harness import Actor, fake_reply, new_actor
from pydantic import SecretStr

from yawmi import limits
from yawmi.ai.base import (
    PolicyViolation,
    ProviderError,
    ProviderMalformed,
    ProviderNotConfigured,
    ProviderRefusal,
)
from yawmi.ai.consent import InMemoryConsentStore
from yawmi.ai.memory import InMemoryMemoryStore
from yawmi.ai.quota import (
    MSG_RATE_LIMITED,
    AsyncpgAiUsageStore,
    InMemoryAiUsageStore,
    Refused,
    Reservation,
    ai_caps_for,
    next_local_midnight,
    quota_message,
)
from yawmi.ai.reader import InMemorySessionReader
from yawmi.ai.service import NO_DATA_LINE, InsightService
from yawmi.ai.store import InMemoryInsightStore
from yawmi.auth.session import KeyedGuard
from yawmi.auth.users import InMemoryUsersStore
from yawmi.db.pool import get_pool
from yawmi.db.tenant import OWNER_ID, PerUser, Tenant, tenant_db
from yawmi.domain.days import day_key
from yawmi.journal.memory import InMemoryJournalReader
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings
from yawmi.today.memory import InMemoryTodayReader

DAY = date(2026, 11, 10)
DAY_TEXT = DAY.isoformat()
ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
KINDS = ("memory", "postgres")

# the fixed text of D-118 amendment 2, written out (not built from `quota_message`)
QUOTA_TEXT_3 = (
    "بلغ استخدام الذكاء اليوم حدّه: 3 من 3. يتجدّد الرصيد عند منتصف الليل بالتوقيت المحلي. "
    "وتبقى الكتابة والعادات والأهداف وملخص اليوم عند إغلاقه متاحةً كالمعتاد."
)


class Clock:
    """The clock of the minute guards: only a test moves it."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@dataclass
class World:
    kind: str
    app: FastAPI
    client: httpx.AsyncClient
    provider: RecordingProvider
    clock: Clock
    actors: dict[str, Actor]
    admin: Any  # the owner (superuser) pool, `postgres` only
    patch: pytest.MonkeyPatch

    def at(self, instant: datetime) -> None:
        """Pin the server's clock (`server_now`) and let the minute guards forget."""
        self.patch.setattr("yawmi.events.models.server_now", lambda: instant)
        self.clock.advance(61)

    async def send(self, who: str, path: str, body: dict[str, Any]) -> httpx.Response:
        return await self.client.post(path, headers=self.actors[who].headers, json=body)

    async def ask(self, who: str = "u1", question: str = "ما الذي تغيّر؟") -> httpx.Response:
        self.clock.advance(61)
        return await self.send(who, "/v1/ask", {"question": question})

    async def deeper(self, who: str = "u1") -> httpx.Response:
        self.clock.advance(61)
        return await self.send(who, "/v1/insights/deeper", {"day": DAY_TEXT})

    async def close_day(self, who: str = "u1", regenerate: bool = False) -> httpx.Response:
        self.clock.advance(61)
        body = {"day": DAY_TEXT, "regenerate": regenerate}
        return await self.send(who, "/v1/day/close", body)

    async def morning(self, who: str = "u1", regenerate: bool = False) -> httpx.Response:
        self.clock.advance(61)
        body = {"day": DAY_TEXT, "regenerate": regenerate}
        return await self.send(who, "/v1/insights/morning", body)

    async def weekly(self, who: str = "u1", regenerate: bool = False) -> httpx.Response:
        self.clock.advance(61)
        body = {"day": DAY_TEXT, "regenerate": regenerate}
        return await self.send(who, "/v1/insights/weekly", body)

    async def grant(self, who: str = "u1") -> None:
        response = await self.client.put(
            "/v1/ai/consent",
            headers=self.actors[who].headers,
            json={"provider": "anthropic", "personal_text": False},
        )
        assert response.status_code == 200, response.text

    async def set_zone(self, who: str, zone: str) -> None:
        response = await self.client.patch(
            "/v1/settings", headers=self.actors[who].headers, json={"time_zone": zone}
        )
        assert response.status_code == 200, response.text

    async def add_memory(self, who: str = "u1", text: str = "عدسة للاختبار") -> str:
        response = await self.client.post(
            "/v1/ai/memory", headers=self.actors[who].headers, json={"kind": "rule", "text": text}
        )
        assert response.status_code in (200, 201), response.text
        return str(response.json()["id"])

    async def toggle_memory(self, who: str, item_id: str, active: bool) -> None:
        response = await self.client.patch(
            f"/v1/ai/memory/{item_id}", headers=self.actors[who].headers, json={"active": active}
        )
        assert response.status_code == 200, response.text

    async def usage(self, who: str) -> dict[tuple[str, date], tuple[int, int]]:
        """(bucket, day) -> (used, refunded) of one user's rows."""
        user_id = self.actors[who].user_id
        if self.kind == "memory":
            store = self.app.state.ai_usage.for_user(user_id)
            return {k: (r["used"], r["refunded"]) for k, r in store.rows.items()}
        rows = await self.admin.fetch(
            "SELECT bucket, day, used, refunded FROM yawmi.ai_usage WHERE user_id = $1", user_id
        )
        return {(r["bucket"], r["day"]): (r["used"], r["refunded"]) for r in rows}

    async def user_used(self, who: str = "u1") -> int:
        rows = await self.usage(who)
        return sum(used for (bucket, _), (used, _) in rows.items() if bucket == "user")


def reply_for(payload: dict[str, Any]) -> dict[str, Any]:
    """A valid reply of every kind: it cites the first source, or is the fixed line without one."""
    if payload.get("sources"):
        return fake_reply(payload)
    return {"lines": [NO_DATA_LINE], "question": None, "source_ids": [], "priorities": []}


class GatedProvider:
    """Blocks every call until `release` is set, and counts the calls that got in."""

    def __init__(self) -> None:
        self.release = asyncio.Event()
        self.entered = 0

    async def complete(self, system: str, user: str, schema: dict, model: str) -> dict:
        self.entered += 1
        await self.release.wait()
        return reply_for(json.loads(user.split("\n\n[تصحيح]", 1)[0]))


def make_settings() -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        anthropic_api_key="fake-anthropic-key-not-real",
    )


@asynccontextmanager
async def open_world(
    kind: str, patch: pytest.MonkeyPatch, *, real_provider: bool = False
) -> AsyncIterator[World]:
    clock = Clock()
    devices = TokenDevices()
    users = InMemoryUsersStore(devices=devices)
    others = [await users.ensure(uuid4(), None) for _ in range(2)]
    actors = {
        "owner": new_actor("O", OWNER_ID),
        "u1": new_actor("U1", others[0].id),
        "u2": new_actor("U2", others[1].id),
    }
    for actor in actors.values():
        devices.add_device(actor.device_id, "iphone", f"quota {actor.label}", actor.user_id)
    app = create_app(settings=make_settings(), devices=devices, users=users)
    app.state.ai_user_minute = KeyedGuard(clock=clock)
    app.state.ai_owner_minute = KeyedGuard(clock=clock)
    provider = RecordingProvider(reply_for)
    if not real_provider:
        app.state.insights = InsightService(provider, app.state.settings)
    if kind == "memory":
        app.state.today = InMemoryTodayReader()
        app.state.journal = InMemoryJournalReader()
        app.state.sessions = InMemorySessionReader()
        for name, factory in (
            ("insights_store", InMemoryInsightStore),
            ("ai_consent", InMemoryConsentStore),
            ("ai_memory", InMemoryMemoryStore),
            ("prefs", InMemoryPrefsStore),
            ("ai_usage", InMemoryAiUsageStore),
        ):
            setattr(app.state, name, PerUser(factory))
        admin = None
        async with _client(app) as client:
            yield World(kind, app, client, provider, clock, actors, admin, patch)
        return
    async with open_pool() as admin:
        app.state.use_db = True  # the zone of a user comes from `user_settings` (Postgres)
        for actor in actors.values():
            if actor.user_id != OWNER_ID:
                await admin.execute("INSERT INTO yawmi.users (id) VALUES ($1)", actor.user_id)
            await admin.execute(
                "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, $2, 'iphone', $3)",
                actor.device_id,
                f"quota {actor.label}",
                actor.user_id,
            )
        ids = [a.user_id for a in actors.values()]
        try:
            async with _client(app) as client:
                yield World(kind, app, client, provider, clock, actors, admin, patch)
        finally:
            for table in ("ai_usage", "ai_insights", "ai_consents", "ai_memory", "user_settings"):
                await admin.execute(f"DELETE FROM yawmi.{table} WHERE user_id = ANY($1)", ids)
            device_ids = [a.device_id for a in actors.values()]
            await admin.execute("DELETE FROM yawmi.devices WHERE id = ANY($1)", device_ids)
            others_ids = [i for i in ids if i != OWNER_ID]
            await admin.execute("DELETE FROM yawmi.users WHERE id = ANY($1)", others_ids)


@asynccontextmanager
async def _client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.fixture(params=KINDS)
async def world(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[World]:
    async with open_world(request.param, monkeypatch) as w:
        await w.grant("u1")
        await w.grant("u2")
        await w.grant("owner")
        yield w


@pytest.fixture
async def pg_world(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[World]:
    async with open_world("postgres", monkeypatch) as w:
        await w.grant("u1")
        await w.grant("u2")
        yield w


def error_of(response: httpx.Response) -> str:
    return str(response.json()["errors"][0]["type"])


# --- 1, 2: the quota ------------------------------------------------------------------------------


async def test_a_non_owner_gets_three_asks_then_a_429(world: World) -> None:
    for _ in range(3):
        assert (await world.ask()).status_code == 200
    refused = await world.ask()
    assert refused.status_code == 429
    assert error_of(refused) == "ai_quota_exceeded"
    assert refused.headers["X-Yawmi-Error"] == "ai_quota_exceeded"
    assert refused.json()["detail"] == QUOTA_TEXT_3
    # Asia/Riyadh at 15:00 local (12:00Z): midnight is 21:00Z
    seconds = int((datetime(2026, 11, 10, 21, 0, tzinfo=UTC) - SERVER_NOW).total_seconds())
    assert refused.headers["Retry-After"] == str(seconds)
    assert len(world.provider.calls) == 3
    assert await world.user_used() == 3


async def test_deeper_shares_the_bucket_of_ask(world: World) -> None:
    assert (await world.ask()).status_code == 200
    assert (await world.ask()).status_code == 200
    assert (await world.deeper()).status_code == 200
    refused = await world.deeper()
    assert refused.status_code == 429
    assert error_of(refused) == "ai_quota_exceeded"
    assert len(world.provider.calls) == 3


# --- 3, 4: the free closure ----------------------------------------------------------------------


async def test_the_first_closure_of_a_day_is_free_and_a_repeat_costs_nothing(world: World) -> None:
    for _ in range(3):
        assert (await world.ask()).status_code == 200
    calls = len(world.provider.calls)
    first = await world.close_day()
    assert first.status_code == 200
    assert len(world.provider.calls) == calls + 1
    repeat = await world.close_day()  # (guard) a repeat returns the stored row
    assert repeat.status_code == 200
    assert repeat.json()["id"] == first.json()["id"]
    assert len(world.provider.calls) == calls + 1
    same = await world.close_day(regenerate=True)  # same sources: no call, no charge
    assert same.status_code == 200
    assert len(world.provider.calls) == calls + 1
    assert await world.user_used() == 3
    await world.add_memory()  # a changed request (the memory block is part of its hash)
    changed = await world.close_day(regenerate=True)
    assert changed.status_code == 429
    assert error_of(changed) == "ai_quota_exceeded"
    assert len(world.provider.calls) == calls + 1


async def test_a_closure_that_sent_nothing_gives_the_free_slot_back(world: World) -> None:
    world.provider.script = [ProviderNotConfigured("no key"), reply_for]
    first = await world.close_day()
    assert first.status_code == 503
    assert (await world.usage("u1")).get(("closure", DAY), (0, 0)) == (0, 0)
    retry = await world.close_day()
    assert retry.status_code == 200
    rows = await world.usage("u1")
    assert rows[("closure", DAY)] == (1, 0)
    assert await world.user_used() == 0  # still free


BAD = {"unexpected": "not a reply"}  # fails the schema on both attempts


@pytest.mark.parametrize(
    ("script", "status"),
    [
        ([BAD, BAD, reply_for], 502),  # InsightInvalid after the repair attempt
        ([ProviderError("read timeout"), reply_for], 502),  # a transport failure
    ],
    ids=["invalid-reply", "transport-error"],
)
async def test_a_billed_failure_keeps_the_free_closure_spent(
    world: World, script: list[Any], status: int
) -> None:
    world.provider.script = list(script)  # the provider consumes its script
    first = await world.close_day()
    assert first.status_code == status
    assert (await world.usage("u1"))[("closure", DAY)] == (1, 0)  # not given back
    retry = await world.close_day()
    assert retry.status_code == 200
    assert await world.user_used() == 1  # the retry is charged to the quota


async def test_a_morning_that_failed_makes_the_next_visit_call_a_quota_charge(
    world: World,
) -> None:
    """The default of owner question 12: a spent free slot falls to the quota."""
    world.provider.script = [BAD, BAD, reply_for]
    assert (await world.morning()).status_code == 502
    assert (await world.usage("u1"))[("insight", DAY)] == (1, 0)
    visit = await world.morning(regenerate=False)  # the automatic visit call
    assert visit.status_code == 200
    assert await world.user_used() == 1


# --- 5, 6: morning and weekly do not renew by themselves ------------------------------------------


async def test_a_morning_is_not_renewed_by_a_memory_toggle(world: World) -> None:
    item = await world.add_memory()
    first = await world.morning()
    assert first.status_code == 200
    assert len(world.provider.calls) == 1
    assert await world.user_used() == 0
    await world.toggle_memory("u1", item, False)
    again = await world.morning(regenerate=False)  # the F5 vector: the hash changed
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert again.json()["lines"] == first.json()["lines"]
    assert len(world.provider.calls) == 1
    asked = await world.morning(regenerate=True)
    assert asked.status_code == 200
    assert len(world.provider.calls) == 2
    assert await world.user_used() == 1


async def test_a_weekly_is_charged_and_not_renewed_by_itself(world: World) -> None:
    item = await world.add_memory()
    first = await world.weekly()
    assert first.status_code == 200
    assert await world.user_used() == 1
    await world.toggle_memory("u1", item, False)
    again = await world.weekly(regenerate=False)
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert len(world.provider.calls) == 1
    asked = await world.weekly(regenerate=True)
    assert asked.status_code == 200
    assert len(world.provider.calls) == 2
    assert await world.user_used() == 2


# --- 7: the owner ---------------------------------------------------------------------------------


async def test_the_owner_has_no_daily_quota_and_keeps_renewing(world: World) -> None:
    for _ in range(5):
        assert (await world.ask("owner")).status_code == 200
    for _ in range(3):
        assert (await world.deeper("owner")).status_code == 200
    first = await world.morning("owner")
    assert first.status_code == 200
    await world.add_memory("owner")  # a changed request: the owner's morning renews, as today
    calls = len(world.provider.calls)
    renewed = await world.morning("owner")
    assert renewed.status_code == 200
    assert len(world.provider.calls) == calls + 1
    assert await world.usage("owner") == {}


async def test_the_owner_minute_guard_and_the_stored_row_on_an_unrequested_renewal(
    world: World,
) -> None:
    world.clock.advance(61)
    first = await world.send("owner", "/v1/insights/morning", {"day": DAY_TEXT})  # slot 1
    assert first.status_code == 200
    await world.add_memory("owner")
    for _ in range(9):  # slots 2 to 10
        response = await world.send("owner", "/v1/ask", {"question": "سؤال"})
        assert response.status_code == 200
    # the guard is full: a renewal nobody asked for returns the stored row, never a 429
    kept = await world.send("owner", "/v1/insights/morning", {"day": DAY_TEXT})
    assert kept.status_code == 200
    assert kept.json()["id"] == first.json()["id"]
    limited = await world.send("owner", "/v1/ask", {"question": "سؤال"})
    assert limited.status_code == 429
    assert error_of(limited) == "ai_rate_limited"
    assert limited.headers["Retry-After"] == "60"
    assert limited.headers["X-Yawmi-Error"] == "ai_rate_limited"
    assert limited.json()["detail"] == MSG_RATE_LIMITED


# --- 8: the minute guard --------------------------------------------------------------------------


async def test_a_non_owner_minute_guard_refuses_the_third_ask_in_a_minute(world: World) -> None:
    world.clock.advance(61)
    for _ in range(2):
        response = await world.send("u1", "/v1/ask", {"question": "سؤال"})
        assert response.status_code == 200
    third = await world.send("u1", "/v1/ask", {"question": "سؤال"})
    assert third.status_code == 429
    assert error_of(third) == "ai_rate_limited"
    assert third.json()["detail"] == MSG_RATE_LIMITED
    assert third.headers["Retry-After"] == "60"
    assert await world.user_used() == 2
    world.clock.advance(60)
    after = await world.send("u1", "/v1/ask", {"question": "سؤال"})
    assert after.status_code == 200


async def test_the_minute_slot_is_not_given_back_after_a_failure(world: World) -> None:
    world.provider.script = [ProviderNotConfigured("no key")]  # the last item repeats
    world.clock.advance(61)
    for _ in range(2):
        response = await world.send("u1", "/v1/ask", {"question": "سؤال"})
        assert response.status_code == 503  # the daily unit comes back, the minute slot does not
    third = await world.send("u1", "/v1/ask", {"question": "سؤال"})
    assert third.status_code == 429
    assert error_of(third) == "ai_rate_limited"
    assert await world.user_used() == 0


# --- 9: isolation ---------------------------------------------------------------------------------


async def test_one_users_quota_changes_nothing_for_another(world: World) -> None:
    for _ in range(3):
        assert (await world.ask("u1")).status_code == 200
    assert (await world.ask("u1")).status_code == 429
    before = await world.usage("u1")
    calls = len(world.provider.calls)
    assert (await world.ask("u2")).status_code == 200
    assert len(world.provider.calls) == calls + 1
    assert await world.usage("u1") == before
    assert await world.user_used("u2") == 1


async def test_a_user_reads_and_updates_only_their_own_usage_rows(pg_world: World) -> None:
    for _ in range(3):
        assert (await pg_world.ask("u1")).status_code == 200
    assert (await pg_world.ask("u2")).status_code == 200
    a, b = pg_world.actors["u1"].user_id, pg_world.actors["u2"].user_id
    as_b = tenant_db(Tenant(b))
    rows = await as_b.fetch("SELECT user_id, used FROM yawmi.ai_usage")
    assert rows and {r["user_id"] for r in rows} == {b}
    assert await as_b.execute("UPDATE yawmi.ai_usage SET used = 0 WHERE user_id = $1", a) == (
        "UPDATE 0"
    )
    assert await pg_world.user_used("u1") == 3


# --- 10: refunds ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "failure",
    [ProviderNotConfigured("no key"), PolicyViolation("raw health")],
    ids=["not-configured", "policy-violation"],
)
async def test_an_unbilled_failure_is_always_given_back(world: World, failure: Exception) -> None:
    world.provider.script = [failure]
    for _ in range(5):  # past the billed cap: unbilled failures have none
        response = await world.ask()
        assert response.status_code in (503, 422)
    rows = await world.usage("u1")
    assert rows.get(("user", DAY), (0, 0)) == (0, 0)


@pytest.mark.parametrize(
    "script",
    [
        [ProviderRefusal("declined")],
        [BAD],
        [ProviderError("cut off")],
        [ProviderError("transport")],
    ],
    ids=["refusal", "invalid-reply", "cut-off", "transport"],
)
async def test_a_billed_failure_is_given_back_three_times_then_counted(
    world: World, script: list[Any]
) -> None:
    world.provider.script = list(script)
    for _ in range(4):
        assert (await world.ask()).status_code in (422, 502)
    assert (await world.usage("u1"))[("user", DAY)] == (1, 3)


async def test_a_read_timeout_is_billed_and_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        await world.grant("u1")
        with respx.mock:
            respx.post(ANTHROPIC_URL).mock(side_effect=httpx.ReadTimeout("slow"))
            for _ in range(4):
                assert (await world.ask()).status_code == 502
        assert (await world.usage("u1"))[("user", DAY)] == (1, 3)


async def test_a_failure_after_a_billed_first_attempt_is_billed(world: World) -> None:
    world.provider.script = [ProviderMalformed("not json"), ProviderError("transport")]
    assert (await world.ask()).status_code == 502
    assert (await world.usage("u1"))[("user", DAY)] == (0, 1)  # refunded as billed, not unbilled


@pytest.mark.parametrize(
    ("failure", "status", "code"),
    [
        (ProviderRefusal("x"), 422, "ai_refusal"),
        (PolicyViolation("x"), 422, "raw_health_not_allowed"),
        (ProviderNotConfigured("x"), 503, "ai_not_configured"),
        (ProviderError("x"), 502, "ai_unavailable"),
    ],
)
async def test_generate_still_maps_every_exception_as_before(
    world: World, failure: Exception, status: int, code: str
) -> None:  # (guard for the mapping)
    world.provider.script = [failure]
    response = await world.ask()
    assert response.status_code == status
    assert error_of(response) == code


async def test_a_cancelled_request_still_gives_its_unit_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The settle is shielded: it completes although the request task is cancelled."""
    async with open_world("memory", monkeypatch) as world:
        await world.grant("u1")
        gated = GatedProvider()
        world.app.state.insights = InsightService(gated, world.app.state.settings)
        task = asyncio.create_task(world.ask())
        for _ in range(250):
            if gated.entered:
                break
            await asyncio.sleep(0.02)
        assert gated.entered == 1
        assert await world.user_used() == 1  # reserved before the call
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await asyncio.gather(*list(world.app.state.ai_settle_tasks))
        assert (await world.usage("u1"))[("user", DAY)] == (0, 1)  # refunded as billed


# --- 11: atomicity on Postgres --------------------------------------------------------------------


async def test_ten_concurrent_reservations_of_one_user_take_exactly_the_cap(
    pg_world: World,
) -> None:
    user = pg_world.actors["u1"].user_id
    store = AsyncpgAiUsageStore(tenant_db(Tenant(user)))
    now = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)
    results = await asyncio.gather(*(store.reserve_user(now, "Asia/Riyadh", 3) for _ in range(10)))
    assert sum(isinstance(r, Reservation) for r in results) == 3
    assert sum(isinstance(r, Refused) for r in results) == 7
    assert await pg_world.user_used("u1") == 3


async def test_concurrent_asks_reserve_before_the_call_and_hold_no_connection(
    pg_world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    pool = get_pool()
    n = pool.get_max_size()
    monkeypatch.setattr(limits, "AI_USER_DAILY_REQUESTS", n)
    monkeypatch.setattr(limits, "AI_USER_PER_MINUTE", 100)
    gated = GatedProvider()
    pg_world.app.state.insights = InsightService(gated, pg_world.app.state.settings)
    tasks = [
        asyncio.create_task(pg_world.send("u1", "/v1/ask", {"question": "سؤال"}))
        for _ in range(n + 4)
    ]
    for _ in range(500):
        refused = [t for t in tasks if t.done()]
        if gated.entered == n and len(refused) == 4:
            break
        await asyncio.sleep(0.02)
    assert gated.entered == n
    assert [t.result().status_code for t in tasks if t.done()] == [429] * 4
    assert {error_of(t.result()) for t in tasks if t.done()} == {"ai_quota_exceeded"}
    # the reservation came before the call
    assert await pg_world.user_used("u1") == n
    # no connection is held across the provider call: another user's request still completes
    other = await asyncio.wait_for(
        pg_world.client.get("/v1/settings", headers=pg_world.actors["u2"].headers), 5
    )
    assert other.status_code == 200
    idle = await pg_world.admin.fetchval(
        "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
        " AND state = 'idle in transaction'"
    )
    assert idle == 0
    gated.release.set()
    results = await asyncio.gather(*tasks)
    assert sorted(r.status_code for r in results) == [200] * n + [429] * 4


# --- 12: the zone rule ----------------------------------------------------------------------------


async def _spend(world: World, at: datetime, times: int = 3) -> None:
    world.at(at)
    for _ in range(times):
        assert (await world.ask()).status_code == 200


async def test_a_plain_midnight_resets_the_quota(world: World) -> None:
    """3 used at 23:50 local, an ask at 00:05 local: the case the research wording would refuse."""
    await world.set_zone("u1", "Asia/Riyadh")
    await _spend(world, datetime(2026, 11, 10, 20, 50, tzinfo=UTC))  # 23:50 Riyadh
    world.at(datetime(2026, 11, 10, 20, 55, tzinfo=UTC))
    assert (await world.ask()).status_code == 429  # still the same local day
    world.at(datetime(2026, 11, 10, 21, 5, tzinfo=UTC))  # 00:05 Riyadh
    assert (await world.ask()).status_code == 200


async def test_moving_east_keeps_the_old_window_until_it_ends(world: World) -> None:
    await world.set_zone("u1", "Asia/Riyadh")
    await _spend(world, datetime(2026, 12, 3, 19, 0, tzinfo=UTC))  # 22:00 Riyadh
    await world.set_zone("u1", "Pacific/Kiritimati")  # local 2026-12-04 09:00
    world.at(datetime(2026, 12, 3, 19, 30, tzinfo=UTC))
    refused = await world.ask()
    assert refused.status_code == 429
    until = datetime(2026, 12, 3, 21, 0, tzinfo=UTC)
    assert refused.headers["Retry-After"] == str(
        int((until - datetime(2026, 12, 3, 19, 30, tzinfo=UTC)).total_seconds())
    )
    world.at(datetime(2026, 12, 3, 21, 0, 1, tzinfo=UTC))
    assert (await world.ask()).status_code == 200
    assert ("user", date(2026, 12, 4)) in await world.usage("u1")


async def test_moving_west_keeps_the_old_window_until_the_new_zone_passes_it(
    world: World,
) -> None:
    await world.set_zone("u1", "Asia/Riyadh")
    await _spend(world, datetime(2026, 12, 3, 20, 0, tzinfo=UTC))  # 23:00 Riyadh
    await world.set_zone("u1", "America/Los_Angeles")
    world.at(datetime(2026, 12, 3, 21, 30, tzinfo=UTC))  # LA 2026-12-03 13:30
    assert (await world.ask()).status_code == 429
    world.at(datetime(2026, 12, 4, 8, 0, 1, tzinfo=UTC))  # just after LA midnight
    assert (await world.ask()).status_code == 200


async def test_moving_west_by_more_than_a_day_of_offset(world: World) -> None:
    await world.set_zone("u1", "Pacific/Kiritimati")
    await _spend(world, datetime(2026, 12, 3, 19, 0, tzinfo=UTC))  # local 2026-12-04 09:00
    rows = await world.usage("u1")
    assert ("user", date(2026, 12, 4)) in rows
    await world.set_zone("u1", "Pacific/Honolulu")  # local 2026-12-03 09:00: row.day - 1
    now = datetime(2026, 12, 3, 19, 30, tzinfo=UTC)
    world.at(now)
    refused = await world.ask()
    assert refused.status_code == 429
    until = datetime(2026, 12, 5, 10, 0, tzinfo=UTC)  # Honolulu midnight after 2026-12-04
    assert refused.headers["Retry-After"] == str(int((until - now).total_seconds()))
    world.at(datetime(2026, 12, 4, 10, 0, 1, tzinfo=UTC))  # Honolulu 2026-12-04 00:00:01
    assert (await world.ask()).status_code == 429
    world.at(datetime(2026, 12, 5, 10, 0, 1, tzinfo=UTC))
    assert (await world.ask()).status_code == 200
    assert ("user", date(2026, 12, 5)) in await world.usage("u1")


# the one 2026 zone whose clock changes at midnight: Lebanon skips 00:00 in March (00:00 -> 01:00)
# and repeats 23:00 in October (00:00 -> 23:00 of the day before)
MIDNIGHT_DST_ZONE = "Asia/Beirut"
ZONES_2026 = ("Asia/Riyadh", "America/Los_Angeles", "Pacific/Kiritimati", MIDNIGHT_DST_ZONE)


@pytest.mark.parametrize("zone", ZONES_2026)
def test_next_local_midnight_is_the_first_instant_of_the_next_day(zone: str) -> None:
    day = date(2026, 1, 1)
    while day.year == 2026:
        end = next_local_midnight(day, zone)
        assert end.tzinfo is not None and end.utcoffset() == timedelta(0)
        assert day_key(end - timedelta(microseconds=1), zone) == day, (zone, day)
        assert day_key(end, zone) == day + timedelta(days=1), (zone, day)
        day += timedelta(days=1)


def test_the_midnight_zone_really_changes_its_clock_at_midnight() -> None:
    skipped = next_local_midnight(date(2026, 3, 28), MIDNIGHT_DST_ZONE)
    assert skipped == datetime(2026, 3, 28, 22, 0, tzinfo=UTC)  # 00:00 of the 29th does not exist
    repeated = next_local_midnight(date(2026, 10, 24), MIDNIGHT_DST_ZONE)
    assert repeated == datetime(2026, 10, 24, 22, 0, tzinfo=UTC)  # 23:00 happens twice


# --- 13: the one call site ------------------------------------------------------------------------

YAWMI = Path(__file__).resolve().parents[1] / "yawmi"


def _functions(tree: ast.Module) -> dict[str, ast.AsyncFunctionDef | ast.FunctionDef]:
    return {
        n.name: n for n in ast.walk(tree) if isinstance(n, ast.AsyncFunctionDef | ast.FunctionDef)
    }


def _calls(node: ast.AST, name: str) -> list[ast.Call]:
    found = []
    for n in ast.walk(node):
        if isinstance(n, ast.Call):
            func = n.func
            called = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", None)
            if called == name:
                found.append(n)
    return found


def test_the_provider_is_called_from_one_place() -> None:
    insights = YAWMI / "routes" / "insights.py"
    for path in YAWMI.rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for fn in _functions(tree).values():
            if _calls(fn, "generate") and not (path == insights and fn.name == "_generate"):
                raise AssertionError(f"{path.name}::{fn.name} calls .generate(")
    tree = ast.parse(insights.read_text(encoding="utf-8"))
    functions = _functions(tree)
    assert _calls(functions["_generate"], "generate")
    callers = [
        fn for name, fn in functions.items() if name != "_generate" and _calls(fn, "_generate")
    ]
    assert {fn.name for fn in callers} == {"_stored_insight", "ask", "deeper_insight"}
    for fn in callers:
        for call in _calls(fn, "_generate"):
            last = call.args[-1]
            assert isinstance(last, ast.Name) and last.id == "reservation", fn.name
        reserves = _calls(fn, "reserve")
        assert len(reserves) == 1, fn.name
        assert reserves[0].func.value.id == "meter"  # type: ignore[attr-defined]
    for name in ("ask", "deeper_insight"):
        reserve = _calls(functions[name], "reserve")[0]
        grounding = _calls(functions[name], "ground")[0]
        assert reserve.lineno < grounding.lineno, name
    stored = functions["_stored_insight"]
    unchanged = next(
        n
        for n in ast.walk(stored)
        if isinstance(n, ast.Compare) and "request_hash" in ast.dump(n) and "digest" in ast.dump(n)
    )
    assert unchanged.lineno < _calls(stored, "reserve")[0].lineno


# --- 14: the messages -----------------------------------------------------------------------------


def test_the_messages_are_user_messages_and_the_text_is_the_fixed_one() -> None:
    from yawmi.routes.insights import USER_MESSAGES

    assert quota_message(3) == QUOTA_TEXT_3
    assert QUOTA_TEXT_3 in USER_MESSAGES
    assert MSG_RATE_LIMITED in USER_MESSAGES


async def test_the_429_text_follows_the_caps_function(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "AI_USER_DAILY_REQUESTS", 1)
    assert (await world.ask()).status_code == 200
    refused = await world.ask()
    assert refused.status_code == 429
    assert refused.json()["detail"] == quota_message(1)
    assert "1 من 1" in refused.json()["detail"]


def test_the_caps_come_from_one_function(monkeypatch: pytest.MonkeyPatch) -> None:
    @dataclass
    class U:
        is_owner: bool

    owner, user = ai_caps_for(U(True)), ai_caps_for(U(False))
    assert (owner.daily, owner.per_minute) == (None, limits.AI_OWNER_PER_MINUTE)
    assert (user.daily, user.per_minute) == (
        limits.AI_USER_DAILY_REQUESTS,
        limits.AI_USER_PER_MINUTE,
    )
    monkeypatch.setattr(limits, "AI_USER_PER_MINUTE", 7)
    assert ai_caps_for(U(False)).per_minute == 7


# --- 16: OpenAPI ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "/v1/ask",
        "/v1/day/close",
        "/v1/insights/morning",
        "/v1/insights/weekly",
        "/v1/insights/deeper",
    ],
)
def test_the_five_ai_routes_document_the_429(path: str) -> None:
    spec = create_app(devices=TokenDevices()).openapi()
    responses = spec["paths"][path]["post"]["responses"]
    assert "429" in responses
    assert "ai_quota_exceeded" in responses["429"]["description"]
    assert "ai_rate_limited" in responses["429"]["description"]


# --- the F5 scenario, end to end, on Postgres ---------------------------------------------------


async def test_the_f5_scenario_costs_three_provider_calls_in_all(pg_world: World) -> None:
    """A signed-in non-owner who self-granted consent loops the weekly review while toggling a
    memory item (the old vector), then loops `ask`: the provider is called exactly 3 times."""
    world = pg_world
    item = await world.add_memory()
    first = await world.weekly()
    assert first.status_code == 200
    for step in range(4):
        await world.toggle_memory("u1", item, step % 2 == 1)  # the request's hash changes each time
        again = await world.weekly(regenerate=False)
        assert again.status_code == 200
        assert again.json()["id"] == first.json()["id"]
    assert len(world.provider.calls) == 1  # one call in all 5 weekly requests
    results = [await world.ask() for _ in range(10)]
    assert [r.status_code for r in results] == [200, 200] + [429] * 8
    assert {error_of(r) for r in results[2:]} == {"ai_quota_exceeded"}
    assert len(world.provider.calls) == 3
    assert await world.user_used() == 3
