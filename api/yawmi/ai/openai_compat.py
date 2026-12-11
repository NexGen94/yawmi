"""The OpenAI-compatible chat completions call that DeepSeek and Groq share.

A subclass names its endpoint and builds the provider-specific part of the body (`_options`:
the JSON mode and the token budget); the call, the error mapping and the health guard live here.
These providers never carry raw health samples (they go to Anthropic only): a payload that
contains `raw_samples` is refused before any HTTP call, whatever the settings say.
"""

import math
from typing import Any, ClassVar

import httpx
from pydantic import SecretStr

from yawmi.ai.base import (
    RAW_HEALTH_KEY,
    PolicyViolation,
    ProviderError,
    ProviderRefusal,
    ProviderUnavailable,
    parse_json_object,
    post_json,
    reveal_key,
)


class ChatCompletionsProvider:
    name: ClassVar[str]
    label: ClassVar[str]  # the provider's name in error messages
    api_url: ClassVar[str]
    default_max_tokens: ClassVar[int]

    def __init__(
        self,
        api_key: str | SecretStr,
        *,
        max_tokens: int | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._api_key = SecretStr(reveal_key(api_key))
        self._max_tokens = self.default_max_tokens if max_tokens is None else max_tokens
        self._client = client

    def _options(self, system: str, schema: dict) -> tuple[str, dict[str, Any]]:
        """The system text to send and the body fields beside `model` and `messages`."""
        raise NotImplementedError

    async def complete(self, system: str, user: str, schema: dict, model: str) -> dict:
        # Fail closed before any network use: substring match also catches the key inside text.
        if RAW_HEALTH_KEY in user:
            raise PolicyViolation(f"raw health samples must never be sent to {self.label}")

        system_text, options = self._options(system, schema)
        response = await post_json(
            self._client,
            self.api_url,
            {
                "Authorization": f"Bearer {self._api_key.get_secret_value()}",
                "content-type": "application/json",
            },
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": system_text},
                    {"role": "user", "content": user},
                ],
                **options,
            },
        )
        status = response.status_code
        if status == 429 or status >= 500:  # not charged: the quota unit is given back
            message = f"{self.label} returned HTTP {status}"
            raise ProviderUnavailable(message, _seconds(response.headers.get("retry-after")))
        if status != 200:
            raise ProviderError(f"{self.label} returned HTTP {status}")
        try:
            data: Any = response.json()
            choice = data["choices"][0]
            finish_reason = choice.get("finish_reason")
            message = choice.get("message") or {}
            content = message.get("content")
            # OpenAI's refusal field; Groq does not document it, so it is read defensively only
            refusal = message.get("refusal")
        except (ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
            raise ProviderError(f"{self.label} returned an unexpected body") from exc

        if finish_reason == "content_filter" or refusal:
            raise ProviderRefusal("the model or the provider's content filter declined")
        if finish_reason == "length":
            raise ProviderError("the reply was cut off at the length limit")
        return parse_json_object(content)


MAX_RETRY_AFTER = 3600.0  # seconds: a provider's wait is passed on as at most an hour


def _seconds(value: str | None) -> float | None:
    """`Retry-After` as finite, non-negative seconds, at most `MAX_RETRY_AFTER`; an HTTP date,
    a negative, `inf`, `nan` or anything else is dropped."""
    try:
        seconds = float(value) if value is not None else None
    except ValueError:
        return None
    if seconds is None or not math.isfinite(seconds) or seconds < 0:
        return None
    return min(seconds, MAX_RETRY_AFTER)
