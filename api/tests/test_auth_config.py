"""W17: the reference sign-in config (`deploy/auth/supabase-auth.toml`) and the owner documents.

Nothing applies the config: it is a record the owner copies from by hand. So these checks guard what
must stay true of the record: it parses, every switch is off, no secret is in it (only `env(NAME)`),
every redirect URL is exact and ends in the web callback, and the one-hour link lifetime the email
templates promise is what it sets. The documents are checked for the owner's marker, for no leaked
secret or address, and for LF endings.
"""

import re
import tomllib
from pathlib import Path
from typing import Any

import pytest

REPO = Path(__file__).resolve().parents[2]
AUTH_DIR = REPO / "deploy" / "auth"
CONFIG = AUTH_DIR / "supabase-auth.toml"
ENV_REF = re.compile(r"^env\([A-Z0-9_]+\)$")
LOCAL_CALLBACK = re.compile(r"^http://(localhost|127\.0\.0\.1):\d+/login/callback$")
OWNER_MARKER = "تنتظر المالك"


@pytest.fixture(scope="module")
def auth() -> dict[str, Any]:
    with CONFIG.open("rb") as handle:
        return tomllib.load(handle)["auth"]


def test_the_config_parses_and_says_it_is_not_applied() -> None:
    text = CONFIG.read_text(encoding="utf-8")
    assert tomllib.loads(text)["auth"]
    assert "REFERENCE ONLY" in text
    assert "Nothing applies this file" in text


def test_every_switch_is_off(auth: dict[str, Any]) -> None:
    assert auth["captcha"]["enabled"] is False
    assert auth["email"]["smtp"]["enabled"] is False
    for provider in ("google", "apple", "azure"):
        assert auth["external"][provider]["enabled"] is False, provider


def test_captcha_provider_is_the_one_the_web_build_knows(auth: dict[str, Any]) -> None:
    assert auth["captcha"]["provider"] == "turnstile"


def test_no_secret_is_in_the_file_only_references_to_environment_names(
    auth: dict[str, Any],
) -> None:
    refs = {
        "captcha.secret": auth["captcha"]["secret"],
        "smtp.host": auth["email"]["smtp"]["host"],
        "smtp.user": auth["email"]["smtp"]["user"],
        "smtp.pass": auth["email"]["smtp"]["pass"],
        "smtp.admin_email": auth["email"]["smtp"]["admin_email"],
    }
    for provider in ("google", "apple", "azure"):
        refs[f"{provider}.client_id"] = auth["external"][provider]["client_id"]
        refs[f"{provider}.secret"] = auth["external"][provider]["secret"]
    for name, value in refs.items():
        assert isinstance(value, str), name
        assert ENV_REF.match(value), name


def test_the_smtp_port_is_an_environment_reference_or_an_integer(auth: dict[str, Any]) -> None:
    port = auth["email"]["smtp"]["port"]
    assert (isinstance(port, int) and not isinstance(port, bool)) or (
        isinstance(port, str) and ENV_REF.match(port)
    )


def test_the_emailed_link_lives_one_hour(auth: dict[str, Any]) -> None:
    # The templates say «ساعة واحدة» and PENDING_MAX_AGE_MS in web/src/auth/client.ts is one hour.
    assert auth["email"]["otp_expiry"] == 3600
    client = (REPO / "web" / "src" / "auth" / "client.ts").read_text(encoding="utf-8")
    assert "PENDING_MAX_AGE_MS = 60 * 60 * 1000" in client


def test_the_site_url_is_the_web_origin_variable(auth: dict[str, Any]) -> None:
    assert auth["site_url"] == "env(YAWMI_WEB_ORIGIN)"


def test_the_redirect_urls_are_exact_and_end_in_the_web_callback(auth: dict[str, Any]) -> None:
    urls = auth["additional_redirect_urls"]
    assert urls, "at least the production entry"
    assert len(set(urls)) == len(urls)
    for url in urls:
        assert "*" not in url, url
        assert ENV_REF.match(url) or LOCAL_CALLBACK.match(url), url
    assert {"env(YAWMI_AUTH_REDIRECT_PROD)", "env(YAWMI_AUTH_REDIRECT_TEST)"} <= set(urls)
    paths = (REPO / "web" / "src" / "auth" / "paths.ts").read_text(encoding="utf-8")
    assert "CALLBACK_PATH = '/login/callback'" in paths


def test_the_local_redirect_ports_are_the_web_ones(auth: dict[str, Any]) -> None:
    ports = {
        int(m.group(1))
        for url in auth["additional_redirect_urls"]
        if (m := re.match(r"^http://localhost:(\d+)/", url))
    }
    web_ports = (REPO / "web" / "e2e" / "ports.ts").read_text(encoding="utf-8")
    default_web = int(re.search(r"DEFAULT_WEB_PORT = (\d+)", web_ports).group(1))  # type: ignore[union-attr]
    assert default_web in ports  # `vite preview`, the end-to-end port
    assert 5173 in ports  # `vite dev`: no server.port in web/vite.config.ts, so Vite's own default


def test_each_template_the_config_names_exists_and_is_in_use(auth: dict[str, Any]) -> None:
    templates = auth["email"]["template"]
    assert set(templates) >= {"magic_link", "confirmation"}
    for name, entry in templates.items():
        path = (AUTH_DIR / entry["content_path"]).resolve()
        assert path.is_file(), name
        assert path.parent == (AUTH_DIR / "templates").resolve()
        assert entry["subject"].strip()


OWNER_DOCS = [REPO / "deploy" / "AUTH-EMAIL.md", REPO / "deploy" / "AUTH-PROVIDERS.md"]
IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")


@pytest.mark.parametrize("doc", OWNER_DOCS, ids=lambda p: p.name)
def test_the_owner_documents_exist_and_mark_every_owner_step(doc: Path) -> None:
    text = doc.read_text(encoding="utf-8")
    assert OWNER_MARKER in text
    # every top-level numbered step is an owner step: the marker appears at least once per step
    steps = re.findall(r"^\d+\. ", text, flags=re.MULTILINE)
    assert text.count(OWNER_MARKER) >= len(steps)


def _sign_in_files() -> list[Path]:
    return [*OWNER_DOCS, *(p for p in AUTH_DIR.rglob("*") if p.is_file())]


@pytest.mark.parametrize("path", _sign_in_files(), ids=lambda p: str(p.relative_to(REPO)))
def test_no_secret_no_address_and_lf_endings(path: Path) -> None:
    raw = path.read_bytes()
    assert b"\r" not in raw
    text = raw.decode("utf-8")
    assert not IPV4.search(text)
    assert "sb_secret_" not in text
    assert "eyJ" not in text


_MARKS = re.compile("[ً-ْٰـ]")  # vowel marks and tatweel


def _plain(text: str) -> str:
    """Arabic without vowel marks and with one alef, so a phrase matches however it is spelled."""
    return _MARKS.sub("", text).translate(str.maketrans("أإآ", "ااا"))


# CLAUDE.md: no wording addresses a gender. These are second-person verbs and imperatives that did
# (the owner guides use the passive or a verbal noun, as deploy/RUNBOOK.md does).
ADDRESSING = [
    "انظر",
    "تريده",
    "شئت",
    "تأكد",
    "أضفها",
    "لا تضع",
    "فسجل",
    "فاحسمه",
    "لتتجنب",
    "فاطلب",
    "عُرضت لك",
]


@pytest.mark.parametrize("doc", OWNER_DOCS, ids=lambda p: p.name)
def test_the_owner_documents_address_no_gender(doc: Path) -> None:
    text = _plain(doc.read_text(encoding="utf-8"))
    # whole words only: «والتأكد» (a verbal noun) is fine, «تأكّد» (an imperative) is not
    found = [
        p for p in ADDRESSING if re.search(rf"(?<![ء-ي]){re.escape(_plain(p))}(?![ء-ي])", text)
    ]
    assert not found, found


def test_provider_linking_is_verified_email_only_and_fails_closed() -> None:
    text = _plain((REPO / "deploy" / "AUTH-PROVIDERS.md").read_text(encoding="utf-8"))
    # the confirmed rule, with its source, not an open question left to the dashboard
    assert "supabase.com/docs/guides/auth/auth-identity-linking" in text
    assert "لا تذكر شرط التوثيق" not in text
    assert "الربط اليدوي" in text  # stays off: it is a different mechanism
    # Azure: the verified-email claim is required, not offered
    assert "xms_edov" in text
    assert "ان عرضت" not in text
    # the negative test: an unverified email must not merge into an existing account
    assert "غير موثق" in text
    assert "لا يندمج" in text


def test_the_real_email_test_creates_its_identities_first() -> None:
    """PR 146 final review (SHOULD 1): sign-up is closed by default, so an address with no
    identity gets the neutral notice and no email. The real test creates each identity first."""
    doc = (REPO / "deploy" / "AUTH-EMAIL.md").read_text(encoding="utf-8")
    first = doc.split("## الاختبار الحقيقي", 1)[1].split("\n2. ", 1)[0]
    assert "Auto Confirm User" in first and "YAWMI_SIGNUP_ALLOWLIST" in first
    assert "تحديث المشروع" in first and "9ب" in first
    assert "إن كان للعنوان حساب فقد أُرسل رابط الدخول" in first and "لا يصل بريد" in first
    assert OWNER_MARKER in first


def test_the_localhost_redirects_are_for_a_development_project_only() -> None:
    doc = _plain((REPO / "deploy" / "AUTH-EMAIL.md").read_text(encoding="utf-8"))
    assert "لا تكون في مشروع الانتاج" in doc
    assert "مشروع Supabase منفصل" in doc
    assert "ان شئت" not in doc
    assert "NOT in the production project" in CONFIG.read_text(encoding="utf-8")
