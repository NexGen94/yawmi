"""D-123 / D-133 (M3): the owner's first name is not written in the repository.

The name is personal data. Texts that need to point at the owner say «المالك» (Arabic) or "the
owner" (English). This guard reads every file git tracks (`git ls-files`, from the repository root)
and fails on the name in either script, with or without a space between its two words, and with
Arabic diacritics or tatweel taken out first. The name itself is built from code points below, so
this file does not hold it either. Nothing is excluded by path: only dependency and cache folders
(not source) and files that are not text are skipped, by an explicit list.

It runs on every pull request, whatever the PR touches (`.github/workflows/owner-name-guard.yml`,
no paths filter): a name written in a file no other workflow watches is still caught.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path, PurePosixPath

import pytest
import yaml

REPO = Path(__file__).resolve().parents[2]
WORKFLOW = REPO / ".github" / "workflows" / "owner-name-guard.yml"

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


def _cp(*codes: int) -> str:
    return "".join(chr(c) for c in codes)


# The two Arabic words, and the Latin stem, from code points: never as literals in this file.
_AR_FIRST = _cp(0x639, 0x628, 0x62F)
_AR_SECOND = _cp(0x627, 0x644, 0x644, 0x647)
_ABD = _cp(0x61, 0x62, 0x64)
_AR = _AR_FIRST + _AR_SECOND
_LATIN = _ABD + _cp(0x75, 0x6C, 0x6C, 0x61, 0x68)

# What may join the two parts: whitespace, a hyphen, an underscore, ZWNJ or ZWJ.
_JOIN = r"[\s\-_" + _cp(0x200C, 0x200D) + "]"

NAME = re.compile(
    # Arabic, joined directly or by any of the joiners
    f"{_AR_FIRST}{_JOIN}*{_AR_SECOND}"
    # Latin: the joined spellings with u or a, split after the first part, or with no final h
    f"|{_ABD}[ua]l{_JOIN}*lah|{_ABD}{_JOIN}+[ua]llah|{_ABD}[ua]{_JOIN}*lla",
    re.IGNORECASE,
)
# Arabic diacritics (fathatan to sukun, and the superscript alef) and the tatweel: a name written
# with harakat or stretched with a kashida is the same name. The scan reads line by line, so a
# name split across two lines is not caught (a line break is not a joiner here).
_MARKS = re.compile("[" + _cp(0x64B) + "-" + _cp(0x652) + _cp(0x670, 0x640) + "]")


def _tracked() -> list[Path]:
    listing = subprocess.run(
        ["git", "ls-files", "-z"], cwd=REPO, capture_output=True, check=True
    ).stdout.decode("utf-8")  # -z: paths come back raw, not octal-quoted
    found: list[Path] = []
    for rel in listing.split("\0"):
        if rel and not SKIP_DIRS.intersection(PurePosixPath(rel).parts):
            found.append(REPO / rel)
    return found


def _text(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return None  # an image, a font or another binary file


def _hits(paths: list[Path], base: Path) -> list[str]:
    hits: list[str] = []
    for path in paths:
        text = _text(path)
        if text is None:
            continue
        for number, line in enumerate(text.splitlines(), start=1):
            if NAME.search(_MARKS.sub("", line)):
                hits.append(f"{path.relative_to(base).as_posix()}:{number}")
    return hits


def test_the_guard_scans_the_whole_tree() -> None:
    scanned = [p for p in _tracked() if _text(p) is not None]
    names = {p.relative_to(REPO).as_posix() for p in scanned}
    # one anchor per area, so a wrong REPO or an over-wide skip cannot pass as an empty scan
    for anchor in (
        "README.md",
        "CLAUDE.md",
        ".github/workflows/api-tests.yml",
        ".github/workflows/owner-name-guard.yml",
        "YawmiKit/Package.swift",
        "api/tests/test_owner_name_guard.py",
        "contracts/domain-vectors/README.md",
        "deploy/RUNBOOK.md",
        "docs/legal/privacy.ar.md",
        "openapi/openapi.json",
        "web/src/legal/terms.ar.md",
        "web/tests/aria-controls.test.tsx",
    ):
        assert anchor in names, anchor
    assert len(scanned) > 1000


def test_the_owner_name_is_not_written_anywhere() -> None:
    hits = _hits(_tracked(), REPO)
    assert hits == [], "the owner's first name is back; write «المالك» / 'the owner': " + ", ".join(
        hits[:20]
    )


def test_the_guard_is_red_on_a_file_that_holds_the_name(tmp_path: Path) -> None:
    """The scan itself has to bite, not only the pattern: a fixture with the name is reported."""
    fixtures = {
        "joined.md": "يكتبها " + _AR + " بيده",
        "spaced.md": _AR_FIRST + "  " + _AR_SECOND,
        "marked.md": _AR_FIRST[:2] + "َ" + _AR_FIRST[2:] + "ـ" + _AR_SECOND,
        "latin.py": "# needs " + _LATIN.capitalize() + "'s approval",
        "clean.md": "يكتبها المالك بيده",
    }
    paths = []
    for name, text in fixtures.items():
        (tmp_path / name).write_text(text + "\n", encoding="utf-8")
        paths.append(tmp_path / name)
    assert _hits(paths, tmp_path) == ["joined.md:1", "spaced.md:1", "marked.md:1", "latin.py:1"]


@pytest.mark.parametrize(
    "text",
    [
        pytest.param(_AR_FIRST + "-" + _AR_SECOND, id="arabic hyphen"),
        pytest.param(_AR_FIRST + "_" + _AR_SECOND, id="arabic underscore"),
        pytest.param(_AR_FIRST + _cp(0x200C) + _AR_SECOND, id="arabic zwnj"),
        pytest.param(_AR_FIRST + _cp(0x200D) + _AR_SECOND, id="arabic zwj"),
        pytest.param(_ABD + "ulla", id="latin no h, u"),
        pytest.param(_ABD + "alla", id="latin no h, a"),
        pytest.param(_ABD + "-" + "allah", id="latin hyphen"),
        pytest.param(_ABD + "ul_" + "lah", id="latin underscore"),
        pytest.param(_ABD + "ul" + _cp(0x200C) + "lah", id="latin zwnj"),
    ],
)
def test_the_guard_is_red_on_each_joiner_and_spelling(tmp_path: Path, text: str) -> None:
    """W18 fix round 4: the two parts joined by -, _, ZWNJ or ZWJ, and the no-h forms, are caught."""
    path = tmp_path / "fixture.md"
    path.write_text("x " + text + " y\n", encoding="utf-8")
    assert _hits([path], tmp_path) == ["fixture.md:1"]


def test_the_pattern_matches_what_it_guards() -> None:
    """Both scripts, the spaced Arabic form and the Latin spellings, in any case."""
    assert NAME.search("يكتبها " + _AR + " بيده")
    assert NAME.search(_AR_FIRST + " " + _AR_SECOND)
    assert NAME.search("needs " + _LATIN.capitalize() + "'s approval")
    assert NAME.search(_ABD.upper() + "AL" + "LAH")
    assert NAME.search(_ABD + "ul " + "lah")
    assert NAME.search(_ABD + " " + "allah")
    assert NAME.search(_ABD + "ulla")
    assert NAME.search("the owner") is None
    assert NAME.search("المالك") is None


# --- the trigger: every pull request, with the uv line the other workflows use -------------------


def _workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))


def test_the_guard_runs_on_every_pull_request() -> None:
    doc = _workflow()
    triggers = doc.get("on") or doc[True]  # PyYAML reads the bare key `on` as the boolean True
    assert "pull_request" in triggers
    on_pr = triggers["pull_request"] or {}  # a bare `pull_request:` is None
    for narrowing in ("paths", "paths-ignore", "branches", "branches-ignore", "types"):
        assert narrowing not in on_pr, narrowing


def _run_lines() -> list[str]:
    return [
        line.strip()
        for job in _workflow()["jobs"].values()
        for step in job.get("steps", [])
        for line in step.get("run", "").splitlines()
        if line.strip()
    ]


def test_the_guard_workflow_runs_this_file_with_the_locked_offline_uv_line() -> None:
    lines = _run_lines()
    runs = [line for line in lines if re.search(r"\buv run\b", line)]
    assert runs, lines
    for line in runs:
        assert "uv run --locked --no-sync --no-build" in line, line
    guard = [line for line in runs if "test_owner_name_guard.py" in line]
    assert guard, runs
    # the job installs the dev tools only, so the conftest (application harnesses) is not loaded
    assert all("--noconftest" in line for line in guard), guard
    # the one install builds nothing (SonarCloud flags a sync that may build) and stays locked
    syncs = [line for line in lines if re.search(r"\buv sync\b", line)]
    assert len(syncs) == 1, syncs
    assert "--locked" in syncs[0] and "--no-build" in syncs[0], syncs[0]
