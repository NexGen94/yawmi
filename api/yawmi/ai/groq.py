"""Groq adapter (D-134): OpenAI-compatible chat completions with strict Structured Outputs.

`json_schema` with `strict: true` makes the reply match the schema by constrained decoding on the
models that support it (`openai/gpt-oss-20b` and `openai/gpt-oss-120b`); the insight schema meets
its rules (every property required, `additionalProperties: false`, null through `anyOf`). The
model setting must name such a model. The service validates the reply all the same.
gpt-oss reasons before it answers. Our reading (the docs do not say it) is that the reasoning
shares `max_completion_tokens` (Groq deprecates `max_tokens`), so the budget is 4096 with
`reasoning_effort` low, as for Anthropic, and the reasoning text is left out of the reply
(`include_reasoning: false`). Only the gpt-oss models are accepted by the settings.
The call and the raw-health guard are shared with DeepSeek (`yawmi.ai.openai_compat`).
"""

from typing import Any

from yawmi.ai.openai_compat import ChatCompletionsProvider

API_URL = "https://api.groq.com/openai/v1/chat/completions"
MAX_COMPLETION_TOKENS = 4096
REASONING_EFFORT = "low"


class GroqProvider(ChatCompletionsProvider):
    name = "groq"
    label = "Groq"
    api_url = API_URL
    default_max_tokens = MAX_COMPLETION_TOKENS

    def _options(self, system: str, schema: dict) -> tuple[str, dict[str, Any]]:
        return system, {
            "max_completion_tokens": self._max_tokens,
            "reasoning_effort": REASONING_EFFORT,
            "include_reasoning": False,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "insight", "strict": True, "schema": schema},
            },
        }
