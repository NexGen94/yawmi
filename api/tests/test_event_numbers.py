"""Payload numbers as Postgres renders them (F3): the input rule and the size measure.

`jsonb` stores a number as `numeric` and prints it in plain decimal, so `5e-324` (6 characters in)
comes back as 326 and `1e308` as 309 digits. The rule refuses a number whose plain rendering is
longer than `limits.MAX_PAYLOAD_NUMBER_CHARS`, and the 16 KiB payload limit is measured on the
text Postgres prints, not on `json.dumps`.
"""

import json
import os
from decimal import Decimal
from typing import Any
from uuid import uuid4

import asyncpg
import httpx
import pytest
from api_harness import SECRET, TokenDevices, auth_header
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi import limits
from yawmi.main import create_app
from yawmi.settings import Settings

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
