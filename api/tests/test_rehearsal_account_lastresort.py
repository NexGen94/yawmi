"""W19 Stage P: `yawmi-rehearsal-account.yml` (L1) and `yawmi-rehearsal-lastresort.yml` (R5).

The account file runs the code's own statements: the `_ENSURE` of `auth/users.py` and the device
`INSERT` of `auth/pg_store.py` (what a first sign-in writes). The last-resort file runs the commands
of RUNBOOK 4د «الملاذ الأخير» steps 1-4. Both tests below compare the compose text with the
source of truth (the code, the RUNBOOK), so a change there fails here instead of drifting.
The last-resort flow is also run with stand-in `psql` and `pg_restore` (no database needed).
"""

import hashlib
import importlib.util
import os
import re
import shutil
import stat
import subprocess
import textwrap
from pathlib import Path
from uuid import UUID

import pytest
from rehearsal_harness import REHEARSAL, clean_env, compose, config, localise, run_dir

from yawmi.auth.pg_store import _CREATE_DEVICE
from yawmi.auth.users import _ENSURE

REPO = REHEARSAL.parents[1]
RUNBOOK = REPO / "deploy" / "RUNBOOK.md"
_spec = importlib.util.spec_from_file_location(
    "build_rehearsal", REPO / "deploy" / "tools" / "build_rehearsal.py"
)
build_rehearsal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build_rehearsal)

ACCOUNT = REHEARSAL / "yawmi-rehearsal-account.yml"
LASTRESORT = REHEARSAL / "yawmi-rehearsal-lastresort.yml"


def _flat(text: str) -> str:
    return " ".join(text.split())


# the generator's guard, but a refusal prints its class too (a step file, not a copy: W19 SHOULD)
CLASSED_GUARD = build_rehearsal.PG_GUARD.replace(
    "echo guard=refused; exit 1;", 'echo "guard=refused class=$$(c "$$ERR")"; exit 1;'
)


def _as_run(block: str) -> str:
    """A block of `build_rehearsal.py` as the container's script has it (compose `$$` and the
    block indent undone)."""
    return textwrap.dedent(block.replace("$$", "$"))


def _service(path: Path) -> dict:
    (service,) = compose(path)["services"].values()
    return service


# ---- L1: the account file ---------------------------------------------------------------------


def test_account_runs_the_codes_ensure_and_device_statements() -> None:
    script = config(ACCOUNT, "run")
    assert _ENSURE.strip() in script, "auth/users.py `_ENSURE` is not in the file verbatim"
    assert _CREATE_DEVICE.strip() in script, (
        "pg_store.py `_CREATE_DEVICE` is not in the file verbatim"
    )
    # prepared with the parameter types the code binds (uuid id, uuid sub, text email)
    assert re.search(r"PREPARE \w+ \(uuid, uuid, text\) AS\n" + re.escape(_ENSURE.strip()), script)
    assert re.search(
        r"PREPARE \w+ \(uuid, text, text, text, uuid\) AS\n" + re.escape(_CREATE_DEVICE.strip()),
        script,
    )


def test_account_is_synthetic_guarded_and_prints_counts_only() -> None:
    service = _service(ACCOUNT)
    assert compose(ACCOUNT)["name"] == "yawmi-rehearsal-step"
    assert service["image"] == "postgres:16-alpine" and service["networks"] == [
        "yawmi_rehearsal_net"
    ]
    assert service["user"] == "70:70"  # admin_pw is 70:70 0400; no root-only action here
    env = service["environment"]
    assert env["PGHOST"] == "yawmi-rehearsal-pg" and env["PGUSER"] == "raqib_admin"
    assert env["PGDATABASE"].startswith("${REHEARSAL_DB:?")
    owner = "00000000-0000-7000-8000-000000000001"
    for key in ("REHEARSAL_SYNTH_SUB", "REHEARSAL_SYNTH_ID", "REHEARSAL_SYNTH_DEVICE"):
        default = re.fullmatch(r"\$\{" + key + r":-([0-9a-f-]{36})\}", env[key])
        assert default, f"{key} must default to a fixed UUID written in the file"
        assert str(UUID(default[1])) == default[1] and default[1] != owner
    defaults = [
        re.search(r":-([0-9a-f-]+)", v)[1]
        for k, v in env.items()
        if k.startswith("REHEARSAL_SYNTH")
    ]
    assert len(set(defaults)) == 3
    script = config(ACCOUNT, "run")
    assert _as_run(CLASSED_GUARD) in script
    assert script.index("SHOW cluster_name") < script.index("PREPARE")
    assert "rehearsal@invalid" in script
    assert _as_run(build_rehearsal.CLASSIFY) in script
    assert script.count("psql ") == script.count('2>>"$ERR"')  # the guard line too
    assert "VERBOSITY=terse" in script and "ON_ERROR_STOP=1" in script
    # the RETURNING row of `_ENSURE` carries the email: it never reaches stdout
    assert re.search(r"\\o /dev/null\nEXECUTE \w+\(.*\);\n\\o\n", script)
    printed = re.findall(r"'(account created=[^']*)'", script)
    assert printed == ["account created="]
    assert "' users='" in script and "' devices='" in script


# ---- R5: the last-resort file -----------------------------------------------------------------


def _runbook_last_resort() -> list[str]:
    """The backtick spans of RUNBOOK 4د «الملاذ الأخير» steps 1-4, in order."""
    text = RUNBOOK.read_text(encoding="utf-8")
    start = text.index("**الملاذ الأخير")
    section = text[start : text.index("وبعد أن يكتب مستخدم", start)]
    steps = section[section.index("  1. ") : section.index("  5. ")]
    spans = re.findall(r"`([^`]+)`", steps)
    return [s for s in spans if re.match(r"(sha256sum|DO |DROP |pg_restore --|SELECT )", s)]


def test_lastresort_commands_are_the_runbooks() -> None:
    spans = _runbook_last_resort()
    assert [s.split(" ", 2)[0] + " " + s.split(" ", 2)[1] for s in spans] == [
        "sha256sum /backups/yawmi-pre-0005-<التاريخ>.dump",
        "DROP SCHEMA",
        "DO $drop$",
        "DROP ROLE",
        "DO $drop$",
        "DROP ROLE",
        "DROP OWNED",
        "DROP ROLE",
        "DROP ROLE",
        "DROP ROLE",
        "pg_restore --single-transaction",
        "SELECT string_agg(filename,",
        "SELECT count(*)",
    ], "RUNBOOK 4د changed: update the file and this test together"
    script = _flat(config(LASTRESORT, "run"))
    sha, *sql, restore, ledger, habits = spans
    assert sha.startswith("sha256sum /backups/") and 'sha256sum "$f"' in script
    position = 0
    for statement in (*sql, ledger, habits):
        found = script.index(_flat(statement), position)
        position = found + len(statement)
    flags = restore.split(" /backups/")[0]  # the command up to the dump path
    assert flags in script and script.index(flags) > script.index(_flat(sql[-1]))
    assert 'pg_restore --single-transaction --exit-on-error -d "$PGDATABASE" "$f"' in script


def test_lastresort_is_guarded_read_only_on_the_dump_and_prints_fixed_words() -> None:
    data = compose(LASTRESORT)
    service = _service(LASTRESORT)
    assert data["name"] == "yawmi-rehearsal-step" and list(data["services"]) == ["step"]
    assert service["image"] == "postgres:16-alpine" and service["networks"] == [
        "yawmi_rehearsal_net"
    ]
    assert sorted(service["volumes"]) == [
        "yawmi_rehearsal_admin:/run/raqib:ro",
        "yawmi_rehearsal_work:/backups:ro",
    ]
    env = service["environment"]
    assert env["PGHOST"] == "yawmi-rehearsal-pg" and env["PGDATABASE"] == "raqib"
    assert env["REHEARSAL_BACKUP_FILE"].startswith("${REHEARSAL_BACKUP_FILE:?")
    assert env["REHEARSAL_BACKUP_SHA256"].startswith("${REHEARSAL_BACKUP_SHA256:?")
    script = config(LASTRESORT, "run")
    assert _as_run(CLASSED_GUARD) in script
    assert _as_run(build_rehearsal.CLASSIFY) in script
    assert (
        script.index("SHOW cluster_name") < script.index("sha256sum") < script.index("DROP SCHEMA")
    )
    for word in (
        "lastresort sha256=",
        "lastresort drop=exit=",
        "lastresort pg_restore=exit=",
        "lastresort ledger_last=",
        "lastresort habits=",
    ):
        assert word in script
    assert 'echo "$PGPASSWORD"' not in script


# ---- the flow, with stand-in psql / pg_restore ------------------------------------------------

SH = shutil.which("sh")
STAND_INS = {
    # `psql`: the guard, the readiness-free queries and the one-transaction drop of step 2
    "psql": """#!/bin/sh
case "$*" in
  *"SHOW cluster_name"*) echo "${FAKE_CLUSTER:-yawmi_rehearsal}"; exit 0 ;;
  *"pg_roles"*) echo "${FAKE_ROLES:-3 no}"; exit 0 ;;
  *"string_agg"*) echo "0001_a.sql,0004_local_goals.sql"; exit 0 ;;
  *"count(*) FROM yawmi.habits"*) echo 7; exit 0 ;;
esac
cat > "$FAKE_LOG.stdin"
echo "psql-drop $*" >> "$FAKE_LOG"
if [ "${FAKE_DROP_RC:-0}" != 0 ]; then
  echo 'ERROR:  role "x" cannot be dropped because some objects depend on it' >&2
  exit "$FAKE_DROP_RC"
fi
""",
    "pg_restore": """#!/bin/sh
echo "pg_restore $*" >> "$FAKE_LOG"
exit "${FAKE_RESTORE_RC:-0}"
""",
    "pg_isready": "#!/bin/sh\nexit 0\n",
}


def _run_lastresort(
    tmp_path: Path, *, sha_ok: bool = True, **env: str
) -> tuple[subprocess.CompletedProcess[str], str]:
    if SH is None:
        pytest.skip("sh not on PATH")
    script = localise(config(LASTRESORT, "run")).replace("until pg_isready -q", "until true")
    run = run_dir(tmp_path)
    (run / "script.sh").write_text(script, encoding="utf-8", newline="\n")
    dump = b"a stand-in for a dump"
    (run / "backups" / "yawmi-pre-0005-2026-12-01.dump").write_bytes(dump)
    digest = hashlib.sha256(dump).hexdigest() if sha_ok else "0" * 64
    shims = tmp_path / "bin"
    shims.mkdir(exist_ok=True)
    for name, body in STAND_INS.items():
        path = shims / name
        path.write_text(body, encoding="utf-8", newline="\n")
        path.chmod(path.stat().st_mode | stat.S_IXUSR)
    log = tmp_path / "calls.log"
    full = clean_env(
        "postgresql://postgres@127.0.0.1:1/x",
        PGDATABASE="raqib",
        REHEARSAL_BACKUP_FILE="yawmi-pre-0005-2026-12-01.dump",
        REHEARSAL_BACKUP_SHA256=digest,
        FAKE_LOG=str(log),
        **env,
    )
    full["PATH"] = os.pathsep.join([str(shims), full["PATH"]])
    done = subprocess.run(
        [SH, "script.sh"],
        cwd=run,
        env=full,
        check=False,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
    )
    return done, log.read_text(encoding="utf-8") if log.exists() else ""


def test_lastresort_runs_all_four_steps_in_order(tmp_path: Path) -> None:
    done, calls = _run_lastresort(tmp_path)
    assert done.returncode == 0, done.stdout + done.stderr
    assert done.stdout.splitlines() == [
        "lastresort sha256=ok",
        "lastresort roles_before=3 account_delete=no",
        "lastresort drop=exit=0 class=none",
        "lastresort pg_restore=exit=0 class=none",
        "lastresort ledger_last=0004_local_goals.sql",
        "lastresort habits=7",
        "lastresort roles_left=3 account_delete=no",
        "exit=0 class=none",
    ]
    lines = calls.splitlines()
    assert [line.split(" ", 1)[0] for line in lines] == ["psql-drop", "pg_restore"]
    assert "-1" in lines[0].split() and "ON_ERROR_STOP=1" in lines[0]
    stdin = (tmp_path / "calls.log.stdin").read_text(encoding="utf-8")
    assert stdin.splitlines()[:6] == [
        "DROP SCHEMA yawmi CASCADE;",
        (
            "DO $drop$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'yawmi_backup')"
            " THEN DROP OWNED BY yawmi_backup; END IF; END $drop$;"
        ),
        "DROP ROLE IF EXISTS yawmi_backup;",
        (
            "DO $drop$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'yawmi_account_delete')"
            " THEN DROP OWNED BY yawmi_account_delete; END IF; END $drop$;"
        ),
        "DROP ROLE IF EXISTS yawmi_account_delete;",
        "DROP OWNED BY yawmi_user, yawmi_owner, yawmi_push_release;",
    ]
    assert "--single-transaction --exit-on-error -d raqib" in lines[1]


def test_lastresort_refuses_a_wrong_sha_before_any_change(tmp_path: Path) -> None:
    done, calls = _run_lastresort(tmp_path, sha_ok=False)
    assert done.returncode == 1 and calls == ""
    assert done.stdout.splitlines() == ["lastresort sha256=mismatch", "exit=1 class=sha_mismatch"]


def test_lastresort_stops_after_a_refused_drop_and_never_restores(tmp_path: Path) -> None:
    done, calls = _run_lastresort(tmp_path, FAKE_DROP_RC="1")
    assert done.returncode == 1
    assert done.stdout.splitlines() == [
        "lastresort sha256=ok",
        "lastresort roles_before=3 account_delete=no",
        "lastresort drop=exit=1 class=sql_refused",
    ]
    assert "pg_restore" not in calls


def test_lastresort_reports_a_failed_restore_and_stops(tmp_path: Path) -> None:
    done, _ = _run_lastresort(tmp_path, FAKE_RESTORE_RC="1")
    assert done.returncode == 1
    assert done.stdout.splitlines()[-1] == "lastresort pg_restore=exit=1 class=none"
    assert "ledger_last" not in done.stdout


def test_lastresort_refuses_on_another_cluster(tmp_path: Path) -> None:
    done, calls = _run_lastresort(tmp_path, FAKE_CLUSTER="production")
    assert done.returncode == 1 and done.stdout.strip() == "guard=refused class=cluster"
    assert calls == ""


def test_account_refuses_on_another_cluster_with_class_cluster(tmp_path: Path) -> None:
    if SH is None:
        pytest.skip("sh not on PATH")
    script = localise(config(ACCOUNT, "run")).replace("until pg_isready -q", "until true")
    run = run_dir(tmp_path)
    (run / "script.sh").write_text(script, encoding="utf-8", newline="\n")
    shims = tmp_path / "bin"
    shims.mkdir(exist_ok=True)
    for name in ("psql", "pg_isready"):
        p = shims / name
        p.write_text(STAND_INS[name], encoding="utf-8", newline="\n")
        p.chmod(p.stat().st_mode | stat.S_IXUSR)
    full = clean_env(
        "postgresql://postgres@127.0.0.1:1/x",
        PGDATABASE="yawmi",
        FAKE_CLUSTER="production",
        FAKE_LOG=str(tmp_path / "calls.log"),
    )
    full["PATH"] = os.pathsep.join([str(shims), full["PATH"]])
    done = subprocess.run(
        [SH, "script.sh"], cwd=run, env=full, check=False, capture_output=True, encoding="utf-8"
    )
    assert done.returncode == 1 and done.stdout.strip() == "guard=refused class=cluster"


def test_lastresort_prints_whether_yawmi_account_delete_is_left(tmp_path: Path) -> None:
    """0015_down's WARNING never reaches stderr, so the role count is printed: before the drop
    (R5a, right after R3c) and after the restore (R5b must leave none)."""
    done, _ = _run_lastresort(tmp_path, FAKE_ROLES="1 yes")
    lines = done.stdout.splitlines()
    assert "lastresort roles_before=1 account_delete=yes" in lines
    assert "lastresort roles_left=1 account_delete=yes" in lines
    (tmp_path / "none").mkdir()
    done, _ = _run_lastresort(tmp_path / "none", FAKE_ROLES="0 no")
    assert "lastresort roles_left=0 account_delete=no" in done.stdout.splitlines()
