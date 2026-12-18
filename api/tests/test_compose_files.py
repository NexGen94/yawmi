"""Deployment files: the compose checker, the loader generator, and the committed deploy files.

`deploy/tools/*.py` are standalone scripts (run with `python -I`), so they are loaded here by
path rather than imported as a package. The loader scripts and the entrypoint are also run for
real under `sh` with stub `psql`/`pg_isready` (skipped when there is no `sh`), because the image
and the server steps cannot be exercised locally: no Docker and no Postgres.
"""

import base64
import gzip
import hashlib
import importlib.util
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any
from urllib.parse import unquote, urlsplit
from uuid import uuid4

import pytest

REPO = Path(__file__).resolve().parents[2]
COMPOSE_DIR = REPO / "deploy" / "compose"
RUNBOOK_TEXT = (REPO / "deploy" / "RUNBOOK.md").read_text(encoding="utf-8")


def _load_tool(name: str) -> ModuleType:
    path = REPO / "deploy" / "tools" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


check_compose = _load_tool("check_compose")
build_loaders = _load_tool("build_loaders")

GOOD = "name: x\nservices:\n  a:\n    image: busybox:1.37\n"


def _write(tmp_path: Path, text: str, name: str = "x.yml") -> Path:
    path = tmp_path / name
    path.write_bytes(text.encode("utf-8"))
    return path


def test_committed_compose_files_pass_the_checker() -> None:
    assert check_compose.main([str(COMPOSE_DIR)]) == 0


def test_checker_accepts_a_clean_file(tmp_path: Path) -> None:
    _write(tmp_path, GOOD)
    assert check_compose.main([str(tmp_path)]) == 0


def test_checker_rejects_the_latest_tag(tmp_path: Path) -> None:
    _write(tmp_path, GOOD.replace("busybox:1.37", "x:latest"))
    assert check_compose.main([str(tmp_path)]) == 1


@pytest.mark.parametrize("image", ["busybox", "ghcr.io/o/r", "localhost:5000/r", "x:LATEST"])
def test_checker_rejects_an_image_without_a_usable_tag(tmp_path: Path, image: str) -> None:
    _write(tmp_path, GOOD.replace("busybox:1.37", image))
    assert check_compose.main([str(tmp_path)]) == 1


@pytest.mark.parametrize(
    "image",
    ["busybox:1.37", "postgres:16-alpine", "localhost:5000/r:2", "x@sha256:" + "0" * 64],
)
def test_checker_accepts_pinned_images(tmp_path: Path, image: str) -> None:
    _write(tmp_path, GOOD.replace("busybox:1.37", image))
    assert check_compose.main([str(tmp_path)]) == 0


def test_checker_rejects_an_interpolated_tag(tmp_path: Path) -> None:
    _write(tmp_path, GOOD.replace("busybox:1.37", "x:${TAG}"))
    assert check_compose.main([str(tmp_path)]) == 1


def test_checker_ignores_a_commented_image_line(tmp_path: Path) -> None:
    _write(tmp_path, GOOD + "    # image: x:latest\n")
    assert check_compose.main([str(tmp_path)]) == 0


def test_checker_rejects_oversize_files(tmp_path: Path) -> None:
    limit = check_compose.MAX_CHARS
    assert limit == 8192
    _write(tmp_path, GOOD + "#" * (limit - len(GOOD)) + "\n", "exact.yml")
    assert check_compose.main([str(tmp_path / "exact.yml")]) == 1  # one char over
    _write(tmp_path, GOOD + "#" * (limit - len(GOOD) - 1) + "\n", "fits.yml")
    assert check_compose.main([str(tmp_path / "fits.yml")]) == 0


def test_checker_rejects_carriage_returns(tmp_path: Path) -> None:
    _write(tmp_path, GOOD.replace("\n", "\r\n"))
    assert check_compose.main([str(tmp_path)]) == 1


# Built from parts so that no address literal sits in this file.
FAKE_IP = ".".join(("203", "0", "113", "7"))  # noqa: FLY002


@pytest.mark.parametrize(
    "leak", [f"host: {FAKE_IP}", f"url: http://{FAKE_IP}:8000", "k: sk-abc123"]
)
def test_checker_rejects_ips_and_api_key_prefixes(tmp_path: Path, leak: str) -> None:
    _write(tmp_path, GOOD + f"# {leak}\n")
    assert check_compose.main([str(tmp_path)]) == 1


@pytest.mark.parametrize(
    "fine",
    [
        "tag 1.2.3",
        "task-12 risk-free disk-usage",
        "version 0.1.0",
        "--host " + ".".join(("0",) * 4),
    ],
)
def test_checker_does_not_flag_look_alikes(tmp_path: Path, fine: str) -> None:
    _write(tmp_path, GOOD + f"# {fine}\n")
    assert check_compose.main([str(tmp_path)]) == 0


def test_checker_fails_when_there_is_nothing_to_check(tmp_path: Path) -> None:
    assert check_compose.main([str(tmp_path)]) == 1
    assert check_compose.main([str(tmp_path / "missing.yml")]) == 1
    assert check_compose.main([]) == 1


def test_checker_reports_every_problem_not_just_the_first(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _write(tmp_path, GOOD.replace("busybox:1.37", "x:latest") + f"# {FAKE_IP}\n", "bad.yml")
    assert check_compose.main([str(tmp_path)]) == 1
    out = capsys.readouterr().out
    assert "bad.yml" in out
    assert "latest" in out
    assert FAKE_IP not in out  # the offending text itself is never echoed back


# --- the committed compose files ---------------------------------------------------------------

API_COMPOSE = COMPOSE_DIR / "yawmi-api.api.yml"
LOADER_1 = COMPOSE_DIR / "yawmi-db-1-schema.yml"
LOADER_2 = COMPOSE_DIR / "yawmi-db-2-role.yml"
LOADER_3 = COMPOSE_DIR / "yawmi-db-3-web.yml"
LOADER_4 = COMPOSE_DIR / "yawmi-db-4-goals.yml"
LOADER_5 = COMPOSE_DIR / "yawmi-db-5-tenancy.yml"
LOADER_5_VERIFY = COMPOSE_DIR / "yawmi-db-5-verify.yml"  # loader 5's checks, payload-free
LOADER_5_BACKUP = COMPOSE_DIR / "yawmi-db-5-backup.yml"  # loader 5's pre-flight dump, payload-free
LOADER_6 = COMPOSE_DIR / "yawmi-db-6-mirror.yml"  # 0006: the mirror is the owner's alone
KEYGEN = COMPOSE_DIR / "yawmi-vapid-keygen.yml"
MIGRATE = COMPOSE_DIR / "yawmi-migrate.yml"  # W16: `yawmi-admin migrate`, one-off, API image
ALL_LOADERS = [LOADER_1, LOADER_2, LOADER_3, LOADER_4, LOADER_5, LOADER_6]
# W16's one-off containers that are not loaders (not named yawmi-api.*, so not product variants)
MOVE_1 = COMPOSE_DIR / "yawmi-db-move-1-dump.yml"  # the move to its own database: dump
MOVE_2 = COMPOSE_DIR / "yawmi-db-move-2-restore.yml"  # the move: data-only restore and counts
CONVERT = COMPOSE_DIR / "yawmi-convert-mirror.yml"  # W20 P11 (a)
LINK = COMPOSE_DIR / "yawmi-link-user.yml"  # W20 P11 (b)
COUNTS = COMPOSE_DIR / "yawmi-counts.yml"  # W20 P11 (c)
DUMP = COMPOSE_DIR / "yawmi-dump.yml"  # W20 P11 (d)
DROP = COMPOSE_DIR / "yawmi-drop-db.yml"  # W20 P11 (e)
RESTORE = COMPOSE_DIR / "yawmi-restore-dump.yml"  # W20 P11 (f)
NEW_ONE_OFF = [MIGRATE, MOVE_1, MOVE_2, CONVERT, LINK, COUNTS, DUMP, DROP, RESTORE]
BACKUP = COMPOSE_DIR / "yawmi-backup.yml"  # the daily encrypted backup: long-running, own project
BACKUP_PRE = COMPOSE_DIR / "yawmi-backup.pre-0021.yml"  # the same, as the admin, before 0021 (C-13)
ALL_COMPOSE = [
    API_COMPOSE,
    *ALL_LOADERS,
    LOADER_5_BACKUP,
    LOADER_5_VERIFY,
    KEYGEN,
    *NEW_ONE_OFF,
    BACKUP,
    BACKUP_PRE,
]


# D-7: left empty, these two would give an empty Host() rule and the default certificate.
API_HOST = "${YAWMI_API_HOST:?YAWMI_API_HOST is required}"
CERT_RESOLVER = "${TRAEFIK_CERT_RESOLVER:?TRAEFIK_CERT_RESOLVER is required}"


def _yaml(path: Path) -> dict:
    yaml = pytest.importorskip("yaml")
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def _labels(service: dict) -> dict[str, str]:
    return dict(item.split("=", 1) for item in service["labels"])


@pytest.mark.parametrize("path", ALL_COMPOSE, ids=lambda p: p.name)
def test_compose_files_are_lf_utf8_and_within_the_manager_limit(path: Path) -> None:
    raw = path.read_bytes()
    assert b"\r" not in raw
    assert len(raw.decode("utf-8")) <= 8192


@pytest.mark.parametrize("path", ALL_COMPOSE, ids=lambda p: p.name)
def test_compose_files_publish_no_port_and_carry_no_secret_values(path: Path) -> None:
    data = _yaml(path)
    for service in data["services"].values():
        assert "ports" not in service
        assert "env_file" not in service
    text = path.read_text(encoding="utf-8")
    for forbidden in ("YAWMI_DATABASE_URL", "BEGIN PRIVATE", "postgresql://"):
        assert forbidden not in text
    # a password may only be assigned from a command substitution, never from a literal
    assert not re.search(r'PASSWORD=(?!"\$\$\()', text)


def test_api_compose_project_service_and_pinned_image() -> None:
    data = _yaml(API_COMPOSE)
    assert data["name"] == "yawmi-api"
    service = data["services"]["yawmi-api"]
    assert re.fullmatch(r"ghcr\.io/nexgen94/yawmi-api:\d+\.\d+\.\d+", service["image"])
    assert service["restart"] == "unless-stopped"


def test_api_compose_networks_come_from_variables_and_are_external() -> None:
    data = _yaml(API_COMPOSE)
    assert set(data["services"]["yawmi-api"]["networks"]) == {"n8n", "raqib"}
    n8n, raqib = data["networks"]["n8n"], data["networks"]["raqib"]
    assert n8n["external"] is True and raqib["external"] is True
    assert n8n["name"].startswith("${N8N_NETWORK")
    assert raqib["name"] == "${RAQIB_NETWORK:-raqib_internal}"


def test_api_compose_mounts_the_secrets_volume_read_only() -> None:
    data = _yaml(API_COMPOSE)
    assert data["services"]["yawmi-api"]["volumes"] == ["yawmi_secrets:/run/yawmi:ro"]
    assert data["volumes"]["yawmi_secrets"] == {"name": "yawmi_secrets", "external": True}


def test_api_compose_never_passes_the_database_password_or_url() -> None:
    env = _yaml(API_COMPOSE)["services"]["yawmi-api"]["environment"]
    assert "YAWMI_DATABASE_URL" not in env
    assert not any("PASSWORD" in key and "FILE" not in key for key in env)
    for name in ("YAWMI_JWT_SECRET", "YAWMI_DB_HOST"):
        assert re.fullmatch(r"\$\{" + name + r":\?[^}]+\}", env[name])  # required, typed by hand
    # SEC-9: the AI key is optional (empty: AI off, 503), so the container still starts without it
    assert env["YAWMI_ANTHROPIC_API_KEY"] == "${YAWMI_ANTHROPIC_API_KEY:-}"
    assert "YAWMI_LOG_BODIES" not in env  # C-39: no code reads it, so no file passes it
    assert env["YAWMI_SEND_RAW_HEALTH"] == "false"


def test_api_compose_passes_push_settings_off_by_default_and_never_a_key() -> None:
    env = _yaml(API_COMPOSE)["services"]["yawmi-api"]["environment"]
    assert env["YAWMI_PUSH_ENABLED"] == "${YAWMI_PUSH_ENABLED:-false}"
    assert env["YAWMI_VAPID_SUBJECT"] == "${YAWMI_VAPID_SUBJECT:-}"
    assert env["YAWMI_VAPID_PRIVATE_KEY_FILE"] == "/run/yawmi/vapid_private.pem"
    assert env["YAWMI_PUSH_HOSTS"] == "${YAWMI_PUSH_HOSTS:-}"  # empty: the default list


def test_vapid_keygen_is_one_shot_offline_hardened_and_writes_only_the_secrets_volume() -> None:
    data = _yaml(KEYGEN)
    assert data["name"] == "yawmi-vapid-keygen"
    service = data["services"]["yawmi-vapid-keygen"]
    api_image = _yaml(API_COMPOSE)["services"]["yawmi-api"]["image"]
    assert service["image"].rsplit(":", 1)[0] == api_image.rsplit(":", 1)[0]
    assert service["restart"] == "no"
    assert service["network_mode"] == "none" and "networks" not in service
    assert service["read_only"] is True
    assert service["cap_drop"] == ["ALL"] and service["cap_add"] == ["CHOWN"]
    assert "no-new-privileges:true" in service["security_opt"]
    assert service["volumes"] == ["yawmi_secrets:/run/yawmi"]
    assert data["volumes"]["yawmi_secrets"] == {"name": "yawmi_secrets", "external": True}
    # no path on the command line: the key file comes from the same variable the API reads
    assert service["entrypoint"] == ["python", "-I", "-m", "yawmi.push.keygen", "--group", "10001"]
    api_env = _yaml(API_COMPOSE)["services"]["yawmi-api"]["environment"]
    assert service["environment"] == {
        "YAWMI_VAPID_PRIVATE_KEY_FILE": api_env["YAWMI_VAPID_PRIVATE_KEY_FILE"]
    }


@pytest.mark.parametrize("path", NEW_ONE_OFF, ids=lambda p: p.name)
def test_new_one_off_containers_have_limits_and_hardening(path: Path) -> None:
    """W16: every container it adds runs once, on the shared network only, read-only, with no
    capability, no privilege gain, and a memory and CPU limit (the server is shared)."""
    data = _yaml(path)
    for service in data["services"].values():
        assert service["restart"] == "no"
        assert service["networks"] == ["raqib"]
        assert service["read_only"] is True
        assert service["cap_drop"] == ["ALL"] and "cap_add" not in service
        assert "no-new-privileges:true" in service["security_opt"]
        assert re.fullmatch(r"\d+m", service["mem_limit"]) and int(service["mem_limit"][:-1]) <= 512
        assert 0 < float(service["cpus"]) <= 1
        assert "ports" not in service and "env_file" not in service


def test_backup_compose_is_limited_hardened_and_reads_no_password_from_the_environment() -> None:
    """W16 E: a long-running service (it sleeps until its hour), on the shared network only, with
    limits and the same hardening as the one-off containers; the age recipient is a public key and
    is required; nothing is published. C-13 (D-151): it logs in as the read-only role
    `yawmi_backup` (0021) with that role's own password file, never as the admin, and the admin's
    volume `raqib_secrets` is not mounted at all."""
    data = _yaml(BACKUP)
    service = data["services"]["yawmi-backup"]
    # Postgres on the shared internal network, and its own way out for rclone and the alert
    assert service["restart"] == "unless-stopped" and service["networks"] == ["raqib", "egress"]
    assert service["read_only"] is True and service["cap_drop"] == ["ALL"]
    assert "no-new-privileges:true" in service["security_opt"]
    assert re.fullmatch(r"\d+m", service["mem_limit"]) and float(service["cpus"]) <= 1
    assert "/tmp:size=128m" in service["tmpfs"]  # the plaintext dump lives only here
    assert re.fullmatch(r"ghcr\.io/nexgen94/yawmi-backup:\d+\.\d+\.\d+", service["image"])
    env = service["environment"]
    assert env["PGUSER"] == "yawmi_backup" and "PGPASSWORD" not in env
    assert env["YAWMI_ADMIN_PW_FILE"] == "/run/yawmi-backup/backup_pw"
    assert re.fullmatch(
        r"\$\{YAWMI_BACKUP_AGE_RECIPIENT:\?[^}]+\}", env["YAWMI_BACKUP_AGE_RECIPIENT"]
    )
    assert env["YAWMI_DB_NAME"] == "${YAWMI_DB_NAME:-yawmi}"
    assert env["YAWMI_BACKUP_KEEP"] == "${YAWMI_BACKUP_KEEP:-14}"
    assert env["YAWMI_BACKUP_REMOTE_KEEP_DAYS"] == "${YAWMI_BACKUP_REMOTE_KEEP_DAYS:-56}"
    assert env["YAWMI_BACKUP_AT"] == "${YAWMI_BACKUP_AT:-03:30}"
    assert not [v for v in service["volumes"] if v.startswith("raqib_secrets:")]
    assert "raqib_secrets" not in data["volumes"]
    assert "yawmi_backup_cfg:/run/yawmi-backup:ro" in service["volumes"]
    assert not [v for v in service["volumes"] if "yawmi_secrets" in v]  # not the product's secrets
    # its own volume: `yawmi_backups` is owned by root (the loaders write it as root with no
    # capability, and hold plaintext dumps); this job runs as uid 70 and must not share it
    assert "yawmi_backup_daily:/backups" in service["volumes"]
    assert not [v for v in service["volumes"] if v.startswith("yawmi_backups:")]
    for volume in ("yawmi_backup_daily", "yawmi_backup_cfg"):
        assert data["volumes"][volume]["external"] is True
    assert "yawmi_backups" not in data["volumes"]


def test_the_pre_0021_backup_file_is_the_same_job_logged_in_as_the_admin() -> None:
    """RUNBOOK 12-16 run before 0021 makes `yawmi_backup`, so they use the admin's file; appendix و
    swaps it for `yawmi-backup.yml` and rolls back to it. Only the login differs."""
    pre = _yaml(BACKUP_PRE)["services"]["yawmi-backup"]
    new = _yaml(BACKUP)["services"]["yawmi-backup"]
    assert pre["environment"]["PGUSER"] == "raqib_admin"
    assert "YAWMI_ADMIN_PW_FILE" not in pre["environment"]  # the script's default: /run/raqib
    assert "raqib_secrets:/run/raqib:ro" in pre["volumes"]
    strip = ("PGUSER", "YAWMI_ADMIN_PW_FILE")
    assert {k: v for k, v in pre["environment"].items() if k not in strip} == {
        k: v for k, v in new["environment"].items() if k not in strip
    }
    assert [v for v in pre["volumes"] if not v.startswith("raqib_secrets:")] == new["volumes"]
    assert {k: v for k, v in pre.items() if k not in ("environment", "volumes")} == {
        k: v for k, v in new.items() if k not in ("environment", "volumes")
    }


def test_backup_and_migrate_run_as_the_owner_of_the_operator_password_file_never_as_root() -> None:
    """`raqib_secrets/admin_pw` is made `chown 70:70` + `chmod 0400` (gate0 build_pg_compose.py).
    Root with `cap_drop: ALL` has no CAP_DAC_OVERRIDE and cannot read it; uid 70 can, and needs no
    capability. So both services that read it with every capability dropped run as 70:70, and no
    compose line puts them back to root."""
    for path, name in (
        (BACKUP, "yawmi-backup"),  # its own password file in yawmi_backup_cfg is 70:70 too
        (MIGRATE, "yawmi-migrate"),
        (MOVE_1, "yawmi-move"),  # D-132
        (MOVE_2, "yawmi-move"),
    ):
        service = _yaml(path)["services"][name]
        assert service["user"] == "70:70", path.name
        assert service["cap_drop"] == ["ALL"] and "cap_add" not in service, path.name
        assert not re.search(r'^\s*user:\s*"?(0|root)\b', path.read_text("utf-8"), re.MULTILINE)


def test_every_service_that_reads_the_operator_password_with_no_capability_runs_as_70_70() -> None:
    """The audit behind D-132, kept as a rule: any W16-or-later file that mounts `raqib_secrets` and
    drops every capability must run as the file's owner, or it stops at `cat admin_pw`. Loaders 1-6
    keep root's default capabilities (no `cap_drop`), so they read it as before."""
    readers = []
    for path in ALL_COMPOSE:
        for name, service in _yaml(path)["services"].items():
            mounts = service.get("volumes", [])
            if not [v for v in mounts if v.startswith("raqib_secrets:")]:
                continue
            if service.get("cap_drop") == ["ALL"]:
                readers.append(path.name)
                assert service.get("user") == "70:70", (path.name, name)
    assert sorted(readers) == sorted(
        p.name for p in (BACKUP_PRE, MIGRATE, MOVE_1, MOVE_2, COUNTS, DUMP, DROP, RESTORE)
    )


def test_the_move_files_keep_their_dump_in_the_daily_volume_owned_by_70_70() -> None:
    """D-132: `yawmi_backups` is root's; the move files run as 70:70 and so write (move 1) and read
    (move 2, read-only) their dump in `yawmi_backup_daily`, the volume RUNBOOK 12 hands to 70:70."""
    for path, mount in (
        (MOVE_1, "yawmi_backup_daily:/backups"),
        (MOVE_2, "yawmi_backup_daily:/backups:ro"),
    ):
        data = _yaml(path)
        volumes = data["services"]["yawmi-move"]["volumes"]
        assert mount in volumes, path.name
        assert "raqib_secrets:/run/raqib:ro" in volumes, path.name
        assert not [v for v in volumes if v.startswith("yawmi_backups:")], path.name
        assert data["volumes"]["yawmi_backup_daily"] == {
            "name": "yawmi_backup_daily",
            "external": True,
        }
        assert "yawmi_backups" not in data["volumes"], path.name


def test_the_backup_job_has_its_own_way_out_that_is_not_the_n8n_network() -> None:
    """`raqib_internal` is `internal: true`, so `rclone copy` and the alert `curl` cannot leave the
    host on it. The job gets a second network: a literal name (no variable can point it at n8n's or
    back at the internal one), external, made by hand as a plain bridge in RUNBOOK 12.3 (an external
    network's `internal` flag lives on the host, so the RUNBOOK test pins `docker network create`)."""
    data = _yaml(BACKUP)
    networks = data["networks"]
    assert set(networks) == {"raqib", "egress"}
    assert networks["raqib"] == {"name": "${RAQIB_NETWORK:-raqib_internal}", "external": True}
    assert networks["egress"] == {"name": "yawmi_backup_egress", "external": True}
    others = [n for key, n in networks.items() if key != "raqib"]
    assert others and all("internal" not in n for n in others)
    for key, network in networks.items():
        assert "n8n" not in key.lower() and "n8n" not in network["name"].lower()
        assert "N8N" not in network["name"]
    assert "N8N_NETWORK" not in BACKUP.read_text(encoding="utf-8")


# W19: the rehearsal files too, hand-written and generated (`copy-*.yml`), as the server runs them
REHEARSAL_DIR = REPO / "deploy" / "rehearsal"
READ_ONLY_RULE_FILES = sorted(COMPOSE_DIR.glob("*.yml")) + sorted(REHEARSAL_DIR.glob("*.yml"))


def test_the_read_only_rule_covers_the_rehearsal_files_and_their_copies() -> None:
    names = {p.name for p in READ_ONLY_RULE_FILES}
    assert {"yawmi-migrate.yml", "copy-yawmi-migrate.yml", "yawmi-rehearsal-counts.yml"} <= names
    assert len([n for n in names if n.startswith("copy-")]) >= 13


@pytest.mark.parametrize("path", READ_ONLY_RULE_FILES, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_no_read_only_service_takes_an_inline_config(path: Path) -> None:
    """Compose copies a `configs:` entry made from `content:` or `environment:` into the container
    after creating it; with `read_only: true` that copy fails and the container never starts
    (docker/compose#12031). A read-only service passes its script inline (`sh -c` + `command`)."""
    data = _yaml(path)
    inline = {
        name
        for name, config in (data.get("configs") or {}).items()
        if "content" in config or "environment" in config
    }
    for name, service in data["services"].items():
        if service.get("read_only") is not True:
            continue
        used = {c if isinstance(c, str) else c["source"] for c in service.get("configs", [])}
        assert not used & inline, (path.name, name, sorted(used & inline))


def _runbook_container_names() -> set[str]:
    """Every name a RUNBOOK `docker exec` or `docker logs` acts on (a variable such as
    `"$YAWMI_DB_HOST"` is the owner's own container, not one of these files')."""
    with_value = {"--tail", "-e", "--env", "-u", "--user", "-w", "--workdir", "--since"}
    names = set()
    for match in re.finditer(r"docker (?:exec|logs)((?:[ \t]+\S+)+)", RUNBOOK_TEXT):
        tokens = match.group(1).split()
        i = 0
        while i < len(tokens) and tokens[i].startswith("-"):
            i += 2 if tokens[i] in with_value else 1
        if i == len(tokens):
            continue
        name = tokens[i].strip("`'.,;:)،؛")  # Arabic comma and semicolon too
        if name.startswith(('"$', "$")):
            continue
        names.add(name)
    return names


def test_every_container_the_runbook_execs_or_reads_is_named_in_a_compose_file() -> None:
    """`docker exec yawmi-backup` and `docker logs yawmi-backup` only work when the compose file
    pins that name; the project's generated name (`yawmi-backup-yawmi-backup-1`) would not match."""
    declared = {
        service["container_name"]
        for path in COMPOSE_DIR.glob("*.yml")
        for service in _yaml(path)["services"].values()
        if "container_name" in service
    }
    used = _runbook_container_names()
    assert "yawmi-backup" in used and "yawmi-api" in used
    assert used <= declared, sorted(used - declared)
    assert _yaml(BACKUP)["services"]["yawmi-backup"]["container_name"] == "yawmi-backup"


def test_backup_tmpfs_and_caches_fit_inside_its_memory_limit() -> None:
    """The plaintext dump (and in RUNBOOK 17a the decrypted copy) lives in the /tmp tmpfs, whose
    pages count against the container's memory: each tmpfs has an explicit size, and together
    they leave room in `mem_limit` for pg_dump, age and rclone. rclone's cache goes to /tmp too
    (its config volume is read-only)."""
    service = _yaml(BACKUP)["services"]["yawmi-backup"]
    sizes = {}
    for entry in service["tmpfs"]:
        path, _, options = entry.partition(":")
        size = re.fullmatch(r"size=(\d+)m", options)
        assert size, entry
        sizes[path] = int(size[1])
    assert sizes == {"/tmp": 128, "/var/lib/postgresql/data": 8}
    limit = int(re.fullmatch(r"(\d+)m", service["mem_limit"])[1])
    assert limit == 256 and sum(sizes.values()) <= limit // 2 + 8
    assert service["environment"]["RCLONE_CACHE_DIR"] == "/tmp/rclone"


def test_migrate_compose_is_the_api_image_as_the_operator_with_the_backup_read_only() -> None:
    service = _yaml(MIGRATE)["services"]["yawmi-migrate"]
    api_image = _yaml(API_COMPOSE)["services"]["yawmi-api"]["image"]
    assert service["image"] == api_image  # the same literal tag: the bump waits for the owner
    assert re.fullmatch(r"ghcr\.io/nexgen94/yawmi-api:\d+\.\d+\.\d+", service["image"])
    assert service["pull_policy"] == "never"
    env = service["environment"]
    assert env["YAWMI_DB_USER"] == "raqib_admin"
    assert env["YAWMI_DB_PASSWORD_FILE"] == "/run/raqib/admin_pw"
    assert re.fullmatch(r"\$\{YAWMI_DB_NAME:\?[^}]+\}", env["YAWMI_DB_NAME"])  # explicit target
    assert "raqib_secrets:/run/raqib:ro" in service["volumes"]
    # the file step 13 takes by hand lands in the backup job's own volume, which this reads
    assert "yawmi_backup_daily:/backups:ro" in service["volumes"]
    assert not [v for v in service["volumes"] if v.startswith("yawmi_backups:")]
    text = MIGRATE.read_text(encoding="utf-8")
    assert "yawmi-admin" in text and "migrate" in text
    assert "--backup-sha256" in text and "--backup-file" in text
    assert "YAWMI_MIGRATE_ARGS" in text  # --to, --dry-run and --baseline are the operator's choice


def test_api_image_ships_migrations() -> None:
    """The API image carries `api/db/` (migrations, downs, the baseline) for `yawmi-admin migrate`."""
    ignore = (REPO / "api" / ".dockerignore").read_text(encoding="utf-8").splitlines()
    assert "db/" not in [line.strip() for line in ignore]
    dockerfile = (REPO / "api" / "Dockerfile").read_text(encoding="utf-8")
    assert re.search(r"^COPY db /app/db$", dockerfile, re.MULTILINE)
    assert "YAWMI_MIGRATIONS_DIR=/app/db/migrations" in dockerfile
    assert (REPO / "api" / "db" / "baseline.sql").is_file()


def test_api_compose_is_hardened() -> None:
    service = _yaml(API_COMPOSE)["services"]["yawmi-api"]
    assert service["read_only"] is True
    assert service["cap_drop"] == ["ALL"]
    assert "no-new-privileges:true" in service["security_opt"]


def test_api_compose_traefik_router_priority_tls_and_rate_limit() -> None:
    labels = _labels(_yaml(API_COMPOSE)["services"]["yawmi-api"])
    assert labels["traefik.enable"] == "true"
    assert labels["traefik.http.routers.yawmi-api.rule"] == (
        f"Host(`{API_HOST}`) && PathPrefix(`/v1`)"
    )
    assert labels["traefik.http.routers.yawmi-api.priority"] == "100"
    assert labels["traefik.http.routers.yawmi-api.tls"] == "true"
    assert labels["traefik.http.routers.yawmi-api.tls.certresolver"] == CERT_RESOLVER
    assert labels["traefik.http.services.yawmi-api.loadbalancer.server.port"] == "8000"
    # R-handover M-7: the security headers first, so a 429 carries them too
    assert labels["traefik.http.routers.yawmi-api.middlewares"] == "yawmi-hdr,yawmi-rl,yawmi-body"
    rl = "traefik.http.middlewares.yawmi-rl.ratelimit."
    assert (labels[rl + "average"], labels[rl + "period"], labels[rl + "burst"]) == (
        "60",
        "1m",
        "20",
    )


def test_api_compose_pairing_has_its_own_stricter_and_higher_priority_router() -> None:
    labels = _labels(_yaml(API_COMPOSE)["services"]["yawmi-api"])
    assert labels["traefik.http.routers.yawmi-pair.rule"] == (
        f"Host(`{API_HOST}`) && (Path(`/v1/devices/pair`) || Path(`/v1/auth/pair`))"
    )
    assert int(labels["traefik.http.routers.yawmi-pair.priority"]) > int(
        labels["traefik.http.routers.yawmi-api.priority"]
    )
    assert labels["traefik.http.routers.yawmi-pair.middlewares"] == (
        "yawmi-hdr,yawmi-rl-pair,yawmi-body-pair"
    )
    rl = "traefik.http.middlewares.yawmi-rl-pair.ratelimit."
    assert labels[rl + "average"] == "10"
    assert labels[rl + "period"] == "1m"


THREE_API_COMPOSE = [
    "yawmi-api.api.yml",
    "yawmi-api.hostinger-api.yml",
    "yawmi-api.hostinger-regexp.yml",
]


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_three_api_files_keep_room_for_the_captcha_line(name: str) -> None:
    """The Hostinger limit is 8192; the files keep at least 150 of headroom for the next variable
    (W18 fix round 1 added the sign-in lines and kept this guard)."""
    assert len((COMPOSE_DIR / name).read_text(encoding="utf-8")) <= 8192 - 150


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_three_api_files_pass_the_same_ai_lines(name: str) -> None:
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    assert env["YAWMI_AI_ENABLED"] == "${YAWMI_AI_ENABLED:-true}"
    assert env["YAWMI_AI_GLOBAL_DAILY_REQUESTS"] == "${YAWMI_AI_GLOBAL_DAILY_REQUESTS:-}"


AUTH_API_LINES = [
    ("YAWMI_SUPABASE_URL", "${YAWMI_SUPABASE_URL:-}"),
    ("YAWMI_SIGNUP_OPEN", "${YAWMI_SIGNUP_OPEN:-false}"),  # closed unless set by hand
    ("YAWMI_SIGNUP_ALLOWLIST", "${YAWMI_SIGNUP_ALLOWLIST:-}"),
]


@pytest.mark.parametrize(("var", "line"), AUTH_API_LINES, ids=[v for v, _ in AUTH_API_LINES])
@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_three_api_files_pass_the_sign_in_and_sign_up_lines(
    name: str, var: str, line: str
) -> None:
    """D-133: the Docker Manager passes only the variables a file lists. Without these three the
    session exchange fails closed ('supabase is not configured') and the owner's first sign-in
    answers signup_closed, so no account can be linked or switched on from the compose file."""
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    assert env[var] == line


def test_only_the_hand_file_carries_the_supabase_service_key_line() -> None:
    """The service key deletes identities: a secret, typed by hand like the AI key. The connector
    variants (the Hostinger API call carries the whole file) leave it out on purpose."""
    keyed = {
        name: _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"].get(
            "YAWMI_SUPABASE_SERVICE_KEY"
        )
        for name in THREE_API_COMPOSE
    }
    assert keyed == {
        API_COMPOSE.name: "${YAWMI_SUPABASE_SERVICE_KEY:-}",
        "yawmi-api.hostinger-api.yml": None,
        "yawmi-api.hostinger-regexp.yml": None,
    }


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_three_web_services_pass_the_origin_and_the_captcha_flag(name: str) -> None:
    """The CAPTCHA flag (AUTH-EMAIL step 2.1) reaches the web container, where 40-yawmi-csp.sh
    adds Turnstile's origin to script-src and frame-src; without it a later CAPTCHA switch-on
    locks every email sign-in out (the widget is blocked by the policy)."""
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-web"]["environment"]
    assert env == {
        "YAWMI_SUPABASE_ORIGIN": "${YAWMI_SUPABASE_ORIGIN:-}",
        "YAWMI_AUTH_CAPTCHA": "${YAWMI_AUTH_CAPTCHA:-}",
    }


def test_every_api_file_carries_the_anthropic_key_line() -> None:
    keyed = [
        name
        for name in THREE_API_COMPOSE
        if "YAWMI_ANTHROPIC_API_KEY"
        in _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    ]
    # D-168: the owner turned the Anthropic key on, so the connector variants pass it too
    assert sorted(keyed) == sorted(THREE_API_COMPOSE)


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_three_api_files_pass_the_provider_choice(name: str) -> None:
    """AI-1 (D-134): the provider of every account and the owner's own; empty keeps the default
    (Anthropic for all), so nothing changes until the owner sets them."""
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    assert env["YAWMI_AI_PROVIDER"] == "${YAWMI_AI_PROVIDER:-}"
    assert env["YAWMI_AI_OWNER_PROVIDER"] == "${YAWMI_AI_OWNER_PROVIDER:-}"


HAND_ADDED_KEY_LINES = (
    "YAWMI_ANTHROPIC_API_KEY",
    "YAWMI_GROQ_API_KEY",
    "YAWMI_SUPABASE_SERVICE_KEY",
)


@pytest.mark.parametrize("name", ["yawmi-api.hostinger-api.yml", "yawmi-api.hostinger-regexp.yml"])
def test_a_connector_file_with_every_hand_added_key_line_still_fits(name: str) -> None:
    """AI-1 fix round 1: the connector files tell the owner to add these lines under
    `environment` by hand. Each line is a `${VAR:-}` reference; the key itself is typed as a
    project variable, so its length is not part of the file the 8192 limit counts."""
    text = (COMPOSE_DIR / name).read_text(encoding="utf-8")
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    # D-168: the Anthropic line ships in the file; the other two are still added by hand
    assert env["YAWMI_ANTHROPIC_API_KEY"] == "${YAWMI_ANTHROPIC_API_KEY:-}"
    missing = [var for var in HAND_ADDED_KEY_LINES if var != "YAWMI_ANTHROPIC_API_KEY"]
    assert not any(var in env for var in missing)  # none of them is there already
    added = "".join(f"      {var}: ${{{var}:-}}{chr(10)}" for var in missing)
    assert len(text) + len(added) <= 8192


def test_the_runbook_sets_the_providers_in_the_update_that_ships_groq() -> None:
    """The privacy text in the image names Groq for accounts and Anthropic for the owner, so it
    is true only once both variables are set: in the same project update, not after it."""
    appendix = RUNBOOK.split("## ملحق أ", 1)[1].split("## ملحق ب", 1)[0]
    assert "YAWMI_AI_PROVIDER=groq" in appendix
    assert "YAWMI_AI_OWNER_PROVIDER=anthropic" in appendix
    assert "التحديث نفسه" in appendix


def test_the_runbook_keeps_deepseek_out_of_production_until_the_privacy_text_names_it() -> None:
    row = _table_row("YAWMI_AI_PROVIDER`، `YAWMI_AI_OWNER_PROVIDER")
    assert "`deepseek`" in row and "لا يُستعمل في الإنتاج" in row and "نص الخصوصية" in row


def test_the_runbook_names_the_model_settings_compose_does_not_pass() -> None:
    """AI-1 fix round 2: the model settings of Groq and DeepSeek have rows, marked as not passed
    by the compose files (the code default is used)."""
    table = RUNBOOK.split("### متغيرات المشروع", 1)[1].split("###", 1)[0]
    for var in (
        "YAWMI_GROQ_MODEL_DAILY",
        "YAWMI_GROQ_MODEL_WEEKLY",
        "YAWMI_DEEPSEEK_MODEL_DAILY",
        "YAWMI_DEEPSEEK_MODEL_WEEKLY",
    ):
        (row,) = [line for line in table.splitlines() if f"`{var}`" in line]
        assert "لا يمرّ" in row, var
        for name in THREE_API_COMPOSE:
            assert var not in (COMPOSE_DIR / name).read_text(encoding="utf-8"), (var, name)


def test_the_anthropic_key_row_says_only_the_accounts_on_anthropic_stop_without_it() -> None:
    row = _table_row("YAWMI_ANTHROPIC_API_KEY")
    assert "مزوّده Anthropic" in row
    assert "حساب المالك وحده" in row


def test_only_the_hand_file_carries_the_groq_key_line() -> None:
    keyed = [
        name
        for name in THREE_API_COMPOSE
        if "YAWMI_GROQ_API_KEY" in _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    ]
    assert keyed == [API_COMPOSE.name]  # like the Anthropic key: optional, typed by the owner
    env = _yaml(API_COMPOSE)["services"]["yawmi-api"]["environment"]
    assert env["YAWMI_GROQ_API_KEY"] == "${YAWMI_GROQ_API_KEY:-}"
    for name in ("yawmi-api.hostinger-api.yml", "yawmi-api.hostinger-regexp.yml"):
        text = (COMPOSE_DIR / name).read_text(encoding="utf-8")
        assert "YAWMI_GROQ_API_KEY: ${YAWMI_GROQ_API_KEY:-}" in text  # how to add it later


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_product_compose_default_db_is_yawmi_in_all_three(name: str) -> None:
    """W16: the product runs on its own database. An image update on a database that has not been
    moved yet must set YAWMI_DB_NAME=raqib explicitly (RUNBOOK, appendix A)."""
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    assert env["YAWMI_DB_NAME"] == "${YAWMI_DB_NAME:-yawmi}"


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_three_api_files_pass_the_same_limit_and_alert_lines(name: str) -> None:
    """W16: the global limits and the alert webhook file are optional (empty: the code's default
    and no webhook); the three files pass them alike. Traefik's own limit stays 60/min, burst 20."""
    env = _yaml(COMPOSE_DIR / name)["services"]["yawmi-api"]["environment"]
    assert env["YAWMI_RATE_IP_PER_MIN"] == "${YAWMI_RATE_IP_PER_MIN:-}"
    assert env["YAWMI_RATE_USER_PER_MIN"] == "${YAWMI_RATE_USER_PER_MIN:-}"
    assert env["YAWMI_ALERT_WEBHOOK_FILE"] == "${YAWMI_ALERT_WEBHOOK_FILE:-}"
    assert env["YAWMI_ERROR_DSN_FILE"] == "${YAWMI_ERROR_DSN_FILE:-}"  # C-48: empty means off
    labels = _labels(_yaml(COMPOSE_DIR / name)["services"]["yawmi-api"])
    rl = "traefik.http.middlewares.yawmi-rl.ratelimit."
    assert (labels[rl + "average"], labels[rl + "burst"]) == ("60", "20")


def _image_healthcheck(dockerfile: Path) -> str:
    """The Dockerfile's HEALTHCHECK instruction, continuation lines joined into one."""
    text = dockerfile.read_text(encoding="utf-8").replace("\\\n", " ")
    [instruction] = re.findall(r"^HEALTHCHECK\b.*$", text, re.MULTILINE)
    return instruction


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_api_and_web_healthchecks_probe_liveness_only(name: str) -> None:
    """W16 F.1: a database blip must not take the API out of Traefik's routing, so both probes
    ask liveness (never /v1/health/ready). The compose files set the timings and leave `test` out,
    so Docker keeps each image's own probe (an empty test inherits it); that probe is the one
    written here: loopback (nginx listens on IPv4 only and busybox wget does not fall back from
    ::1, so `localhost` could mark the web unhealthy and Traefik would drop its router), liveness."""
    services = _yaml(COMPOSE_DIR / name)["services"]
    for service in ("yawmi-api", "yawmi-web"):
        check = services[service]["healthcheck"]
        assert "test" not in check and "disable" not in check  # the image's probe applies
        assert {"interval", "timeout", "retries", "start_period"} <= set(check)
    api = _image_healthcheck(REPO / "api" / "Dockerfile")
    assert "http://127.0.0.1:8000/v1/health/live" in api
    assert "ready" not in api and "localhost" not in api
    web = _image_healthcheck(REPO / "web" / "Dockerfile")
    assert "wget" in web and "http://127.0.0.1:8080/healthz" in web
    assert "ready" not in web and "localhost" not in web


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_both_pairing_paths_share_the_stricter_pairing_router(name: str) -> None:
    """Issue #77: browsers pair through `/v1/auth/pair`, which must not escape the pairing limit
    by falling through to the general router."""
    labels = _labels(_yaml(COMPOSE_DIR / name)["services"]["yawmi-api"])
    rule = labels["traefik.http.routers.yawmi-pair.rule"]
    assert rule.endswith(" && (Path(`/v1/devices/pair`) || Path(`/v1/auth/pair`))"), rule
    assert labels["traefik.http.routers.yawmi-pair.middlewares"] == (
        "yawmi-hdr,yawmi-rl-pair,yawmi-body-pair"
    )


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_the_buffering_limits_are_the_caps_of_the_app(name: str) -> None:
    """SEC-1: Traefik is the outer backstop (it buffers, and refuses a body over its limit); the
    app enforces the fine per-route caps. One source for the numbers: `yawmi.limits`."""
    from yawmi.limits import BODY_LIMIT_ANONYMOUS, BODY_LIMIT_EVENTS

    labels = _labels(_yaml(COMPOSE_DIR / name)["services"]["yawmi-api"])
    prefix = "traefik.http.middlewares.{}.buffering.maxRequestBodyBytes"
    assert labels.get(prefix.format("yawmi-body")) == str(BODY_LIMIT_EVENTS)
    assert labels.get(prefix.format("yawmi-body-pair")) == str(BODY_LIMIT_ANONYMOUS)
    api = labels["traefik.http.routers.yawmi-api.middlewares"].split(",")
    pair = labels["traefik.http.routers.yawmi-pair.middlewares"].split(",")
    assert api[-1] == "yawmi-body"
    assert pair[-1] == "yawmi-body-pair"
    # the rate limit comes first, so a throttled request is never buffered
    assert api.index("yawmi-rl") < api.index("yawmi-body")
    assert pair.index("yawmi-rl-pair") < pair.index("yawmi-body-pair")


HEADER_OPTIONS = {
    "stsseconds": "31536000",
    "stsincludesubdomains": "true",
    "contenttypenosniff": "true",
    "referrerpolicy": "no-referrer",
}


@pytest.mark.parametrize("name", THREE_API_COMPOSE)
def test_every_router_sends_hsts_nosniff_and_no_referrer(name: str) -> None:
    """R-handover M-7: HSTS is Traefik's job (TLS ends there); every router starts with it."""
    services = _yaml(COMPOSE_DIR / name)["services"]
    routers = 0
    for service, middleware in (("yawmi-api", "yawmi-hdr"), ("yawmi-web", "yawmi-web-hdr")):
        labels = {k.lower(): v for k, v in _labels(services[service]).items()}
        prefix = f"traefik.http.middlewares.{middleware}.headers."
        assert {k: labels.get(prefix + k) for k in HEADER_OPTIONS} == HEADER_OPTIONS
        for key in list(labels):
            if key.startswith("traefik.http.routers.") and key.endswith(".rule"):
                router = key.removesuffix(".rule")
                assert labels[router + ".middlewares"].split(",")[0] == middleware, router
                routers += 1
    assert routers == 3


def test_pairing_route_in_the_app_is_the_one_the_router_matches() -> None:
    source = (REPO / "api" / "yawmi" / "routes" / "devices.py").read_text(encoding="utf-8")
    assert 'APIRouter(prefix="/v1"' in source
    assert '"/devices/pair"' in source
    assert '"/auth/pair"' in source


@pytest.mark.parametrize("path", ALL_LOADERS, ids=lambda p: p.name)
def test_loaders_are_one_shot_on_the_raqib_network_only(path: Path) -> None:
    data = _yaml(path)
    assert data["name"] == "yawmi-loader"
    service = data["services"]["yawmi-loader"]
    assert service["restart"] == "no"
    assert service["networks"] == ["raqib"]
    assert service["image"] == "postgres:16-alpine"
    assert service["environment"]["PGUSER"] == "raqib_admin"
    assert service["environment"]["PGHOST"].startswith("${YAWMI_DB_HOST:?")
    assert "raqib_secrets:/run/raqib:ro" in service["volumes"]  # admin password: read-only
    assert data["networks"]["raqib"]["name"] == "${RAQIB_NETWORK:-raqib_internal}"
    assert data["volumes"]["raqib_secrets"]["external"] is True


def test_the_secrets_volume_is_external_everywhere_so_compose_never_recreates_it() -> None:
    """It is created by hand (RUNBOOK step 3): a compose change or `down -v` cannot lose the password."""
    first, second, third = _yaml(LOADER_1), _yaml(LOADER_2), _yaml(LOADER_3)
    # loader 1 writes the secret, loader 2 only reads it
    assert "yawmi_secrets:/run/yawmi" in first["services"]["yawmi-loader"]["volumes"]
    assert "yawmi_secrets:/run/yawmi:ro" in second["services"]["yawmi-loader"]["volumes"]
    # loader 3 never reads the password, so it mounts nothing from that volume (least privilege)
    assert not [v for v in third["services"]["yawmi-loader"]["volumes"] if "yawmi_secrets" in v]
    assert "yawmi_secrets" not in third["volumes"]
    assert "yawmi_secrets" not in LOADER_3.read_text(encoding="utf-8")
    for data in (first, second, _yaml(API_COMPOSE)):
        assert data["volumes"]["yawmi_secrets"] == {"name": "yawmi_secrets", "external": True}


@pytest.mark.parametrize("path", ALL_LOADERS, ids=lambda p: p.name)
def test_loader_scripts_have_valid_shell_syntax(path: Path, tmp_path: Path) -> None:
    sh = shutil.which("sh")
    if sh is None:
        pytest.skip("no POSIX sh on this machine")
    script = tmp_path / "load.sh"
    script.write_text(_script(path), encoding="utf-8", newline="\n")
    result = subprocess.run([sh, "-n", str(script)], check=False, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("path", ALL_LOADERS, ids=lambda p: p.name)
def test_loader_payloads_match_the_hash_their_script_demands(path: Path) -> None:
    hashes = build_loaders.embedded_hashes(path.read_text(encoding="utf-8"))
    assert hashes
    for key, (declared, actual) in hashes.items():
        assert declared == actual, key


def test_loader_payloads_still_match_their_sql_sources_when_those_exist() -> None:
    """Drift guard: runs once tasks 3 and 4 have put the SQL into this tree."""
    sources = {
        "0001": REPO / "api" / "db" / "migrations" / build_loaders.SCHEMA_FILE,
        "0002": REPO / "api" / "db" / "migrations" / build_loaders.ROLE_FILE,
        "0003": REPO / "api" / "db" / "migrations" / build_loaders.WEB_FILE,
        "0004": REPO / "api" / "db" / "migrations" / build_loaders.GOALS_FILE,
        "0005": REPO / "api" / "db" / "migrations" / build_loaders.TENANCY_FILE,
        "0006": REPO / "api" / "db" / "migrations" / build_loaders.MIRROR_FILE,
    }
    present = {key: path for key, path in sources.items() if path.is_file()}
    if not present:
        pytest.skip("the SQL sources are not in this tree yet (tasks 3 and 4)")
    embedded = {}
    for path in ALL_LOADERS:
        embedded.update(build_loaders.embedded_hashes(path.read_text(encoding="utf-8")))
    for key, path in present.items():
        expected = build_loaders.sha256(
            build_loaders.minify_sql(path.read_text(encoding="utf-8"), path.name).encode()
        )
        assert embedded.get(key, ("missing",))[0] == expected, (
            f"{path.name} changed: run python -I deploy/tools/build_loaders.py"
        )


# --- the generator: minifier and rendering -----------------------------------------------------


def test_minify_drops_comment_only_and_blank_lines_and_nothing_else() -> None:
    text = "-- header\n\nCREATE TABLE a (\n  x int, -- inline stays\n  -- inner comment\n  y int\n);\n\n"
    assert (
        build_loaders.minify_sql(text)
        == "CREATE TABLE a (\n  x int, -- inline stays\n  y int\n);\n"
    )


def test_minify_keeps_dollar_quoted_bodies_intact() -> None:
    text = "DO $$\nBEGIN\n  -- note\n  PERFORM 1;\nEND\n$$;\n"
    assert build_loaders.minify_sql(text) == "DO $$\nBEGIN\n  PERFORM 1;\nEND\n$$;\n"


def test_minify_refuses_block_comments_and_comment_lines_inside_a_string() -> None:
    with pytest.raises(ValueError):
        build_loaders.minify_sql("/* c */ SELECT 1;\n")
    with pytest.raises(ValueError):
        build_loaders.minify_sql("SELECT 'a\n-- not a comment\nb';\n")


def test_minify_accepts_escaped_quotes_and_balanced_strings() -> None:
    text = "SELECT 'it''s';\n-- c\nSELECT 'a', 'b';\n"
    assert build_loaders.minify_sql(text) == "SELECT 'it''s';\nSELECT 'a', 'b';\n"


def test_rendered_loaders_fit_and_escape_dollars_for_compose() -> None:
    schema = b"CREATE TABLE yawmi.t (x int);\n"
    role = b"DO $$ BEGIN NULL; END $$;\n"
    web = b"CREATE TABLE yawmi.u (x int);\n"
    goals = b"CREATE TABLE yawmi.v (x int);\nREVOKE ALL ON\nyawmi.v\nFROM yawmi_api;\n"
    yaml = pytest.importorskip("yaml")
    for text in (
        build_loaders.render_loader_1(schema),
        build_loaders.render_loader_2(role),
        build_loaders.render_loader_3(web),
        build_loaders.render_loader_4(goals),
        build_loaders.render_loader_5(goals),
        build_loaders.render_loader_5_verify(),
        build_loaders.render_loader_5_backup(),
        build_loaders.render_loader_6(goals),
    ):
        assert len(text) <= 8192
        script = yaml.safe_load(text)["configs"]["load"]["content"]
        assert not re.search(r"(?<!\$)\$(?!\$)", script)  # every shell `$` is doubled for compose
        assert check_compose.check_text(text) == []


def test_check_mode_flags_a_stale_loader(tmp_path: Path) -> None:
    migrations = tmp_path / "m"
    migrations.mkdir()
    (migrations / build_loaders.SCHEMA_FILE).write_bytes(b"SELECT 1;\n")
    (migrations / build_loaders.ROLE_FILE).write_bytes(b"SELECT 2;\n")
    (migrations / build_loaders.WEB_FILE).write_bytes(b"SELECT 4;\n")
    (migrations / build_loaders.GOALS_FILE).write_bytes(b"SELECT 5;\nREVOKE ALL ON\nx\nFROM y;\n")
    (migrations / build_loaders.TENANCY_FILE).write_bytes(b"SELECT 6;\nREVOKE ALL ON\nx\nFROM y;\n")
    (migrations / build_loaders.MIRROR_FILE).write_bytes(b"SELECT 7;\n")
    out = tmp_path / "out"
    args = ["--migrations-dir", str(migrations), "--out", str(out)]
    assert build_loaders.main(args) == 0
    assert build_loaders.main([*args, "--check"]) == 0
    (migrations / build_loaders.SCHEMA_FILE).write_bytes(b"SELECT 1; SELECT 9;\n")
    assert build_loaders.main([*args, "--check"]) == 1
    assert build_loaders.main([*args, "--check", "--out", str(tmp_path / "nowhere")]) == 1


@pytest.fixture
def generated(tmp_path: Path) -> tuple[list[str], Path]:
    """CLI arguments and the output directory of a freshly generated pair of loaders."""
    migrations = tmp_path / "m"
    migrations.mkdir()
    (migrations / build_loaders.SCHEMA_FILE).write_bytes(b"CREATE TABLE yawmi.t (x int);\n")
    (migrations / build_loaders.ROLE_FILE).write_bytes(b"SELECT 2;\n")
    (migrations / build_loaders.WEB_FILE).write_bytes(b"SELECT 4;\n")
    (migrations / build_loaders.GOALS_FILE).write_bytes(b"SELECT 5;\nREVOKE ALL ON\nx\nFROM y;\n")
    (migrations / build_loaders.TENANCY_FILE).write_bytes(b"SELECT 6;\nREVOKE ALL ON\nx\nFROM y;\n")
    (migrations / build_loaders.MIRROR_FILE).write_bytes(b"SELECT 7;\n")
    out = tmp_path / "out"
    args = ["--migrations-dir", str(migrations), "--out", str(out)]
    assert build_loaders.main(args) == 0
    assert build_loaders.main([*args, "--check"]) == 0
    return args, out


def _edit(path: Path, change: Callable[[str], str]) -> None:
    text = path.read_bytes().decode("utf-8")
    edited = change(text)
    assert edited != text
    path.write_bytes(edited.encode("utf-8"))


def test_check_mode_flags_a_hand_edit_of_a_committed_loader(generated) -> None:
    args, out = generated
    _edit(out / build_loaders.LOADER_1, lambda text: text + "# edited by hand\n")
    assert build_loaders.main([*args, "--check"]) == 1


def test_check_mode_flags_a_hand_edited_script_line(generated) -> None:
    args, out = generated
    _edit(
        out / build_loaders.LOADER_2,
        lambda text: text.replace("role step done", "role step finished"),
    )
    assert build_loaders.main([*args, "--check"]) == 1


def test_check_mode_flags_a_change_to_a_script_template(
    generated, monkeypatch: pytest.MonkeyPatch
) -> None:
    args, _ = generated
    for name in (
        "_LOADER_1",
        "_LOADER_2",
        "_LOADER_3",
        "_LOADER_4",
        "_LOADER_5",
        "_LOADER_5_VERIFY",
        "_LOADER_5_BACKUP",
        "_LOADER_6",
        "_COMPOSE",
    ):
        original = getattr(build_loaders, name)
        marker = original.splitlines()[1]  # a line that exists in each template
        with monkeypatch.context() as patch:
            patch.setattr(build_loaders, name, original.replace(marker, marker + " ", 1))
            assert build_loaders.main([*args, "--check"]) == 1, name
    assert build_loaders.main([*args, "--check"]) == 0  # and the patches are gone again


def test_check_mode_flags_a_crlf_copy_and_a_damaged_payload(generated) -> None:
    args, out = generated
    original = (out / build_loaders.LOADER_1).read_bytes()
    (out / build_loaders.LOADER_1).write_bytes(original.replace(b"\n", b"\r\n"))
    assert build_loaders.main([*args, "--check"]) == 1
    (out / build_loaders.LOADER_1).write_bytes(original)
    not_gzip = base64.b64encode(b"valid base64, but not a gzip stream").decode("ascii")
    _edit(
        out / build_loaders.LOADER_1,
        lambda text: re.sub(
            r"(  p0001:\n    content: \|\n)(?:      \S+\n?)+", rf"\1      {not_gzip}\n", text
        ),
    )
    assert build_loaders.main([*args, "--check"]) == 1  # reported as stale, not a crash


def test_check_mode_accepts_the_same_sql_packed_by_another_compressor(generated) -> None:
    """The packed bytes are compared by what they unpack to, so another zlib build is no drift."""
    args, out = generated
    path = out / build_loaders.LOADER_1
    text = path.read_bytes().decode("utf-8")
    body = re.search(r"content: \|\n((?:      \S+\n?)+)", text.split("  p0001:")[1])[1]
    sql = gzip.decompress(base64.b64decode("".join(body.split())))
    other = base64.b64encode(gzip.compress(sql, 1, mtime=12345)).decode("ascii")
    assert other != "".join(body.split())
    path.write_bytes(text.replace(body, f"      {other}\n").encode("utf-8"))
    assert build_loaders.main([*args, "--check"]) == 0


# --- the loader scripts, run against stub psql/pg_isready --------------------------------------

STUB_PSQL = """#!/bin/sh
i=$(($(cat "$STUB_DIR/count" 2>/dev/null || echo 0) + 1))
echo "$i" > "$STUB_DIR/count"
{
  echo "argv: $*"
  echo "PGUSER=${PGUSER:-}"
  echo "PGPASSWORD=${PGPASSWORD:-}"
  if [ -s "$SECRET_FILE" ]; then echo "secret_exists=yes"; else echo "secret_exists=no"; fi
} > "$STUB_DIR/psql.$i.meta"
cat > "$STUB_DIR/psql.$i.sql"
"""
ADMIN_PW = "admin-pw-for-tests"


def _script(path: Path) -> str:
    """The loader's shell script as the container sees it (compose `$$` collapsed to `$`)."""
    return _yaml(path)["configs"]["load"]["content"].replace("$$", "$")


def _payload_text(compose_text: str, key: str) -> str:
    return "".join(
        re.search(rf"^  p{key}:\n    content: \|\n((?:      \S+\n?)+)", compose_text, re.MULTILINE)[
            1
        ].split()
    )


class Sandbox:
    """A directory standing in for the container's /run/raqib, /run/yawmi, /yawmi/in and /tmp."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.stub = root / "stub"
        for name in ("raqib", "yawmi", "in", "tmp", "stub", "bin"):
            (root / name).mkdir()
        (root / "raqib" / "admin_pw").write_text(ADMIN_PW, encoding="utf-8")
        stubs = {
            "psql": STUB_PSQL,
            "pg_isready": '#!/bin/sh\necho called >> "$STUB_DIR/pg_isready"\n',
            "chown": "#!/bin/sh\nexit 0\n",
        }
        for name, body in stubs.items():
            stub = root / "bin" / name
            stub.write_text(body, encoding="utf-8", newline="\n")
            stub.chmod(0o755)

    @property
    def secret(self) -> Path:
        return self.root / "yawmi" / "yawmi_api_pw"

    def psql_calls(self) -> int:
        count = self.stub / "count"
        return int(count.read_text()) if count.exists() else 0

    def sql(self, n: int) -> str:
        return (self.stub / f"psql.{n}.sql").read_text(encoding="utf-8")

    def meta(self, n: int) -> str:
        return (self.stub / f"psql.{n}.meta").read_text(encoding="utf-8")

    def install(self, compose_text: str, script: str, keys: tuple[str, ...]) -> Path:
        posix = self.root.as_posix()
        mapping = {
            "/run/raqib": f"{posix}/raqib",
            "/run/yawmi": f"{posix}/yawmi",
            "/yawmi/in": f"{posix}/in",
            "/tmp/": f"{posix}/tmp/",
        }
        # One pass: on Linux the sandbox itself lives under /tmp/, so sequential replaces would rewrite
        # the paths they had just inserted (first CI run, 2026-11-11).
        script = re.sub("|".join(map(re.escape, mapping)), lambda m: mapping[m.group(0)], script)
        for key in keys:
            (self.root / "in" / f"{key}.b64").write_text(
                _payload_text(compose_text, key), encoding="utf-8", newline="\n"
            )
        path = self.root / "load.sh"
        path.write_text(script, encoding="utf-8", newline="\n")
        return path

    def run(self, script: Path) -> subprocess.CompletedProcess[str]:
        sh = shutil.which("sh")
        if sh is None:
            pytest.skip("no POSIX sh on this machine")
        env = {
            **os.environ,
            "PATH": f"{self.root / 'bin'}{os.pathsep}{os.environ['PATH']}",
            "STUB_DIR": self.stub.as_posix(),
            "SECRET_FILE": self.secret.as_posix(),
        }
        return subprocess.run(
            [sh, str(script)],
            check=False,
            env=env,
            capture_output=True,
            text=True,
            stdin=subprocess.DEVNULL,
        )


def _synthetic(kind: str) -> tuple[str, str, tuple[str, ...]]:
    if kind == "1":
        text = build_loaders.render_loader_1(b"CREATE TABLE yawmi.t (x int);\nBEGIN;\nCOMMIT;\n")
        keys: tuple[str, ...] = ("0001",)
    else:
        text = build_loaders.render_loader_2(b"SELECT 2;\n")
        keys = ("0002",)
    yaml = pytest.importorskip("yaml")
    script = yaml.safe_load(text)["configs"]["load"]["content"].replace("$$", "$")
    return text, script, keys


def test_loader_1_generates_the_secret_once_before_any_sql_and_never_prints_it(
    tmp_path: Path,
) -> None:
    box = Sandbox(tmp_path)
    text, script, keys = _synthetic("1")
    path = box.install(text, script, keys)

    first = box.run(path)
    assert first.returncode == 0, first.stdout + first.stderr
    secret = box.secret.read_text(encoding="utf-8")
    assert re.fullmatch(r"[0-9a-f]{64}", secret)
    assert "secret_exists=yes" in box.meta(1)  # ordering: the secret precedes the first SQL
    assert "generated yawmi_api_pw" in first.stdout

    second = box.run(path)
    assert second.returncode == 0, second.stdout + second.stderr
    assert box.secret.read_text(encoding="utf-8") == secret  # kept, not regenerated
    assert "generated yawmi_api_pw" not in second.stdout

    everything = first.stdout + first.stderr + second.stdout + second.stderr
    for n in range(1, box.psql_calls() + 1):
        everything += box.sql(n) + box.meta(n).replace(f"PGPASSWORD={ADMIN_PW}", "")
    assert secret not in everything
    assert ADMIN_PW not in first.stdout + first.stderr  # the admin password is env-only


def test_loader_1_applies_the_schema_in_one_transaction_with_its_ledger_row(tmp_path: Path) -> None:
    box = Sandbox(tmp_path)
    text, script, keys = _synthetic("1")
    result = box.run(box.install(text, script, keys))
    assert result.returncode == 0, result.stdout + result.stderr
    sql = box.sql(1)
    assert (
        sql.index("BEGIN;") < sql.index(r"\i ") < sql.index("INSERT INTO yawmi.schema_migrations")
    )
    assert sql.index("INSERT INTO yawmi.schema_migrations") < sql.index("COMMIT;")
    assert "schema_tables=" in sql and "FROM information_schema.tables" in sql
    assert not (box.root / "tmp" / "0001.sql").exists()  # the trap removed the unpacked file
    assert "OK" in result.stdout  # sha256sum -c said so


def test_loader_1_refuses_a_payload_that_does_not_match_its_hash(tmp_path: Path) -> None:
    box = Sandbox(tmp_path)
    text, script, keys = _synthetic("1")
    path = box.install(text, script, keys)
    tampered = base64.b64encode(gzip.compress(b"DROP SCHEMA yawmi CASCADE;\n")).decode()
    (box.root / "in" / "0001.b64").write_text(tampered, encoding="utf-8", newline="\n")
    result = box.run(path)
    assert result.returncode != 0
    assert box.psql_calls() == 0
    assert not box.secret.exists()  # nothing was done before the check


def test_loader_2_refuses_to_run_without_the_secret(tmp_path: Path) -> None:
    box = Sandbox(tmp_path)
    text, script, keys = _synthetic("2")
    result = box.run(box.install(text, script, keys))
    assert result.returncode != 0
    assert "run loader 1 first" in result.stdout
    assert box.psql_calls() == 0


def test_loader_2_passes_the_password_by_file_and_env_never_by_argument(tmp_path: Path) -> None:
    box = Sandbox(tmp_path)
    secret = "ab" * 32
    box.secret.write_text(secret, encoding="utf-8")
    text, script, keys = _synthetic("2")
    result = box.run(box.install(text, script, keys))
    assert result.returncode == 0, result.stdout + result.stderr

    assert box.psql_calls() == 2
    admin_sql, api_sql = box.sql(1), box.sql(2)
    # The password goes into exactly ONE statement (the ALTER ROLE), read from the file just before
    # it, inside a transaction that first switches off every kind of statement logging, and the
    # psql variable is dropped right after. 0002 itself gets no password setting.
    assert admin_sql.count(":'yawmi_api_pw'") == 1
    assert admin_sql.count(r"\set yawmi_api_pw") == 1
    assert "yawmi_migrate" not in admin_sql
    set_at = admin_sql.index(r"\set yawmi_api_pw `cat ")
    begin_at = admin_sql.index("BEGIN;", set_at)
    alter_at = admin_sql.index("ALTER ROLE yawmi_api PASSWORD :'yawmi_api_pw';")
    for setting in (
        "SET LOCAL log_statement = 'none';",
        "SET LOCAL log_min_error_statement = 'panic';",
        "SET LOCAL log_min_duration_statement = -1;",
    ):
        assert begin_at < admin_sql.index(setting) < alter_at, setting
    commit_at = admin_sql.index("COMMIT;", alter_at)
    assert alter_at < commit_at < admin_sql.index(r"\unset yawmi_api_pw")
    assert admin_sql.index(r"\i ") < set_at  # 0002 is applied before the password is touched
    # no system habits are seeded (W1, D-102): a fresh account starts empty
    assert "seed" not in admin_sql and "habits" not in admin_sql
    # the second psql run logs in as yawmi_api, with the password from the environment
    assert "PGUSER=yawmi_api" in box.meta(2)
    assert f"PGPASSWORD={secret}" in box.meta(2)
    assert "PGUSER=raqib_admin" not in box.meta(2)
    for n in (1, 2):
        assert secret not in box.sql(n)
        assert secret not in box.meta(n).split("PGPASSWORD=")[0]  # not in argv
    assert secret not in result.stdout + result.stderr
    # Specification change (0006): the two mirror reads as yawmi_api left loader 2 (the mirror is
    # the owner's alone); the denied probe of `raqib.facts` stays, so the check still names raqib
    assert "denied_probes" in api_sql and "yawmi.events" in api_sql and "raqib.facts" in api_sql
    assert "raqib.kpis" not in api_sql


def test_loader_2_embeds_no_seed_and_never_touches_the_habits() -> None:
    text, _, keys = _synthetic("2")
    assert keys == ("0002",)
    assert "seed" not in text and "system_habits" not in text and "habits" not in text


# --- the image: Dockerfile, entrypoint, workflow -----------------------------------------------

DOCKERFILE = (REPO / "api" / "Dockerfile").read_text(encoding="utf-8")
ENTRYPOINT = REPO / "api" / "docker" / "entrypoint.sh"
WORKFLOW = (REPO / ".github" / "workflows" / "api-image.yml").read_text(encoding="utf-8")


def test_dockerfile_base_images_are_pinned_slim_python_313() -> None:
    bases = re.findall(r"^FROM (\S+)", DOCKERFILE, re.MULTILINE)
    assert bases and all(re.fullmatch(r"python:3\.13\.\d+-slim", base) for base in bases)


def test_dockerfile_installs_locked_dependencies_without_dev_and_pins_uv() -> None:
    assert "uv sync --frozen --no-dev" in DOCKERFILE
    assert re.search(r"pip install uv==\d+\.\d+\.\d+", DOCKERFILE)
    assert "COPY pyproject.toml uv.lock" in DOCKERFILE


def test_dockerfile_runs_as_uid_10001_the_owner_the_loader_gives_the_secret() -> None:
    assert "--uid 10001" in DOCKERFILE
    assert re.search(r"^USER 10001:10001$", DOCKERFILE, re.MULTILINE)
    assert "10001:10001" in LOADER_1.read_text(encoding="utf-8")  # chown in the schema loader


def test_dockerfile_command_healthcheck_and_entrypoint() -> None:
    assert "uvicorn yawmi.main:app" in DOCKERFILE.replace('", "', " ").replace('"', "")
    assert '"--host", "0.0.0.0", "--port", "8000"' in DOCKERFILE
    assert "--no-access-log" in DOCKERFILE  # the app logs paths without query strings itself
    assert re.search(r"^HEALTHCHECK .*\n\s+CMD .*/v1/health/live", DOCKERFILE, re.MULTILINE)
    assert 'ENTRYPOINT ["/usr/local/bin/yawmi-entrypoint"]' in DOCKERFILE


# --- the client address: forwarded headers trusted from the proxy network only ------------------

API_COMPOSE_FILES = sorted(COMPOSE_DIR.glob("yawmi-api.*.yml"))
FORWARDED_ARGS = '--proxy-headers --forwarded-allow-ips "$${YAWMI_FORWARDED_ALLOW_IPS}"'


def test_the_three_api_compose_files_are_checked() -> None:
    assert [p.name for p in API_COMPOSE_FILES] == [
        "yawmi-api.api.yml",
        "yawmi-api.hostinger-api.yml",
        "yawmi-api.hostinger-regexp.yml",
    ]


@pytest.mark.parametrize("path", API_COMPOSE_FILES, ids=lambda p: p.name)
def test_the_api_trusts_forwarded_headers_from_the_proxy_network_only(path: Path) -> None:
    api = _yaml(path)["services"]["yawmi-api"]
    assert "ports" not in api  # reachable only through the reverse proxy on the Docker network
    assert api["environment"]["YAWMI_FORWARDED_ALLOW_IPS"] == (
        "${YAWMI_FORWARDED_ALLOW_IPS:?YAWMI_FORWARDED_ALLOW_IPS is required}"
    )
    if "entrypoint" in api:  # the connector variants start uvicorn themselves
        assert FORWARDED_ARGS in api["entrypoint"][2]
    else:  # the hand variant runs the image's command
        assert '"--proxy-headers"' in DOCKERFILE
    text = path.read_text(encoding="utf-8")
    assert "no host port" in text  # the assumption is written down next to the setting
    addresses = set(re.findall(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", text))
    assert addresses <= {"0.0.0.0"}  # uvicorn's listen address only: no network is written here


def test_the_image_trusts_only_loopback_unless_told_otherwise() -> None:
    assert re.search(r"^\s+YAWMI_FORWARDED_ALLOW_IPS=127\.0\.0\.1\b", DOCKERFILE, re.MULTILINE)
    assert '"--proxy-headers"' in DOCKERFILE
    script = ENTRYPOINT.read_text(encoding="utf-8")
    assert 'FORWARDED_ALLOW_IPS="${YAWMI_FORWARDED_ALLOW_IPS:-127.0.0.1}"' in script


def test_the_runbook_states_the_trust_assumption() -> None:
    runbook = (REPO / "deploy" / "RUNBOOK.md").read_text(encoding="utf-8")
    assert "YAWMI_FORWARDED_ALLOW_IPS" in runbook
    assert "--forwarded-allow-ips" in runbook


def test_dockerfile_bakes_in_no_secret_and_no_database_url() -> None:
    for line in DOCKERFILE.splitlines():
        if line.startswith(("ENV", "ARG")):
            assert not re.search(r"SECRET|PASSWORD|TOKEN|KEY|DATABASE_URL", line, re.IGNORECASE)


def test_entrypoint_is_lf_and_executable_in_git() -> None:
    assert b"\r" not in ENTRYPOINT.read_bytes()
    listing = subprocess.run(
        ["git", "ls-files", "-s", "api/docker/entrypoint.sh"],
        check=False,
        cwd=REPO,
        capture_output=True,
        text=True,
    ).stdout
    if listing:  # empty only outside a git checkout
        assert listing.startswith("100755")


def _entrypoint(env: dict[str, str], args: list[str]) -> subprocess.CompletedProcess[str]:
    sh = shutil.which("sh")
    if sh is None:
        pytest.skip("no POSIX sh on this machine")
    clean = {k: v for k, v in os.environ.items() if not k.startswith("YAWMI_")}
    clean["PATH"] = f"{Path(sys.executable).parent}{os.pathsep}{clean['PATH']}"
    return subprocess.run(
        [sh, str(ENTRYPOINT), *args],
        check=False,
        env={**clean, **env},
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
    )


PRINT_URL = ["python", "-c", "import os; print(os.environ['YAWMI_DATABASE_URL'])"]


def test_entrypoint_builds_the_url_and_percent_encodes_the_password(tmp_path: Path) -> None:
    awkward = "p@ss:w/rd%#?&=+ é"
    pw_file = tmp_path / "pw"
    pw_file.write_text(awkward + "\n", encoding="utf-8")
    result = _entrypoint(
        {"YAWMI_DB_HOST": "db.internal", "YAWMI_DB_PASSWORD_FILE": pw_file.as_posix()}, PRINT_URL
    )
    assert result.returncode == 0, result.stderr
    url = urlsplit(result.stdout.strip())
    assert (url.scheme, url.username, url.hostname, url.port, url.path) == (
        "postgresql",
        "yawmi_api",
        "db.internal",
        5432,
        "/raqib",
    )
    assert unquote(url.password or "") == awkward
    assert awkward not in result.stdout


def test_entrypoint_honours_user_port_and_database_overrides(tmp_path: Path) -> None:
    pw_file = tmp_path / "pw"
    pw_file.write_text("x", encoding="utf-8")
    env = {
        "YAWMI_DB_HOST": "h",
        "YAWMI_DB_USER": "u",
        "YAWMI_DB_PORT": "6543",
        "YAWMI_DB_NAME": "n",
        "YAWMI_DB_PASSWORD_FILE": pw_file.as_posix(),
    }
    url = urlsplit(_entrypoint(env, PRINT_URL).stdout.strip())
    assert (url.username, url.port, url.path) == ("u", 6543, "/n")


PRINT_TRUSTED = ["python", "-c", "import os; print(os.environ['FORWARDED_ALLOW_IPS'])"]


def test_entrypoint_hands_uvicorn_loopback_only_by_default() -> None:
    result = _entrypoint({"YAWMI_DATABASE_URL": "postgresql:///x"}, PRINT_TRUSTED)
    assert result.stdout.strip() == "127.0.0.1"


def test_entrypoint_hands_uvicorn_the_configured_proxy_network() -> None:
    env = {"YAWMI_DATABASE_URL": "postgresql:///x", "YAWMI_FORWARDED_ALLOW_IPS": "proxy-net"}
    assert _entrypoint(env, PRINT_TRUSTED).stdout.strip() == "proxy-net"


@pytest.mark.parametrize("value", ["*", "proxy-net,*", " * "])
def test_entrypoint_refuses_to_trust_every_peer(value: str) -> None:
    env = {"YAWMI_DATABASE_URL": "postgresql:///x", "YAWMI_FORWARDED_ALLOW_IPS": value}
    result = _entrypoint(env, PRINT_TRUSTED)
    assert result.returncode != 0
    assert result.stdout == ""  # the command never ran
    assert "YAWMI_FORWARDED_ALLOW_IPS" in result.stderr


def test_the_runbook_says_to_trust_the_proxy_only() -> None:
    runbook = (REPO / "deploy" / "RUNBOOK.md").read_text(encoding="utf-8")
    section = runbook.split("### عناوين العملاء خلف الوكيل العكسي", 1)[1].split("\n## ", 1)[0]
    assert "`*`" in section  # and says that it is refused
    assert "Traefik" in section


def test_entrypoint_leaves_a_ready_made_url_alone() -> None:
    result = _entrypoint({"YAWMI_DATABASE_URL": "postgresql:///already"}, PRINT_URL)
    assert result.stdout.strip() == "postgresql:///already"


@pytest.mark.parametrize("case", ["no-host", "no-file", "empty-file"])
def test_entrypoint_fails_fast_and_never_runs_the_command(tmp_path: Path, case: str) -> None:
    empty = tmp_path / "empty"
    empty.write_text("\n", encoding="utf-8")
    env = {
        "no-host": {"YAWMI_DB_PASSWORD_FILE": empty.as_posix()},
        "no-file": {"YAWMI_DB_HOST": "h", "YAWMI_DB_PASSWORD_FILE": (tmp_path / "x").as_posix()},
        "empty-file": {"YAWMI_DB_HOST": "h", "YAWMI_DB_PASSWORD_FILE": empty.as_posix()},
    }[case]
    result = _entrypoint(env, ["python", "-c", "print('ran')"])
    assert result.returncode != 0
    assert "ran" not in result.stdout


def test_workflow_triggers_only_on_api_tags_and_pushes_the_private_image() -> None:
    assert re.search(r'tags:\s*\n\s*- "api-v\*"', WORKFLOW)
    assert "branches" not in WORKFLOW and "pull_request" not in WORKFLOW
    assert "IMAGE: ghcr.io/nexgen94/yawmi-api" in WORKFLOW
    assert "packages: write" in WORKFLOW
    assert "--password-stdin" in WORKFLOW
    assert ":latest" not in WORKFLOW


def test_workflow_actions_are_pinned_to_full_commit_shas() -> None:
    uses = re.findall(r"uses:\s*(\S+)", WORKFLOW)
    assert uses
    for ref in uses:
        assert re.fullmatch(r"[\w./-]+@[0-9a-f]{40}", ref), ref


# --- the runbook -------------------------------------------------------------------------------

RUNBOOK = RUNBOOK_TEXT
APPROVAL = "يحتاج موافقة المالك المستقلة"  # M3 (D-123): the owner is «المالك», not a name


def _runbook_steps() -> dict[int, str]:
    parts = re.split(r"^## الخطوة (\d+) · ", RUNBOOK, flags=re.MULTILINE)
    return {int(number): body for number, body in zip(parts[1::2], parts[2::2], strict=True)}


def test_every_server_step_asks_for_separate_approval_and_has_a_rollback() -> None:
    steps = _runbook_steps()
    assert sorted(steps) == list(range(19))  # 0-11, then W16's 12-18 (backup, migrate, move)
    for number, body in steps.items():
        assert APPROVAL in body, number
        assert "التراجع" in body, number


def test_runbook_covers_the_required_sequence_and_the_ghcr_login_rules() -> None:
    steps = _runbook_steps()
    expected = {
        1: "backup",
        3: "yawmi-db-1-schema.yml",
        4: "yawmi-db-2-role.yml",
        6: "docker login ghcr.io",
        7: "yawmi-api.api.yml",
        8: "/v1/health/live",
        9: "pair-code",
        10: "service-token",
        # W16: one marker per added step
        12: "yawmi-backup.yml",
        13: "backup.sh",
        14: "yawmi-migrate.yml",
        15: "yawmi-db-move-2-restore.yml",
        16: "YAWMI_DB_NAME=yawmi",
        17: "age -d",
        18: "YAWMI_ALERT_WEBHOOK_FILE",
    }
    for number, marker in expected.items():
        assert marker in steps[number], (number, marker)
    assert "read:packages" in steps[6]
    assert "يكتب المالك الرمز بنفسه" in steps[6]


def _owner_cutover() -> tuple[str, dict[int, str]]:
    owner = _runbook_steps()[9].split("**9ب", 1)[1]
    head = owner.split("نسخة احتياطية قبل التنفيذ", 1)[0]
    items = {int(m[1]): m[2] for m in re.finditer(r"^(\d)\. (.*)$", head, re.MULTILINE)}
    return owner, items


def test_runbook_owner_cutover_creates_the_identity_in_the_dashboard_first() -> None:
    """W18 fix round 3 (MUST 2): with sign-up closed the web app asks Supabase for a link with
    `shouldCreateUser: false`, so the owner's first email sign-in creates no identity and there is
    no `sub` to allow. Step 9ب creates the identity in the dashboard, allows its `sub`, updates the
    `yawmi-api` project, and only then does the owner ask for the link, in the browser they will use."""
    owner, items = _owner_cutover()
    assert sorted(items)[:4] == [1, 2, 3, 4], items
    first = items[1]
    assert "Authentication" in first and "Add user" in first and "Create new user" in first
    assert "Auto Confirm User" in first  # the email is confirmed at creation
    assert "لا «Send invitation»" in first  # an invitation link is not a link this browser started
    assert "المالك" in first
    assert "sub" in items[2] and "YAWMI_SIGNUP_ALLOWLIST" in items[2]
    assert "`yawmi-api`" in items[3]
    assert "`/login`" in items[4] and "المتصفح نفسه" in items[4]
    # the intro says why: no identity is created by a sign-in while sign-up is closed
    intro = owner.split("\n1. ", 1)[0]
    assert "shouldCreateUser" in intro
    # fix round 4 (no weakening): each refusal named where it happens
    assert "not_found" in intro  # link-user finds no account before the steps
    assert "signup_closed" in items[3]  # the server refuses the sub until the project is updated
    # the old story (try once, get refused, then read the sub) is gone
    assert "يُرفض بـ403 كما هو متوقع" not in owner
    assert "قد حاول الدخول مرة" not in owner
    # the link-user preview and run come after the four steps, with the same sub
    assert owner.index("YAWMI_SIGNUP_ALLOWLIST") < owner.index("link-user --user")
    assert "9ب" in RUNBOOK.split("## ملحق د", 1)[1]  # appendix د points back to it


RESTART_KEEPS_ENV = "إعادة تشغيل الحاوية لا تعيد قراءة البيئة"
PROJECT_UPDATE = "ثم تحديث المشروع بموافقة"
HEALTHY_AGAIN = "تعود الحاوية `healthy` وينجح فحص الخطوة 8"


def _flip_step(number: int) -> str:
    flip = RUNBOOK.split("**قلب التسجيل عند W21", 1)[1].split("\n\n", 1)[0]
    return flip.split(f"({number}) ", 1)[1].split(f"({number + 1}) ", 1)[0]


def test_runbook_applies_sign_up_variables_by_updating_the_project_not_by_a_restart() -> None:
    """W18 fix round 4 (MUST): a docker restart keeps the old environment. YAWMI_SIGNUP_ALLOWLIST
    and YAWMI_SIGNUP_OPEN reach yawmi-api the way every other variable does in this runbook: set in
    the project variables in the Hostinger interface, then the project is updated, with approval."""
    _, items = _owner_cutover()
    places = {"9ب item 3": items[3], "9ب item 6": items[6], "W21 flip (2)": _flip_step(2)}
    for where, text in places.items():
        assert "متغيرات مشروع `yawmi-api` في واجهة Hostinger" in text, where
        assert PROJECT_UPDATE in text, where
        assert RESTART_KEEPS_ENV in text, where
        assert HEALTHY_AGAIN in text, where
        assert "إعادة تشغيل حاوية" not in text and "تُعاد حاوية" not in text, where
    owner = _runbook_steps()[9].split("**9ب", 1)[1]
    assert "كل إعادة تشغيل فيها" not in owner


def _service_key_row() -> str:
    (row,) = [
        line for line in RUNBOOK.splitlines() if line.startswith("| `YAWMI_SUPABASE_SERVICE_KEY` |")
    ]
    return row


def _finish_deletions_when() -> str:
    return (
        "**متى يُشغَّل `finish-deletions`:**"
        + RUNBOOK.split("**متى يُشغَّل `finish-deletions`:**", 1)[1].split("```", 1)[0]
    )


def test_runbook_sets_the_service_key_by_a_project_update_before_finish_deletions() -> None:
    """W18 fix round 5 (SHOULD 4): every place that changes yawmi-api's environment says the same:
    project variables in Hostinger, then a project update with approval; a restart is not enough;
    healthy again and the step 8 check. The service key is in place before finish-deletions."""
    places = {"service key row": _service_key_row(), "finish-deletions": _finish_deletions_when()}
    for where, text in places.items():
        assert "متغيرات مشروع `yawmi-api` في واجهة Hostinger" in text, where
        assert PROJECT_UPDATE in text, where
        assert RESTART_KEEPS_ENV in text, where
        assert HEALTHY_AGAIN in text, where
        assert "إعادة تشغيل حاوية" not in text and "تُعاد حاوية" not in text, where
        assert "في بيئة الخادم" not in text, where
    assert "قبل `finish-deletions`" in _finish_deletions_when()
    # item 2 of 9ب points to item 3 for how the variable is set, instead of "in the environment"
    _, items = _owner_cutover()
    assert "في بيئة" not in items[2] and "البند 3" in items[2]


def _exchange_message(code: str) -> str:
    source = (REPO / "web" / "src" / "auth" / "exchange.ts").read_text(encoding="utf-8")
    match = re.search(rf"^\s*{code}: '([^']+)',$", source, re.MULTILINE)
    assert match, code
    return match[1]


def test_runbook_owner_link_request_waits_reads_the_logs_and_redoes_a_wrong_identity() -> None:
    """W18 fix round 5 (SHOULD 1, 2): Supabase sends one email a minute per address at most, and
    a repeat inside that gap shows the same notice without sending; the logs tell. A wrong address
    means the sub is of the wrong identity: item 1 again, then items 2 and 3 with the new sub. The
    403 branch quotes what the owner reads on screen, next to its code."""
    _, items = _owner_cutover()
    fourth = items[4]
    assert "دقيقة على الأقل" in fourth and "مرتين في الساعة" in fourth
    assert "لا يُرسل شيئاً" in fourth and "Auth Logs" in fourth
    assert "هوية خاطئة" in fourth and "(البند 1)" in fourth
    assert "البندان 2 و3 بمعرّفها الجديد" in fourth and "تحديث المشروع" in fourth
    on_screen = _exchange_message("signup_closed")
    assert f"«{on_screen}» (403 `signup_closed`)" in fourth


def test_runbook_9b_backup_and_rollback_name_the_backup_of_the_database_in_use() -> None:
    """W18 fix round 5 (SHOULD 3): the backup that 9ب takes and restores depends on YAWMI_DB_NAME
    at that time: step 1's raqib backup before step 16, a manual one as in step 13 (with its
    .sha256) restored as in step 17 after it."""
    owner = _runbook_steps()[9].split("**9ب", 1)[1]
    before = owner.split("نسخة احتياطية قبل التنفيذ", 1)[1].split("\n", 1)[0]
    rollback = owner.split("- **التراجع:**", 1)[1].split("\n", 1)[0]
    for where, text in {"backup": before, "rollback": rollback}.items():
        assert "YAWMI_DB_NAME" in text, where
        assert "قبل الخطوة 16" in text and "بعد الخطوة 16" in text, where
        assert "الخطوة 1 · نسخة احتياطية" in text, where
        assert "الخطوة 13 · نسخة احتياطية وبصمتها" in text and ".sha256" in text, where
    assert "الخطوة 17 · الاسترجاع من النسخة الاحتياطية" in rollback


def _table_row(name: str) -> str:
    (row,) = [line for line in RUNBOOK.splitlines() if line.startswith(f"| `{name}` |")]
    return row


def test_runbook_has_the_supabase_url_row_and_9b_sets_it() -> None:
    """PR 146 final review (MUST): all three compose files pass YAWMI_SUPABASE_URL to the API, and
    without it every account sign-in is refused (verify_supabase_token: "supabase is not
    configured", a 401 on the session exchange) while health and step 8 still pass."""
    row = _table_row("YAWMI_SUPABASE_URL")
    assert row.startswith("| `YAWMI_SUPABASE_URL` | `yawmi-api` |")
    assert "ليس سراً" in row and "متغير المستودع" in row
    assert "يُرفض كل دخول بحساب" in row and "الإقران" in row
    _, items = _owner_cutover()
    assert "`YAWMI_SUPABASE_URL`" in items[3] and "في التحديث نفسه" in items[3]
    fourth = items[4]
    assert f"«{_exchange_message('unauthorized')}»" in fourth
    assert "401" in fourth and "لا 403" in fourth and "`YAWMI_SUPABASE_URL`" in fourth


def test_runbook_owner_wrong_identity_is_deleted_before_the_right_one() -> None:
    """PR 146 final review (SHOULD 2): a confirmed identity for a mistyped address may belong to
    someone else: it is deleted first, and its sub does not stay on the allowlist."""
    _, items = _owner_cutover()
    fourth = items[4]
    deleted = fourth.index("تُحذف الهوية الخاطئة من Authentication ← Users")
    assert deleted < fourth.index("(البند 1)")
    assert "لا يبقى معرّفها في `YAWMI_SIGNUP_ALLOWLIST`" in fourth


def test_runbook_names_both_web_variables_and_has_the_captcha_row() -> None:
    """PR 146 final review (SHOULD 3): yawmi-web reads YAWMI_SUPABASE_ORIGIN and, since W18,
    YAWMI_AUTH_CAPTCHA (empty or exactly turnstile; anything else refuses to start)."""
    step = _runbook_steps()[11]
    assert "متغيرها الوحيد" not in step
    assert "`YAWMI_SUPABASE_ORIGIN`" in step and "`YAWMI_AUTH_CAPTCHA`" in step
    row = _table_row("YAWMI_AUTH_CAPTCHA")
    assert row.startswith("| `YAWMI_AUTH_CAPTCHA` | `yawmi-web` |")
    assert "`turnstile`" in row and "لا تقلع الحاوية" in row and "AUTH-EMAIL.md" in row


def test_runbook_signup_flip_has_a_rollback_and_a_failure_line() -> None:
    """PR 146 final review (SHOULD 4): step (2) of the flip says how to undo it (server first,
    then the web with the previous tag) and what a 403 after the web is out means."""
    second = _flip_step(2)
    back = second.split("**التراجع:**", 1)[1]
    assert "`YAWMI_SIGNUP_OPEN=false`" in back and PROJECT_UPDATE in back and HEALTHY_AGAIN in back
    assert back.index("`YAWMI_SIGNUP_OPEN=false`") < back.index("11ج")
    assert "وسم `web-v` السابق" in back
    assert "**وإن ظهر 403 `signup_closed` لعنوان جديد بعد نشر الويب:**" in second
    assert "مشروع `yawmi-api` لم يُحدَّث" in second


def test_runbook_loader_5_role_drop_uses_a_named_dollar_quote_fed_safely() -> None:
    """PR 146 final review (SHOULD 5): `$$` inside `psql -c "…"` is the shell's PID. The DO block
    uses a named quote, and the SQL is fed by -f or a quoted heredoc, never by -c."""
    step = RUNBOOK.split("**4د ·", 1)[1].split("الملاذ الأخير", 1)[1]
    clear = step.split("\n  2. ", 1)[1].split("\n  3. ", 1)[0]
    assert "DO $drop$ BEGIN" in clear and "END $drop$;" in clear
    assert "$$" not in clear
    assert "<<'SQL'" in clear and "`-f`" in clear and "لا بـ`-c`" in clear


def test_runbook_owner_link_request_has_a_failure_path_and_a_plain_browser_tab() -> None:
    """W18 fix round 4 (SHOULD 3, 4): item 4 says what to check when no email comes or the server
    refuses, and that the link is asked and opened in a plain browser tab, not the home-screen icon."""
    _, items = _owner_cutover()
    fourth = items[4]
    assert "Authentication ← Users" in fourth and "حرفاً حرفاً" in fourth and "Confirmed" in fourth
    assert "403 `signup_closed`" in fourth and "متغيرات المشروع" in fourth
    assert "لا يُكتب شيء" in fourth and "يُعاد الطلب" in fourth
    assert "تبويب عادي" in fourth and "لا من أيقونة الشاشة الرئيسية" in fourth and "11و" in fourth


def test_runbook_9b_says_item_1_for_the_list_and_names_the_backup_step_in_full() -> None:
    """W18 fix round 4 (SHOULD 5): «الخطوة 1» in 9ب is always the backup step, written in full."""
    owner = _runbook_steps()[9].split("**9ب", 1)[1]
    assert "قبل البند 1" in owner.split("\n1. ", 1)[0]
    mentions = re.findall(r"الخطوة 1(?!\d)(.{0,16})", owner)
    assert mentions, owner[:200]
    for after in mentions:
        assert after.startswith(" · نسخة احتياطية"), after


def test_runbook_owner_cutover_says_an_early_link_request_sends_nothing() -> None:
    """A link asked before step 1 gets the neutral answer (the form does not say whether an address
    has an account) and no email: the runbook says so, so the wait is not mistaken for a delay."""
    owner, _ = _owner_cutover()
    assert "إن كان للعنوان حساب فقد أُرسل رابط الدخول" in owner


def test_runbook_signup_flip_names_the_api_container_the_static_head_and_the_old_token() -> None:
    flip = RUNBOOK.split("**قلب التسجيل عند W21", 1)[1].split("\n\n", 1)[0]
    assert "حاوية الواجهة" not in flip  # the variable is read by yawmi-api, not the web container
    assert "حاوية `yawmi-api`" in flip
    assert "head.ts" in flip and "og:" in flip  # the tags come from script until prerendered
    after = RUNBOOK.split("**قلب التسجيل عند W21", 1)[1]
    assert "رمز وصول Supabase" in after  # a deleted account can come back empty


def test_runbook_signup_flip_also_rebuilds_the_web_with_the_repository_variable() -> None:
    """W18 fix round 3 (SHOULD 2): the web build bakes VITE_SIGNUP_OPEN from the repository
    variable YAWMI_SIGNUP_OPEN (web-image.yml). Flipping the server alone leaves the web asking
    for links with shouldCreateUser false, so a new address still gets no identity."""
    flip = RUNBOOK.split("**قلب التسجيل عند W21", 1)[1].split("\n\n", 1)[0]
    assert "المتغير يقرؤه الخادم لا حاوية الويب" not in flip  # half true: the build reads it too
    assert "متغير المستودع `YAWMI_SIGNUP_OPEN=true`" in flip
    assert "VITE_SIGNUP_OPEN" in flip and "web-image.yml" in flip
    assert "web-v" in flip and "11أ" in flip and "بموافقة المالك" in flip
    # the server opens first, then the web: a web that creates identities the API still refuses
    # would turn every new sign-up into a 403
    assert flip.index("حاوية `yawmi-api`") < flip.index("web-v")
    build = next(p for p in RUNBOOK.split("\n\n") if "تُبنى الصورة بمتغيرات المستودع" in p)
    assert "`YAWMI_SIGNUP_OPEN`" in build


def test_runbook_tells_every_new_owned_table_to_grant_the_deletion_role() -> None:
    appendix = RUNBOOK.split("## ملحق د", 1)[1]
    assert "GRANT DELETE ON yawmi." in appendix and "GRANT SELECT (user_id)" in appendix
    assert "0020" in appendix


def test_runbook_carries_no_ip_no_key_prefix_and_no_carriage_return() -> None:
    assert "\r" not in RUNBOOK
    assert not check_compose._IPV4.search(RUNBOOK)
    assert not check_compose._API_KEY_PREFIX.search(RUNBOOK)


def test_runbook_puts_loader_2_after_the_w9_tables_and_after_loader_1() -> None:
    steps = _runbook_steps()
    assert "الخطوة 2" in steps[4] and "W9" in steps[4]
    assert "الخطوة 3" in steps[4]
    assert "raqib.notion_milestones" in RUNBOOK and "raqib.notion_cards" in RUNBOOK
    assert "لا يُشغَّل قبل جدولَي W9" in RUNBOOK
    table = RUNBOOK.split("## 1. الترتيب", 1)[1].split("## الخطوة 0", 1)[0]
    rows = {int(m[1]): m[0] for m in re.finditer(r"^\| (\d+) \|.*$", table, re.MULTILINE)}
    assert "W9-loader-1-tables" in rows[2]
    assert "yawmi-db-1-schema.yml" in rows[3]
    assert "yawmi-db-2-role.yml" in rows[4]
    assert "بعد الخطوتين 2 و3" in rows[4]


def test_runbook_says_a_service_token_is_cut_off_by_revoke_at_once() -> None:
    """R-handover M-8: the server checks a service token's device row on every request."""
    assert "فـ`yawmi-admin revoke` يقطعه فوراً" in RUNBOOK
    assert "`yawmi-admin revoke --id <معرّف جهاز الخدمة>` يقطعه فوراً" in _runbook_steps()[10]
    assert "السبيل الوحيد لإبطاله" not in RUNBOOK


def test_runbook_step_4_separates_verification_only_failures_from_failures_that_change_nothing() -> (
    None
):
    body = _runbook_steps()[4]
    marker = "yawmi_api password synced"  # the last step that changes anything (W1: no seed step)
    assert f"بعد سطر `yawmi-loader: {marker}`" in body
    after = body.split(f"بعد سطر `yawmi-loader: {marker}`", 1)[1]
    assert "فشل تحقق فقط" in after and "التغييرات مثبتة" in after
    assert "فيتخطى `0002`" in after  # and what to do: fix the cause, re-run the same loader


def test_runbook_documents_how_the_password_is_kept_out_of_logs() -> None:
    fixed_rules = RUNBOOK.split("### متغيرات المشروع", 1)[0]
    for setting in ("log_statement", "log_min_error_statement", "log_min_duration_statement"):
        assert setting in fixed_rules
    assert "ALTER ROLE yawmi_api PASSWORD" in fixed_rules
    assert "permission denied to set parameter" in fixed_rules


def test_runbook_creates_the_external_secrets_volume_before_loader_1() -> None:
    body = _runbook_steps()[3]
    assert body.index("docker volume create yawmi_secrets") < body.index("3ب")
    assert "docker volume rm yawmi_secrets" in body
    assert "external: true" in RUNBOOK.split("### متغيرات المشروع", 1)[0]


def test_runbook_counts_two_new_projects_not_three() -> None:
    assert "مشروعان جديدان مستقلان" in RUNBOOK
    assert "ثلاثة مشاريع" not in RUNBOOK


def test_runbook_step_6_ends_with_docker_logout_after_the_pull() -> None:
    body = _runbook_steps()[6]
    assert body.index("docker pull") < body.index("docker logout ghcr.io")
    sub_steps = re.findall(r"^(\d)\. ", body, re.MULTILINE)
    last = body.split(f"\n{sub_steps[-1]}. ", 1)[1]
    assert last.startswith("**آخر خطوة فرعية") and "docker logout ghcr.io" in last


def test_runbook_pulls_and_requires_the_web_image_before_the_project_is_created() -> None:
    # The compose file holds both services, so a project created from it needs both private
    # images already on the server (the login is closed again right after step 6).
    steps = _runbook_steps()
    assert "yawmi-web" in steps[6]
    assert "yawmi-web" in steps[7]
    row_7 = next(line for line in RUNBOOK.splitlines() if line.startswith("| 7 |"))
    assert "yawmi-web" in row_7


# --- the yawmi-web service and its image workflow ------------------------------------------------

WEB_WORKFLOW_PATH = REPO / ".github" / "workflows" / "web-image.yml"


def test_web_service_is_hardened_and_routed_after_the_api() -> None:
    data = _yaml(API_COMPOSE)
    service = data["services"]["yawmi-web"]
    assert re.fullmatch(r"ghcr\.io/nexgen94/yawmi-web:\d+\.\d+\.\d+", service["image"])
    assert service["read_only"] is True
    assert service["tmpfs"] == ["/tmp"]
    assert service["cap_drop"] == ["ALL"]
    assert "no-new-privileges:true" in service["security_opt"]
    for absent in ("volumes", "env_file", "ports", "privileged", "user"):
        assert absent not in service, absent
    # PR 75 (web sign-in, lead decision): one optional variable, the Supabase origin that the
    # image adds to the CSP connect-src at start; nothing else reaches the web container.
    # W18 fix round 1 added the CAPTCHA flag (W17): the web container reads both at start; no secret.
    assert service["environment"] == {
        "YAWMI_SUPABASE_ORIGIN": "${YAWMI_SUPABASE_ORIGIN:-}",
        "YAWMI_AUTH_CAPTCHA": "${YAWMI_AUTH_CAPTCHA:-}",
    }
    assert service["networks"] == ["n8n"]
    labels = _labels(service)
    assert labels["traefik.http.routers.yawmi-web.priority"] == "1"
    assert labels["traefik.http.services.yawmi-web.loadbalancer.server.port"] == "8080"
    api = _labels(data["services"]["yawmi-api"])
    assert int(api["traefik.http.routers.yawmi-api.priority"]) > 1


def test_web_workflow_is_pinned_least_privilege_and_has_no_expressions_in_scripts() -> None:
    text = WEB_WORKFLOW_PATH.read_text(encoding="utf-8")
    uses = re.findall(r"uses:\s*(\S+)", text)
    assert uses
    for ref in uses:
        assert re.fullmatch(r"[\w./-]+@[0-9a-f]{40}", ref), ref
    data = _yaml(WEB_WORKFLOW_PATH)
    assert data["permissions"] == {"contents": "read"}
    assert data["jobs"]["image"]["permissions"] == {"contents": "read", "packages": "write"}
    for step in data["jobs"]["image"]["steps"]:
        assert "${{" not in step.get("run", ""), step.get("name")
    assert ":latest" not in text


def test_web_workflow_only_publishes_tags_that_are_on_main_and_checks_the_running_image() -> None:
    text = WEB_WORKFLOW_PATH.read_text(encoding="utf-8")
    assert "fetch-depth: 0" in text
    assert "merge-base --is-ancestor" in text and "origin/main" in text
    assert "--cap-drop ALL" in text and "--security-opt no-new-privileges:true" in text
    assert "State.Health.Status" in text and "healthy" in text
    assert "--ignore-scripts" not in text  # the install flag belongs to the Dockerfile only
    for needle in ("gzip", "nosniff", "no-referrer", "/sw.js", "immutable"):
        assert needle in text, needle
    docker = (REPO / "web" / "Dockerfile").read_text(encoding="utf-8")
    assert "npm ci --ignore-scripts" in docker
    assert "127.0.0.1:8080/healthz" in docker


def test_gitignore_keeps_env_variants_and_key_files_out() -> None:
    """M-6: `.env.local`, `.env.production`, `vapid.key` and the like are never committed."""
    lines = (REPO / ".gitignore").read_text(encoding="utf-8").splitlines()
    for pattern in (".env", ".env.*", "*.pem", "*.key"):
        assert pattern in lines


# --- D-5, D-6, D-7: one tag, no pull, required host and resolver ----------------------------------


def test_api_compose_never_pulls_either_image() -> None:
    """D-6: the images are private and compose must not try to pull them after `docker logout`."""
    services = _yaml(API_COMPOSE)["services"]
    assert {name: s.get("pull_policy") for name, s in services.items()} == {
        "yawmi-api": "never",
        "yawmi-web": "never",
    }


def test_api_host_and_cert_resolver_are_required_wherever_they_are_used() -> None:
    text = API_COMPOSE.read_text(encoding="utf-8")
    for name, guarded in (("YAWMI_API_HOST", API_HOST), ("TRAEFIK_CERT_RESOLVER", CERT_RESOLVER)):
        uses = re.findall(r"\$\{" + name + r"[^}]*\}", text)
        assert len(uses) == 3, name
        assert set(uses) == {guarded}, name
    services = _yaml(API_COMPOSE)["services"]
    for service, router in (
        ("yawmi-api", "yawmi-api"),
        ("yawmi-api", "yawmi-pair"),
        ("yawmi-web", "yawmi-web"),
    ):
        labels = _labels(services[service])
        assert labels[f"traefik.http.routers.{router}.tls.certresolver"] == CERT_RESOLVER
        assert f"Host(`{API_HOST}`)" in labels[f"traefik.http.routers.{router}.rule"]


def test_the_keygen_runs_the_same_api_image_tag_as_the_api_project() -> None:
    """D-5: one image is built from main; a second tag would exist only if pushed again."""
    api_image = _yaml(API_COMPOSE)["services"]["yawmi-api"]["image"]
    keygen_image = _yaml(KEYGEN)["services"]["yawmi-vapid-keygen"]["image"]
    assert keygen_image == api_image
    tags = set(
        re.findall(r"ghcr\.io/nexgen94/yawmi-api:(\S+)", API_COMPOSE.read_text(encoding="utf-8"))
    )
    tags |= set(
        re.findall(r"ghcr\.io/nexgen94/yawmi-api:(\S+)", KEYGEN.read_text(encoding="utf-8"))
    )
    assert len(tags) == 1


# --- the runbook lines of the final review (D-1 … D-10, I-13(b)) ----------------------------------

_SECOND_PERSON = re.compile(
    r"(?<![\u0621-\u064a])(أنت|انت|عليك|لديك|عندك|يمكنك|تأكد|تأكدي|اكتب|اكتبي|شغّل|شغل|افتح|"
    r"افتحي|انتظر|انتظري|احذف|احذفي|أرسل|ارسل|أرسلي|نفّذ|نفذ|نفّذي|استخدم|استخدمي|انظر|انظري)(?![\u0621-\u064a])"
)


def test_runbook_role_check_expects_postgres_booleans_as_t_and_f() -> None:
    """D-1: concat_ws prints booleans with their output function: `f`/`t`, not false/true."""
    body = _runbook_steps()[4]
    assert "yawmi-verify api_role=f,f,f,5,t" in body
    assert "api_role=false" not in RUNBOOK


def test_runbook_loader_1_lists_the_two_already_exists_notices() -> None:
    """D-2: loader 1 creates the schema and ledger, then 0001 creates them again IF NOT EXISTS."""
    body = _runbook_steps()[3]
    assert 'NOTICE:  schema "yawmi" already exists, skipping' in body
    assert 'NOTICE:  relation "schema_migrations" already exists, skipping' in body


def test_runbook_has_a_curl_smoke_test_after_pairing_that_ends_with_the_cli_revoke() -> None:
    """D-3 and C-1(c): the first real request is the operator's, with expected outputs."""
    body = _runbook_steps()[9]
    smoke = body.split("9أ", 1)[1]
    for marker in (
        "/v1/devices/pair",
        "access_token",
        "/v1/today",
        "/v1/events",
        '{"accepted":1,"duplicates":0}',
        '{"accepted":0,"duplicates":1}',
        "/v1/habits",
        "yawmi-admin revoke --id",
    ):
        assert marker in smoke, marker
    assert smoke.index("/v1/today") < smoke.index("/v1/events") < smoke.index("/v1/habits")
    assert smoke.index("/v1/habits") < smoke.index("yawmi-admin revoke --id")
    assert "يُدخل المالك الكود في التطبيق" not in RUNBOOK  # there is no pairing screen yet


def test_runbook_issues_a_service_token_only_on_demand_for_one_hour() -> None:
    """D-4: no standing year-long token; revocation goes through the CLI (I-2)."""
    body = _runbook_steps()[10]
    assert "--ttl-hours 1" in body
    assert "--ttl-hours 8760" not in RUNBOOK
    assert "عند الحاجة" in body
    row_10 = next(line for line in RUNBOOK.splitlines() if line.startswith("| 10 |"))
    assert "ولإبطال الأجهزة" not in row_10
    assert "yawmi-admin revoke" in RUNBOOK.split("**11و", 1)[1]
    assert "برمز الخدمة (الخطوة 10)" not in RUNBOOK


def test_runbook_checks_the_web_container_and_reads_404_not_502_for_an_unhealthy_api() -> None:
    """D-8."""
    steps = _runbook_steps()
    assert "docker ps --filter name=yawmi-web" in steps[7]
    assert "yawmi-web Up … (healthy)" in steps[7]
    failure = steps[8].split("**إن فشل:**", 1)[1]
    assert "502` ← الحاوية ليست `healthy`" not in failure
    assert "nginx" in failure and "404" in failure
    assert "`main`" in RUNBOOK.split("**11أ", 1)[1].split("**11ب", 1)[0]
    assert "`main`" in steps[5]


def test_runbook_step_0_checks_the_raqib_network_volume_and_superuser() -> None:
    """D-10."""
    body = _runbook_steps()[0]
    assert "docker network inspect raqib_internal" in body
    assert "docker volume inspect raqib_secrets" in body
    assert "rolsuper" in body and "raqib_admin" in body


def test_runbook_proves_the_pairing_rate_limit_once() -> None:
    """I-13(b): 20 quick wrong codes must meet 429 at Traefik."""
    body = _runbook_steps()[8]
    assert "/v1/devices/pair" in body
    assert "seq 1 20" in body
    assert "429" in body


def test_runbook_step_3_rollback_removes_the_stopped_loader_project() -> None:
    rollback = _runbook_steps()[3].split("**التراجع**", 1)[1]
    assert "yawmi-loader" in rollback


def test_runbook_names_one_api_tag_for_push_and_says_compose_never_pulls() -> None:
    """D-5 and D-6."""
    # The old assertions here said the runbook must NOT name 0.2.0, which pinned the runbook to the
    # first tag while the compose files moved on (R-handover m-17): the runbook now names the tag
    # the compose files run, and no other.
    tag = re.findall(
        r"ghcr\.io/nexgen94/yawmi-api:(\d+\.\d+\.\d+)", API_COMPOSE.read_text(encoding="utf-8")
    )
    assert len(tag) == 1
    assert f"api-v{tag[0]}" in RUNBOOK
    assert f"yawmi-api:{tag[0]}" in RUNBOOK
    others = set(re.findall(r"yawmi-api:(\d+\.\d+\.\d+)", RUNBOOK)) | set(
        re.findall(r"api-v(\d+\.\d+\.\d+)", RUNBOOK)
    )
    assert others == {tag[0]}
    assert "pull_policy: never" in _runbook_steps()[6]


def test_the_package_version_is_the_api_image_tag_and_the_runbook_says_where_the_jwt_secret_comes_from() -> (
    None
):
    """R-handover m-17: pyproject, `yawmi.__version__` and the compose tag were three different numbers."""
    import tomllib

    import yawmi

    tag = re.findall(
        r"ghcr\.io/nexgen94/yawmi-api:(\d+\.\d+\.\d+)", API_COMPOSE.read_text(encoding="utf-8")
    )
    project = tomllib.loads((REPO / "api" / "pyproject.toml").read_text(encoding="utf-8"))
    assert project["project"]["version"] == yawmi.__version__ == tag[0]
    # the Hostinger files read the secret from the volume; the runbook says how the file comes to be
    assert "/run/yawmi/yawmi_jwt_secret" in RUNBOOK
    assert "yawmi_jwt_secret" in RUNBOOK.split("## 1. الترتيب", 1)[0]


def test_runbook_lines_added_by_the_final_review_address_no_one() -> None:
    hits = _SECOND_PERSON.findall(RUNBOOK)
    assert hits == []


# --- ci (D-9, M-9) -------------------------------------------------------------------------------


def test_api_image_workflow_only_publishes_tags_that_are_on_main() -> None:
    """D-9: a tag on an unreviewed branch must never publish an API image."""
    assert "fetch-depth: 0" in WORKFLOW
    assert "merge-base --is-ancestor" in WORKFLOW and "origin/main" in WORKFLOW
    assert WORKFLOW.index("merge-base --is-ancestor") < WORKFLOW.index("docker build")
    assert WORKFLOW.index("merge-base --is-ancestor") < WORKFLOW.index("docker push")


def test_web_tests_workflow_installs_without_running_package_scripts() -> None:
    """M-9: like the Dockerfile, CI never runs install scripts of the app's dependencies."""
    text = (REPO / ".github" / "workflows" / "web-tests.yml").read_text(encoding="utf-8")
    installs = re.findall(r"run: (npm ci[^\n]*)", text)
    assert installs and all(line == "npm ci --ignore-scripts" for line in installs), installs


# --- loader 3 and the frozen loaders 1 and 2 (desktop web round, task 2) -----------------------


def test_loader_3_fits_the_manager_limit_and_is_lf() -> None:
    raw = LOADER_3.read_bytes()
    assert b"\r" not in raw
    assert len(raw.decode("utf-8")) <= 8192


def test_build_loaders_check_matches_all_committed_loaders() -> None:
    """Specification change (0005): the generator writes seven files now: loader 5, its backup
    and its checks. Specification change (0006): eight, with loader 6 (the mirror is the owner's)."""
    assert build_loaders.main(["--check"]) == 0
    assert set(build_loaders.build(build_loaders.DEFAULT_MIGRATIONS)) == {
        build_loaders.LOADER_1,
        build_loaders.LOADER_2,
        build_loaders.LOADER_3,
        build_loaders.LOADER_4,
        build_loaders.LOADER_5,
        build_loaders.LOADER_5_VERIFY,
        build_loaders.LOADER_5_BACKUP,
        build_loaders.LOADER_6,
    }


def test_loader_3_requires_0002_and_applies_0003_with_its_ledger_row() -> None:
    script = _script(LOADER_3)
    assert "0002_yawmi_role.sql is not applied" in script
    assert "0003_yawmi_web.sql" in script
    assert "yawmi_api_pw" not in script  # it never generates or reads the password


# Specification change (0005): loader 2 left this list. Specification change (W1, D-102): the
# system habits are gone, so loader 2 carries no seed at all.
# The loaders are pinned to a fixed commit, not to origin/main: a comparison with main compares a
# change with itself once it is merged, and can never fail (or, as the loader 2 rule did after
# the tenancy merge, never pass). 968057a is release api 0.3.1, the last commit before 0005.
LOADER_BASELINE_REF = "968057a"


def _baseline_git() -> str:
    """git, with `LOADER_BASELINE_REF` resolvable; a skip without git or history locally, a
    failure in CI (which checks out with fetch-depth: 0)."""
    git = shutil.which("git")
    if git is None:
        pytest.skip("no git on this machine")
    ref = subprocess.run(
        [git, "-C", str(REPO), "rev-parse", "--verify", "-q", f"{LOADER_BASELINE_REF}^{{commit}}"],
        check=False,
        capture_output=True,
        text=True,
    )
    if ref.returncode != 0:
        if os.environ.get("CI"):
            pytest.fail(f"{LOADER_BASELINE_REF} is missing: the checkout needs full history")
        pytest.skip(f"{LOADER_BASELINE_REF} is not available (shallow checkout)")
    return git


@pytest.mark.parametrize("path", [LOADER_1, LOADER_3], ids=lambda p: p.name)
def test_loaders_1_and_3_are_byte_identical_to_the_baseline(path: Path) -> None:
    git = _baseline_git()
    result = subprocess.run(
        [git, "-C", str(REPO), "diff", "--exit-code", LOADER_BASELINE_REF, "--", str(path)],
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout[:300]


def _grants_run_outside_the_todo_branch(script: str) -> bool:
    """True when the grants file is applied after `\\endif`, in its own transaction."""
    return bool(
        re.search(r"^\\endif\nBEGIN;\n\\i /tmp/grants\.sql\nCOMMIT;\n", script, re.MULTILINE)
    )


def test_loader_3_runs_the_grants_block_outside_the_not_yet_applied_branch() -> None:
    script = _script(LOADER_3)
    assert _grants_run_outside_the_todo_branch(script)
    assert script.count("grants.sql") == 3  # cut, test for emptiness, applied
    # the same script with the block moved inside the branch is recognised as wrong
    block = "BEGIN;\n\\i /tmp/grants.sql\nCOMMIT;\n"
    moved = script.replace(block, "").replace("\\else\n", block + "\\else\n", 1)
    assert not _grants_run_outside_the_todo_branch(moved)


def test_runbook_says_loader_3_runs_after_any_reapplication_of_loader_2() -> None:
    assert "بعد أي إعادة تطبيق للمحمّل 2 يُشغَّل المحمّل 3" in RUNBOOK


def _load_dsn_parts() -> dict[str, str]:
    url = urlsplit(os.environ["TEST_DATABASE_URL"])
    return {
        "PGHOST": url.hostname or "127.0.0.1",
        "PGPORT": str(url.port or 5432),
        "PGUSER": url.username or "postgres",
        "PGDATABASE": url.path.lstrip("/") or "raqib",
    }


def _run_loader_3(
    tmp_path: Path, script: str, compose: Path = LOADER_3, key: str = "0003"
) -> subprocess.CompletedProcess[str]:
    """Run a loader's real shell script with psql, paths rewritten to a scratch directory.

    Only paths and the admin password source change; every line of SQL runs as committed.
    """
    sh, psql = shutil.which("sh"), shutil.which("psql")
    if sh is None or psql is None:
        if os.environ.get("CI"):
            pytest.fail("sh and psql are required to run the loader script in CI")
        pytest.skip("sh or psql is not on PATH")
    (tmp_path / "in").mkdir(exist_ok=True)
    (tmp_path / "tmp").mkdir(exist_ok=True)
    blob = _payload_text(compose.read_text(encoding="utf-8"), key)
    (tmp_path / "in" / f"{key}.b64").write_text(blob, encoding="utf-8", newline="\n")
    local = (
        script.replace("/yawmi/in/", "in/")
        .replace("/tmp/", "tmp/")
        .replace('PGPASSWORD="$(cat /run/raqib/admin_pw)"', "PGPASSWORD=unused")
        .replace("until pg_isready -q", "until true")
    )
    (tmp_path / "load.sh").write_text(local, encoding="utf-8", newline="\n")
    env = {**os.environ, **_load_dsn_parts()}
    return subprocess.run(
        [sh, "load.sh"], cwd=tmp_path, env=env, check=False, capture_output=True, text=True
    )


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_3_script_restores_the_delete_grants_after_0002_is_reapplied(
    tmp_path: Path,
) -> None:
    import asyncpg
    from test_migrations import _has, _reapply_0002, _reset  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(stub)
        await _reset(conn)
        # Specification change (0006): through 0005, the state whose grants loader 3 verifies as
        # yawmi_api. From 0006 on yawmi_api reads no mirror, so the committed script is only run
        # after its own grants block (which gives the view back, then loader 6 takes it again),
        # and the deliberately broken copy below, which skips that block, has nothing to read.
        await _migrate_up_to(dsn, tmp_path, "0005_accounts_tenancy.sql")
        script = _script(LOADER_3)
        await _reapply_0002(conn)
        assert not await _has(conn, "yawmi.ai_memory", "DELETE")
        # a copy with the grants moved inside the branch leaves them missing: the check bites
        block = "BEGIN;\n\\i /tmp/grants.sql\nCOMMIT;\n"
        broken = script.replace(block, "").replace("\\else\n", block + "\\else\n", 1)
        # 0003 is recorded, so the branch body is skipped and the moved block never runs
        result = _run_loader_3(tmp_path, broken)
        assert result.returncode == 0, result.stderr
        assert "already applied, skipped" in result.stdout
        assert not await _has(conn, "yawmi.ai_memory", "DELETE")
        # the committed script restores them, and as yawmi_api the deletes work
        result = _run_loader_3(tmp_path, script)
        assert result.returncode == 0, result.stderr
        assert "grants re-asserted" in result.stdout
        assert "denied_probes=3/3" in result.stderr + result.stdout
        for table in ("ai_memory", "indicators"):
            assert await _has(conn, f"yawmi.{table}", "DELETE")
            await conn.execute("SET ROLE yawmi_api")
            try:
                await conn.execute(f"DELETE FROM yawmi.{table} WHERE false")
            finally:
                await conn.execute("RESET ROLE")
        # and a second run in a row changes nothing and still succeeds
        again = _run_loader_3(tmp_path, script)
        assert again.returncode == 0, again.stderr
    finally:
        await conn.execute("RESET ROLE")
        await conn.close()


# --- loader 4: migration 0004 (local goals) ---------------------------------------------------

GOALS_DELETABLE = (
    "outcomes",
    "cycles",
    "cards",
    "card_outcomes",
    "milestones",
    "milestone_cards",
    "kpis",
    "kpi_readings",
    "goal_ref_map",
)
GOALS_LOGS = ("goal_changes", "import_runs", "import_items")
GOALS_SQL = REPO / "api" / "db" / "migrations" / "0004_local_goals.sql"


def test_loader_4_exists_fits_the_manager_limit_and_is_lf() -> None:
    raw = LOADER_4.read_bytes()
    assert b"\r" not in raw
    assert len(raw.decode("utf-8")) <= 8192
    assert check_compose.check_text(raw.decode("utf-8")) == []


def test_loader_4_payload_is_the_minified_0004_and_its_sha256_is_checked_first() -> None:
    text = LOADER_4.read_text(encoding="utf-8")
    expected = build_loaders.sha256(
        build_loaders.minify_sql(GOALS_SQL.read_text(encoding="utf-8"), GOALS_SQL.name).encode()
    )
    assert build_loaders.embedded_hashes(text) == {"0004": (expected, expected)}
    script = _script(LOADER_4)
    assert script.index(f"printf '%s  %s\\n' {expected} /tmp/0004.sql | sha256sum -c -") < (
        script.index("$PSQL")
    )


def test_loader_4_requires_0003_applies_0004_with_its_ledger_row_and_never_reads_secrets() -> None:
    script = _script(LOADER_4)
    assert "0003_yawmi_web.sql is not applied: run loader 3 first" in script
    assert script.index("is not applied: run loader 3 first") < script.index("\\i /tmp/0004.sql")
    branch = script.split("\\if :todo\n", 1)[1].split("\\else\n", 1)[0]
    assert branch.index("BEGIN;") < branch.index("\\i /tmp/0004.sql")
    assert branch.index("\\i /tmp/0004.sql") < branch.index(
        "INSERT INTO yawmi.schema_migrations (filename) VALUES ('0004_local_goals.sql')"
    )
    assert branch.rstrip().endswith("\\echo yawmi-loader: applied 0004_local_goals.sql")
    assert "0004_local_goals.sql already applied, skipped" in script
    assert "yawmi_api_pw" not in script
    data = _yaml(LOADER_4)
    assert not [v for v in data["services"]["yawmi-loader"]["volumes"] if "yawmi_secrets" in v]
    assert "yawmi_secrets" not in LOADER_4.read_text(encoding="utf-8")


def test_loader_4_reasserts_0004_grants_on_every_run_outside_the_todo_branch() -> None:
    script = _script(LOADER_4)
    assert _grants_run_outside_the_todo_branch(script)
    assert "sed -n '/^REVOKE ALL ON$/,$p' /tmp/0004.sql > /tmp/grants.sql" in script
    assert script.count("grants.sql") == 3  # cut, test for emptiness, applied
    block = "BEGIN;\n\\i /tmp/grants.sql\nCOMMIT;\n"
    moved = script.replace(block, "").replace("\\else\n", block + "\\else\n", 1)
    assert not _grants_run_outside_the_todo_branch(moved)


def test_loader_4_grant_cut_is_exactly_the_grant_section_of_0004() -> None:
    """What the loader's sed keeps from the packed 0004: one REVOKE, both GRANTs, nothing else."""
    lines = build_loaders.minify_sql(GOALS_SQL.read_text(encoding="utf-8")).split("\n")
    assert lines.count("REVOKE ALL ON") == 1  # the cut has exactly one place to start
    cut = "\n".join(lines[lines.index("REVOKE ALL ON") :])
    assert "CREATE" not in cut and "ALTER" not in cut and "DROP" not in cut
    assert "GRANT SELECT, INSERT, UPDATE ON" in cut
    delete_block = cut.split("GRANT DELETE ON\n", 1)[1].split("TO yawmi_api;", 1)[0]
    granted = sorted(name.rstrip(",") for name in delete_block.split())
    assert granted == sorted(f"yawmi.{t}" for t in GOALS_DELETABLE)


def test_loader_4_verifies_the_delete_grants_and_denied_probes_read_only() -> None:
    script = _script(LOADER_4)
    verify = script.split("grants re-asserted", 1)[1]
    for table in GOALS_DELETABLE + GOALS_LOGS:
        assert f"'yawmi.{table}'" in verify, table
    assert "has_table_privilege('yawmi_api'" in verify
    assert "yawmi-verify delete_grants=" in verify
    for log in GOALS_LOGS:
        assert f"DELETE FROM yawmi.{log} WHERE false" in verify
    assert "SELECT 1 FROM yawmi.schema_migrations" in verify
    assert "yawmi-verify schema_tables=" in verify
    assert "yawmi-verify migrations=" in verify
    assert verify.index("SET ROLE yawmi_api;") < verify.index("denied_probes")
    assert "RESET ROLE;" in verify
    for word in ("INSERT", "UPDATE yawmi", "CREATE ", "ALTER ", "DROP "):
        assert word not in verify, word


def test_runbook_has_loader_4_after_loader_3_and_says_rerun_it_after_loader_2() -> None:
    assert "yawmi-db-4-goals.yml" in RUNBOOK
    assert "بعد أي إعادة تطبيق للمحمّل 2 يُشغَّل المحمّل 4" in RUNBOOK
    body = _runbook_steps()[4]
    four = body.split("**4ج", 1)[1]
    assert body.index("**4ب") < body.index("**4ج")
    assert APPROVAL in four and "التراجع" in four
    for line in (
        "yawmi-loader: applied 0004_local_goals.sql",
        "yawmi-loader: grants re-asserted",
        (
            "yawmi-verify migrations=0001_yawmi_schema.sql,0002_yawmi_role.sql,"
            "0003_yawmi_web.sql,0004_local_goals.sql"
        ),
        "yawmi-verify schema_tables=35",
        "yawmi-verify delete_grants=9/9 logs=0/3",
        "yawmi-verify denied_probes=5/5",
        "0004_local_goals.sql already applied, skipped",
        "2026-11-21",
    ):
        assert line in four, line
    row_4 = next(line for line in RUNBOOK.splitlines() if line.startswith("| 4 |"))
    assert "yawmi-db-4-goals.yml" in row_4


async def _migrate_up_to(dsn: str, tmp_path: Path, last: str) -> None:
    from test_migrations import migrate  # type: ignore[import-not-found]

    upto = tmp_path / "migrations"
    upto.mkdir()
    for path in sorted((REPO / "api" / "db" / "migrations").glob("*.sql")):
        if path.name <= last:
            shutil.copyfile(path, upto / path.name)
    await migrate(dsn, {"yawmi_api_pw": "x" * 16}, migrations_dir=upto)


def _run_loader_4(tmp_path: Path, script: str) -> subprocess.CompletedProcess[str]:
    work = tmp_path / "run"
    work.mkdir(exist_ok=True)
    return _run_loader_3(work, script, LOADER_4, "0004")


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_4_script_refuses_to_run_before_0003(tmp_path: Path) -> None:
    import asyncpg
    from test_migrations import _reset  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(stub)
        await _reset(conn)
        await _migrate_up_to(dsn, tmp_path, "0002_yawmi_role.sql")
        result = _run_loader_4(tmp_path, _script(LOADER_4))
        assert result.returncode != 0
        assert "0003_yawmi_web.sql is not applied: run loader 3 first" in result.stderr
        assert await conn.fetchval("SELECT to_regclass('yawmi.outcomes')") is None
        assert not await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0004_local_goals.sql'"
        )
    finally:
        await conn.close()


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_4_script_applies_once_skips_after_and_restores_grants_after_0002(
    tmp_path: Path,
) -> None:
    import asyncpg
    from test_migrations import _has, _reapply_0002, _reset  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    script = _script(LOADER_4)
    try:
        await conn.execute(stub)
        await _reset(conn)
        await _migrate_up_to(dsn, tmp_path, "0003_yawmi_web.sql")

        first = _run_loader_4(tmp_path, script)
        out = first.stdout + first.stderr
        assert first.returncode == 0, out
        assert "yawmi-loader: applied 0004_local_goals.sql" in out
        assert "yawmi-loader: grants re-asserted" in out
        assert (
            "yawmi-verify migrations=0001_yawmi_schema.sql,0002_yawmi_role.sql,"
            "0003_yawmi_web.sql,0004_local_goals.sql"
        ) in out
        assert "yawmi-verify schema_tables=35" in out
        assert "yawmi-verify delete_grants=9/9 logs=0/3" in out
        assert "yawmi-verify denied_probes=5/5" in out
        assert "yawmi-loader: goals step done" in out

        second = _run_loader_4(tmp_path, script)
        out = second.stdout + second.stderr
        assert second.returncode == 0, out
        assert "0004_local_goals.sql already applied, skipped" in out
        assert "applied 0004_local_goals.sql\n" not in second.stdout
        assert (
            await conn.fetchval(
                "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '0004_local_goals.sql'"
            )
            == 1
        )

        await _reapply_0002(conn)
        assert not await _has(conn, "yawmi.outcomes", "DELETE")
        # a copy with the grants moved inside the branch leaves them missing: the check bites
        block = "BEGIN;\n\\i /tmp/grants.sql\nCOMMIT;\n"
        broken = script.replace(block, "").replace("\\else\n", block + "\\else\n", 1)
        result = _run_loader_4(tmp_path, broken)
        assert result.returncode != 0  # its own delete_grants check refuses the missing grants
        assert "delete_grants" in result.stdout + result.stderr
        assert not await _has(conn, "yawmi.outcomes", "DELETE")

        result = _run_loader_4(tmp_path, script)
        assert result.returncode == 0, result.stdout + result.stderr
        assert "yawmi-verify delete_grants=9/9 logs=0/3" in result.stdout + result.stderr
        for table in GOALS_DELETABLE:
            assert await _has(conn, f"yawmi.{table}", "DELETE"), table
            await conn.execute("SET ROLE yawmi_api")
            try:
                await conn.execute(f"DELETE FROM yawmi.{table} WHERE false")
            finally:
                await conn.execute("RESET ROLE")
        for table in GOALS_LOGS:
            assert not await _has(conn, f"yawmi.{table}", "DELETE"), table
            assert await _has(conn, f"yawmi.{table}", "INSERT"), table
    finally:
        await conn.execute("RESET ROLE")
        await conn.close()


# --- loader 5: migration 0005 (per-user tenancy), its backup and its checks ---------------------

TENANCY_SQL = REPO / "api" / "db" / "migrations" / "0005_accounts_tenancy.sql"
OWNER = "00000000-0000-7000-8000-000000000001"
LOADER_5_FILES = [LOADER_5_BACKUP, LOADER_5, LOADER_5_VERIFY]
API_UP = "SELECT count(*) FROM pg_stat_activity WHERE usename = 'yawmi_api'"


@pytest.mark.parametrize("path", LOADER_5_FILES, ids=lambda p: p.name)
def test_loader_5_files_fit_the_manager_limit_are_lf_and_pass_the_checker(path: Path) -> None:
    raw = path.read_bytes()
    assert b"\r" not in raw
    assert len(raw.decode("utf-8")) <= 8192
    assert check_compose.check_text(raw.decode("utf-8")) == []


@pytest.mark.parametrize("path", [LOADER_5_BACKUP, LOADER_5_VERIFY], ids=lambda p: p.name)
def test_the_payload_free_loader_5_files_are_one_shot_on_the_raqib_network(path: Path) -> None:
    data = _yaml(path)
    service = data["services"]["yawmi-loader"]
    assert service["restart"] == "no" and service["networks"] == ["raqib"]
    assert service["image"] == "postgres:16-alpine"
    assert service["environment"]["PGUSER"] == "raqib_admin"
    assert build_loaders.embedded_hashes(path.read_text(encoding="utf-8")) == {}


def test_loader_5_payload_is_the_minified_0005_and_its_sha256_is_checked_first() -> None:
    text = LOADER_5.read_text(encoding="utf-8")
    expected = build_loaders.sha256(
        build_loaders.minify_sql(TENANCY_SQL.read_text(encoding="utf-8"), TENANCY_SQL.name).encode()
    )
    assert build_loaders.embedded_hashes(text) == {"0005": (expected, expected)}
    script = _script(LOADER_5)
    assert script.index(f"printf '%s  %s\\n' {expected} /tmp/0005.sql | sha256sum -c -") < (
        script.index("$PSQL")
    )


def test_the_backup_refuses_while_the_api_is_up_and_proves_its_dump_readable() -> None:
    script = _script(LOADER_5_BACKUP)
    assert "0004_local_goals.sql is not applied: run loader 4 first" in script
    assert "0005_accounts_tenancy.sql already applied: no pre-flight dump to take" in script
    api = script.index(API_UP)
    dump = script.index("pg_dump -n yawmi -Fc -f")
    listed = script.index('pg_restore --list "$dump"')
    assert script.index("run loader 4 first") < api < dump < listed
    assert listed < script.index("objects=$objects") < script.index('sha256sum "$dump"')
    assert "not restorable" in script and "stop yawmi-api first" in script
    volumes = _yaml(LOADER_5_BACKUP)["services"]["yawmi-loader"]["volumes"]
    assert "yawmi_backups:/backups" in volumes  # it writes the dump
    assert "yawmi_api_pw" not in script


def test_loader_5_refuses_to_apply_without_a_dump_or_with_the_api_up_and_applies_once() -> None:
    script = _script(LOADER_5)
    refuse = "0004_local_goals.sql is not applied: run loader 4 first"
    assert refuse in script
    shell_if = script.split("if [ ", 1)[1].split("\nfi\n", 1)[0]
    assert "0005_accounts_tenancy.sql" in shell_if and "= 0 ]; then" in shell_if
    assert API_UP in shell_if and "stop yawmi-api first" in shell_if
    assert "ls /backups/yawmi-pre-0005-*.dump" in shell_if and "yawmi-db-5-backup.yml" in shell_if
    assert script.index(refuse) < script.index(API_UP) < script.index("\\i /tmp/0005.sql")
    assert "pg_dump" not in script  # the backup is its own file, run first
    branch = script.split("\\if :todo\n", 1)[1].split("\\else\n", 1)[0]
    assert branch.index("BEGIN;") < branch.index("\\i /tmp/0005.sql")
    assert branch.index("\\i /tmp/0005.sql") < branch.index(
        "INSERT INTO yawmi.schema_migrations (filename) VALUES ('0005_accounts_tenancy.sql')"
    )
    assert branch.rstrip().endswith("\\echo yawmi-loader: applied 0005_accounts_tenancy.sql")
    assert "0005_accounts_tenancy.sql already applied, skipped" in script
    assert "yawmi_api_pw" not in script


def test_loader_5_reads_the_backups_volume_read_only_and_no_secret_of_the_api() -> None:
    data = _yaml(LOADER_5)
    volumes = data["services"]["yawmi-loader"]["volumes"]
    assert "yawmi_backups:/backups:ro" in volumes
    assert not [v for v in volumes if "yawmi_secrets" in v]
    assert data["volumes"]["yawmi_backups"] == {"name": "yawmi_backups", "external": True}
    assert _yaml(LOADER_5_BACKUP)["volumes"]["yawmi_backups"] == {
        "name": "yawmi_backups",
        "external": True,
    }
    verify = _yaml(LOADER_5_VERIFY)
    assert verify["services"]["yawmi-loader"]["volumes"] == ["raqib_secrets:/run/raqib:ro"]
    assert "yawmi_backups" not in verify["volumes"]


def test_loader_5_reasserts_0005_grants_on_every_run_outside_the_todo_branch() -> None:
    script = _script(LOADER_5)
    assert _grants_run_outside_the_todo_branch(script)
    assert "sed -n '/^REVOKE ALL ON$/,$p' /tmp/0005.sql > /tmp/grants.sql" in script
    assert script.count("grants.sql") == 3  # cut, test for emptiness, applied


def test_loader_5_grant_cut_is_exactly_the_grant_section_of_0005() -> None:
    lines = build_loaders.minify_sql(TENANCY_SQL.read_text(encoding="utf-8")).split("\n")
    assert lines.count("REVOKE ALL ON") == 1  # the cut has exactly one place to start
    cut = "\n".join(lines[lines.index("REVOKE ALL ON") :])
    for word in ("CREATE", "ALTER", "DROP", "INSERT INTO", "UPDATE yawmi", "DELETE FROM"):
        assert word not in cut, word
    # a full reset of the four roles in schema yawmi comes first
    assert cut.startswith(
        "REVOKE ALL ON\nALL TABLES IN SCHEMA yawmi\n"
        "FROM yawmi_api, yawmi_user, yawmi_owner, yawmi_push_release;"
    )
    api_grants = [line for line in cut.split("\n") if line.endswith("TO yawmi_api;")]
    assert api_grants == [
        "GRANT SELECT, INSERT, UPDATE ON yawmi.devices, yawmi.users, yawmi.owner_claims TO yawmi_api;",
        "GRANT SELECT, INSERT, UPDATE, DELETE ON yawmi.pairing_codes TO yawmi_api;",
        "GRANT DELETE ON yawmi.users TO yawmi_api;",
    ]
    assert "GRANT yawmi_user TO yawmi_owner;" in cut
    assert "GRANT yawmi_owner TO yawmi_api WITH INHERIT FALSE, SET TRUE" in cut


def test_loader_5_verify_runs_the_checks_read_only_and_as_the_api_role_itself() -> None:
    script = _script(LOADER_5_VERIFY)
    assert "0005_accounts_tenancy.sql is not applied: run loader 5 first" in script
    for check in (
        "rls_tables=%/32",  # 32 tables filtered, each with a NOT NULL user_id
        "other_rows=",  # no row of another user
        "roles_bypass=YES",  # no role of the API bypasses row-level security
        "api_membership=WRONG",  # yawmi_api -> yawmi_owner: SET, never INHERIT
        "api_owned_grants=YES",  # yawmi_api holds nothing on the owned tables
        "api_owned=denied",  # and is denied them as itself
        "no_tenant_rows=",  # as yawmi_user without a tenant: no row
        "user_mirror=denied",  # as yawmi_user: no mirror
        "owner_habits=",  # as the owner: every habit counted by the admin
    ):
        assert check in script, check
    assert "r.relnamespace = 'yawmi'::regnamespace AND r.relrowsecurity" in script
    session = script.index("SET SESSION AUTHORIZATION yawmi_api;")
    assert session < script.index("SET LOCAL ROLE yawmi_user;") < script.index("no_tenant_rows=")
    assert session < script.index("SET LOCAL ROLE yawmi_owner;") < script.index("owner_habits=")
    assert "RESET SESSION AUTHORIZATION;" in script
    for word in (
        "INSERT INTO",
        "UPDATE yawmi",
        "DELETE FROM",
        "CREATE ",
        "ALTER ",
        "DROP ",
        "GRANT ",
    ):
        assert word not in script, word


def test_loader_5_verify_fails_when_the_api_roles_can_read_the_mirror_once_0006_is_recorded() -> (
    None
):
    script = _script(LOADER_5_VERIFY)
    for text in (
        "yawmi-verify api_mirror_grants=YES",
        "run loader 6",
        "yawmi-verify api_mirror_grants=none",
        "api_mirror_grants=skipped (0006_owner_only_mirror.sql not applied)",
        "WHERE filename = '0006_owner_only_mirror.sql'",
    ):
        assert text in script, text
    raised = script.index("RAISE EXCEPTION 'yawmi-verify api_mirror_grants=YES")
    assert (
        script.index("yawmi-verify roles=ok") < raised < script.index("SET SESSION AUTHORIZATION")
    )


def test_runbook_has_loader_5_its_backup_its_checks_and_the_restore() -> None:
    for name in ("yawmi-db-5-backup.yml", "yawmi-db-5-tenancy.yml", "yawmi-db-5-verify.yml"):
        assert name in RUNBOOK, name
    assert "yawmi_backups" in RUNBOOK
    assert "0005_down.sql" in RUNBOOK
    assert "بعد أي إعادة تطبيق للمحمّل 2 يُشغَّل المحمّل 5" in RUNBOOK
    for line in (
        "yawmi-loader: applied 0005_accounts_tenancy.sql",
        "yawmi-verify rls_tables=32/32 other_rows=0",
        "yawmi-verify no_tenant_rows=0",
        "yawmi-verify user_mirror=denied",
        "yawmi-verify api_owned=denied",
        "objects=",
        "pg_restore --single-transaction --exit-on-error",
        "DROP SCHEMA yawmi CASCADE",
        "DROP ROLE yawmi_push_release",
    ):
        assert line in RUNBOOK, line


def test_runbook_loader_5_last_resort_drops_every_role_created_since_0005() -> None:
    """W18 fix round 5 (W19 review): the last resort of 4د restores a pre-0005 dump, and roles are
    not in a dump, so every role a migration from 0005 on creates is dropped first (else a later
    0005 cannot run again). 0015 adds yawmi_account_delete. yawmi_api (0002) stays: the restored
    grants name it."""
    created: dict[str, str] = {}
    for path in sorted((REPO / "api" / "db" / "migrations").glob("*.sql")):
        for role in re.findall(r"CREATE ROLE (\w+)", path.read_text(encoding="utf-8")):
            created[role] = path.name
    later = sorted(r for r, name in created.items() if name >= "0005")
    assert "yawmi_account_delete" in later and "yawmi_api" not in later
    step = RUNBOOK.split("**4د ·", 1)[1].split("الملاذ الأخير", 1)[1]
    clear = step.split("\n  2. ", 1)[1].split("\n  3. ", 1)[0]
    owned = " ".join(re.findall(r"DROP OWNED BY ([\w, ]+);", clear))
    dropped = re.findall(r"DROP ROLE (?:IF EXISTS )?(\w+);", clear)
    for role in later:
        assert role in owned, role
        assert role in dropped, role
    assert "yawmi_api" not in owned and "yawmi_api" not in dropped
    # the newest role first (0021's backup role, C-13), each only if its migration was applied
    assert dropped[:2] == ["yawmi_backup", "yawmi_account_delete"]
    assert "DROP ROLE IF EXISTS yawmi_backup;" in clear
    assert "DROP ROLE IF EXISTS yawmi_account_delete;" in clear


def _run_loader(tmp_path: Path, compose: Path, key: str | None) -> subprocess.CompletedProcess[str]:
    """A loader-5 file for real with psql, /backups pointed at a scratch folder shared by the
    three files (as the volume is)."""
    (tmp_path / "backups").mkdir(exist_ok=True)
    # relative: each file runs in its own folder next to `backups` (an absolute path could hold
    # `/tmp/`, which the runner rewrites)
    script = _script(compose).replace("/backups/", "../backups/")
    if key is not None:
        work = tmp_path / ("run-" + compose.stem)
        work.mkdir(exist_ok=True)
        return _run_loader_3(work, script, compose, key)
    sh, psql = shutil.which("sh"), shutil.which("psql")
    if sh is None or psql is None:
        if os.environ.get("CI"):
            pytest.fail("sh and psql are required to run the loader script in CI")
        pytest.skip("sh or psql is not on PATH")
    work = tmp_path / ("run-" + compose.stem)
    (work / "tmp").mkdir(parents=True, exist_ok=True)
    local = (
        script.replace("/tmp/", "tmp/")
        .replace('PGPASSWORD="$(cat /run/raqib/admin_pw)"', "PGPASSWORD=unused")
        .replace("until pg_isready -q", "until true")
    )
    (work / "load.sh").write_text(local, encoding="utf-8", newline="\n")
    env = {**os.environ, **_load_dsn_parts()}
    return subprocess.run(
        [sh, "load.sh"], cwd=work, env=env, check=False, capture_output=True, text=True
    )


def _backup(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    return _run_loader(tmp_path, LOADER_5_BACKUP, None)


def _apply(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    return _run_loader(tmp_path, LOADER_5, "0005")


def _verify(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    return _run_loader(tmp_path, LOADER_5_VERIFY, None)


async def _seed_owner_rows(conn: Any) -> None:
    """A habit and a log: rows written before 0005, which loader 5 must hand to the owner."""
    await conn.execute(
        "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period, start_day,"
        " created_by) VALUES ('t5_h', 'عادة', 'boolean', 1, 'day', '2026-11-01', 'user')"
    )
    await conn.execute(
        "INSERT INTO yawmi.habit_logs (id, habit_code, day, status, source, logged_at)"
        " VALUES (gen_random_uuid(), 't5_h', '2026-11-02', 'done', 'web', now())"
    )


async def _api_session(dsn: str) -> Any:
    """A session that logs in as yawmi_api, as a running API holds one."""
    import asyncpg

    url = urlsplit(dsn)
    try:
        return await asyncpg.connect(
            user="yawmi_api",
            host=url.hostname or "127.0.0.1",
            port=url.port or 5432,
            database=url.path.lstrip("/"),
        )
    except asyncpg.InvalidAuthorizationSpecificationError:
        pytest.skip("this test database does not accept a yawmi_api login without a credential")


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_5_refuses_to_run_before_0004(tmp_path: Path) -> None:
    import asyncpg
    from test_migrations import _reset  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(stub)
        await _reset(conn)
        await _migrate_up_to(dsn, tmp_path, "0003_yawmi_web.sql")
        for run in (_backup(tmp_path), _apply(tmp_path)):
            assert run.returncode != 0
            assert "0004_local_goals.sql is not applied: run loader 4 first" in run.stdout
        assert await conn.fetchval("SELECT to_regclass('yawmi.users')") is None
        assert not list((tmp_path / "backups").iterdir())  # and no dump either
    finally:
        await conn.close()


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_5_refuses_while_the_api_is_up_and_without_a_backup_then_applies_once(
    tmp_path: Path,
) -> None:
    import asyncpg
    from test_migrations import _has, _reapply_0002, _reset  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(stub)
        await _reset(conn)
        await _migrate_up_to(dsn, tmp_path, "0004_local_goals.sql")
        await _seed_owner_rows(conn)

        before = _verify(tmp_path)
        assert before.returncode != 0  # the checks refuse a database without 0005
        assert "run loader 5 first" in before.stdout

        # a running API (one yawmi_api session) stops both the backup and the apply step
        api = await _api_session(dsn)
        try:
            for run in (_backup(tmp_path), _apply(tmp_path)):
                assert run.returncode != 0
                assert "stop yawmi-api first" in run.stdout
        finally:
            await api.close()
        assert not list((tmp_path / "backups").iterdir())
        assert await conn.fetchval("SELECT to_regclass('yawmi.users')") is None

        # the API stopped, but no backup yet: the apply step still refuses
        no_dump = _apply(tmp_path)
        assert no_dump.returncode != 0
        assert "no pre-flight dump: run yawmi-db-5-backup.yml first" in no_dump.stdout

        backup = _backup(tmp_path)
        out = backup.stdout + backup.stderr
        assert backup.returncode == 0, out
        dumps = list((tmp_path / "backups").iterdir())
        assert len(dumps) == 1 and dumps[0].name.startswith("yawmi-pre-0005-")
        objects = re.search(r"pre-flight dump \S+ objects=(\d+)", out)
        assert objects and int(objects[1]) > 30  # 36 tables and their indexes and keys
        digest = hashlib.sha256(dumps[0].read_bytes()).hexdigest()
        # its sha256 is printed (sha256sum on Windows writes ` *name`, binary mode)
        assert re.search(rf"^{digest} [ *]\S*{re.escape(dumps[0].name)}$", out, re.MULTILINE)

        first = _apply(tmp_path)
        out = first.stdout + first.stderr
        assert first.returncode == 0, out
        assert "yawmi-loader: applied 0005_accounts_tenancy.sql" in out
        assert "yawmi-loader: grants re-asserted" in out
        assert await conn.fetchval("SELECT count(*) FROM yawmi.habits WHERE user_id = $1", OWNER)

        checks = _verify(tmp_path)
        out = checks.stdout + checks.stderr
        assert checks.returncode == 0, out
        for line in (
            "yawmi-verify rls_tables=32/32 other_rows=0",
            "yawmi-verify roles=ok",
            "yawmi-verify api_owned=denied",
            "yawmi-verify no_tenant_rows=0",
            "yawmi-verify user_mirror=denied",
            "yawmi-verify owner_habits=1",
            "yawmi-loader: tenancy verified",
        ):
            assert line in out, line

        # once 0005 is recorded: no second dump, and the grants re-run even with the API up
        api = await _api_session(dsn)
        try:
            again = _backup(tmp_path)
            assert again.returncode == 0 and "already applied: no pre-flight dump" in again.stdout
            second = _apply(tmp_path)
            assert second.returncode == 0, second.stdout + second.stderr
            assert "0005_accounts_tenancy.sql already applied, skipped" in second.stdout
        finally:
            await api.close()
        assert len(list((tmp_path / "backups").iterdir())) == 1

        # loader 2 again gives yawmi_api every table back; loader 5 takes them back
        await _reapply_0002(conn)
        assert await _has(conn, "yawmi.habits", "SELECT")
        assert not await _has(conn, "yawmi.users", "DELETE")
        bitten = _verify(tmp_path)
        assert bitten.returncode != 0 and "api_owned_grants=YES" in bitten.stdout + bitten.stderr
        result = _apply(tmp_path)
        assert result.returncode == 0, result.stdout + result.stderr
        assert not await _has(conn, "yawmi.habits", "SELECT")
        assert await _has(conn, "yawmi.users", "DELETE")
        assert _verify(tmp_path).returncode == 0

        # 0022's audit table: INSERT for yawmi_api is its design (re-run after loader 6 on a
        # database that has it), anything more is refused
        await conn.execute("CREATE TABLE yawmi.admin_audit (id uuid PRIMARY KEY)")
        await conn.execute("GRANT INSERT ON yawmi.admin_audit TO yawmi_api")
        assert _verify(tmp_path).returncode == 0
        await conn.execute("GRANT SELECT ON yawmi.admin_audit TO yawmi_api")
        audit = _verify(tmp_path)
        assert audit.returncode != 0
        assert "api_audit_grants=MORE_THAN_INSERT" in audit.stdout + audit.stderr
        await conn.execute("DROP TABLE yawmi.admin_audit")

        # a row of another user makes the checks fail
        other = "00000000-0000-7000-8000-0000000000aa"
        await conn.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
        await conn.execute(
            "INSERT INTO yawmi.ai_memory (user_id, id, kind, text) VALUES ($1, $2, 'note', 'x')",
            other,
            uuid4(),
        )
        bitten = _verify(tmp_path)
        assert bitten.returncode != 0
        assert "other_rows=1" in bitten.stdout + bitten.stderr
    finally:
        await conn.execute("RESET ROLE")
        await conn.close()


# --- loader 6: migration 0006 (the mirror is the owner's alone) ---------------------------------

MIRROR_SQL = REPO / "api" / "db" / "migrations" / "0006_owner_only_mirror.sql"


def test_loader_6_fits_the_manager_limit_is_lf_and_passes_the_checker() -> None:
    raw = LOADER_6.read_bytes()
    assert b"\r" not in raw
    assert len(raw.decode("utf-8")) <= 8192
    assert check_compose.check_text(raw.decode("utf-8")) == []


def test_loader_6_is_one_shot_reads_only_the_admin_secret_and_mounts_no_backups() -> None:
    service = _yaml(LOADER_6)["services"]["yawmi-loader"]
    assert service["volumes"] == ["raqib_secrets:/run/raqib:ro"]
    assert "yawmi_api_pw" not in _script(LOADER_6)


def test_loader_6_payload_is_the_minified_0006_and_its_sha256_is_checked_first() -> None:
    text = LOADER_6.read_text(encoding="utf-8")
    expected = build_loaders.sha256(
        build_loaders.minify_sql(MIRROR_SQL.read_text(encoding="utf-8"), MIRROR_SQL.name).encode()
    )
    assert build_loaders.embedded_hashes(text) == {"0006": (expected, expected)}
    script = _script(LOADER_6)
    assert script.index(f"printf '%s  %s\\n' {expected} /tmp/0006.sql | sha256sum -c -") < (
        script.index("$PSQL")
    )


def test_loader_6_refuses_before_0005_then_runs_the_whole_file_on_every_run() -> None:
    script = _script(LOADER_6)
    refuse = script.index("0005_accounts_tenancy.sql is not applied: run loader 5 first")
    apply_ = script.index("\\i /tmp/0006.sql")
    assert refuse < apply_
    assert "\\if :todo" not in script  # idempotent: the file is not run only the first time
    block = "BEGIN;\n\\i /tmp/0006.sql\nINSERT INTO yawmi.schema_migrations"
    assert block in script
    assert "VALUES ('0006_owner_only_mirror.sql') ON CONFLICT DO NOTHING;\nCOMMIT;" in script


def test_loader_6_verifies_as_the_api_login_the_tenant_role_and_the_owner_role() -> None:
    script = _script(LOADER_6)
    for check in (
        "mirror_grants=YES",  # the catalog: nothing for yawmi_api or yawmi_user
        "mirror_grants=none",
        "api_mirror=denied",  # as yawmi_api itself
        "user_mirror=denied",  # as yawmi_user
        "owner_goals=",  # as yawmi_owner: the mirror reads
        "owner_card_fields=",
        "owner_props=denied",  # and the column 0002 hides stays hidden
    ):
        assert check in script, check
    session = script.index("SET SESSION AUTHORIZATION yawmi_api;")
    assert session < script.index("api_mirror=denied")
    assert session < script.index("SET LOCAL ROLE yawmi_user;") < script.index("user_mirror=denied")
    assert session < script.index("SET LOCAL ROLE yawmi_owner;") < script.index("owner_goals=")
    assert "RESET SESSION AUTHORIZATION;" in script
    for word in ("pg_dump", "DROP ", "ALTER ", "CREATE ", "GRANT ", "DELETE FROM", "UPDATE yawmi"):
        assert word not in script, word


def test_runbook_has_loader_6_after_loader_5_and_says_to_run_it_last() -> None:
    assert "yawmi-db-6-mirror.yml" in RUNBOOK
    assert "0006_down.sql" in RUNBOOK
    row_4 = next(line for line in RUNBOOK.splitlines() if line.startswith("| 4 |"))
    assert "yawmi-db-6-mirror.yml" in row_4
    assert "بعد أي منهما يُشغَّل المحمّل 6 أخيراً" in RUNBOOK
    assert "api_mirror_grants=YES" in RUNBOOK  # the verification fails loudly, not by memory
    assert "ولا يرفض الإقلاع عمداً" in RUNBOOK  # and the start-up check logs, with the reason
    for line in (
        "yawmi-loader: 0006_owner_only_mirror.sql applied (idempotent: it runs every time)",
        "yawmi-verify mirror_grants=none",
        "yawmi-verify api_mirror=denied",
        "yawmi-verify owner_props=denied",
        "is not applied: run loader 5 first",
    ):
        assert line in RUNBOOK, line


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_6_script_refuses_before_0005_then_takes_the_mirror_back_every_run(
    tmp_path: Path,
) -> None:
    import asyncpg
    from test_migrations import _has, _reapply_0002, _reset, migrate  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(stub)
        await _reset(conn)
        await _migrate_up_to(dsn, tmp_path, "0004_local_goals.sql")
        run = _run_loader(tmp_path, LOADER_6, "0006")
        assert run.returncode != 0
        assert "0005_accounts_tenancy.sql is not applied: run loader 5 first" in run.stderr
        assert await _has(conn, "raqib.goals", "SELECT")  # nothing was touched
        assert not await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1",
            "0006_owner_only_mirror.sql",
        )

        # 0005 in (as loader 5 leaves it), the API role still holding the mirror
        upto = tmp_path / "to_0005"
        upto.mkdir()
        for path in sorted((REPO / "api" / "db" / "migrations").glob("*.sql")):
            if path.name <= "0005_accounts_tenancy.sql":
                shutil.copyfile(path, upto / path.name)
        await migrate(dsn, {"yawmi_api_pw": "x" * 16}, migrations_dir=upto)
        assert await _has(conn, "raqib.goals", "SELECT")  # yawmi_api: the grant of 0002

        first = _run_loader(tmp_path, LOADER_6, "0006")
        out = first.stdout + first.stderr
        assert first.returncode == 0, out
        for line in (
            "yawmi-loader: 0006_owner_only_mirror.sql applied (idempotent: it runs every time)",
            "yawmi-verify mirror_grants=none",
            "yawmi-verify api_mirror=denied",
            "yawmi-verify user_mirror=denied",
            "yawmi-verify owner_goals=0",
            "yawmi-verify owner_card_fields=0",
            "yawmi-verify owner_props=denied",
            "yawmi-loader: mirror step done",
        ):
            assert line in out, line
        assert not await _has(conn, "raqib.goals", "SELECT")
        assert await conn.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1",
            "0006_owner_only_mirror.sql",
        )

        # loader 2 again gives yawmi_api the mirror back; loader 6 takes it back, on every run
        await _reapply_0002(conn)
        assert await _has(conn, "raqib.goals", "SELECT")
        second = _run_loader(tmp_path, LOADER_6, "0006")
        assert second.returncode == 0, second.stdout + second.stderr
        assert not await _has(conn, "raqib.goals", "SELECT")
        assert (
            await conn.fetchval(
                "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1",
                "0006_owner_only_mirror.sql",
            )
            == 1
        )
    finally:
        await conn.execute("RESET ROLE")
        # 0002 was re-applied and 0005's grants were not: leave no half-granted schema behind
        await _reset(conn)
        await conn.close()


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="needs TEST_DATABASE_URL")
async def test_loader_5_verify_fails_loudly_after_loader_3_gives_yawmi_api_the_view_back(
    tmp_path: Path,
) -> None:
    import asyncpg
    from test_migrations import _reset  # type: ignore[import-not-found]

    dsn = os.environ["TEST_DATABASE_URL"]
    stub = (Path(__file__).parent / "fixtures" / "raqib_stub.sql").read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(stub)
        await _reset(conn)
        await _migrate_up_to(dsn, tmp_path, "0006_owner_only_mirror.sql")

        clean = _verify(tmp_path)
        assert clean.returncode == 0, clean.stdout + clean.stderr
        assert "api_mirror_grants=none" in clean.stdout + clean.stderr

        # what loader 3's grants block does on every run
        await conn.execute("GRANT USAGE ON SCHEMA yawmi_ro TO yawmi_api")
        await conn.execute("GRANT SELECT ON yawmi_ro.notion_card_fields TO yawmi_api")
        loud = _verify(tmp_path)
        assert loud.returncode != 0
        assert "api_mirror_grants=YES" in loud.stdout + loud.stderr
        assert "run loader 6" in loud.stdout + loud.stderr

        fixed = _run_loader(tmp_path, LOADER_6, "0006")  # loader 6 takes it back, then it passes
        assert fixed.returncode == 0, fixed.stdout + fixed.stderr
        assert _verify(tmp_path).returncode == 0

        # before 0006 is recorded the same grant is expected: the check is skipped, not failed
        await conn.execute("GRANT SELECT ON raqib.goals TO yawmi_api")
        await conn.execute(
            "DELETE FROM yawmi.schema_migrations WHERE filename = '0006_owner_only_mirror.sql'"
        )
        early = _verify(tmp_path)
        assert early.returncode == 0, early.stdout + early.stderr
        assert "api_mirror_grants=skipped" in early.stdout + early.stderr
    finally:
        await conn.execute("RESET ROLE")
        await _reset(conn)
        await conn.close()


# Specification change (0005) to the byte-identity rule for loader 2: it may differ from the
# baseline only where 0005 forces it to: its read check as yawmi_api reads devices, since yawmi_api
# holds no privilege on the habits after 0005. Specification change (W1, D-102): and the seed of
# the system habits is gone (no payload, no unpack, no upsert step, no count of system habits).
def test_loader_2_differs_from_the_baseline_only_in_the_seed_and_the_api_read_check() -> None:
    git = _baseline_git()
    shown = subprocess.run(
        [git, "-C", str(REPO), "show", f"{LOADER_BASELINE_REF}:deploy/compose/yawmi-db-2-role.yml"],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )

    def without_seed(text: str) -> str:
        text = text.replace("seeds the system habits, ", "")
        text = text.replace(
            "      BEGIN;\n      \\i /tmp/seed.sql\n      COMMIT;\n"
            "      \\echo yawmi-loader: system habits upserted\n",
            "",
        )
        text = re.sub(r"(?m)^.*(?:seed\.sql|seed\.b64|source: pseed|system_habits).*\n", "", text)
        return re.sub(r"  pseed:\n    content: \|\n(?:      \S+\n?)+", "", text)

    now = LOADER_2.read_text(encoding="utf-8")
    # Specification change (0006): the mirror is the owner's alone, so yawmi_api reads none of it,
    # and loader 2 cannot check it as yawmi_api. Its two mirror reads left the file (the owner
    # role's reads are checked by loader 6, `test_loader_6_verifies_...`).
    mirror_reads = (
        "SELECT 'yawmi-verify api_reads_raqib_kpis=' || count(*) FROM raqib.kpis;\n"
        "      SELECT 'yawmi-verify api_reads_v_journal_daily=' || count(*)"
        " FROM raqib.v_journal_daily;\n"
    )
    assert "api_reads_raqib_kpis" not in now and "api_reads_v_journal_daily" not in now
    now = now.replace(
        "SELECT 'yawmi-verify api_reads_devices=' || count(*) FROM yawmi.devices;\n",
        "SELECT 'yawmi-verify api_reads_habits=' || count(*) FROM yawmi.habits;\n      "
        + mirror_reads,
    )
    assert now == without_seed(shown.stdout)


# --- D-072: the connector variant (no terminal, no hand-typed secret) ------------------------------

API_COMPOSE_CONNECTOR = COMPOSE_DIR / "yawmi-api.hostinger-api.yml"


def test_connector_variant_reads_the_jwt_secret_from_the_volume_and_types_no_secret() -> None:
    api = _yaml(API_COMPOSE_CONNECTOR)["services"]["yawmi-api"]
    env = api["environment"]
    assert "YAWMI_JWT_SECRET" not in env
    # D-168: the owner turned it on; a `${VAR:-}` reference, the value typed in the Docker Manager
    assert env["YAWMI_ANTHROPIC_API_KEY"] == "${YAWMI_ANTHROPIC_API_KEY:-}"
    assert "YAWMI_GROQ_API_KEY" not in env  # the same for the Groq key (AI-1)
    assert api["entrypoint"][:2] == ["/bin/sh", "-c"]
    script = api["entrypoint"][2]
    assert '"$$(cat /run/yawmi/yawmi_jwt_secret)"' in script
    assert "exec /usr/local/bin/yawmi-entrypoint uvicorn yawmi.main:app" in script
    assert "yawmi_secrets:/run/yawmi:ro" in api["volumes"]


def test_connector_variant_keeps_everything_else_of_the_hand_variant() -> None:
    hand = _yaml(API_COMPOSE)
    conn = _yaml(API_COMPOSE_CONNECTOR)
    for name in ("yawmi-api", "yawmi-web"):
        skip = ("pull_policy", "environment", "entrypoint", "image")
        a = {k: v for k, v in hand["services"][name].items() if k not in skip}
        b = {k: v for k, v in conn["services"][name].items() if k not in skip}
        assert a == b
    # both images from the public yawmi-api package; the web one is the same build, tagged web-X.Y.Z
    assert conn["services"]["yawmi-api"]["image"] == hand["services"]["yawmi-api"]["image"]
    assert re.fullmatch(
        r"ghcr\.io/nexgen94/yawmi-api:web-\d+\.\d+\.\d+", conn["services"]["yawmi-web"]["image"]
    )
    hand_env = dict(hand["services"]["yawmi-api"]["environment"])
    for secret in (
        "YAWMI_JWT_SECRET",
        "YAWMI_SUPABASE_SERVICE_KEY",
        "YAWMI_GROQ_API_KEY",
    ):
        hand_env.pop(secret)
    assert conn["services"]["yawmi-api"]["environment"] == hand_env
    assert conn["networks"] == hand["networks"]
    assert conn["volumes"] == hand["volumes"]


def test_web_workflow_also_pushes_the_web_image_into_the_public_package() -> None:
    text = WEB_WORKFLOW_PATH.read_text(encoding="utf-8")
    assert 'docker push "$IMAGE:$VERSION"' in text  # the private yawmi-web image stays
    assert 'docker tag "$IMAGE:$VERSION" "ghcr.io/nexgen94/yawmi-api:web-$VERSION"' in text
    assert 'docker push "ghcr.io/nexgen94/yawmi-api:web-$VERSION"' in text


# --- D-088: the connector variant without a host variable (HostRegexp) ---------------------------

API_COMPOSE_REGEXP = COMPOSE_DIR / "yawmi-api.hostinger-regexp.yml"
HOST_REGEXP = "HostRegexp(`^yawmi[.]`)"
TLS_DOMAIN_VALUE = "${YAWMI_TLS_DOMAIN:?YAWMI_TLS_DOMAIN is required}"


def test_regexp_variant_is_the_connector_variant_with_only_the_host_rule_changed() -> None:
    conn = _yaml(API_COMPOSE_CONNECTOR)
    rx = _yaml(API_COMPOSE_REGEXP)
    host_rule = f"Host(`{API_HOST}`)"
    for name in ("yawmi-api", "yawmi-web"):
        a = dict(conn["services"][name])
        b = dict(rx["services"][name])
        a_labels = []
        for label in a.pop("labels"):
            a_labels.append(label.replace(host_rule, HOST_REGEXP))
            # D-142: HostRegexp names no domain, so each router also pins its certificate
            # (the Host() variant needs no such label: its rule names the domain).
            router = label.split(".tls.certresolver=")[0] if ".tls.certresolver=" in label else None
            if router:
                a_labels.append(f"{router}.tls.domains[0].main={TLS_DOMAIN_VALUE}")
        assert b.pop("labels") == a_labels
        assert a == b
    assert rx["networks"] == conn["networks"]
    assert rx["volumes"] == conn["volumes"]
    text = API_COMPOSE_REGEXP.read_text(encoding="utf-8")
    assert "YAWMI_API_HOST" not in text
    assert text.count(HOST_REGEXP) == 3 + 1  # the three routers and the header comment
    assert "\r" not in text
    assert len(text) <= 8192


def test_regexp_routers_pin_their_certificate_to_the_tls_domain() -> None:
    """D-139/D-142: HostRegexp names no domain, so ACME needs tls.domains on each router.
    Production has run this since A1 (2026-12-12); the release file must carry it too."""
    data = _yaml(API_COMPOSE_REGEXP)
    routers = {"yawmi-api": "yawmi-api", "yawmi-pair": "yawmi-api", "yawmi-web": "yawmi-web"}
    for router, service in routers.items():
        labels = data["services"][service]["labels"]
        assert f"traefik.http.routers.{router}.tls.domains[0].main={TLS_DOMAIN_VALUE}" in labels, (
            router
        )


def test_no_deploy_file_passes_the_removed_log_bodies_flag() -> None:
    """C-39: the API has no `log_bodies` setting, so no file may pass a flag that looks like one."""
    files = sorted((REPO / "deploy").rglob("*.yml"))
    assert files
    for path in files:
        assert "YAWMI_LOG_BODIES" not in path.read_text(encoding="utf-8"), path.name
