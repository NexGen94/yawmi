"""AI-1 (D-134): Groq as a third provider, chosen per user.

The owner account uses `ai_owner_provider` when it is set (Anthropic in production) and every
other account uses `ai_provider` (Groq in production); unset, everyone uses `ai_provider`. A
consent is per provider, so one never opens another. Raw health samples reach Anthropic only.
No test calls Groq: every request goes to `respx`, with a fake key.
"""

import inspect
import json
import os
from typing import Any

import httpx
import pytest
import respx
from pydantic import SecretStr, ValidationError
from test_ai import GOOD, FakeProvider, make_request
from test_ai import make_settings as unit_settings
from test_ai_quota import (
    ANTHROPIC_URL,
    DAY,
    DAY_TEXT,
    KINDS,
    World,
    error_of,
    open_world,
    reply_for,
)

from yawmi import limits
from yawmi.ai.anthropic import AnthropicProvider
from yawmi.ai.base import (
    PolicyViolation,
    Provider,
    ProviderEmpty,
    ProviderError,
    ProviderNotConfigured,
    ProviderRefusal,
    ProviderUnavailable,
)
from yawmi.ai.choice import model_for, provider_for
from yawmi.ai.deepseek import DeepSeekProvider
from yawmi.ai.groq import API_URL, GroqProvider
from yawmi.ai.schema import insight_json_schema
from yawmi.ai.service import InsightService, build_provider
from yawmi.settings import Settings

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
FAKE_GROQ_KEY = "fake-groq-key-not-real"
GROQ_MODEL = "openai/gpt-oss-120b"
RAW = {"raw_samples": [{"hr": 71234}]}


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in list(os.environ):
        if key.startswith("YAWMI_"):
            monkeypatch.delenv(key, raising=False)


def groq_reply(
    content: str | None, finish_reason: str = "stop", refusal: str | None = None
) -> httpx.Response:
    message: dict[str, Any] = {"role": "assistant", "content": content}
    if refusal is not None:
        message["refusal"] = refusal
    return httpx.Response(
        200,
        json={
            "id": "chatcmpl-test",
            "object": "chat.completion",
            "model": GROQ_MODEL,
            "choices": [{"index": 0, "message": message, "finish_reason": finish_reason}],
        },
    )


class _Who:
    def __init__(self, owner: bool) -> None:
        self.is_owner = owner


OWNER, MEMBER = _Who(True), _Who(False)


def split_settings(**overrides: Any) -> Settings:
    """Production's shape: Groq for everyone, Anthropic for the owner."""
    values: dict[str, Any] = {
        "ai_provider": "groq",
        "ai_owner_provider": "anthropic",
        "groq_api_key": FAKE_GROQ_KEY,
        **overrides,
    }
    return unit_settings(**values)


# --- the adapter ----------------------------------------------------------------------------------


def test_the_adapter_posts_to_groqs_openai_compatible_endpoint() -> None:
    assert API_URL == GROQ_URL
    providers: list[Provider] = [GroqProvider(FAKE_GROQ_KEY)]
    assert [p.name for p in providers] == ["groq"]  # type: ignore[attr-defined]


@respx.mock
async def test_groq_sends_strict_json_schema_with_a_bearer_key_and_room_for_reasoning() -> None:
    route = respx.post(GROQ_URL).mock(return_value=groq_reply(json.dumps(GOOD, ensure_ascii=False)))
    schema = insight_json_schema()

    out = await GroqProvider(SecretStr(FAKE_GROQ_KEY)).complete(
        "نظام", "مستخدم", schema, GROQ_MODEL
    )

    assert out == GOOD
    request = route.calls.last.request
    assert request.headers["authorization"] == f"Bearer {FAKE_GROQ_KEY}"
    assert request.headers["content-type"] == "application/json"
    body = json.loads(request.content)
    assert body["model"] == GROQ_MODEL
    assert body["messages"] == [
        {"role": "system", "content": "نظام"},
        {"role": "user", "content": "مستخدم"},
    ]
    assert body["response_format"] == {
        "type": "json_schema",
        "json_schema": {"name": "insight", "strict": True, "schema": schema},
    }
    # our reading (the docs do not say it): gpt-oss reasoning shares the completion budget, so
    # the same 4096 and low effort as Anthropic leave room for the answer
    assert body["max_completion_tokens"] == 4096
    assert "max_tokens" not in body  # deprecated by Groq in favour of max_completion_tokens
    assert body["reasoning_effort"] == "low"
    assert body["include_reasoning"] is False


@respx.mock
@pytest.mark.parametrize("status", [429, 500, 502, 503])
async def test_groq_rate_limit_and_server_errors_are_unbilled_and_hide_the_body(
    status: int,
) -> None:
    """Groq does not charge a request it rejects for the rate limit or fails on its side, so the
    adapter says so (`ProviderUnavailable`) and the route gives the quota unit back."""
    body = {"error": {"message": f"secret detail {FAKE_GROQ_KEY}", "type": "tokens"}}
    respx.post(GROQ_URL).mock(
        return_value=httpx.Response(status, json=body, headers={"retry-after": "2"})
    )
    with pytest.raises(ProviderUnavailable, match=str(status)) as caught:
        await GroqProvider(FAKE_GROQ_KEY).complete("s", "u", {}, GROQ_MODEL)
    assert caught.value.retry_after == 2.0
    assert FAKE_GROQ_KEY not in str(caught.value)
    assert "secret detail" not in str(caught.value)


@respx.mock
@pytest.mark.parametrize(
    ("header", "expected"),
    [
        (None, None),
        ("soon", None),
        ("1.5", 1.5),
        ("0", 0.0),
        ("inf", None),
        ("nan", None),
        ("1e400", None),  # overflows to inf
        ("-5", None),
        ("1e30", 3600.0),  # clamped: a wait is at most an hour
        ("7200", 3600.0),
    ],
)
async def test_a_retry_after_that_is_not_seconds_is_dropped(
    header: str | None, expected: float | None
) -> None:
    headers = {} if header is None else {"retry-after": header}
    respx.post(GROQ_URL).mock(return_value=httpx.Response(503, headers=headers))
    with pytest.raises(ProviderUnavailable) as caught:
        await GroqProvider(FAKE_GROQ_KEY).complete("s", "u", {}, GROQ_MODEL)
    assert caught.value.retry_after == expected


@respx.mock
@pytest.mark.parametrize("status", [400, 401, 413])
async def test_other_http_errors_stay_billed_provider_errors(status: int) -> None:
    respx.post(GROQ_URL).mock(return_value=httpx.Response(status, json={"error": {}}))
    with pytest.raises(ProviderError, match=str(status)) as caught:
        await GroqProvider(FAKE_GROQ_KEY).complete("s", "u", {}, GROQ_MODEL)
    assert not isinstance(caught.value, ProviderUnavailable)


@respx.mock
async def test_groq_empty_reply_is_provider_empty() -> None:
    respx.post(GROQ_URL).mock(side_effect=[groq_reply(""), groq_reply(None), groq_reply("  ")])
    provider = GroqProvider(FAKE_GROQ_KEY)
    for _ in range(3):
        with pytest.raises(ProviderEmpty):
            await provider.complete("s", "u", {}, GROQ_MODEL)


@respx.mock
async def test_groq_refusal_and_content_filter_are_provider_refusals() -> None:
    respx.post(GROQ_URL).mock(
        side_effect=[groq_reply(None, refusal="لا أستطيع"), groq_reply("{}", "content_filter")]
    )
    provider = GroqProvider(FAKE_GROQ_KEY)
    for _ in range(2):
        with pytest.raises(ProviderRefusal):
            await provider.complete("s", "u", {}, GROQ_MODEL)


@respx.mock
async def test_groq_truncation_odd_bodies_and_transport_failures_are_provider_errors() -> None:
    respx.post(GROQ_URL).mock(
        side_effect=[
            groq_reply('{"lines":', "length"),
            httpx.Response(200, text="not json"),
            httpx.Response(200, json={"choices": []}),
            httpx.ConnectError("down"),
        ]
    )
    provider = GroqProvider(FAKE_GROQ_KEY)
    with pytest.raises(ProviderError, match="length"):
        await provider.complete("s", "u", {}, GROQ_MODEL)
    for _ in range(3):
        with pytest.raises(ProviderError):
            await provider.complete("s", "u", {}, GROQ_MODEL)


@respx.mock
@pytest.mark.parametrize("adapter", [GroqProvider, DeepSeekProvider])
async def test_no_adapter_but_anthropics_sends_raw_samples_even_when_called_directly(
    adapter: type,
) -> None:
    route = respx.route().mock(return_value=groq_reply("{}"))
    user = json.dumps({"context": RAW})
    with pytest.raises(PolicyViolation):
        await adapter("fake-key-not-real").complete("s", user, {}, "m")
    assert route.call_count == 0


# --- settings -------------------------------------------------------------------------------------


def base_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("YAWMI_DATABASE_URL", "postgresql://yawmi_api@localhost:5432/raqib")
    monkeypatch.setenv("YAWMI_JWT_SECRET", "test-secret-for-unit-tests-only-0123456789")


def test_groq_settings_default_to_off_and_to_gpt_oss(monkeypatch: pytest.MonkeyPatch) -> None:
    base_env(monkeypatch)
    s = Settings()  # type: ignore[call-arg]
    assert s.ai_provider == "anthropic"
    assert s.ai_owner_provider is None
    assert s.groq_api_key is None
    assert (s.groq_model_daily, s.groq_model_weekly) == (GROQ_MODEL, GROQ_MODEL)
    assert (s.model_daily, s.model_weekly) == ("claude-haiku-5-5", "claude-sonnet-5-5")
    assert (s.deepseek_model_daily, s.deepseek_model_weekly) == ("deepseek-chat", "deepseek-chat")


def test_groq_settings_come_from_the_environment_and_hide_the_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    base_env(monkeypatch)
    monkeypatch.setenv("YAWMI_AI_PROVIDER", "groq")
    monkeypatch.setenv("YAWMI_AI_OWNER_PROVIDER", "anthropic")
    monkeypatch.setenv("YAWMI_GROQ_API_KEY", FAKE_GROQ_KEY)
    monkeypatch.setenv("YAWMI_GROQ_MODEL_DAILY", "openai/gpt-oss-20b")
    s = Settings()  # type: ignore[call-arg]
    assert (s.ai_provider, s.ai_owner_provider) == ("groq", "anthropic")
    assert s.groq_api_key is not None
    assert s.groq_api_key.get_secret_value() == FAKE_GROQ_KEY
    assert s.groq_model_daily == "openai/gpt-oss-20b"
    for text in (repr(s), str(s)):
        assert FAKE_GROQ_KEY not in text


def test_the_empty_values_compose_passes_mean_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    base_env(monkeypatch)
    names = (
        "DEEPSEEK_MODEL_DAILY",
        "DEEPSEEK_MODEL_WEEKLY",
        "AI_PROVIDER",
        "AI_OWNER_PROVIDER",
        "GROQ_API_KEY",
        "GROQ_MODEL_DAILY",
        "GROQ_MODEL_WEEKLY",
    )
    for name in names:
        monkeypatch.setenv(f"YAWMI_{name}", "")
    s = Settings()  # type: ignore[call-arg]
    assert s.ai_provider == "anthropic"
    assert s.ai_owner_provider is None
    assert s.groq_api_key is None
    assert (s.groq_model_daily, s.groq_model_weekly) == (GROQ_MODEL, GROQ_MODEL)
    assert (s.deepseek_model_daily, s.deepseek_model_weekly) == ("deepseek-chat", "deepseek-chat")


@pytest.mark.parametrize("name", ["GROQ_MODEL_DAILY", "GROQ_MODEL_WEEKLY"])
def test_a_groq_model_that_is_not_gpt_oss_refuses_the_start(
    monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    """Only gpt-oss takes strict json_schema with `reasoning_effort` and `include_reasoning`, so
    another model fails at startup instead of on every call."""
    base_env(monkeypatch)
    monkeypatch.setenv(f"YAWMI_{name}", "llama-3.3-70b-versatile")
    with pytest.raises(ValidationError):
        Settings()  # type: ignore[call-arg]


@pytest.mark.parametrize("name", ["AI_PROVIDER", "AI_OWNER_PROVIDER"])
def test_an_unknown_provider_refuses_the_start(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    base_env(monkeypatch)
    monkeypatch.setenv(f"YAWMI_{name}", "openai")
    with pytest.raises(ValidationError):
        Settings()  # type: ignore[call-arg]


# --- the one choice -------------------------------------------------------------------------------


def test_the_owner_gets_the_owner_provider_and_everyone_else_the_shared_one() -> None:
    s = split_settings()
    assert provider_for(OWNER, s) == "anthropic"
    assert provider_for(MEMBER, s) == "groq"
    assert provider_for(None, s) == "groq"  # an unknown user is not the owner


def test_without_an_owner_provider_everyone_gets_the_shared_one() -> None:
    s = split_settings(ai_owner_provider=None)
    assert provider_for(OWNER, s) == "groq"
    assert provider_for(MEMBER, s) == "groq"
    plain = unit_settings()  # today's behaviour: Anthropic for all
    assert provider_for(OWNER, plain) == provider_for(MEMBER, plain) == "anthropic"


def test_each_provider_has_its_own_models() -> None:
    s = split_settings(groq_model_weekly="openai/gpt-oss-20b")
    assert model_for(s, "groq", "morning") == GROQ_MODEL
    assert model_for(s, "groq", "weekly") == "openai/gpt-oss-20b"
    assert model_for(s, "anthropic", "morning") == "claude-haiku-5-5"
    assert model_for(s, "anthropic", "weekly") == "claude-sonnet-5-5"
    assert model_for(s, "deepseek", "ask") == "deepseek-chat"
    assert model_for(s, "deepseek", "weekly") == "deepseek-chat"


def test_a_deepseek_and_anthropic_split_never_crosses_model_names() -> None:
    s = split_settings(
        ai_provider="deepseek",
        deepseek_model_daily="deepseek-chat",
        deepseek_model_weekly="deepseek-reasoner",
    )
    assert {model_for(s, "deepseek", k) for k in ("morning", "weekly")} == {
        "deepseek-chat",
        "deepseek-reasoner",
    }
    assert {model_for(s, "anthropic", k) for k in ("morning", "weekly")} == {
        "claude-haiku-5-5",
        "claude-sonnet-5-5",
    }


def test_build_provider_has_no_default_provider() -> None:
    """The provider comes from `provider_for`, never from a fallback on the shared setting."""
    parameter = inspect.signature(build_provider).parameters["provider"]
    assert parameter.default is inspect.Parameter.empty


def test_build_provider_builds_the_named_adapter_or_says_it_is_not_configured() -> None:
    s = split_settings()
    assert isinstance(build_provider(s, "groq"), GroqProvider)
    assert isinstance(build_provider(s, "anthropic"), AnthropicProvider)
    assert isinstance(build_provider(s, "deepseek"), DeepSeekProvider)
    with pytest.raises(ProviderNotConfigured):
        build_provider(split_settings(groq_api_key=None), "groq")
    with pytest.raises(ProviderNotConfigured):
        build_provider(split_settings(anthropic_api_key=None), "anthropic")


# --- the service: raw samples and models ----------------------------------------------------------


@pytest.mark.parametrize("name", ["groq", "deepseek"])
async def test_raw_samples_are_refused_for_every_provider_but_anthropic(name: str) -> None:
    provider = FakeProvider(GOOD)
    service = InsightService(provider, split_settings(send_raw_health=True), name)  # type: ignore[arg-type]
    with pytest.raises(PolicyViolation):
        await service.generate(make_request(context=RAW))
    assert provider.calls == []


async def test_raw_samples_are_refused_for_a_groq_user_while_the_shared_setting_says_anthropic() -> (
    None
):
    settings = split_settings(send_raw_health=True, ai_provider="anthropic")
    provider = FakeProvider(GOOD)
    with pytest.raises(PolicyViolation):
        await InsightService(provider, settings, "groq").generate(make_request(context=RAW))
    assert provider.calls == []


async def test_an_adapter_that_is_not_anthropic_is_refused_whatever_name_it_is_given() -> None:
    provider = FakeProvider(GOOD, name="groq")
    service = InsightService(provider, split_settings(send_raw_health=True), "anthropic")
    with pytest.raises(PolicyViolation):
        await service.generate(make_request(context=RAW))
    assert provider.calls == []


@respx.mock
async def test_the_groq_adapter_behind_the_service_never_receives_raw_samples() -> None:
    route = respx.post(GROQ_URL).mock(return_value=groq_reply(json.dumps(GOOD, ensure_ascii=False)))
    settings = split_settings(send_raw_health=True)
    with pytest.raises(PolicyViolation):
        await InsightService(GroqProvider(FAKE_GROQ_KEY), settings, "groq").generate(
            make_request(context=RAW)
        )
    assert route.call_count == 0
    # without send_raw_health the samples are stripped and the call goes ahead
    service = InsightService(GroqProvider(FAKE_GROQ_KEY), split_settings(), "groq")
    await service.generate(make_request(context={"steps": 4200, **RAW}))
    sent = route.calls.last.request.content.decode()
    assert "raw_samples" not in sent and "71234" not in sent


async def test_an_adapter_without_a_name_is_refused_raw_samples() -> None:
    provider = FakeProvider(GOOD)  # says nothing about itself: fail closed
    service = InsightService(provider, split_settings(send_raw_health=True), "anthropic")
    with pytest.raises(PolicyViolation):
        await service.generate(make_request(context=RAW))
    assert provider.calls == []


def test_the_service_never_takes_its_provider_from_the_shared_setting() -> None:
    settings = unit_settings(ai_provider="groq")
    assert InsightService(FakeProvider(name="deepseek"), settings).provider_name == "deepseek"
    assert InsightService(FakeProvider(), settings, "anthropic").provider_name == "anthropic"
    assert InsightService(FakeProvider(), settings).provider_name != "groq"


async def test_an_unbilled_failure_after_a_billed_first_attempt_is_billed() -> None:
    """The first attempt reached the model (an empty reply is billed), so a rate limit on the
    retry must not give the unit back as if nothing had been sent."""
    provider = FakeProvider(ProviderEmpty("nothing"), ProviderUnavailable("429", 2.0), name="groq")
    with pytest.raises(ProviderError) as caught:
        await InsightService(provider, split_settings(), "groq").generate(make_request())
    assert not isinstance(caught.value, ProviderUnavailable)
    assert len(provider.calls) == 2


async def test_anthropic_still_receives_raw_samples_when_allowed() -> None:
    provider = FakeProvider(GOOD, name="anthropic")
    settings = split_settings(send_raw_health=True)
    await InsightService(provider, settings, "anthropic").generate(make_request(context=RAW))
    assert "71234" in provider.calls[0]["user"]


@pytest.mark.parametrize(
    ("name", "kind", "model"),
    [
        ("groq", "morning", GROQ_MODEL),
        ("groq", "weekly", GROQ_MODEL),
        ("anthropic", "morning", "claude-haiku-5-5"),
        ("anthropic", "weekly", "claude-sonnet-5-5"),
    ],
)
async def test_the_service_sends_the_model_of_its_provider(
    name: str, kind: str, model: str
) -> None:
    provider = FakeProvider(GOOD)
    service = InsightService(provider, split_settings(), name)  # type: ignore[arg-type]
    assert service.provider_name == name
    await service.generate(make_request(kind))
    assert provider.calls[0]["model"] == model


# --- the routes: per-user selection end to end ----------------------------------------------------


def _user_text(request: httpx.Request) -> dict[str, Any]:
    body = json.loads(request.content)
    message = body["messages"][-1]["content"]
    return json.loads(message.split("\n\n[تصحيح]")[0])


def anthropic_side_effect(request: httpx.Request) -> httpx.Response:
    reply = json.dumps(reply_for(_user_text(request)), ensure_ascii=False)
    return httpx.Response(
        200, json={"content": [{"type": "text", "text": reply}], "stop_reason": "end_turn"}
    )


def groq_side_effect(request: httpx.Request) -> httpx.Response:
    return groq_reply(json.dumps(reply_for(_user_text(request)), ensure_ascii=False))


def configure(world: World, **changes: Any) -> None:
    world.app.state.settings = world.app.state.settings.model_copy(update=changes)


SPLIT = {
    "ai_provider": "groq",
    "ai_owner_provider": "anthropic",
    "groq_api_key": SecretStr(FAKE_GROQ_KEY),
}


async def stored_providers(world: World, who: str) -> list[tuple[str, str]]:
    """The provider and model of each insight stored for `who`."""
    user_id = world.actors[who].user_id
    if world.admin is None:
        return [
            (r.provider, r.model) for r in world.app.state.insights_store.for_user(user_id).rows
        ]
    rows = await world.admin.fetch(
        "SELECT provider, model FROM yawmi.ai_insights WHERE user_id = $1", user_id
    )
    return [(r["provider"], r["model"]) for r in rows]


async def put_consent(world: World, who: str, provider: str) -> httpx.Response:
    return await world.client.put(
        "/v1/ai/consent",
        headers=world.actors[who].headers,
        json={"provider": provider, "personal_text": False},
    )


async def get_consent(world: World, who: str) -> dict[str, Any]:
    response = await world.client.get("/v1/ai/consent", headers=world.actors[who].headers)
    assert response.status_code == 200, response.text
    return dict(response.json())


@pytest.mark.parametrize("kind", KINDS)  # Postgres too: the provider columns must take "groq"
async def test_the_owner_reaches_anthropic_while_a_member_reaches_groq(
    monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    async with open_world(kind, monkeypatch, real_provider=True) as world:
        configure(world, **SPLIT)
        assert (await put_consent(world, "owner", "anthropic")).status_code == 200
        assert (await put_consent(world, "u1", "groq")).status_code == 200
        with respx.mock:
            claude = respx.post(ANTHROPIC_URL).mock(side_effect=anthropic_side_effect)
            groq = respx.post(GROQ_URL).mock(side_effect=groq_side_effect)

            assert (await world.ask("owner")).status_code == 200
            assert claude.call_count == 1 and groq.call_count == 0
            sent = json.loads(claude.calls.last.request.content)
            assert sent["model"] == "claude-haiku-5-5"
            assert claude.calls.last.request.headers["x-api-key"] == "fake-anthropic-key-not-real"

            assert (await world.ask("u1")).status_code == 200
            assert claude.call_count == 1 and groq.call_count == 1
            request = groq.calls.last.request
            assert request.headers["authorization"] == f"Bearer {FAKE_GROQ_KEY}"
            assert json.loads(request.content)["model"] == GROQ_MODEL

            # the stored insight names the provider and model that produced it
            assert (await world.morning("u1")).status_code == 200
        assert await stored_providers(world, "u1") == [("groq", GROQ_MODEL)]


async def test_without_an_owner_provider_the_owner_reaches_groq_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        configure(world, **{**SPLIT, "ai_owner_provider": None})
        assert (await get_consent(world, "owner"))["provider"] == "groq"
        assert (await put_consent(world, "owner", "groq")).status_code == 200
        with respx.mock:
            claude = respx.post(ANTHROPIC_URL).mock(side_effect=anthropic_side_effect)
            groq = respx.post(GROQ_URL).mock(side_effect=groq_side_effect)
            assert (await world.ask("owner")).status_code == 200
        assert (claude.call_count, groq.call_count) == (0, 1)


@pytest.mark.parametrize("kind", KINDS)
async def test_the_consent_routes_name_the_provider_of_each_user(
    monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    async with open_world(kind, monkeypatch) as world:
        configure(world, **SPLIT)
        assert (await get_consent(world, "owner"))["provider"] == "anthropic"
        assert (await get_consent(world, "u1"))["provider"] == "groq"
        # each may consent only to its own provider
        mismatch = await put_consent(world, "u1", "anthropic")
        assert mismatch.status_code == 409
        assert error_of(mismatch) == "provider_mismatch"
        assert (await put_consent(world, "owner", "groq")).status_code == 409
        granted = await put_consent(world, "u1", "groq")
        assert granted.status_code == 200
        assert granted.json()["provider"] == "groq" and granted.json()["granted"] is True
        withdrawn = await world.client.delete("/v1/ai/consent", headers=world.actors["u1"].headers)
        assert withdrawn.json()["provider"] == "groq" and withdrawn.json()["granted"] is False


async def test_a_members_anthropic_consent_does_not_open_groq(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        await world.grant("u1")  # given while the service ran Anthropic for everyone
        configure(world, **SPLIT)
        with respx.mock:
            groq = respx.post(GROQ_URL).mock(side_effect=groq_side_effect)
            response = await world.ask("u1")
        assert response.status_code == 403
        assert error_of(response) == "ai_consent_required"
        assert groq.call_count == 0
        assert (await get_consent(world, "u1"))["granted"] is False


async def test_a_groq_consent_does_not_open_anthropic_for_the_owner(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        configure(world, **{**SPLIT, "ai_owner_provider": None})
        assert (await put_consent(world, "owner", "groq")).status_code == 200
        configure(world, ai_owner_provider="anthropic")
        with respx.mock:
            claude = respx.post(ANTHROPIC_URL).mock(side_effect=anthropic_side_effect)
            response = await world.ask("owner")
        assert response.status_code == 403
        assert error_of(response) == "ai_consent_required"
        assert claude.call_count == 0
        assert (await get_consent(world, "owner"))["granted"] is False


async def test_a_member_without_a_groq_key_gets_503_while_the_owner_is_served(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        configure(world, **{**SPLIT, "groq_api_key": None})
        assert (await put_consent(world, "owner", "anthropic")).status_code == 200
        assert (await put_consent(world, "u1", "groq")).status_code == 200
        with respx.mock:
            respx.post(ANTHROPIC_URL).mock(side_effect=anthropic_side_effect)
            assert (await world.ask("owner")).status_code == 200
            response = await world.ask("u1")
        assert response.status_code == 503
        assert error_of(response) == "ai_not_configured"


@pytest.mark.parametrize(("status", "retry"), [(429, "3"), (503, None)])
async def test_a_groq_rate_limit_or_outage_gives_the_unit_back(
    monkeypatch: pytest.MonkeyPatch, status: int, retry: str | None
) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        configure(world, **SPLIT)
        assert (await put_consent(world, "u1", "groq")).status_code == 200
        headers = {} if retry is None else {"retry-after": retry}
        with respx.mock:
            respx.post(GROQ_URL).mock(return_value=httpx.Response(status, headers=headers))
            for _ in range(5):  # past the billed refund cap: unbilled failures have none
                response = await world.ask("u1")
                assert response.status_code == 502
                assert error_of(response) == "ai_unavailable"
                assert response.headers.get("retry-after") == retry
        assert (await world.usage("u1")).get(("user", DAY), (0, 0)) == (0, 0)


async def test_the_memory_list_reads_the_consent_of_the_users_own_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def attached(who: str) -> bool:
        headers = world.actors[who].headers
        response = await world.client.get("/v1/ai/memory", headers=headers)
        assert response.status_code == 200, response.text
        return bool(response.json()["attached"]["mission"])

    async def consent(who: str, provider: str) -> None:
        response = await world.client.put(
            "/v1/ai/consent",
            headers=world.actors[who].headers,
            json={"provider": provider, "personal_text": True},
        )
        assert response.status_code == 200, response.text

    async with open_world("memory", monkeypatch) as world:
        for who in ("owner", "u1"):
            patched = await world.client.patch(
                "/v1/settings", json={"mission": "رسالة"}, headers=world.actors[who].headers
            )
            assert patched.status_code == 200, patched.text
            await consent(who, "anthropic")  # while Anthropic served every account
        configure(world, **SPLIT)
        assert await attached("owner") is True  # the owner's provider is still Anthropic
        assert await attached("u1") is False  # an Anthropic consent does not cover Groq
        await consent("u1", "groq")
        assert await attached("u1") is True


@pytest.mark.parametrize("value", ["inf", "nan", "1e400", "1e30"])
async def test_an_odd_retry_after_from_groq_never_breaks_the_answer(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        configure(world, **SPLIT)
        assert (await put_consent(world, "u1", "groq")).status_code == 200
        with respx.mock:
            respx.post(GROQ_URL).mock(
                return_value=httpx.Response(429, headers={"retry-after": value})
            )
            response = await world.ask("u1")
        assert response.status_code == 502
        assert error_of(response) == "ai_unavailable"
        assert response.headers.get("retry-after") in (None, "3600")


@pytest.mark.parametrize("path", ["/v1/insights/morning", "/v1/day/close"])
async def test_a_free_route_reaches_groq_at_most_the_minute_guard_during_an_outage(
    monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    """The free first-of-day slot is given back after an unbilled 429/5xx, so the minute guard
    is what bounds the calls: no user causes more than it allows on any path."""
    async with open_world("memory", monkeypatch, real_provider=True) as world:
        configure(world, **SPLIT)
        assert (await put_consent(world, "u1", "groq")).status_code == 200
        codes: list[tuple[int, str | None]] = []
        with respx.mock:
            route = respx.post(GROQ_URL).mock(return_value=httpx.Response(429))
            for _ in range(20):  # the clock does not move: one minute
                response = await world.send("u1", path, {"day": DAY_TEXT, "regenerate": False})
                codes.append((response.status_code, error_of(response)))
            calls = route.call_count
        assert calls <= limits.AI_USER_PER_MINUTE
        assert (429, "ai_rate_limited") in codes
        assert (await world.usage("u1")).get(("user", DAY), (0, 0)) == (0, 0)
