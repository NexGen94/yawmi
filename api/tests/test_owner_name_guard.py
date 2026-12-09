"""D-123 / D-133 (M3): the owner's first name is not written in the repository.

The name is personal data. Texts that need to point at the owner say «المالك» (Arabic) or "the
owner" (English). This guard scans every file under `deploy/`, `docs/`, `web/src/`, `.github/` and
`api/` and fails on the name in either script. The name itself is built from code points below, so
this file does not hold it either, and nothing is excluded by path: only dependency and cache
folders (not source) and files that are not text are skipped, by an explicit list.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ROOTS = ("deploy", "docs", "web/src", ".github", "api")

# Folders that hold no source of this repository: installed packages and tool caches.
SKIP_DIRS = frozenset(
    {
        ".venv",
        "node_modules",
        "__pycache__",
        ".pytest_cache",
        ".ruff_cache",
        ".mypy_cache",
        ".sqlfluff_cache",
        "dist",
    }
)

# The Arabic name (with or without the space) and the Latin spellings, from code points.
_AR = "".join(chr(c) for c in (0x639, 0x628, 0x62F, 0x627, 0x644, 0x644, 0x647))
_AR_SPACED = "".join(chr(c) for c in (0x639, 0x628, 0x62F, 0x20, 0x627, 0x644, 0x644, 0x647))
_LATIN = "ab" + "dul" + "lah"
NAME = re.compile(
    f"{_AR}|{_AR_SPACED}|{_LATIN}|abd" + "al" + "lah|abdu" + "lla",
    re.IGNORECASE,
)


def _files() -> list[Path]:
    found: list[Path] = []
    for root in ROOTS:
        base = REPO / root
        assert base.is_dir(), f"{root} is missing: the guard would scan nothing"
        for folder, dirs, names in os.walk(base):
            dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)  # pruned, never entered
            found.extend(Path(folder, name) for name in sorted(names))
    return found


def _text(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return None  # an image, a font or another binary file


def test_the_guard_scans_the_whole_tree() -> None:
    files = _files()
    scanned = [p for p in files if _text(p) is not None]
    names = {p.relative_to(REPO).as_posix() for p in scanned}
    # one anchor per root, so a wrong REPO or an over-wide skip cannot pass as an empty scan
    for anchor in (
        "deploy/RUNBOOK.md",
        "docs/legal/privacy.ar.md",
        "web/src/legal/terms.ar.md",
        ".github/workflows/api-tests.yml",
        "api/tests/test_owner_name_guard.py",
    ):
        assert anchor in names, anchor
    assert len(scanned) > 200


def test_the_owner_name_is_not_written_anywhere() -> None:
    hits: list[str] = []
    for path in _files():
        text = _text(path)
        if text is None:
            continue
        for number, line in enumerate(text.splitlines(), start=1):
            if NAME.search(line):
                hits.append(f"{path.relative_to(REPO).as_posix()}:{number}")
    assert hits == [], "the owner's first name is back; write «المالك» / 'the owner': " + ", ".join(
        hits[:20]
    )


def test_the_pattern_matches_what_it_guards() -> None:
    """The guard has to bite: both scripts, the spaced Arabic form and a mixed-case Latin form."""
    assert NAME.search("يكتبها " + _AR + " بيده")
    assert NAME.search(_AR_SPACED)
    assert NAME.search("needs " + _LATIN.capitalize() + "'s approval")
    assert NAME.search("the owner") is None
    assert NAME.search("المالك") is None
