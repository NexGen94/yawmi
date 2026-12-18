"""C-41: the privacy text names every AI provider the server can send to.

`yawmi.settings.AiProviderName` is the closed list `provider_for` chooses from (D-134). A provider
added there without a line in section 4 of the privacy text fails here. (That the web copy is the
same file byte for byte is `web/tests/pages/legal.test.tsx`.)
"""

from __future__ import annotations

from pathlib import Path
from typing import get_args

from yawmi.settings import AiProviderName

TEXT = (Path(__file__).resolve().parents[2] / "docs" / "legal" / "privacy.ar.md").read_text(
    encoding="utf-8"
)
SECTION_4 = TEXT[TEXT.index("## 4. ") : TEXT.index("## 5. ")]
NAMES = {"anthropic": "Anthropic", "deepseek": "DeepSeek", "groq": "Groq"}


def test_section_4_names_every_provider_the_code_can_call() -> None:
    assert set(get_args(AiProviderName)) == set(NAMES), "a new provider needs a line in section 4"
    for name in NAMES.values():
        assert name in SECTION_4, name


def test_section_4_keeps_consent_per_provider_and_deepseek_off_until_decided() -> None:
    assert "والموافقة لكل مزوّد على حدة" in SECTION_4
    deepseek = next(line for line in SECTION_4.splitlines() if "DeepSeek:" in line)
    assert "لا يُستعمل لأي حساب قبل قرار من المالك" in deepseek
