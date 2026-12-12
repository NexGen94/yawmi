"""D-138: CI publishes ghcr.io/nexgen94/yawmi-backup on an owner-approved `backup-v*` tag.

The owner has no Docker on the development machine, so the image the server pulls (RUNBOOK step
12, the rehearsal's S6e) is built and pushed by `.github/workflows/backup-image.yml`, with the
same guards as `api-image.yml`: only a tag that is on main, only the version the compose file
runs, no stored token.
"""

from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
WORKFLOW = (REPO / ".github" / "workflows" / "backup-image.yml").read_text(encoding="utf-8")
COMPOSE = (REPO / "deploy" / "compose" / "yawmi-backup.yml").read_text(encoding="utf-8")
RUNBOOK = (REPO / "deploy" / "RUNBOOK.md").read_text(encoding="utf-8")


def test_triggers_only_on_backup_tags_and_pushes_the_backup_image() -> None:
    assert re.search(r'tags:\s*\n\s*- "backup-v\*"', WORKFLOW)
    assert "branches" not in WORKFLOW and "pull_request" not in WORKFLOW
    assert "IMAGE: ghcr.io/nexgen94/yawmi-backup" in WORKFLOW
    assert "packages: write" in WORKFLOW
    assert ":latest" not in WORKFLOW
    assert "deploy/backup" in WORKFLOW  # the build context of RUNBOOK step 12


def test_only_a_tag_on_main_publishes_and_the_check_comes_first() -> None:
    assert "fetch-depth: 0" in WORKFLOW
    assert "merge-base --is-ancestor" in WORKFLOW and "origin/main" in WORKFLOW
    assert WORKFLOW.index("merge-base --is-ancestor") < WORKFLOW.index("docker build")
    assert WORKFLOW.index("merge-base --is-ancestor") < WORKFLOW.index("docker push")


def test_the_tag_must_name_the_version_the_compose_file_runs() -> None:
    assert "deploy/compose/yawmi-backup.yml" in WORKFLOW
    assert WORKFLOW.index("yawmi-backup.yml does not run") < WORKFLOW.index("docker build")
    pinned = re.search(
        r"image: ghcr\.io/nexgen94/yawmi-backup:(\d+\.\d+\.\d+)$", COMPOSE, re.MULTILINE
    )
    assert pinned, "the compose file pins a plain X.Y.Z backup image"
    # the version check's own grep must match that line, or every tag would be refused
    assert r'"^[[:space:]]+image: ${IMAGE}:${version}\$"' in WORKFLOW


def test_smoke_test_runs_as_uid_70_before_the_push() -> None:
    assert '-u)" = "70"' in WORKFLOW
    assert WORKFLOW.index("Smoke test") < WORKFLOW.index("docker push")


def test_no_stored_token_and_the_login_is_closed() -> None:
    assert "secrets.GITHUB_TOKEN" in WORKFLOW
    assert re.findall(r"secrets\.(\w+)", WORKFLOW) == ["GITHUB_TOKEN"]
    assert "--password-stdin" in WORKFLOW
    assert "docker logout ghcr.io" in WORKFLOW
    assert "persist-credentials: false" in WORKFLOW


def test_actions_are_pinned_to_full_commit_shas() -> None:
    uses = re.findall(r"uses:\s*(\S+)", WORKFLOW)
    assert uses
    for ref in uses:
        assert re.fullmatch(r"[\w./-]+@[0-9a-f]{40}", ref), ref


def test_runbook_step_12_points_to_the_workflow_and_keeps_the_owner_gate() -> None:
    body = RUNBOOK.split("## الخطوة 12 ", 1)[1].split("\n## ", 1)[0]
    assert "backup-image.yml" in body and "D-138" in body
    assert "git push origin backup-v0.1.0" in body
    assert "ينتظر المالك" in body  # the tag is the owner's approval
    assert (
        "docker build -t ghcr.io/nexgen94/yawmi-backup" not in body
    )  # no build on the owner's machine
