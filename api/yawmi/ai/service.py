"""Grounded insight generation: one request in, one validated `InsightResponse` out.

Guarantees, in order of enforcement:
1. Health policy: `raw_samples` is stripped from the payload unless `send_raw_health` is on, and
   reaches Anthropic only: any other provider is a `PolicyViolation` before any call (D-134).
2. The reply must match `InsightResponse` (strict keys, at most two lines) and the length caps
   (M-2): at most `max_lines` lines (the `ai_lines` setting), each up to 200 characters without a
   line break, a question up to 200 characters, priority titles up to 80.
3. Every cited `source_id` (in `source_ids` and in `priorities`) must be one of the request's
   sources: a fabricated id is rejected.
4. The rules of a kind (design §10): a `weekly` reply cites at least two different `journal:*`
   sources in `source_ids` whenever the request holds two or more (the recurring theme and its
   days), and a `deeper` reply carries its one question. The two fixed lines of the prompt
   (out of scope, rule 9; no data, rule 8) are valid replies of every kind: the line alone,
   `question` null, nothing cited. Such a reply skips the kind rules, and a `deeper` reply has a
   null question exactly when it is one of them. A near miss of such a line (extra whitespace, or
   no final full stop) is made exact before any check (`normalize_fixed_line`, ruling N-1).
A rejected reply gets exactly one repair attempt (the same request plus a corrective note); a
second rejection raises `InsightInvalid`. Refusals and transport errors are not retried.

Logging: only `request_hash` (SHA-256 of the canonical payload), the kind, the model and reason
codes are written. Request bodies, replies and cited ids never reach a log line.
"""

import hashlib
import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from yawmi.ai.anthropic import AnthropicProvider
from yawmi.ai.base import (
    RAW_HEALTH_KEY,
    PolicyViolation,
    Provider,
    ProviderEmpty,
    ProviderError,
    ProviderMalformed,
    ProviderNotConfigured,
    ProviderUnavailable,
)
from yawmi.ai.choice import model_for
from yawmi.ai.deepseek import DeepSeekProvider
from yawmi.ai.groq import GroqProvider
from yawmi.ai.schema import InsightRequest, InsightResponse, insight_json_schema
from yawmi.settings import AiProviderName, Settings

logger = logging.getLogger("yawmi.ai")

SYSTEM_PROMPT_PATH = Path(__file__).parent / "prompts" / "ar_system.md"

_CORRECTIONS = {
    "schema": "الرد السابق لا يطابق المخطط: كائن JSON واحد بالمفاتيح المطلوبة الأربعة فقط.",
    "too_many_lines": "الرد السابق تجاوز عدد الأسطر المسموح في lines.",
    "line_too_long": "في الرد السابق سطر أطول من 200 حرف؛ الحد 200 حرف للسطر.",
    "line_break": "في الرد السابق سطر فيه فاصل أسطر؛ كل سطر جملة واحدة بلا فاصل.",
    "question_too_long": "السؤال في الرد السابق أطول من 200 حرف.",
    "priority_too_long": "عنوان أولوية في الرد السابق أطول من 80 حرفاً.",
    "unknown_source": "الرد السابق ذكر معرّف مصدر غير موجود في المدخل.",
    "weekly_theme": (
        "الرد الأسبوعي السابق لم يستشهد بمصدرين مختلفين من journal:* في source_ids؛"
        " الموضوع المتكرر يُذكر بأيامه من اليوميات."
    ),
    "deeper_question": "الرد السابق بلا سؤال في question؛ نوع deeper سؤال واحد في question.",
    "fixed_line_alone": (
        "السطر الثابت («خارج النطاق» أو «لا بيانات كافية») يأتي وحده: question بـnull،"
        " وsource_ids وpriorities فارغتان."
    ),
    "empty": "الرد السابق كان فارغاً أو ليس كائن JSON.",
}


class InsightInvalid(Exception):
    """The provider's reply was still rejected after the single repair attempt."""

    def __init__(self, reasons: list[str]) -> None:
        super().__init__("insight rejected: " + ", ".join(reasons))
        self.reasons = reasons


def canonical_json(value: Any) -> str:
    """Stable JSON: sorted keys, no spaces, Arabic kept as-is."""
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def request_hash(payload: Any) -> str:
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def has_raw_samples(value: Any) -> bool:
    if isinstance(value, dict):
        return RAW_HEALTH_KEY in value or any(has_raw_samples(v) for v in value.values())
    if isinstance(value, list):
        return any(has_raw_samples(v) for v in value)
    return False


def strip_raw_samples(value: Any) -> Any:
    """A copy of `value` without any `raw_samples` key at any depth."""
    if isinstance(value, dict):
        return {k: strip_raw_samples(v) for k, v in value.items() if k != RAW_HEALTH_KEY}
    if isinstance(value, list):
        return [strip_raw_samples(v) for v in value]
    return value


@lru_cache(maxsize=1)
def load_system_prompt() -> str:
    return SYSTEM_PROMPT_PATH.read_text(encoding="utf-8")


def build_provider(settings: Settings, provider: AiProviderName) -> Provider:
    """The adapter of `provider` (a user's, from `yawmi.ai.choice`); a missing key is
    `ProviderNotConfigured`."""
    if provider == "groq":
        if settings.groq_api_key is None:
            raise ProviderNotConfigured("groq_api_key is not set")
        return GroqProvider(settings.groq_api_key)
    if provider == "deepseek":
        if settings.deepseek_api_key is None:
            raise ProviderNotConfigured("deepseek_api_key is not set")
        return DeepSeekProvider(settings.deepseek_api_key)
    if settings.anthropic_api_key is None:
        raise ProviderNotConfigured("anthropic_api_key is not set")
    return AnthropicProvider(settings.anthropic_api_key)


MAX_LINE_CHARS = 200
MAX_QUESTION_CHARS = 200
MAX_PRIORITY_TITLE_CHARS = 80
BREAKS = frozenset({"\n", "\r", "\u2028", "\u2029"})  # one line on every screen
LINE_COUNT_NOTE = {1: "الحد سطر واحد فقط.", 2: "الحد سطران."}


def _cap_reasons(response: InsightResponse, max_lines: int) -> list[str]:
    """The length caps (M-2) a schema-valid reply breaks, in a fixed order."""
    reasons = []
    if len(response.lines) > max_lines:
        reasons.append("too_many_lines")
    if any(len(line) > MAX_LINE_CHARS for line in response.lines):
        reasons.append("line_too_long")
    if any(BREAKS & set(line) for line in response.lines):
        reasons.append("line_break")
    if response.question is not None and len(response.question) > MAX_QUESTION_CHARS:
        reasons.append("question_too_long")
    if any(len(p.title) > MAX_PRIORITY_TITLE_CHARS for p in response.priorities):
        reasons.append("priority_too_long")
    return reasons


JOURNAL_PREFIX = "journal:"
MIN_THEME_JOURNALS = 2
# The two fixed replies of the prompt, word for word (rules 9 and 8 of `ar_system.md`).
OUT_OF_SCOPE_LINE = "هذا خارج نطاق المتابعة اليومية، والمختص هو المرجع المناسب."
NO_DATA_LINE = "لا بيانات كافية."
FIXED_LINES = (OUT_OF_SCOPE_LINE, NO_DATA_LINE)
REFUSALS = {OUT_OF_SCOPE_LINE: "out_of_scope", NO_DATA_LINE: "no_data"}


def normalize_fixed_line(line: str) -> str:
    """The exact fixed line a near miss stands for, else `line` itself (ruling N-1).

    A near miss is a fixed line with extra whitespace (around it or between its words) or without
    its final full stop. Nothing else is forgiven: another wording stays what it is.
    """
    squeezed = " ".join(line.split())
    for fixed in FIXED_LINES:
        if squeezed in (fixed, fixed.removesuffix(".")):
            return fixed
    return line


def _normalized(raw: dict) -> dict:
    """`raw` with each near miss of a fixed line in `lines` made exact (a copy when it changes)."""
    lines = raw.get("lines")
    if not isinstance(lines, list) or not all(isinstance(x, str) for x in lines):
        return raw
    fixed = [normalize_fixed_line(x) for x in lines]
    return raw if fixed == lines else {**raw, "lines": fixed}


def is_fixed_reply(response: InsightResponse) -> bool:
    """One of the two fixed lines alone: no question, nothing cited, no priority."""
    return (
        len(response.lines) == 1
        and response.lines[0] in FIXED_LINES
        and response.question is None
        and not response.source_ids
        and not response.priorities
    )


def _kind_reasons(response: InsightResponse, kind: str | None, allowed_ids: set[str]) -> list[str]:
    """The rules of a kind (design §10) a valid, capped and grounded reply breaks. A fixed reply
    (out of scope or no data) breaks none."""
    if is_fixed_reply(response):
        return []
    if kind == "weekly":
        offered = {i for i in allowed_ids if i.startswith(JOURNAL_PREFIX)}
        cited = {i for i in response.source_ids if i.startswith(JOURNAL_PREFIX)}
        if len(offered) >= MIN_THEME_JOURNALS and len(cited) < MIN_THEME_JOURNALS:
            return ["weekly_theme"]
    if kind == "deeper":
        if any(line in FIXED_LINES for line in response.lines):
            return ["fixed_line_alone"]
        if not (response.question and response.question.strip()):
            return ["deeper_question"]
    return []


def _is_too_many_lines(error: Any) -> bool:
    return error["type"] == "too_long" and error["loc"][:1] == ("lines",)


class InsightService:
    """`provider_name` is the provider of the user the request is for (`yawmi.ai.choice`). Left
    out, it is the adapter's own name; a scripted test adapter with no name gets the Anthropic
    models, and never raw health samples (`_raw_allowed`). Never the shared `ai_provider`."""

    def __init__(
        self, provider: Provider, settings: Settings, provider_name: AiProviderName | None = None
    ) -> None:
        self._provider = provider
        self._settings = settings
        self._provider_name: AiProviderName = (
            provider_name or getattr(provider, "name", None) or "anthropic"
        )

    @property
    def provider_name(self) -> AiProviderName:
        return self._provider_name

    def for_provider(self, provider_name: AiProviderName) -> "InsightService":
        """The same adapter and settings, serving a user of `provider_name`."""
        return InsightService(self._provider, self._settings, provider_name)

    def model_for(self, kind: str | None) -> str:
        return model_for(self._settings, self._provider_name, kind)

    def _raw_allowed(self) -> bool:
        # fail closed: the user's provider is Anthropic and so is the adapter, by its own name
        adapter = getattr(self._provider, "name", None)
        return self._provider_name == "anthropic" and adapter == "anthropic"

    def _payload(self, req: InsightRequest) -> dict[str, Any]:
        """What the model sees, after the health-data policy has been applied."""
        payload = req.model_dump(mode="json")
        if has_raw_samples(payload):
            if not self._settings.send_raw_health:
                return strip_raw_samples(payload)
            if not self._raw_allowed():
                raise PolicyViolation("raw health samples are sent to Anthropic only")
        return payload

    @staticmethod
    def _check(
        raw: dict, allowed_ids: set[str], max_lines: int = 2, kind: str | None = None
    ) -> tuple[InsightResponse | None, list[str]]:
        """Validate a reply; the second item lists reason codes (never any reply content)."""
        try:
            response = InsightResponse.model_validate(_normalized(raw))
        except ValidationError as exc:
            errors = exc.errors()
            reasons = []
            if any(_is_too_many_lines(e) for e in errors):
                reasons.append("too_many_lines")
            if any(not _is_too_many_lines(e) for e in errors):
                reasons.append("schema")
            return None, reasons
        caps = _cap_reasons(response, max_lines)
        if caps:
            return None, caps
        cited = set(response.source_ids) | {p.source_id for p in response.priorities}
        if not cited <= allowed_ids:
            return None, ["unknown_source"]
        rules = _kind_reasons(response, kind, allowed_ids)
        if rules:
            return None, rules
        return response, []

    @staticmethod
    def _corrective_note(reasons: list[str], allowed_ids: set[str], max_lines: int = 2) -> str:
        parts = [_CORRECTIONS[r] for r in reasons]
        if "too_many_lines" in reasons:
            parts.append(LINE_COUNT_NOTE.get(max_lines, LINE_COUNT_NOTE[2]))
        if "unknown_source" in reasons:
            if allowed_ids:
                ids = json.dumps(sorted(allowed_ids), ensure_ascii=False)
                parts.append(f"المعرّفات المسموحة فقط: {ids}.")
            else:
                parts.append("لا مصادر في المدخل: source_ids وpriorities فارغتان.")
        return "[تصحيح] " + " ".join(parts) + " المطلوب: كائن JSON واحد صالح يطابق المخطط."

    async def generate(self, req: InsightRequest, max_lines: int = 2) -> InsightResponse:
        payload = self._payload(req)
        digest = request_hash(payload)
        model = self.model_for(req.kind)
        # a lens (`standing_rule`) shapes the reply but is never evidence: the prompt forbids
        # citing it, and so does this check (R-handover m-10); a saved note may be cited
        memory = [m for m in payload.get("memory", []) if m.get("kind") != "standing_rule"]
        allowed_ids = {s["id"] for s in [*payload["sources"], *memory]}
        system = load_system_prompt()
        schema = insight_json_schema()
        user = canonical_json(payload)

        reasons: list[str] = []
        for attempt in (1, 2):
            message = user
            if attempt == 2:
                message = f"{user}\n\n{self._corrective_note(reasons, allowed_ids, max_lines)}"
            try:
                raw = await self._provider.complete(system, message, schema, model)
            except (ProviderEmpty, ProviderMalformed):
                reasons = ["empty"]
                continue
            except ProviderError as exc:
                logger.warning(
                    "insight provider_failure kind=%s model=%s error=%s request_hash=%s",
                    req.kind,
                    model,
                    type(exc).__name__,
                    digest,
                )
                if attempt == 2 and isinstance(exc, ProviderUnavailable):
                    # the first attempt reached the model and was billed: so is this request
                    raise ProviderError(str(exc)) from exc
                raise
            response, reasons = self._check(raw, allowed_ids, max_lines, req.kind)
            if response is not None:
                logger.info(
                    "insight ok kind=%s model=%s attempts=%d request_hash=%s",
                    req.kind,
                    model,
                    attempt,
                    digest,
                )
                return response

        logger.warning(
            "insight invalid kind=%s model=%s reasons=%s request_hash=%s",
            req.kind,
            model,
            ",".join(reasons),
            digest,
        )
        raise InsightInvalid(reasons)
