"""Monitoring without personal content (W16, F): the readiness probe, the structured error log,
the alert hook and the refusal to start on an error DSN that nothing can send to."""

import asyncio
import json
import logging
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from api_harness import TokenDevices
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr, ValidationError

from yawmi.alerts import ALERT_WINDOW, KINDS, Alerts
from yawmi.auth.tokens import issue_access
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
EMAIL = "someone@example.test"
JOURNAL = "اليوم كتبتُ في يوميتي كلاماً خاصاً جداً"
TOKEN_VALUE = "tok-" + "0123456789abcdef" * 2


def make_app(**overrides: object) -> FastAPI:
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        rate_ip_per_min=100000,
        rate_user_per_min=100000,
        **overrides,  # type: ignore[arg-type]
    )
    return create_app(settings=settings, devices=TokenDevices())


def tolerant(app: FastAPI) -> httpx.AsyncClient:
    """A client that gets the 500 instead of the exception the server re-raises."""
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


# --- GET /v1/health/ready ------------------------------------------------------------------------


async def test_ready_ok_and_503_when_db_down() -> None:
    app = make_app()
    async with tolerant(app) as client:
        up = await client.get("/v1/health/ready")
        assert (up.status_code, up.json()) == (200, {"ok": True})

        async def down() -> bool:
            return False

        app.state.ready_check = down
        gone = await client.get("/v1/health/ready")
        assert (gone.status_code, gone.json()) == (503, {"ok": False})
        assert set(gone.json()) == {"ok"}  # no data in the answer


async def test_ready_is_503_when_there_is_no_database_pool() -> None:
    """A production-shaped app (no injected stores) with no pool: the probe says not ready, it
    does not raise."""
    app = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
        )
    )
    async with tolerant(app) as client:
        assert (await client.get("/v1/health/ready")).status_code == 503


async def test_ready_failure_raises_the_alert_once_per_window(webhook: Path) -> None:
    app = make_app()
    sent: list[str] = []
    clock = Clock()

    async def sender(_url: str, payload: dict[str, str]) -> None:
        sent.append(payload["kind"])

    async def down() -> bool:
        return False

    app.state.ready_check = down
    app.state.alerts = Alerts(url_file=webhook, sender=sender, clock=clock)
    async with tolerant(app) as client:
        for _ in range(3):
            assert (await client.get("/v1/health/ready")).status_code == 503
        assert sent == ["ready_failed"]  # three failures in one window: one alert
        clock.now += ALERT_WINDOW + 1
        assert (await client.get("/v1/health/ready")).status_code == 503
    assert sent == ["ready_failed", "ready_failed"]


async def test_a_slow_alert_receiver_delays_neither_the_503_nor_the_500(webhook: Path) -> None:
    """The webhook POST has a 5 s timeout: waited for inside the request, a hanging receiver would
    turn the readiness 503 (and the answer to an unhandled exception) into a monitor timeout."""
    app = make_app(alert_errors_per_5min=1)
    started: list[str] = []
    release = asyncio.Event()

    async def sender(_url: str, payload: dict[str, str]) -> None:
        started.append(payload["kind"])
        await release.wait()  # a receiver that never answers

    async def down() -> bool:
        return False

    app.state.ready_check = down
    app.state.alerts = Alerts(url_file=webhook, sender=sender, clock=Clock())
    app.state.error_clock = Clock()
    _add_boom_route(app)
    try:
        async with tolerant(app) as client:
            gone = await asyncio.wait_for(client.get("/v1/health/ready"), timeout=2)
            assert (gone.status_code, gone.json()) == (503, {"ok": False})
            boom = await asyncio.wait_for(client.get("/v1/boom/x"), timeout=2)
            assert boom.status_code == 500
        assert started == ["ready_failed", "error_rate"]  # both deliveries did start
    finally:
        release.set()
        await asyncio.sleep(0)


# --- the alert hook ------------------------------------------------------------------------------


@pytest.fixture
def webhook(tmp_path: Path) -> Path:
    path = tmp_path / "webhook"
    path.write_text("https://hooks.example.test/path/with-a-token\n", encoding="utf-8")
    return path


async def test_alert_payload_is_kind_and_time_only(
    webhook: Path, caplog: pytest.LogCaptureFixture
) -> None:
    posts: list[tuple[str, dict[str, str]]] = []

    async def sender(url: str, payload: dict[str, str]) -> None:
        posts.append((url, payload))

    alerts = Alerts(url_file=webhook, sender=sender, clock=Clock())
    with caplog.at_level(logging.ERROR, logger="yawmi.alert"):
        assert await alerts.fire("backup_failed") is True
    [(url, payload)] = posts
    assert url == "https://hooks.example.test/path/with-a-token"
    assert set(payload) == {"kind", "time"} and payload["kind"] == "backup_failed"
    assert payload["time"].endswith("Z") or "+" in payload["time"]
    assert "alert=backup_failed" in caplog.text  # the log line exists with a webhook too
    assert "hooks.example.test" not in caplog.text and "with-a-token" not in caplog.text


async def test_alert_without_a_webhook_is_an_error_log_line(
    caplog: pytest.LogCaptureFixture,
) -> None:
    alerts = Alerts(url_file=None, clock=Clock())
    with caplog.at_level(logging.ERROR, logger="yawmi.alert"):
        assert await alerts.fire("offsite_missing") is True
    [record] = [r for r in caplog.records if r.name == "yawmi.alert"]
    assert record.levelno == logging.ERROR and "alert=offsite_missing" in record.getMessage()


async def test_alert_with_an_unreadable_or_non_https_file_still_logs_and_never_echoes_it(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    bad = tmp_path / "bad"
    bad.write_text("http://insecure.example.test/x", encoding="utf-8")
    posts: list[object] = []

    async def sender(url: str, payload: dict[str, str]) -> None:
        posts.append(url)

    with caplog.at_level(logging.ERROR, logger="yawmi.alert"):
        for url_file in (bad, tmp_path / "missing"):
            await Alerts(url_file=url_file, sender=sender, clock=Clock()).fire("ready_failed")
    assert posts == [] and "insecure.example.test" not in caplog.text
    assert caplog.text.count("alert=ready_failed") == 2


async def test_alerts_fire_once_per_window(webhook: Path) -> None:
    sent: list[str] = []
    clock = Clock()

    async def sender(_url: str, payload: dict[str, str]) -> None:
        sent.append(payload["kind"])

    alerts = Alerts(url_file=webhook, sender=sender, clock=clock)
    assert await alerts.fire("ready_failed") is True
    assert await alerts.fire("ready_failed") is False
    assert await alerts.fire("error_rate") is True  # another kind has its own window
    clock.now += ALERT_WINDOW - 1
    assert await alerts.fire("ready_failed") is False
    clock.now += 2
    assert await alerts.fire("ready_failed") is True
    assert sent == ["ready_failed", "error_rate", "ready_failed"]
    with pytest.raises(ValueError, match="unknown alert kind"):
        await alerts.fire("anything_else")
    assert KINDS == (
        "backup_failed",
        "offsite_missing",
        "restore_check_failed",
        "ready_failed",
        "error_rate",
    )


async def test_error_rate_alert_fires_when_unhandled_exceptions_reach_the_limit(
    webhook: Path,
) -> None:
    app = make_app(alert_errors_per_5min=3)
    sent: list[str] = []
    clock = Clock()

    async def sender(_url: str, payload: dict[str, str]) -> None:
        sent.append(payload["kind"])

    app.state.alerts = Alerts(url_file=webhook, sender=sender, clock=clock)
    app.state.error_clock = clock
    _add_boom_route(app)
    async with tolerant(app) as client:
        for _ in range(2):
            await client.get("/v1/boom/x")
        assert sent == []
        await client.get("/v1/boom/x")
        assert sent == ["error_rate"]
        for _ in range(5):
            await client.get("/v1/boom/x")
        assert sent == ["error_rate"]  # at most once per window
        clock.now += ALERT_WINDOW + 1  # the old errors left the rolling window
        await client.get("/v1/boom/x")
        await client.get("/v1/boom/x")
        assert sent == ["error_rate"]
        await client.get("/v1/boom/x")
        assert sent == ["error_rate", "error_rate"]


# --- the structured error log --------------------------------------------------------------------


def _add_boom_route(app: FastAPI) -> None:
    async def boom(who: str) -> None:
        raise ValueError(f"{EMAIL} {JOURNAL} {TOKEN_VALUE}")

    app.add_api_route("/v1/boom/{who}", boom, methods=["GET", "POST"])


async def test_error_log_has_no_personal_content(capsys: pytest.CaptureFixture[str]) -> None:
    app = make_app()
    _add_boom_route(app)
    request_id = "req-" + uuid4().hex[:12]
    token = issue_access(uuid4(), "web", SECRET, 900, user_id=OWNER_ID)
    async with tolerant(app) as client:
        response = await client.post(
            f"/v1/boom/abc?q={JOURNAL}&email={EMAIL}&token={TOKEN_VALUE}",
            content=json.dumps({"email": EMAIL, "journal": JOURNAL}),
            headers={
                "Authorization": f"Bearer {token}",
                "X-Request-Id": request_id,
                "Cookie": f"yawmi_rt={TOKEN_VALUE}",
                "X-Custom": JOURNAL.encode(),  # type: ignore[dict-item]
                "content-type": "application/json",
            },
        )
    assert response.status_code == 500
    assert response.headers["x-request-id"] == request_id
    assert EMAIL not in response.text and JOURNAL not in response.text
    err = capsys.readouterr().err
    lines = [line for line in err.splitlines() if line.startswith("{")]
    [line] = [line for line in lines if '"unhandled_exception"' in line]
    record = json.loads(line)
    assert record["request_id"] == request_id
    assert record["exception"] == "ValueError"
    assert record["route"] == "/v1/boom/{who}"
    assert record["status"] == 500 and record["time"]
    assert set(record) == {"event", "exception", "route", "status", "request_id", "time"}
    for private in (EMAIL, JOURNAL, TOKEN_VALUE, str(OWNER_ID), "Bearer", token):
        assert private not in err, private


def test_the_uvicorn_traceback_line_carries_no_exception_text() -> None:
    """uvicorn logs every unhandled exception with its traceback (and message) as well; the filter
    keeps that record content-free, because messages can quote user text or row values."""
    from yawmi.main import configure_logging

    configure_logging()
    logger = logging.getLogger("uvicorn.error")
    try:
        raise ValueError(f"{EMAIL} {JOURNAL}")
    except ValueError as exc:
        record = logger.makeRecord(
            "uvicorn.error",
            logging.ERROR,
            __file__,
            1,
            "Exception in ASGI application\n",
            (),
            (type(exc), exc, exc.__traceback__),
        )
    assert all(f.filter(record) for f in logger.filters)
    text = record.getMessage() + (record.exc_text or "")
    assert record.exc_info is None
    assert EMAIL not in text and JOURNAL not in text and "ValueError" not in text


def test_the_uvicorn_filter_lets_a_record_with_a_non_text_message_through() -> None:
    """A filter that raises makes the logging call itself raise inside the server: a message that
    is an exception object (or any lazy object) must pass untouched."""
    from yawmi.main import configure_logging

    configure_logging()
    logger = logging.getLogger("uvicorn.error")
    message = ValueError("lazy")
    record = logger.makeRecord("uvicorn.error", logging.ERROR, __file__, 1, message, (), None)  # type: ignore[arg-type]
    assert all(f.filter(record) for f in logger.filters)
    assert record.msg is message


# --- YAWMI_ERROR_DSN_FILE ------------------------------------------------------------------------


def test_error_dsn_set_refuses_start() -> None:
    """No sender is implemented: a set value is a mistake that must stop the boot with a clear
    message, never be ignored silently."""
    with pytest.raises(ValidationError, match="YAWMI_ERROR_DSN_FILE"):
        Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
            error_dsn_file=Path("/run/yawmi/error_dsn"),
        )
    ok = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        error_dsn_file="",  # compose passes an empty string while it is unset
    )
    assert ok.error_dsn_file is None


def test_settings_defaults_for_the_limits_and_the_alerts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("YAWMI_RATE_IP_PER_MIN")  # the suite raises both (conftest)
    monkeypatch.delenv("YAWMI_RATE_USER_PER_MIN")
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib", jwt_secret=SecretStr(SECRET)
    )
    assert (settings.rate_ip_per_min, settings.rate_user_per_min) == (120, 120)
    assert settings.alert_errors_per_5min == 20 and settings.alert_webhook_file is None
    blank = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        rate_ip_per_min="",  # type: ignore[arg-type]  # compose passes empty strings
        rate_user_per_min="",  # type: ignore[arg-type]
        alert_webhook_file="",
    )
    assert (blank.rate_ip_per_min, blank.rate_user_per_min) == (120, 120)
    assert blank.alert_webhook_file is None
