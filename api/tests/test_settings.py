"""Settings and DB pool unit tests: no network, no real database."""

import os
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from pydantic import SecretStr, ValidationError

from yawmi import settings as settings_module
from yawmi.db import pool as pool_module
from yawmi.push.hosts import DEFAULT_PUSH_HOSTS
from yawmi.settings import Settings

FAKE_DSN = "postgresql://yawmi_api@localhost:5432/raqib"
FAKE_JWT = "test-secret-for-unit-tests-only-0123456789"


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Drop any YAWMI_* variables inherited from the shell so tests are hermetic."""
    for key in list(os.environ):
        if key.startswith("YAWMI_"):
            monkeypatch.delenv(key, raising=False)


@pytest.fixture
def required_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("YAWMI_DATABASE_URL", FAKE_DSN)
    monkeypatch.setenv("YAWMI_JWT_SECRET", FAKE_JWT)


def test_defaults(required_env: None) -> None:
    s = Settings()
    assert s.database_url == FAKE_DSN
    assert isinstance(s.jwt_secret, SecretStr)
    assert s.jwt_secret.get_secret_value() == FAKE_JWT
    assert s.jwt_ttl_seconds == 900
    assert s.ai_provider == "anthropic"
    assert s.anthropic_api_key is None
    assert s.deepseek_api_key is None
    assert s.model_daily == "claude-haiku-5-5"
    assert s.model_weekly == "claude-sonnet-5-5"
    assert s.send_raw_health is False
    assert not hasattr(s, "tz") and not hasattr(s, "week_start")  # each user's own (W4)
    assert not hasattr(s, "log_bodies")  # C-39: no code read it, so it is gone
    assert s.cookie_secure is True
    assert s.push_enabled is False
    assert s.vapid_private_key_file is None
    assert s.vapid_subject is None
    assert s.refresh_ttl_days == 90


def test_database_url_and_jwt_secret_are_required() -> None:
    with pytest.raises(ValidationError) as exc:
        Settings()
    missing = {err["loc"][0] for err in exc.value.errors() if err["type"] == "missing"}
    assert missing == {"database_url", "jwt_secret"}


def test_env_overrides(required_env: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("YAWMI_AI_PROVIDER", "deepseek")
    monkeypatch.setenv("YAWMI_MODEL_DAILY", "claude-sonnet-5-5")
    monkeypatch.setenv("YAWMI_TZ", "America/Los_Angeles")  # no longer a service setting
    monkeypatch.setenv("YAWMI_WEEK_START", "sat")
    monkeypatch.setenv("YAWMI_COOKIE_SECURE", "false")
    monkeypatch.setenv("YAWMI_PUSH_ENABLED", "true")
    monkeypatch.setenv("YAWMI_VAPID_PRIVATE_KEY_FILE", "/run/secrets/yawmi/vapid.pem")
    monkeypatch.setenv("YAWMI_VAPID_SUBJECT", "mailto:owner@example.com")
    monkeypatch.setenv("YAWMI_REFRESH_TTL_DAYS", "30")
    s = Settings()
    assert s.ai_provider == "deepseek"
    assert s.model_daily == "claude-sonnet-5-5"
    assert not hasattr(s, "tz") and not hasattr(s, "week_start")  # the env is ignored
    assert s.cookie_secure is False
    assert s.push_enabled is True
    assert s.vapid_private_key_file == Path("/run/secrets/yawmi/vapid.pem")
    assert s.vapid_subject == "mailto:owner@example.com"
    assert s.refresh_ttl_days == 30


def test_repr_and_str_do_not_leak_secrets(
    required_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("YAWMI_ANTHROPIC_API_KEY", "fake-anthropic-key")
    monkeypatch.setenv("YAWMI_DEEPSEEK_API_KEY", "fake-deepseek-key")
    s = Settings()
    for text in (repr(s), str(s)):
        assert FAKE_JWT not in text
        assert "fake-anthropic-key" not in text
        assert "fake-deepseek-key" not in text
    assert s.anthropic_api_key is not None
    assert s.anthropic_api_key.get_secret_value() == "fake-anthropic-key"


def test_repr_does_not_leak_database_password(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_password = "fake-db-password"
    dsn = "postgresql://yawmi_api:" + fake_password + "@localhost:5432/raqib"
    monkeypatch.setenv("YAWMI_DATABASE_URL", dsn)
    monkeypatch.setenv("YAWMI_JWT_SECRET", FAKE_JWT)
    s = Settings()
    assert s.database_url == dsn
    for text in (repr(s), str(s)):
        assert fake_password not in text


def test_a_non_mailto_vapid_subject_turns_push_off_instead_of_stopping_the_api(
    required_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 2026-12-19: a bad subject stopped the whole API for 4.5 minutes; it now costs push only
    monkeypatch.setenv("YAWMI_PUSH_ENABLED", "true")
    monkeypatch.setenv("YAWMI_VAPID_SUBJECT", "https://x")
    s = Settings()
    assert s.push_enabled is False
    assert s.push_off_reason == "vapid_subject must start with 'mailto:'"


@pytest.mark.parametrize(
    "raw",
    [
        "\u200fmailto:owner@example.com",  # RLM pasted from Arabic text
        "\u200emailto:owner@example.com\u200e",  # LRM
        "\ufeffmailto:owner@example.com",  # BOM
        "\u200bmailto:owner@example.com",  # zero-width space
        "  mailto:owner@example.com \t",
        '"mailto:owner@example.com"',
        "'mailto:owner@example.com'",
        "MAILTO:owner@example.com",
        ' \u200f"Mailto:owner@example.com"\u200f ',
    ],
)
def test_vapid_subject_drops_invisible_marks_spaces_and_quotes(
    required_env: None, monkeypatch: pytest.MonkeyPatch, raw: str
) -> None:
    monkeypatch.setenv("YAWMI_PUSH_ENABLED", "true")
    monkeypatch.setenv("YAWMI_VAPID_SUBJECT", raw)
    s = Settings()
    assert s.vapid_subject == "mailto:owner@example.com"
    assert s.push_enabled is True
    assert s.push_off_reason is None


def test_a_subject_of_only_invisible_marks_is_unset(
    required_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("YAWMI_VAPID_SUBJECT", " \u200f ")
    assert Settings().vapid_subject is None


def test_a_mistyped_vapid_subject_does_not_stop_an_api_with_push_off(
    required_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("YAWMI_VAPID_SUBJECT", "https://x")
    assert Settings().push_enabled is False


def test_vapid_subject_mailto_is_accepted(
    required_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("YAWMI_VAPID_SUBJECT", "mailto:owner@example.com")
    assert Settings().vapid_subject == "mailto:owner@example.com"


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("YAWMI_AI_PROVIDER", "openai"),
    ],
)
def test_literal_fields_reject_unknown_values(
    required_env: None, monkeypatch: pytest.MonkeyPatch, name: str, value: str
) -> None:
    monkeypatch.setenv(name, value)
    with pytest.raises(ValidationError):
        Settings()


def test_settings_accessor_is_cached(required_env: None) -> None:
    settings_module.settings.cache_clear()
    first = settings_module.settings()
    assert isinstance(first, Settings)
    assert settings_module.settings() is first
    settings_module.settings.cache_clear()


def test_get_pool_unset_raises_runtime_error() -> None:
    pool_module.set_pool(None)
    with pytest.raises(RuntimeError, match="pool"):
        pool_module.get_pool()


def test_set_pool_then_get_pool_returns_same_object() -> None:
    sentinel = object()
    try:
        pool_module.set_pool(sentinel)  # type: ignore[arg-type]
        assert pool_module.get_pool() is sentinel
    finally:
        pool_module.set_pool(None)


async def test_create_pool_sets_search_path_and_utc(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_pool = object()
    fake_create = AsyncMock(return_value=fake_pool)
    monkeypatch.setattr(pool_module.asyncpg, "create_pool", fake_create)

    result = await pool_module.create_pool(FAKE_DSN, min_size=2, max_size=7)

    assert result is fake_pool
    fake_create.assert_awaited_once()
    args, kwargs = fake_create.await_args
    assert args == (FAKE_DSN,)
    assert kwargs["min_size"] == 2
    assert kwargs["max_size"] == 7
    assert kwargs["server_settings"] == {"search_path": "yawmi", "timezone": "UTC"}


async def test_create_pool_default_sizes(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_create = AsyncMock(return_value=object())
    monkeypatch.setattr(pool_module.asyncpg, "create_pool", fake_create)
    await pool_module.create_pool(FAKE_DSN)
    _, kwargs = fake_create.await_args
    assert (kwargs["min_size"], kwargs["max_size"]) == (1, 4)


def test_default_pool_leaves_a_connection_for_the_cli_and_the_loader() -> None:
    """The role's CONNECTION LIMIT (0002) must exceed the API pool, or `yawmi-admin` and a
    re-run of loader 2 meet `TooManyConnectionsError` while the API is busy (I-4)."""
    import inspect
    import re

    role_sql = (
        Path(__file__).resolve().parents[1] / "db" / "migrations" / "0002_yawmi_role.sql"
    ).read_text(encoding="utf-8")
    limits = {int(n) for n in re.findall(r"CONNECTION LIMIT (\d+)", role_sql)}
    assert len(limits) == 1
    default = inspect.signature(pool_module.create_pool).parameters["max_size"].default
    assert default == 4
    assert default < limits.pop()


# --- push_hosts edge cases (I-12) --------------------------------------------------------------


def _with(**extra: object) -> Settings:
    return Settings(database_url=FAKE_DSN, jwt_secret=SecretStr("j" * 32), **extra)  # type: ignore[arg-type]


@pytest.mark.parametrize("text", [",", ", ", " , ,", "[]"])
def test_an_explicit_but_empty_push_host_list_means_the_default_list(
    monkeypatch: pytest.MonkeyPatch, text: str
) -> None:
    """A stray comma must not empty the allow-list (every subscription would be dropped)."""
    monkeypatch.setenv("YAWMI_PUSH_HOSTS", text)
    on = _with(push_enabled=True)
    assert on.push_hosts == list(DEFAULT_PUSH_HOSTS)
    assert len(on.push_hosts) == 4


def test_an_empty_list_passed_in_code_also_means_the_default_list() -> None:
    assert _with(push_hosts=[]).push_hosts == list(DEFAULT_PUSH_HOSTS)


@pytest.mark.parametrize("text", ["[1]", '["push.apple.com", 2]', "[null]", '[["a.b"]]'])
def test_a_non_string_push_host_is_a_malformed_entry(
    monkeypatch: pytest.MonkeyPatch, text: str
) -> None:
    monkeypatch.setenv("YAWMI_PUSH_HOSTS", text)
    off = _with()  # push off: the API starts and the entry is left out
    assert off.push_enabled is False
    assert all(isinstance(h, str) for h in off.push_hosts)
    with pytest.raises(ValidationError, match="push_hosts"):
        _with(push_enabled=True)


# --- jwt_secret length (I-14) ------------------------------------------------------------------


@pytest.mark.parametrize("length", [0, 1, 16, 31])
def test_a_jwt_secret_shorter_than_32_characters_is_refused(length: int) -> None:
    secret = "k" * length
    with pytest.raises(ValidationError, match="jwt_secret") as exc:
        Settings(database_url=FAKE_DSN, jwt_secret=SecretStr(secret))  # type: ignore[arg-type]
    if secret:
        assert secret not in str(exc.value)


def test_a_jwt_secret_of_32_characters_is_accepted() -> None:
    s = Settings(database_url=FAKE_DSN, jwt_secret=SecretStr("k" * 32))  # type: ignore[arg-type]
    assert len(s.jwt_secret.get_secret_value()) == 32


def test_a_short_jwt_secret_from_the_environment_is_never_echoed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The env value is a plain string before validation: pydantic would print it in the error."""
    short = "short-secret-from-the-env"
    monkeypatch.setenv("YAWMI_DATABASE_URL", FAKE_DSN)
    monkeypatch.setenv("YAWMI_JWT_SECRET", short)
    with pytest.raises(ValidationError, match="jwt_secret") as exc:
        Settings()  # type: ignore[call-arg]
    assert short not in str(exc.value)
    assert short not in repr(exc.value)


def test_a_leftover_log_bodies_variable_neither_breaks_the_start_nor_appears(
    required_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """C-39: deployed compose files may still pass `YAWMI_LOG_BODIES`; the API must start."""
    monkeypatch.setenv("YAWMI_LOG_BODIES", "false")
    s = Settings()  # type: ignore[call-arg]
    assert not hasattr(s, "log_bodies")
    assert "log_bodies" not in Settings.model_fields
