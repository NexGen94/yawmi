"""Service settings, read from `YAWMI_*` environment variables.

Secrets (`jwt_secret`, provider API keys) are `SecretStr` and `database_url` is `repr=False`,
so `repr`/`str` never reveal them.
No `.env` file is read: values come from the container environment or the secrets volume only.
"""

import json
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import (
    Field,
    PrivateAttr,
    SecretStr,
    ValidationInfo,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from yawmi import limits
from yawmi.push.hosts import DEFAULT_PUSH_HOSTS, valid_push_host

MIN_JWT_SECRET_LENGTH = 32
_LOCAL_HOSTS = ("localhost", "127.0.0.1")  # the only hosts a Supabase URL may reach over http
_MALFORMED = "?"  # stands for a non-string entry of push_hosts; never a valid host
PUSH_OFF_SUBJECT = "vapid_subject must start with 'mailto:'"

AiProviderName = Literal["anthropic", "deepseek", "groq"]
# Groq: only gpt-oss takes strict json_schema with reasoning_effort and include_reasoning
GroqModel = Literal["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b"
DEEPSEEK_DEFAULT_MODEL = "deepseek-chat"  # the model api/eval/promptfooconfig.yaml names


class Settings(BaseSettings):
    # hide_input_in_errors: a rejected value (a short secret, a DSN) never reaches the log
    model_config = SettingsConfigDict(env_prefix="YAWMI_", env_file=None, hide_input_in_errors=True)

    # The DSN may embed the role password, so it is kept out of repr/str like the other secrets.
    database_url: str = Field(repr=False)
    # HS256 signs every access token and the service token with it: refuse a short phrase.
    jwt_secret: SecretStr
    jwt_ttl_seconds: int = 900
    refresh_ttl_days: int = 90

    # Supabase Auth: the project URL (issuer is `<url>/auth/v1`), its JWKS endpoint and the
    # `aud` its user tokens carry. Public values, not secrets; empty until the project exists.
    # The JWKS URL defaults to `<url>/auth/v1/.well-known/jwks.json` and, if set, must live under
    # `<url>`: whoever serves that document decides which tokens are trusted.
    supabase_url: str = ""
    supabase_jwks_url: str = ""
    supabase_audience: str = "authenticated"
    # The service key that lets the server delete a Supabase identity when an account is deleted
    # (W15). A secret: it comes from the server environment only (`YAWMI_SUPABASE_SERVICE_KEY`),
    # never from a file, a fixture or a log. Unset, the deletion keeps its tombstone and waits.
    supabase_service_key: SecretStr | None = None

    # Self-service sign-up (W15, S3): closed by default. A `sub` that already has an account always
    # signs in; a new one is refused unless sign-up is open or its `sub` is on the allowlist (a
    # comma-separated or JSON list of Supabase user ids, `sub` only: never an email).
    signup_open: bool = False
    signup_allowlist: Annotated[frozenset[UUID], NoDecode] = frozenset()

    # D-134: the provider of every account, and the owner's own when set (unset: the owner uses
    # `ai_provider` too). `yawmi.ai.choice.provider_for` is the one place that reads the two.
    ai_provider: AiProviderName = "anthropic"
    ai_owner_provider: AiProviderName | None = None
    anthropic_api_key: SecretStr | None = None
    deepseek_api_key: SecretStr | None = None
    groq_api_key: SecretStr | None = None
    # Models by provider (`yawmi.ai.choice.model_for`): Anthropic reads `model_daily`/
    # `model_weekly`, Groq and DeepSeek their own pairs, so no split sends one provider's model
    # name to another.
    model_daily: str = "claude-haiku-5-5"
    model_weekly: str = "claude-sonnet-5-5"
    groq_model_daily: GroqModel = GROQ_DEFAULT_MODEL
    groq_model_weekly: GroqModel = GROQ_DEFAULT_MODEL
    deepseek_model_daily: str = DEEPSEEK_DEFAULT_MODEL
    deepseek_model_weekly: str = DEEPSEEK_DEFAULT_MODEL
    send_raw_health: bool = False
    # SEC-9: the AI kill switch (false: every AI request answers 503, the owner's too) and the
    # ceiling of provider calls a UTC day for all non-owner users together (0: none are served).
    ai_enabled: bool = True
    ai_global_daily_requests: int = Field(default=limits.AI_GLOBAL_DAILY_REQUESTS, ge=0)

    # The time zone and the week start are each user's own settings (W4), not the service's.

    # W16: requests a minute per client address and per verified user, process-wide, in front of
    # Traefik's own limit (which stays the first line); the alert hook (a file that holds the
    # webhook URL, because a URL carries a token); and the error tracker's DSN file (C-48,
    # `yawmi.error_tracking`: unset, nothing is sent).
    rate_ip_per_min: int = Field(default=limits.RATE_IP_PER_MIN, ge=1)
    rate_user_per_min: int = Field(default=limits.RATE_USER_PER_MIN, ge=1)
    alert_webhook_file: Path | None = None
    alert_errors_per_5min: int = Field(default=limits.ALERT_ERRORS_PER_5MIN, ge=1)
    error_dsn_file: Path | None = None

    cookie_secure: bool = True

    push_enabled: bool = False
    vapid_private_key_file: Path | None = None
    vapid_subject: str | None = None
    # Push services the server may contact (exact host or any subdomain). In the environment a
    # JSON list or a comma-separated list. Empty means the default list, and so does a list that
    # parses to nothing (`,`, `[]`): a stray comma must not drop every subscription.
    push_hosts: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: list(DEFAULT_PUSH_HOSTS)
    )
    # Why settings turned push off (a bad subject); None while push is as configured. Private, so
    # no environment variable can set it.
    _push_off_reason: str | None = PrivateAttr(default=None)

    @property
    def push_off_reason(self) -> str | None:
        return self._push_off_reason

    @field_validator("vapid_subject", mode="before")
    @classmethod
    def _clean_subject(cls, value: object) -> object:
        # A value pasted from Arabic text can carry invisible marks (RLM, LRM, BOM, zero-width),
        # spaces or quotes around `mailto:`; on 2026-12-19 one of them stopped the API. Drop every
        # format character (Unicode Cf), trim, unquote, and lower-case the scheme.
        if not isinstance(value, str):
            return value
        text = "".join(ch for ch in value if unicodedata.category(ch) != "Cf").strip()
        if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
            text = text[1:-1].strip()
        if text[:7].lower() == "mailto:":
            text = "mailto:" + text[7:]
        return text or None  # only marks or spaces: unset, like an empty value

    @field_validator(
        "vapid_private_key_file",
        "vapid_subject",
        "anthropic_api_key",
        "deepseek_api_key",
        "groq_api_key",
        "ai_owner_provider",
        mode="before",
    )
    @classmethod
    def _empty_is_unset(cls, value: object) -> object:
        # compose passes `${YAWMI_VAPID_SUBJECT:-}` and `${YAWMI_ANTHROPIC_API_KEY:-}` as an empty
        # string until they are filled in; an empty key must read as no key, not as `SecretStr('')`
        return None if value == "" else value

    @field_validator("ai_provider", mode="before")
    @classmethod
    def _empty_provider_is_the_default(cls, value: object) -> object:
        # compose passes `${YAWMI_AI_PROVIDER:-}`: empty means the default (Anthropic)
        return "anthropic" if value == "" else value

    @field_validator("groq_model_daily", "groq_model_weekly", mode="before")
    @classmethod
    def _empty_model_is_the_default(cls, value: object) -> object:
        # compose may pass `${YAWMI_GROQ_MODEL_DAILY:-}`: empty means the default model
        return GROQ_DEFAULT_MODEL if value == "" else value

    @field_validator("deepseek_model_daily", "deepseek_model_weekly", mode="before")
    @classmethod
    def _empty_deepseek_model_is_the_default(cls, value: object) -> object:
        return DEEPSEEK_DEFAULT_MODEL if value == "" else value

    @field_validator("alert_webhook_file", "error_dsn_file", mode="before")
    @classmethod
    def _empty_path_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("rate_ip_per_min", "rate_user_per_min", "alert_errors_per_5min", mode="before")
    @classmethod
    def _empty_is_the_default(cls, value: object, info: ValidationInfo) -> object:
        # compose passes `${YAWMI_RATE_IP_PER_MIN:-}`: empty means the default
        defaults = {
            "rate_ip_per_min": limits.RATE_IP_PER_MIN,
            "rate_user_per_min": limits.RATE_USER_PER_MIN,
            "alert_errors_per_5min": limits.ALERT_ERRORS_PER_5MIN,
        }
        return defaults[info.field_name or ""] if value == "" else value

    @field_validator("ai_global_daily_requests", mode="before")
    @classmethod
    def _empty_is_the_default_ceiling(cls, value: object) -> object:
        # compose passes `${YAWMI_AI_GLOBAL_DAILY_REQUESTS:-}`: empty means the default (an empty
        # string would not parse as an int and would stop the boot)
        return limits.AI_GLOBAL_DAILY_REQUESTS if value == "" else value

    @field_validator("supabase_service_key", mode="before")
    @classmethod
    def _empty_key_is_unset(cls, value: object) -> object:
        # compose passes `${YAWMI_SUPABASE_SERVICE_KEY:-}` as an empty string until it is filled in
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("signup_allowlist", mode="before")
    @classmethod
    def _allowlist_from_text(cls, value: object) -> object:
        """A JSON list or a comma-separated list of ids. An entry that is not a UUID is left out
        (never matched, never echoed): a stray comma or a typo must not stop the API."""
        if isinstance(value, str):
            text = value.strip()
            if text.startswith("["):
                try:
                    value = json.loads(text)
                except ValueError:
                    return frozenset()
            else:
                value = [part.strip() for part in text.split(",")]
        if isinstance(value, list | tuple | set | frozenset):
            found: set[UUID] = set()
            for item in value:
                try:
                    found.add(item if isinstance(item, UUID) else UUID(str(item).strip()))
                except ValueError:
                    continue
            return frozenset(found)
        return value

    @field_validator("supabase_url", "supabase_jwks_url", mode="before")
    @classmethod
    def _strip_url(cls, value: object) -> object:
        # a trailing slash would build the issuer `https://x//auth/v1` and reject every token
        return value.strip().rstrip("/") if isinstance(value, str) else value

    @field_validator("jwt_secret")
    @classmethod
    def _jwt_secret_is_long_enough(cls, value: SecretStr) -> SecretStr:
        if len(value.get_secret_value()) < MIN_JWT_SECRET_LENGTH:
            # the length rule only: the value itself is never echoed
            raise ValueError(f"jwt_secret must be at least {MIN_JWT_SECRET_LENGTH} characters")
        return value

    @field_validator("push_hosts", mode="before")
    @classmethod
    def _hosts_from_text(cls, value: object) -> object:
        if isinstance(value, str):
            text = value.strip()
            if text.startswith("["):
                try:
                    value = json.loads(text)
                except ValueError:
                    return [text]  # kept as one malformed entry: refused below when push is on
            else:
                value = [part.strip() for part in text.split(",") if part.strip()]
        if isinstance(value, list | tuple):
            if not value:
                return list(DEFAULT_PUSH_HOSTS)
            # a non-string element is a malformed entry, like a malformed host name
            return [item if isinstance(item, str) else _MALFORMED for item in value]
        return value

    def may_sign_up(self, sub: UUID) -> bool:
        """Whether a Supabase identity with no account yet may create one."""
        return self.signup_open or sub in self.signup_allowlist

    @model_validator(mode="after")
    def _push_hosts_are_host_names(self) -> Self:
        hosts = [h.strip().lower() for h in self.push_hosts]
        bad = [h for h in hosts if not valid_push_host(h)]
        if bad and self.push_enabled:
            # the count only: an entry is configuration, but nothing here echoes input
            raise ValueError(f"push_hosts has {len(bad)} malformed entr(y/ies)")
        # with push off a malformed entry must not stop the API; it is left out, never matched
        self.push_hosts = [h for h in hosts if valid_push_host(h)]
        return self

    @model_validator(mode="after")
    def _supabase_urls_are_trusted(self) -> Self:
        # messages name the rule only: nothing here echoes the configured value
        url = self.supabase_url
        if not url:
            if self.supabase_jwks_url:
                raise ValueError("supabase_jwks_url is set but supabase_url is empty")
            return self
        parts = urlsplit(url)
        local = parts.hostname in _LOCAL_HOSTS
        if (
            not parts.hostname
            or parts.query
            or parts.fragment
            or not (parts.scheme == "https" or (parts.scheme == "http" and local))
        ):
            raise ValueError("supabase_url must be an https URL (http only for localhost)")
        if not self.supabase_jwks_url:
            self.supabase_jwks_url = f"{url}/auth/v1/.well-known/jwks.json"
        elif not self.supabase_jwks_url.startswith(f"{url}/"):
            raise ValueError("supabase_jwks_url must live under supabase_url")
        return self

    @model_validator(mode="after")
    def _vapid_subject_is_mailto(self) -> Self:
        # Checked only when push is on. A subject that is still not `mailto:` after cleaning turns
        # push off (the lifespan logs why) instead of refusing to start: it must cost the
        # notifications, never the whole API.
        subject = self.vapid_subject
        if self.push_enabled and subject is not None and not subject.startswith("mailto:"):
            self.push_enabled = False
            self._push_off_reason = PUSH_OFF_SUBJECT
        return self


@lru_cache
def settings() -> Settings:
    """Process-wide settings, built once on first use."""
    return Settings()  # type: ignore[call-arg]  # required fields come from the environment
