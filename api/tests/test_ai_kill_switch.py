"""SEC-9: the AI kill switch (`YAWMI_AI_ENABLED`) and the global daily ceiling
(`YAWMI_AI_GLOBAL_DAILY_REQUESTS`) of the meter.

The world, the users and the clocks are those of `test_ai_quota` (two real non-owner users and the
owner; `memory` and `postgres` backends). Time is pinned with `World.at` (`server_now`).
"""

import asyncio
import json
import os
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
import respx
from api_harness import SECRET
from isolation_harness import fake_reply
from pydantic import SecretStr
from test_ai_quota import (
    ANTHROPIC_URL,
    KINDS,
    World,
    error_of,
    open_world,
    reply_for,
)

from yawmi.ai.base import ProviderError, ProviderNotConfigured
from yawmi.ai.quota import MSG_DISABLED, MSG_GLOBAL_LIMIT
from yawmi.ai.service import InsightService
from yawmi.routes.insights import USER_MESSAGES
from yawmi.settings import Settings

ROUTES = ("ask", "deeper", "morning", "weekly", "close_day")
NEXT_DAY = datetime(2026, 11, 11, 0, 0, 5, tzinfo=UTC)  # 3 minutes into the next UTC day


@pytest.fixture(params=KINDS)
async def world(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[World]:
    async with open_world(request.param, monkeypatch) as w:
        for who in ("u1", "u2", "owner"):
            await w.grant(who)
        yield w


def configure(world: World, **changes: Any) -> None:
    """Change what the running app reads from its settings (read per request, `SettingsDep`)."""
    world.app.state.settings = world.app.state.settings.model_copy(update=changes)


async def call(world: World, route: str, who: str) -> httpx.Response:
    return await getattr(world, route)(who)


# --- K1: the switch -------------------------------------------------------------------------------


@pytest.mark.parametrize("who", ["u1", "owner"])
async def test_k1_a_disabled_service_refuses_every_route_for_everyone(
    world: World, who: str
) -> None:
    configure(world, ai_enabled=False)
    for route in ROUTES * 3:  # 15 refusals: more than the owner's ten a minute, the user's two
        response = await call(world, route, who)
        assert response.status_code == 503, route
        assert error_of(response) == "ai_disabled", route
        assert response.headers["X-Yawmi-Error"] == "ai_disabled"
        assert "Retry-After" not in response.headers
        assert response.json()["detail"] == MSG_DISABLED
    assert world.provider.calls == []
    assert await world.usage(who) == {}  # no quota row, not even an empty one
    # no minute slot was taken: the refusals did not use up the minute guard of either caller
    configure(world, ai_enabled=True)
    for _ in range(2):
        assert (await world.send(who, "/v1/ask", {"question": "ما الذي تغيّر؟"})).status_code == 200


async def test_k1_a_stored_row_is_still_served_while_disabled(world: World) -> None:
    first = await world.close_day()
    assert first.status_code == 200
    configure(world, ai_enabled=False)
    again = await world.close_day()
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert len(world.provider.calls) == 1


async def test_k1_the_switch_comes_first_even_when_the_ceiling_is_spent(world: World) -> None:
    configure(world, ai_enabled=False, ai_global_daily_requests=0)
    refused = await world.ask()
    assert error_of(refused) == "ai_disabled"


# --- K2: the global ceiling -----------------------------------------------------------------------


async def test_k2_the_third_request_of_a_day_is_refused_but_not_the_owner(world: World) -> None:
    configure(world, ai_global_daily_requests=2)
    assert (await world.ask("u1")).status_code == 200
    assert (await world.ask("u2")).status_code == 200
    for who in ("u1", "u2"):
        refused = await world.ask(who)
        assert refused.status_code == 503
        assert error_of(refused) == "ai_global_limit"
        assert refused.headers["X-Yawmi-Error"] == "ai_global_limit"
        assert refused.json()["detail"] == MSG_GLOBAL_LIMIT
        # 12:00Z to the next UTC midnight
        assert refused.headers["Retry-After"] == str(12 * 3600)
    assert (await world.ask("owner")).status_code == 200  # the owner is outside the ceiling
    assert len(world.provider.calls) == 3
    assert await world.user_used("u1") == 1  # a refusal wrote nothing


async def test_k2_every_route_of_a_non_owner_meets_the_ceiling(world: World) -> None:
    configure(world, ai_global_daily_requests=0)
    for route in ROUTES:
        refused = await call(world, route, "u1")
        assert refused.status_code == 503, route
        assert error_of(refused) == "ai_global_limit", route
    assert world.provider.calls == []
    assert await world.usage("u1") == {}


async def test_k2_a_free_first_closure_takes_a_slot_too(world: World) -> None:
    configure(world, ai_global_daily_requests=1)
    assert (await world.close_day("u1")).status_code == 200  # free for u1, but a provider call
    refused = await world.close_day("u2")
    assert refused.status_code == 503
    assert error_of(refused) == "ai_global_limit"


async def test_k2_a_request_that_falls_from_the_free_slot_to_the_quota_holds_one_slot(
    world: World,
) -> None:
    configure(world, ai_global_daily_requests=3)
    world.provider.script = [ProviderError("transport"), reply_for]
    assert (
        await world.close_day("u1")
    ).status_code == 502  # billed: the free slot and 1 slot spent
    assert (await world.close_day("u1")).status_code == 200  # free slot spent: the quota, 1 slot
    assert (await world.ask("u2")).status_code == 200  # the 3rd slot
    refused = await world.ask("u2")
    assert error_of(refused) == "ai_global_limit"


# --- K3: refunds ----------------------------------------------------------------------------------


async def test_k3_an_unbilled_failure_gives_its_slot_back(world: World) -> None:
    configure(world, ai_global_daily_requests=1)
    world.provider.script = [ProviderNotConfigured("no key"), reply_for]
    assert error_of(await world.ask("u1")) == "ai_not_configured"
    assert (await world.ask("u2")).status_code == 200  # the slot was free again
    assert error_of(await world.ask("u2")) == "ai_global_limit"


async def test_k3_a_grounding_failure_of_ask_gives_its_slot_back(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    configure(world, ai_global_daily_requests=1)

    async def broken(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("grounding failed")

    with monkeypatch.context() as patch:
        patch.setattr("yawmi.routes.insights.ground", broken)
        with pytest.raises(RuntimeError):
            await world.ask("u1")
    assert world.provider.calls == []
    assert (await world.ask("u2")).status_code == 200


async def test_k3_an_exception_while_reserving_gives_its_slot_back(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    configure(world, ai_global_daily_requests=1)

    def broken(self: Any, guard: Any) -> bool:
        raise RuntimeError("minute guard failed")

    with monkeypatch.context() as patch:
        patch.setattr("yawmi.ai.quota.AiMeter._acquire", broken)
        with pytest.raises(RuntimeError):
            await world.ask("u1")
    assert world.provider.calls == []
    assert (await world.ask("u2")).status_code == 200


async def test_k3_a_billed_failure_keeps_its_slot(world: World) -> None:
    configure(world, ai_global_daily_requests=1)
    world.provider.script = [ProviderError("transport"), reply_for]
    assert (await world.ask("u1")).status_code == 502
    assert error_of(await world.ask("u2")) == "ai_global_limit"


async def test_k3b_a_refusal_by_the_minute_guard_leaves_the_count_unchanged(world: World) -> None:
    configure(world, ai_global_daily_requests=3)
    body = {"question": "ما الذي تغيّر؟"}
    for _ in range(2):  # the two slots of u1's minute
        assert (await world.send("u1", "/v1/ask", body)).status_code == 200
    limited = await world.send("u1", "/v1/ask", body)
    assert error_of(limited) == "ai_rate_limited"
    assert (await world.ask("u2")).status_code == 200  # the third slot: u1's refusal kept none


async def test_k3b_a_refusal_by_the_daily_quota_leaves_the_count_unchanged(world: World) -> None:
    configure(world, ai_global_daily_requests=4)
    for _ in range(3):
        assert (await world.ask("u1")).status_code == 200
    spent = await world.ask("u1")
    assert error_of(spent) == "ai_quota_exceeded"
    assert (await world.ask("u2")).status_code == 200  # the fourth slot: the refusal kept none
    assert error_of(await world.ask("u2")) == "ai_global_limit"


# --- K4: the UTC day ------------------------------------------------------------------------------


async def test_k4_the_count_starts_again_on_the_next_utc_day(world: World) -> None:
    configure(world, ai_global_daily_requests=1)
    assert (await world.ask("u1")).status_code == 200
    assert error_of(await world.ask("u2")) == "ai_global_limit"
    world.at(NEXT_DAY)
    assert (await world.ask("u2")).status_code == 200
    assert error_of(await world.ask("u2")) == "ai_global_limit"


class Delayed:
    """The first call waits for `release`, then fails unbilled; later calls get a valid reply."""

    def __init__(self) -> None:
        self.release = asyncio.Event()
        self.entered = 0

    async def complete(self, system: str, user: str, schema: dict, model: str) -> dict:
        self.entered += 1
        if self.entered == 1:
            await self.release.wait()
            raise ProviderNotConfigured("no key")
        return fake_reply(json.loads(user.split("\n\n[تصحيح]", 1)[0]))


async def test_k4_a_slot_settled_after_midnight_does_not_lower_the_new_days_count(
    world: World,
) -> None:
    configure(world, ai_global_daily_requests=2)
    slow = Delayed()
    world.app.state.insights = InsightService(slow, world.app.state.settings)
    world.at(datetime(2026, 11, 10, 23, 59, 55, tzinfo=UTC))
    task = asyncio.create_task(world.ask("u1"))
    for _ in range(250):
        if slow.entered:
            break
        await asyncio.sleep(0.02)
    assert slow.entered == 1
    world.at(NEXT_DAY)
    assert (await world.ask("u2")).status_code == 200  # the first slot of the new day
    slow.release.set()
    assert error_of(await task) == "ai_not_configured"  # unbilled: its slot goes back to day 1
    await asyncio.gather(*list(world.app.state.ai_settle_tasks))
    assert (await world.ask("u2")).status_code == 200  # the second slot of the new day
    assert error_of(await world.ask("u2")) == "ai_global_limit"  # the refund did not free a third


def _bare_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """No YAWMI_* variable of the shell, except the two a `Settings()` requires."""
    for name in [n for n in os.environ if n.startswith("YAWMI_")]:
        monkeypatch.delenv(name)
    monkeypatch.setenv("YAWMI_DATABASE_URL", "postgresql://yawmi_api@localhost:5432/raqib")
    monkeypatch.setenv("YAWMI_JWT_SECRET", SECRET)


# --- K6: an empty key is no key -------------------------------------------------------------------


def test_k6_an_empty_key_is_no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    _bare_env(monkeypatch)
    monkeypatch.setenv("YAWMI_ANTHROPIC_API_KEY", "")
    monkeypatch.setenv("YAWMI_DEEPSEEK_API_KEY", "")
    settings = Settings()  # type: ignore[call-arg]
    assert settings.anthropic_api_key is None
    assert settings.deepseek_api_key is None


async def test_k6_an_empty_key_answers_503_without_any_http_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import test_ai_quota

    # what compose passes when the key is left empty: the validator turns it into no key
    keyless = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        anthropic_api_key="",  # type: ignore[arg-type]
    )
    assert keyless.anthropic_api_key is None
    monkeypatch.setattr(test_ai_quota, "make_settings", lambda: keyless)
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        await world.grant("u1")
        with respx.mock:
            sent = respx.post(ANTHROPIC_URL).mock(return_value=httpx.Response(500))
            response = await world.ask("u1")
            assert sent.called is False
    assert response.status_code == 503
    assert error_of(response) == "ai_not_configured"


# --- the texts and the contract -------------------------------------------------------------------


def test_the_new_texts_are_user_messages() -> None:
    assert MSG_DISABLED in USER_MESSAGES
    assert MSG_GLOBAL_LIMIT in USER_MESSAGES


def test_the_503_of_the_five_routes_names_the_three_codes() -> None:
    from api_harness import TokenDevices

    from yawmi.main import create_app

    spec = create_app(devices=TokenDevices()).openapi()
    for path in (
        "/v1/ask",
        "/v1/day/close",
        "/v1/insights/morning",
        "/v1/insights/weekly",
        "/v1/insights/deeper",
    ):
        description = spec["paths"][path]["post"]["responses"]["503"]["description"]
        for code in ("ai_not_configured", "ai_disabled", "ai_global_limit"):
            assert code in description, (path, code)


def test_the_settings_default_to_on_and_the_ceiling_of_the_limits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from yawmi import limits

    _bare_env(monkeypatch)
    default = Settings()  # type: ignore[call-arg]
    assert default.ai_enabled is True
    assert default.ai_global_daily_requests == limits.AI_GLOBAL_DAILY_REQUESTS == 300
    # compose passes the variable empty when the operator did not set it: that is the default
    monkeypatch.setenv("YAWMI_AI_GLOBAL_DAILY_REQUESTS", "")
    assert Settings().ai_global_daily_requests == 300  # type: ignore[call-arg]
    monkeypatch.setenv("YAWMI_AI_GLOBAL_DAILY_REQUESTS", "7")
    monkeypatch.setenv("YAWMI_AI_ENABLED", "false")
    tuned = Settings()  # type: ignore[call-arg]
    assert (tuned.ai_enabled, tuned.ai_global_daily_requests) == (False, 7)
    monkeypatch.setenv("YAWMI_AI_GLOBAL_DAILY_REQUESTS", "-1")
    with pytest.raises(ValueError):
        Settings()  # type: ignore[call-arg]
