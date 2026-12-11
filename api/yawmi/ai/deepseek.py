"""DeepSeek adapter: OpenAI-compatible chat completions in `json_object` mode.

`json_object` does not enforce a schema and may return an empty reply, so the schema is spelled
out in the system prompt and the service validates the result. The call and the raw-health guard
are shared with Groq (`yawmi.ai.openai_compat`).
"""

import json
from typing import Any

from yawmi.ai.base import RAW_HEALTH_KEY
from yawmi.ai.openai_compat import ChatCompletionsProvider

__all__ = ["API_URL", "RAW_HEALTH_KEY", "DeepSeekProvider"]

API_URL = "https://api.deepseek.com/chat/completions"

_SCHEMA_INTRO = "\n\nيجب أن يكون الرد كائن JSON واحداً فقط يطابق مخطط JSON التالي حرفياً:\n"


class DeepSeekProvider(ChatCompletionsProvider):
    name = "deepseek"
    label = "DeepSeek"
    api_url = API_URL
    default_max_tokens = 1024

    def _options(self, system: str, schema: dict) -> tuple[str, dict[str, Any]]:
        text = system + _SCHEMA_INTRO + json.dumps(schema, ensure_ascii=False)
        return text, {"max_tokens": self._max_tokens, "response_format": {"type": "json_object"}}
