"""Payload numbers as Postgres renders them (F3): the input rule and the size measure.

`jsonb` stores a number as `numeric` and prints it in plain decimal, so `5e-324` (6 characters in)
comes back as 326 and `1e308` as 309 digits. The rule refuses a number whose plain rendering is
longer than `limits.MAX_PAYLOAD_NUMBER_CHARS`, and the 16 KiB payload limit is measured on the
text Postgres prints, not on `json.dumps`.
"""

import json
import math
import os
import random
import struct
import time
from decimal import Decimal
from typing import Any
from uuid import uuid4

import asyncpg
import httpx
import pytest
from api_harness import SECRET, TokenDevices, auth_header
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr, ValidationError
from pydantic_core import PydanticCustomError

from yawmi import limits
from yawmi.events import models
from yawmi.events.models import EventBatch
from yawmi.main import create_app
from yawmi.settings import Settings
from yawmi.text import PAYLOAD_TEXT_INVALID, check_text

OCCURRED = "2026-11-10T10:00:00+00:00"


def _event(payload_json: str) -> str:
    return (
        f'{{"events": [{{"id": "{uuid4()}", "type": "app_opened", '
        f'"occurred_at": "{OCCURRED}", "payload": {payload_json}}}]}}'
    )


async def _post_raw(body: str) -> httpx.Response:
    app: FastAPI = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        ),
        devices=TokenDevices(),
    )
    from yawmi.events.memory_store import InMemoryEventStore

    app.state.events = InMemoryEventStore()
    headers = {**auth_header(uuid4(), "web"), "content-type": "application/json"}
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        return await c.post("/v1/events", headers=headers, content=body.encode())


@pytest.mark.parametrize(
    "payload",
    ['{"v": 5e-324}', '{"v": [1e308]}', '{"c": 1e300}', f'{{"n": {"9" * 41}}}'],
)
async def test_a_number_too_long_in_jsonb_is_refused(payload: str) -> None:
    response = await _post_raw(_event(payload))
    assert response.status_code == 422, response.text
    errors = response.json()["errors"]
    assert errors[0]["type"] == "payload_number_too_long"
    assert errors[0]["loc"][:3] == ["body", "events", 0] and "payload" in errors[0]["loc"]


@pytest.mark.parametrize(
    "payload",
    [
        '{"v": 0.30000000000000004}',
        '{"v": 1e+21}',
        '{"v": 1e-7}',
        '{"v": 9007199254740991}',
        '{"v": -0.0}',
        '{"v": 1.5}',
        '{"duration_seconds": 300, "breaths_per_min": 5.5, "n": [1, 2, 3]}',
    ],
)
async def test_numbers_the_web_sends_are_accepted(payload: str) -> None:
    response = await _post_raw(_event(payload))
    assert response.status_code == 200, response.text


async def test_the_limit_on_number_length_is_read_at_call_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(limits, "MAX_PAYLOAD_NUMBER_CHARS", 8)
    response = await _post_raw(_event('{"v": 0.30000000000000004}'))
    assert response.status_code == 422, response.text  # the mutation proof of the guard above
    assert response.json()["errors"][0]["type"] == "payload_number_too_long"


async def test_payload_size_is_measured_on_the_jsonb_text() -> None:
    """Under 16 KiB as `json.dumps` writes it, over once each `1e-30` is expanded to 32 chars."""
    count = 16 * 1024 // len("1e-30, ") - 5
    payload = json.dumps({"v": [1e-30] * count})
    assert len(payload.encode()) < limits_payload_bytes()
    response = await _post_raw(_event(payload))
    assert response.status_code == 422, response.text
    assert response.json()["errors"][0]["type"] == "payload_too_large"


def limits_payload_bytes() -> int:
    from yawmi.events.models import MAX_PAYLOAD_BYTES

    return MAX_PAYLOAD_BYTES


# --- equivalence with Postgres (after-only) ---------------------------------------------------

SAMPLES: list[dict[str, Any]] = [
    {"v": 5e-324},
    {"v": [1e308]},
    {"v": [1e16, 1.5e-05, 1500.0, -0.0, 0.1, 0.30000000000000004, 1e21, 1e-7]},
    {"a": {"b": [1, 2.5, {"c": -3}]}, "t": 'عربي\n\t\u0001"\\'},
    {"n": 2**70, "m": -(2**40)},
    # a 17-digit float just past 1e16: `json.dumps` writes 22 characters, Postgres prints 17
    {"v": [1.2345678901234568e16, 1.2345678901234568e20, -1.2345678901234568e16]},
]


@pytest.mark.parametrize("payload", SAMPLES)
async def test_jsonb_text_bytes_equals_postgres_output(payload: dict[str, Any]) -> None:
    from yawmi.events.models import dump_payload, jsonb_text_bytes, plain_number

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is not set (database tests run in CI)")
    conn = await asyncpg.connect(url)
    try:
        rendered = await conn.fetchval(
            "SELECT octet_length($1::jsonb::text)", dump_payload(payload)
        )
        assert jsonb_text_bytes(payload) == rendered
        for key, value in payload.items():
            for number in value if isinstance(value, list) else [value]:
                if isinstance(number, int | float) and not isinstance(number, bool):
                    text = await conn.fetchval(
                        "SELECT ($1::jsonb -> 'x')::text", json.dumps({"x": number})
                    )
                    assert plain_number(number) == text, (key, number)
    finally:
        await conn.close()


def test_plain_number_is_the_decimal_text_postgres_prints() -> None:
    from yawmi.events.models import plain_number

    assert plain_number(5e-324) == "0." + "0" * 323 + "5"
    assert plain_number(1e16) == "10000000000000000"
    assert plain_number(1500.0) == "1500.0"
    assert plain_number(-0.0) == "0.0"  # numeric has no negative zero
    assert plain_number(12) == "12"
    assert plain_number(1.5e-05) == format(Decimal("0.000015"), "f")


# --- the cost of the rule (SEC-2 fix round 3) --------------------------------------------------
#
# FastAPI validates the body on the one event loop every tenant shares, and the event quota runs
# after validation, so what the number rule costs per request is paid by everyone. It walks the
# payload once, and renders a number through `Decimal` only when `repr` wrote an exponent.


def _validate(payload: dict[str, Any]) -> None:
    EventBatch.model_validate_json(_event(json.dumps(payload)))


def _error_type(payload: dict[str, Any]) -> str:
    with pytest.raises(ValidationError) as caught:
        _validate(payload)
    return str(caught.value.errors()[0]["type"])


@pytest.fixture
def decimals(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The texts the events module turns into a `Decimal` while a test runs."""
    seen: list[str] = []

    def counting(value: Any) -> Decimal:
        seen.append(str(value))
        return Decimal(value)

    monkeypatch.setattr(models, "Decimal", counting)
    return seen


def test_floats_without_an_exponent_are_never_rendered_through_decimal(decimals: list[str]) -> None:
    _validate({"v": [0.1] * 3000, "w": [-0.0, 1500.0, 2.5, 123456789012345.6]})
    assert decimals == []


def test_a_float_with_an_exponent_is_rendered_through_decimal_once(decimals: list[str]) -> None:
    _validate({"v": [1.5e-30, 1e16]})
    assert sorted(decimals) == ["1.5e-30", "1e+16"]


def test_floats_are_not_dumped_one_by_one(monkeypatch: pytest.MonkeyPatch) -> None:
    dumped: list[Any] = []
    real = json.dumps

    def counting(obj: Any, *args: Any, **kwargs: Any) -> str:
        dumped.append(obj)
        return real(obj, *args, **kwargs)

    monkeypatch.setattr(models.json, "dumps", counting)
    _validate({"v": [0.1] * 3000})
    assert len(dumped) <= 2, f"{len(dumped)} dumps for one payload"


def test_a_payload_far_over_the_limit_is_refused_before_its_numbers_are_walked(
    decimals: list[str],
) -> None:
    """Over twice the limit as written is over it as stored too, so no number needs rendering."""
    payload = {"v": [1.5e-30] * 4000}  # 36 KB as written
    assert len(json.dumps(payload)) > 2 * limits.MAX_PAYLOAD_BYTES
    assert _error_type(payload) == "payload_too_large"
    assert decimals == []


def test_the_early_refusal_never_refuses_what_the_stored_text_fits() -> None:
    """A float past 1e16 is written longer than Postgres prints it (22 characters against 17)."""
    payload = {"v": [1.2345678901234568e16] * 860}
    written = len(models.dump_payload(payload).encode())
    stored = models.jsonb_text_bytes(payload)
    assert stored <= limits.MAX_PAYLOAD_BYTES < written < 2 * limits.MAX_PAYLOAD_BYTES
    _validate(payload)  # accepted: the stored text is the measure


def _random_float(rng: random.Random) -> float:
    """A finite float: any bit pattern, or digits with an exponent where `repr` switches form."""
    pick = rng.random()
    if pick < 0.4:
        while True:
            value = struct.unpack("<d", rng.getrandbits(64).to_bytes(8, "little"))[0]
            if math.isfinite(value):
                return float(value)
    digits = "".join(rng.choice("0123456789") for _ in range(rng.randint(1, 17)))
    exponent = rng.choice([-30, -7, -5, -4, -1, 0, 3, 14, 15, 16, 17, 18, 19, 20, 21, 22, 300])
    return float(f"{rng.choice(['', '-'])}{digits[0]}.{digits[1:] or '0'}e{exponent}")


def _reference(value: Any) -> tuple[int, int]:
    """What the rule measured before it was made cheap, number by number and recursively:
    the growth in bytes of the stored text, and the longest number in characters."""
    if isinstance(value, bool):
        return 0, 0
    if isinstance(value, int | float):
        shown = models.plain_number(value)
        return (len(shown) - len(json.dumps(value)) if isinstance(value, float) else 0), len(shown)
    children = (
        value.values() if isinstance(value, dict) else value if isinstance(value, list) else []
    )
    parts = [_reference(child) for child in children]
    return sum(g for g, _ in parts), max([n for _, n in parts], default=0)


def test_the_single_walk_measures_what_the_per_number_rule_measured() -> None:
    rng = random.Random(20261204)
    for _ in range(400):
        payload: dict[str, Any] = {
            "a": [_random_float(rng) for _ in range(rng.randint(1, 40))],
            "b": [rng.choice([0, 7, -7, 2**63, -(2**70), 10**39, 10**40]) for _ in range(3)],
            "c": [True, None, "1e5", [1.5, {"d": -0.0}]],
        }
        assert models.payload_number_stats(payload) == _reference(payload), payload
        written = len(models.dump_payload(payload).encode())
        stored = models.jsonb_text_bytes(payload)
        assert stored == written + _reference(payload)[0]
        # the early refusal relies on this: the stored text is never far shorter than the written
        assert 4 * stored >= 3 * written, payload


def _batch_body(payload: dict[str, Any]) -> str:
    """A full batch (`MAX_BATCH` events) of one payload: what the body limit lets in at most."""
    event = (
        f'{{"id": "%s", "type": "app_opened", "occurred_at": "{OCCURRED}", '
        f'"payload": {json.dumps(payload)}}}'
    )
    body = '{"events": [' + ", ".join(event % uuid4() for _ in range(limits.MAX_BATCH)) + "]}"
    assert len(body) <= limits.BODY_LIMIT_EVENTS
    return body


def _validation_time(body: str) -> float:
    best = float("inf")
    for _ in range(5):
        started = time.perf_counter()
        EventBatch.model_validate_json(body)
        best = min(best, time.perf_counter() - started)
    return best


def _the_rule_before_the_numbers(payload: dict[str, Any]) -> None:
    """`_check_storable` as it was before F3: the text check, NaN, and the size as written."""
    check_text(payload, "payload_text_invalid", PAYLOAD_TEXT_INVALID)
    try:
        written = len(models.dump_payload(payload).encode("utf-8"))
    except models.PayloadNotJson:
        raise PydanticCustomError("payload_not_finite", "x") from None
    if written > limits.MAX_PAYLOAD_BYTES:
        raise PydanticCustomError("payload_too_large", "x")


@pytest.mark.parametrize(
    "payload",
    [
        {"v": [0.1] * 3270},  # floats without an exponent: 16,350 bytes
        {"v": [1.5e-30] * 440},  # every float written with an exponent: each one is rendered
    ],
    ids=["floats", "exponent floats"],
)
def test_validating_a_maximal_batch_costs_a_few_times_what_it_did_before_the_number_rule(
    payload: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """A full batch is the most one request makes the shared event loop validate. The first
    version of the rule took 9 times what the check before it took; the walk takes 2 to 3 times
    (the exponent floats, each rendered through `Decimal`, are the 3). The call counts above are
    the exact guards and this one catches a slow path they miss (a quadratic walk, a lookup per
    number). It is a ratio measured in one process, so a slow machine slows both sides alike."""
    body = _batch_body(payload)
    now = _validation_time(body)
    with monkeypatch.context() as before:
        before.setattr(models, "_check_storable", _the_rule_before_the_numbers)
        then = _validation_time(body)
    assert now < 5 * then, f"{now:.3f} s now against {then:.3f} s before the number rule"
