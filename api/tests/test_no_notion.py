"""W3: nothing of Notion or the raqib mirror is left in the app.

* no route under /v1 for the Notion write port or the goal-edits overlay: the app answers 404 and
  the OpenAPI document has no such path;
* no `notion` or `raqib` in `api/yawmi` or `web/src` outside the list below (each with its reason).
  Migrations, the stub and the tests are outside those two trees, and are not scanned.
"""

import json
import re
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.main import create_app
from yawmi.settings import Settings

REPO = Path(__file__).resolve().parents[2]
SCANNED = (REPO / "api" / "yawmi", REPO / "web" / "src")
SUFFIXES = {".py", ".ts", ".tsx", ".css", ".json", ".html", ".md", ".sql"}

# the files that may still name the mirror, and why
ALLOWED = {
    # the one-off operator command that reads the mirror and converts it
    "api/yawmi/convert_mirror.py",
    # the post-conversion self-check: it states that no API role can read schema raqib any more
    "api/yawmi/db/selfcheck.py",
}

GONE = [
    ("GET", "/v1/notion/changes"),
    ("POST", "/v1/notion/changes/00000000-0000-0000-0000-000000000001/applied"),
    ("GET", "/v1/goal-edits"),
    ("POST", "/v1/goal-edits/00000000-0000-0000-0000-000000000001/cancel"),
]


def make_app() -> object:
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr("test-secret-for-unit-tests-only-0123456789"),
    )
    return create_app(settings=settings, devices=InMemoryDeviceStore())


@pytest.mark.parametrize(("method", "path"), GONE)
async def test_the_removed_routes_answer_404(method: str, path: str) -> None:
    transport = ASGITransport(app=make_app())  # type: ignore[arg-type]
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.request(method, path)
    assert response.status_code == 404, (method, path, response.text)


def test_the_openapi_document_has_no_notion_or_edits_path() -> None:
    spec = json.loads((REPO / "openapi" / "openapi.json").read_text(encoding="utf-8"))
    bad = [p for p in spec["paths"] if re.search(r"notion|goal-edits|goal_edits", p)]
    assert bad == []
    assert not re.search(r"notion|raqib", json.dumps(spec), re.IGNORECASE)


def test_no_notion_or_raqib_outside_the_conversion_and_its_self_check() -> None:
    found: dict[str, int] = {}
    for root in SCANNED:
        for path in root.rglob("*"):
            if not path.is_file() or path.suffix not in SUFFIXES:
                continue
            if "node_modules" in path.parts or "__pycache__" in path.parts:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            hits = len(re.findall(r"notion|raqib", text, re.IGNORECASE))
            if hits:
                found[path.relative_to(REPO).as_posix()] = hits
    assert set(found) <= ALLOWED, sorted(set(found) - ALLOWED)
