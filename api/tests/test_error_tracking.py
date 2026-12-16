"""C-48: error tracking (Sentry) is off unless YAWMI_ERROR_DSN_FILE is set, and what it sends holds
the exception class and stack only: no body, header, cookie, query, user, message or e-mail."""

import json
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import sentry_sdk
from api_harness import TokenDevices
from fastapi import FastAPI, Request
from httpx import ASGITransport
from pydantic import SecretStr
from sentry_sdk.transport import Transport

from yawmi import error_tracking
from yawmi.error_tracking import capture, init_error_tracking, scrub
from yawmi.main import create_app
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
EMAIL = "someone@example.test"
JOURNAL = "اليوم كتبتُ في يوميتي كلاماً خاصاً جداً"
FAKE_DSN = "https://publickey@ingest.example.invalid/1"  # never contacted: the transport is local


def settings(**overrides: object) -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        rate_ip_per_min=100000,
        rate_user_per_min=100000,
        **overrides,  # type: ignore[arg-type]
    )


class Captured(Transport):
    """Keeps every envelope in memory instead of sending it."""

    def __init__(self, options: dict[str, Any] | None = None) -> None:
        super().__init__(options)
        self.events: list[dict[str, Any]] = []

    def capture_envelope(self, envelope: Any) -> None:
        for item in envelope.items:
            if item.headers.get("type") == "event":
                self.events.append(json.loads(item.get_bytes()))


@pytest.fixture
def reset_sdk() -> Iterator[None]:
    yield
    sentry_sdk.get_global_scope().set_client(None)
    error_tracking._enabled = False


def test_off_without_a_dsn_file_and_the_sdk_is_not_even_imported(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delitem(sys.modules, "sentry_sdk", raising=False)
    assert settings().error_dsn_file is None
    assert settings(error_dsn_file="").error_dsn_file is None  # compose passes "" while unset
    assert init_error_tracking(settings()) is False
    assert "sentry_sdk" not in sys.modules
    capture(RuntimeError("x"))  # a no-op, never raises
    assert "sentry_sdk" not in sys.modules


def test_a_set_file_that_is_missing_or_empty_stops_the_start(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="cannot be read"):
        init_error_tracking(settings(error_dsn_file=tmp_path / "absent"))
    empty = tmp_path / "error_dsn"
    empty.write_text("  \n", encoding="utf-8")
    with pytest.raises(RuntimeError, match="empty"):
        init_error_tracking(settings(error_dsn_file=empty))
    assert error_tracking._enabled is False


def test_scrub_removes_the_sensitive_fields() -> None:
    event: dict[str, Any] = {
        "request": {
            "data": {"text": JOURNAL},
            "headers": {"Authorization": "Bearer tok", "Cookie": "yawmi_refresh=abc"},
            "cookies": {"yawmi_refresh": "abc"},
            "query_string": f"email={EMAIL}",
        },
        "user": {"id": "u1", "email": EMAIL, "ip_address": "198.51.100.7"},
        "breadcrumbs": {"values": [{"message": JOURNAL}]},
        "extra": {"body": JOURNAL},
        "tags": {"who": EMAIL},
        "logentry": {"message": JOURNAL},
        "message": JOURNAL,
        "exception": {
            "values": [
                {
                    "type": "ValueError",
                    "value": f"bad row for {EMAIL}: {JOURNAL}",
                    "stacktrace": {
                        "frames": [{"function": "f", "vars": {"body": JOURNAL, "email": EMAIL}}]
                    },
                }
            ]
        },
        "contexts": {"note": f"contact {EMAIL}"},
    }
    clean = scrub(event, {})
    for key in ("request", "user", "breadcrumbs", "extra", "tags", "logentry", "message"):
        assert key not in clean
    [exception] = clean["exception"]["values"]
    assert exception["type"] == "ValueError" and "value" not in exception
    assert "vars" not in exception["stacktrace"]["frames"][0]
    assert clean["contexts"]["note"] == "contact [email]"
    text = json.dumps(clean, ensure_ascii=False)
    for secret in (EMAIL, JOURNAL, "Bearer", "abc", "198.51.100.7"):
        assert secret not in text


async def test_an_unhandled_exception_is_sent_without_personal_content(
    tmp_path: Path, reset_sdk: None
) -> None:
    dsn_file = tmp_path / "error_dsn"
    dsn_file.write_text(FAKE_DSN + "\n", encoding="utf-8")
    config = settings(error_dsn_file=dsn_file)
    assert init_error_tracking(config) is True
    # what the SDK resolved: an omitted key or a bare `False` would fall back to collecting
    assert sentry_sdk.get_client().options["data_collection"] == {
        "user_info": False,
        "cookies": {"mode": "off"},
        "http_headers": {"request": {"mode": "off"}},
        "http_bodies": [],
        "url_query_params": {"mode": "off"},
        "graphql": {"document": False, "variables": False},
        "gen_ai": {"inputs": False, "outputs": False},
        "mcp": {"inputs": False, "outputs": False},
        "database_query_data": False,
        "queues": False,
        "stack_frame_variables": False,
        "frame_context_lines": 5,  # our own source lines around a frame, no data
    }
    transport = Captured(sentry_sdk.get_client().options)
    sentry_sdk.get_client().transport = transport

    app: FastAPI = create_app(settings=config, devices=TokenDevices())

    @app.post("/v1/boom-tracked")
    async def boom(request: Request) -> None:
        body = await request.body()
        try:
            raise LookupError(f"no row for {EMAIL}")
        except LookupError as cause:  # a chained cause carries text too
            raise ValueError(f"failed for {EMAIL}: {body.decode()}") from cause

    client_transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=client_transport, base_url="http://test") as client:
        response = await client.post(
            "/v1/boom-tracked?email=" + EMAIL,
            content=JOURNAL.encode(),
            headers={"Authorization": "Bearer tok-secret", "Cookie": "yawmi_refresh=abc"},
        )
    assert response.status_code == 500
    sentry_sdk.flush(2)

    [event] = transport.events
    assert [e["type"] for e in event["exception"]["values"]] == ["LookupError", "ValueError"]
    assert all("value" not in e for e in event["exception"]["values"])
    assert event["server_name"] == "yawmi-api"
    text = json.dumps(event, ensure_ascii=False)
    for secret in (EMAIL, JOURNAL, "tok-secret", "yawmi_refresh", "Bearer"):
        assert secret not in text
    assert "request" not in event and "user" not in event
