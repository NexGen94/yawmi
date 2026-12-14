"""The scheduled encrypted backup (W16, E): `deploy/backup/backup.sh` and `scheduler.sh`.

The script runs here for real with `sh`, `psql`, `pg_dump` and `pg_restore` against a throwaway
database built from the baseline. `age` is replaced by a stub for the behaviour tests, so they run
wherever the Postgres tools do; the round trip with the real `age` (a throwaway key, decrypt,
restore into a fresh database, counts compared) needs `age` and `age-keygen` on `PATH`: it skips
locally and fails under `CI`, where the workflow installs them. `rclone` and `curl` are stubs too.
"""

import asyncio
import hashlib
import os
import re
import shutil
import stat
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import pytest
from migrate_harness import (
    DSN,
    backup_file,
    build_legacy,
    fresh_database,
    needs_db,
    require_dsn,
)

from yawmi.db.migrate import MIGRATIONS_DIR, run_migrate

REPO = Path(__file__).resolve().parents[2]
BACKUP_DIR = REPO / "deploy" / "backup"
SCRIPT = BACKUP_DIR / "backup.sh"
SCHEDULER = BACKUP_DIR / "scheduler.sh"
DOCKERFILE = BACKUP_DIR / "Dockerfile"
SOURCE_DB = "yawmi_bk_src"
RECIPIENT = "age1" + "q" * 58  # shaped like a public key; the stub never uses it
STUB_AGE = """#!/bin/sh
# a stand-in for age: records its arguments and writes a non-dump file
out=""; recipient=""
while [ $# -gt 0 ]; do
  case "$1" in -r) recipient="$2"; shift 2;; -o) out="$2"; shift 2;; *) in="$1"; shift;; esac
done
[ -n "$recipient" ] || exit 2
echo "$recipient" >> "$STUB_LOG/age.recipients"
printf 'age-encryption.org/v1\\n' > "$out"
base64 < "$in" >> "$out"
"""
STUB_RCLONE = """#!/bin/sh
echo "$*" >> "$STUB_LOG/rclone.calls"
[ "${STUB_RCLONE_FAIL:-}" != 1 ] || exit 1
"""
STUB_CURL = """#!/bin/sh
cat > "$STUB_LOG/curl.config"
printf '%s\\n' "$*" > "$STUB_LOG/curl.args"
"""
STUB_DATE = """#!/bin/sh
# a stand-in for date: the clock reads STUB_EPOCH, formatting is the real date
case "$*" in "-u +%s") [ -z "${STUB_EPOCH:-}" ] || { echo "$STUB_EPOCH"; exit 0; } ;; esac
exec "$REAL_DATE" "$@"
"""
RESTORE_SHIM = """#!/bin/sh
# the real pg_restore, then one row of the restored copy goes missing
"$REAL_PG_RESTORE" "$@" || exit $?
for last; do :; done
psql -d yawmi_restore_check --no-psqlrc -q -c "DELETE FROM yawmi.users" >/dev/null
"""
DUMP_THEN_WRITE_SHIM = """#!/bin/sh
# the real pg_dump, then one more row in the live source: the API keeps writing during a run
"$REAL_PG_DUMP" "$@" || exit $?
psql -d "$YAWMI_DB_NAME" --no-psqlrc -q -c "INSERT INTO yawmi.users (id) VALUES ('0b000000-0000-4000-8000-000000000009')" >/dev/null
"""
HOLD_RESTORE_SHIM = """#!/bin/sh
# the real pg_restore, held (at most 10 s) until the test drops the release file: the scratch
# database exists meanwhile
: > "$STUB_LOG/restore.started"
n=0
while [ ! -e "$STUB_LOG/restore.release" ]; do
  n=$((n + 1)); [ "$n" -lt 100 ] || exit 1; sleep 0.1
done
exec "$REAL_PG_RESTORE" "$@"
"""
ACL_SHIM = """#!/bin/sh
# the real pg_restore, after the scratch database tells who may connect to it
psql -d yawmi_restore_check --no-psqlrc -At -c "SELECT coalesce(datacl::text, 'default') FROM pg_database WHERE datname = 'yawmi_restore_check'" > "$STUB_LOG/scratch.acl"
exec "$REAL_PG_RESTORE" "$@"
"""
TOOLS = ("sh", "psql", "pg_dump", "pg_restore", "pg_isready")


def _tools_or_skip() -> None:
    missing = [name for name in TOOLS if shutil.which(name) is None]
    if missing:
        if os.environ.get("CI"):
            pytest.fail(f"{', '.join(missing)} must be on PATH in CI")
        pytest.skip(f"{', '.join(missing)} not on PATH")


def _exec(*args, check: bool = False, **kwargs):  # type: ignore[no-untyped-def]
    """subprocess.run, behind a plain function so async tests may call it."""
    return subprocess.run(*args, check=check, **kwargs)


def _popen(*args, **kwargs):  # type: ignore[no-untyped-def]
    """subprocess.Popen, behind a plain function so async tests may call it."""
    return subprocess.Popen(*args, **kwargs)


def _executable(path: Path, text: str) -> None:
    path.write_text(text, encoding="utf-8", newline="\n")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)


class Rig:
    """One backup run: directories, stubs and the environment the container would have."""

    def __init__(self, root: Path, *, stubs: bool = True) -> None:
        root.mkdir(parents=True, exist_ok=True)
        self.root = root
        self.backups = root / "backups"
        self.tmp = root / "tmp"
        self.log = root / "log"
        self.bin = root / "bin"
        for directory in (self.backups, self.tmp, self.log, self.bin):
            directory.mkdir()
        (root / "admin_pw").write_text("unused\n", encoding="utf-8")
        if stubs:
            _executable(self.bin / "age", STUB_AGE)
            _executable(self.bin / "rclone", STUB_RCLONE)
            _executable(self.bin / "curl", STUB_CURL)

    def stub_date(self) -> None:
        """From now on `date -u +%s` reads STUB_EPOCH, so a test picks the time of the run."""
        _executable(self.bin / "date", STUB_DATE)

    def env(self, **extra: str) -> dict[str, str]:
        url = urlsplit(DSN or "postgresql://postgres@127.0.0.1:5432/raqib")
        env = {
            **os.environ,
            "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
            "PGHOST": url.hostname or "127.0.0.1",
            "PGPORT": str(url.port or 5432),
            "PGUSER": url.username or "postgres",
            "YAWMI_DB_NAME": SOURCE_DB,
            "YAWMI_BACKUP_DIR": self.backups.as_posix(),
            "YAWMI_TMP": self.tmp.as_posix(),
            "YAWMI_ADMIN_PW_FILE": (self.root / "admin_pw").as_posix(),
            "YAWMI_BACKUP_AGE_RECIPIENT": RECIPIENT,
            "STUB_LOG": self.log.as_posix(),
            "REAL_DATE": shutil.which("date") or "date",
        }
        env.update(extra)
        return {k: v for k, v in env.items() if v != "<unset>"}

    def run(self, **extra: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [shutil.which("sh") or "sh", SCRIPT.as_posix()],
            env=self.env(**extra),
            capture_output=True,
            text=True,
            check=False,
        )

    def files(self) -> list[str]:
        return sorted(p.name for p in self.backups.iterdir())


@pytest.fixture
async def source(tmp_path: Path):  # type: ignore[no-untyped-def]
    _tools_or_skip()
    async with fresh_database(SOURCE_DB) as dsn:
        sha, backup = backup_file(tmp_path)
        await run_migrate(dsn, backup_sha256=sha, backup_file=backup, baseline=True)
        conn = await asyncpg.connect(dsn)
        try:
            for n in range(3):
                await conn.execute(
                    "INSERT INTO yawmi.users (id) VALUES ($1::uuid)",
                    f"0a00000{n}-0000-4000-8000-00000000000{n}",
                )
        finally:
            await conn.close()
        yield dsn


async def _scratch_exists() -> bool:
    conn = await asyncpg.connect(require_dsn())
    try:
        return bool(
            await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = 'yawmi_restore_check'")
        )
    finally:
        await conn.close()


# --- static: nothing unencrypted is ever written ----------------------------------------------


def test_backup_service_never_writes_plaintext() -> None:
    text = SCRIPT.read_text(encoding="utf-8")
    code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    # the recipient is demanded before anything is dumped
    assert code.index("YAWMI_BACKUP_AGE_RECIPIENT") < code.index("pg_dump")
    # the dump is written under the scratch folder (a tmpfs in the container), never to the volume
    assert 'pg_dump -d "$DB" -n yawmi -Fc -f "$work/dump"' in code
    assert re.search(r'^work=\$\(mktemp -d "\$TMPROOT/', code, re.MULTILINE)
    assert 'TMPROOT="${YAWMI_TMP:-/tmp}"' in code
    # it is encrypted with the public recipient and only the encrypted file reaches the volume
    assert 'age -r "$YAWMI_BACKUP_AGE_RECIPIENT" -o "$partial" "$work/dump"' in code
    for line in code.splitlines():
        if '"$DIR' in line and "dump" in line:
            assert ".dump.age" in line or "partial" in line or "ls" in line or "grep" in line, line
    # and it is removed on every way out
    assert re.search(r"^trap cleanup EXIT", code, re.MULTILINE)
    assert 'rm -rf "$work"' in code
    assert "apk " not in code and "pip " not in code  # nothing is installed at run time


def test_the_backup_job_asks_for_no_secret_in_argv_or_env() -> None:
    code = SCRIPT.read_text(encoding="utf-8")
    assert 'PGPASSWORD="$(cat "${YAWMI_ADMIN_PW_FILE:-/run/raqib/admin_pw}")"' in code
    assert "-K -" in code  # the webhook URL goes to curl on stdin, not on its command line
    assert re.search(r"curl [^\n]*\$url", code) is None


def test_the_image_is_pinned_with_its_tools_baked_in() -> None:
    text = DOCKERFILE.read_text(encoding="utf-8")
    base = re.search(r"^FROM (\S+)", text, re.MULTILINE)
    assert base and re.fullmatch(r"postgres:16\.\d+-alpine3\.\d+", base[1])
    for package in ("age", "rclone", "curl"):
        assert re.search(rf"\b{package}=\d+\.\d+\.\d+-r\d+\b", text), package
    assert "COPY" in text and "backup.sh" in text and "scheduler.sh" in text
    assert "latest" not in text


def _dockerfile_instructions() -> list[str]:
    return [
        line.strip()
        for line in DOCKERFILE.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]


def test_the_image_ends_as_a_numeric_non_root_user_who_owns_the_backup_folder() -> None:
    """Sonar S6471 and the server both ask for it: the postgres base starts as root, and the
    operator password file (`raqib_secrets`) belongs to uid 70 with mode 0400, so a root process
    with every capability dropped (the compose) could not read it. 70:70 is the base image's own
    `postgres` user (numeric, so a runAsNonRoot check passes too)."""
    lines = _dockerfile_instructions()
    users = [line for line in lines if line.startswith("USER ")]
    assert users == ["USER 70:70"]
    # root only installs the packages and prepares the folder: nothing runs after USER but the entrypoint
    assert lines.index(users[0]) > max(i for i, line in enumerate(lines) if line.startswith("RUN "))
    assert lines[-1].startswith("ENTRYPOINT")
    prepare = " ".join(line for line in lines if line.startswith("RUN ") and "/backups" in line)
    assert (
        "mkdir" in prepare
        and "chown 70:70 /backups" in prepare
        and "chmod 0700 /backups" in prepare
    )


def test_backup_refuses_a_backup_folder_it_cannot_write_before_touching_anything(
    tmp_path: Path,
) -> None:
    """A volume still owned by root (made before the job ran as uid 70) must stop the run with a
    plain message, not fail half way inside `age`."""
    if shutil.which("sh") is None:
        pytest.skip("no POSIX sh on this machine")
    rig = Rig(tmp_path)
    result = rig.run(YAWMI_BACKUP_DIR=(rig.root / "no-such-folder").as_posix())
    assert result.returncode != 0
    assert "alert=backup_failed" in result.stderr
    assert "is not a folder this user can write" in result.stderr
    assert rig.files() == [] and list(rig.tmp.iterdir()) == []


def test_an_alert_webhook_file_that_cannot_be_read_says_so_instead_of_staying_silent(
    tmp_path: Path,
) -> None:
    """The file is the owner's, made by hand: one left owned by root with mode 0600 is unreadable
    for uid 70, and the alert would then go nowhere without a word."""
    if shutil.which("sh") is None:
        pytest.skip("no POSIX sh on this machine")
    rig = Rig(tmp_path)
    unreadable = rig.root / "webhook-is-a-folder"  # `cat` fails on it for any user, root included
    unreadable.mkdir()
    result = rig.run(
        YAWMI_BACKUP_AGE_RECIPIENT="not-a-key", YAWMI_ALERT_WEBHOOK_FILE=unreadable.as_posix()
    )
    assert result.returncode != 0 and "alert=backup_failed" in result.stderr
    assert "the alert webhook file could not be read" in result.stderr
    assert not (rig.log / "curl.args").exists()


def _workflow() -> dict:
    yaml = pytest.importorskip("yaml")
    path = REPO / ".github" / "workflows" / "api-tests.yml"
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def test_ci_runs_the_script_inside_the_built_image_not_only_a_syntax_check() -> None:
    """Production runs backup.sh under busybox (date, mktemp, tail, sha256sum); `sh -n` never
    executes those, and the tests above run it under the host's shell."""
    job = _workflow()["jobs"]["backup-image"]
    assert "postgres" in job["services"]
    runs = "\n".join(step.get("run", "") for step in job["steps"])
    assert "docker run" in runs and "yawmi-backup:ci" in runs
    assert "age-keygen" in runs and "/opt/yawmi-backup/backup.sh" in runs
    assert "sha256sum -c" in runs


def test_ci_runs_the_image_as_the_compose_does_with_its_own_user_and_a_fresh_volume() -> None:
    """What only a container proves: the image's own user, a named volume made as RUNBOOK step 12
    makes it, the read-only root with no capability, and that root with no capability cannot read
    the operator password file (so the 70:70 user is needed, not decoration)."""
    job = _workflow()["jobs"]["backup-image"]
    [step] = [s for s in job["steps"] if "70:70" in s.get("name", "")]
    run = step["run"]
    assert "{{.Config.User}}" in run and '"70:70"' in run
    assert "chown 70:70 /backups && chmod 0700 /backups" in run  # RUNBOOK step 12, word for word
    assert "chown 70:70" in run and "chmod 0400" in run  # the password file as the server has it
    assert "--user 0 --cap-drop ALL" in run and "exit 1" in run  # root with no capability: refused
    assert "--read-only" in run and "--cap-drop ALL" in run and "no-new-privileges:true" in run
    assert "-v yawmi_ci_daily:/backups " in run and "--user" not in run.split("exit 1", 1)[1]


def test_ci_triggers_on_the_deploy_files_the_tests_read() -> None:
    """The move, migrate and backup compose files and the RUNBOOK are executable logic now."""
    triggers = _workflow()[True]  # YAML 1.1 reads the key `on` as a boolean
    for event in ("pull_request", "push"):
        paths = triggers[event]["paths"]
        for needed in ("deploy/backup/**", "deploy/compose/**", "deploy/RUNBOOK.md"):
            assert needed in paths, (event, needed)


# --- the job itself --------------------------------------------------------------------------------


def test_backup_refuses_to_run_without_the_recipient(tmp_path: Path) -> None:
    if shutil.which("sh") is None:
        pytest.skip("no POSIX sh on this machine")
    rig = Rig(tmp_path)
    for value in ("<unset>", "", "not-a-key"):
        result = rig.run(YAWMI_BACKUP_AGE_RECIPIENT=value)
        assert result.returncode != 0, value
        assert "alert=backup_failed" in result.stderr
        assert rig.files() == [] and list(rig.tmp.iterdir()) == []
    assert not (rig.log / "age.recipients").exists()  # age was never called


@needs_db
async def test_backup_run_writes_an_encrypted_file_its_fingerprint_and_counts(
    source: str, tmp_path: Path
) -> None:
    """Logged in as `yawmi_backup` (0021, C-13), as production is after RUNBOOK appendix و: the
    whole job (pg_dump, the scratch database, pg_restore, the counts, the drop) works with a role
    that cannot write to schema yawmi. The other tests here keep the admin of the steps before."""
    rig = Rig(tmp_path / "rig")
    result = rig.run(PGUSER="yawmi_backup")
    assert result.returncode == 0, result.stdout + result.stderr
    [name] = [n for n in rig.files() if n.endswith(".dump.age")]
    assert re.fullmatch(r"yawmi-\d{8}T\d{6}\.dump\.age", name)  # Mecca date and time
    stem = name.removesuffix(".dump.age")
    assert rig.files() == sorted([name, f"{stem}.sha256", f"{stem}.counts"])
    encrypted = (rig.backups / name).read_bytes()
    assert not encrypted.startswith(b"PGDMP") and b"yawmi" not in encrypted.split(b"\n", 1)[0]
    digest = (rig.backups / f"{stem}.sha256").read_text(encoding="utf-8").split()[0]
    assert digest == hashlib.sha256(encrypted).hexdigest()
    counts = dict(
        line.split() for line in (rig.backups / f"{stem}.counts").read_text("utf-8").splitlines()
    )
    # the owner row + 3; 21 recorded migrations: 0024_rest_days_achievements.sql (V2-P9) and
    # 0026_refresh_prev_hash.sql (C-27)
    assert counts["users"] == "4" and counts["schema_migrations"] == "21"
    # nothing plaintext stays, the scratch database is gone, the recipient reached age
    assert list(rig.tmp.iterdir()) == []
    assert not await _scratch_exists()
    assert (rig.log / "age.recipients").read_text(encoding="utf-8").split() == [RECIPIENT]
    # no remote: the job succeeded locally and raised the off-server alert
    assert "alert=offsite_missing" in result.stderr
    assert not (rig.log / "rclone.calls").exists()


@needs_db
async def test_backup_runs_on_a_raqib_hosted_schema_at_0006_before_the_move(
    tmp_path: Path,
) -> None:
    """RUNBOOK step 13 backs up production as it is before the move: schema yawmi inside `raqib`,
    applied by the loaders only up to 0006, beside the mirror's own schema. The dump is of schema
    yawmi alone, so it must restore and count equal there too (this path was not exercised: the
    other tests build their source from the baseline)."""
    _tools_or_skip()
    upto6 = tmp_path / "upto6"
    upto6.mkdir()
    for path in MIGRATIONS_DIR.glob("*.sql"):
        if path.name[:4] <= "0006":
            shutil.copyfile(path, upto6 / path.name)
    await build_legacy(upto6)
    rig = Rig(tmp_path / "rig")
    result = rig.run(YAWMI_DB_NAME=urlsplit(require_dsn()).path.lstrip("/"))
    assert result.returncode == 0, result.stdout + result.stderr
    [name] = [n for n in rig.files() if n.endswith(".dump.age")]
    counts = dict(
        line.split()
        for line in (rig.backups / name.replace(".dump.age", ".counts"))
        .read_text("utf-8")
        .splitlines()
    )
    assert counts["schema_migrations"] == "6"  # 0001 to 0006, what the loaders applied
    assert not any(table.startswith("notion") for table in counts)  # the mirror is not copied
    assert not await _scratch_exists()


@needs_db
async def test_backup_restore_check_failure_keeps_no_file_and_raises_the_alert(
    source: str, tmp_path: Path
) -> None:
    rig = Rig(tmp_path / "rig")
    _executable(rig.bin / "pg_restore", RESTORE_SHIM)
    real = shutil.which("pg_restore", path=os.environ["PATH"])
    result = rig.run(REAL_PG_RESTORE=real or "pg_restore")
    assert result.returncode != 0
    assert "alert=restore_check_failed" in result.stderr
    assert rig.files() == [] and list(rig.tmp.iterdir()) == []
    assert not await _scratch_exists()


@needs_db
async def test_the_scratch_database_is_closed_to_public_while_the_copy_exists(
    source: str, tmp_path: Path
) -> None:
    """The restored copy has its functions owned by the operator (`--no-owner`): any login of the
    shared server must not be able to connect to it while it exists."""
    rig = Rig(tmp_path / "rig")
    _executable(rig.bin / "pg_restore", ACL_SHIM)
    real = shutil.which("pg_restore", path=os.environ["PATH"])
    result = rig.run(REAL_PG_RESTORE=real or "pg_restore")
    assert result.returncode == 0, result.stdout + result.stderr
    acl = (rig.log / "scratch.acl").read_text(encoding="utf-8").strip()
    assert acl != "default"  # the default grants CONNECT to PUBLIC
    # PUBLIC keeps TEMP (`=T/...`), not CONNECT (`=Tc/...`)
    assert re.search(r'(^\{|,)"?=[A-Za-z]*c', acl) is None, acl


@needs_db
async def test_two_runs_on_one_day_keep_both_files_and_their_fingerprints(
    source: str, tmp_path: Path
) -> None:
    """RUNBOOK step 13 takes a backup by hand, step 14 migrates, and the scheduled run of the same
    Mecca day must not replace the restore point the owner fingerprinted for guard (b)."""
    rig = Rig(tmp_path / "rig")
    rig.stub_date()
    # 10:30 and 12:30 UTC are 13:30 and 15:30 in Mecca, the same day
    first = rig.run(STUB_EPOCH="1768818600")
    assert first.returncode == 0, first.stdout + first.stderr
    kept = (rig.backups / "yawmi-20260119T133000.dump.age").read_bytes()
    second = rig.run(STUB_EPOCH="1768825800")
    assert second.returncode == 0, second.stdout + second.stderr
    assert rig.files() == sorted(
        f"yawmi-20260119T{t}.{ext}"
        for t in ("133000", "153000")
        for ext in ("dump.age", "sha256", "counts")
    )
    assert (rig.backups / "yawmi-20260119T133000.dump.age").read_bytes() == kept
    for t in ("133000", "153000"):  # each fingerprint names and matches its own file
        digest, name = (rig.backups / f"yawmi-20260119T{t}.sha256").read_text("utf-8").split()
        assert name == f"yawmi-20260119T{t}.dump.age"
        assert digest == hashlib.sha256((rig.backups / name).read_bytes()).hexdigest()


@needs_db
async def test_a_run_never_replaces_an_existing_backup_of_the_same_name(
    source: str, tmp_path: Path
) -> None:
    rig = Rig(tmp_path / "rig")
    rig.stub_date()
    assert rig.run(STUB_EPOCH="1768818600").returncode == 0
    before = {n: (rig.backups / n).read_bytes() for n in rig.files()}
    again = rig.run(STUB_EPOCH="1768818600")
    assert again.returncode != 0
    assert "alert=backup_failed" in again.stderr
    assert {n: (rig.backups / n).read_bytes() for n in rig.files()} == before
    assert list(rig.tmp.iterdir()) == []


@needs_db
async def test_a_write_to_the_source_after_the_dump_does_not_fail_the_restore_check(
    source: str, tmp_path: Path
) -> None:
    """The scheduled run happens with the API up: a row written after `pg_dump` took its snapshot
    must not look like a lost row. The expected counts are the dump's own, and `.counts` says the
    same."""
    rig = Rig(tmp_path / "rig")
    _executable(rig.bin / "pg_dump", DUMP_THEN_WRITE_SHIM)
    real = shutil.which("pg_dump", path=os.environ["PATH"])
    result = rig.run(REAL_PG_DUMP=real or "pg_dump")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "restore_check_failed" not in result.stderr
    [name] = [n for n in rig.files() if n.endswith(".dump.age")]
    counts = dict(
        line.split()
        for line in (rig.backups / name.replace(".dump.age", ".counts"))
        .read_text("utf-8")
        .splitlines()
    )
    assert counts["users"] == "4"  # what the dump holds: the owner row + 3, not the late one
    conn = await asyncpg.connect(source)
    try:
        assert await conn.fetchval("SELECT count(*) FROM yawmi.users") == 5  # the shim did write
    finally:
        await conn.close()


@needs_db
async def test_a_second_concurrent_run_refuses_and_leaves_the_first_intact(
    source: str, tmp_path: Path
) -> None:
    """RUNBOOK step 13 runs the script by hand in the container that also runs the schedule: both
    use the one scratch database, and the second must not drop the copy the first is checking."""
    rig = Rig(tmp_path / "rig")
    _executable(rig.bin / "pg_restore", HOLD_RESTORE_SHIM)
    real = shutil.which("pg_restore", path=os.environ["PATH"])
    env = rig.env(REAL_PG_RESTORE=real or "pg_restore")
    first = _popen(
        [shutil.which("sh") or "sh", SCRIPT.as_posix()],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    release = rig.log / "restore.release"
    try:
        for _ in range(300):
            if (rig.log / "restore.started").exists():
                break
            await asyncio.sleep(0.1)
        else:
            pytest.fail("the first run never reached pg_restore")
        second = rig.run(REAL_PG_RESTORE=real or "pg_restore")
        assert second.returncode != 0
        assert "alert=backup_failed" in second.stderr
        assert "another run is in progress" in second.stderr
        assert await _scratch_exists()  # the second run did not drop the first one's copy
    finally:
        release.write_text("", encoding="utf-8")
    out, err = await asyncio.to_thread(first.communicate, None, 120)
    assert first.returncode == 0, out + err
    [name] = [n for n in rig.files() if n.endswith(".dump.age")]
    assert rig.files() == sorted(
        [name, name.replace(".dump.age", ".sha256"), name.replace(".dump.age", ".counts")]
    )
    assert list(rig.tmp.iterdir()) == []  # the lock went with the first run
    assert not await _scratch_exists()
    # and once it is over, the next run is not refused
    third = rig.run(REAL_PG_RESTORE=real or "pg_restore")
    assert third.returncode == 0, third.stdout + third.stderr


@needs_db
async def test_a_lock_left_by_a_run_that_is_gone_is_taken_over(source: str, tmp_path: Path) -> None:
    """A run killed before its trap ran (the manual one, interrupted) must not stop the schedule
    for good."""
    rig = Rig(tmp_path / "rig")
    gone = _exec(
        [shutil.which("sh") or "sh", "-c", "echo $$"], capture_output=True, text=True, check=True
    ).stdout.strip()  # the pid of a shell that has already exited
    lock = rig.tmp / "yawmi-backup.lock"
    lock.mkdir()
    (lock / "pid").write_text(gone, encoding="utf-8")
    result = rig.run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert list(rig.tmp.iterdir()) == []


@needs_db
@pytest.mark.parametrize("variable", ["YAWMI_BACKUP_KEEP", "YAWMI_BACKUP_REMOTE_KEEP_DAYS"])
@pytest.mark.parametrize("value", ["0", "00"])
async def test_a_retention_below_one_is_refused_before_anything_is_written_or_pruned(
    source: str, tmp_path: Path, variable: str, value: str
) -> None:
    """`tail -n +1` would delete every local file including the one just written, and
    `--min-age 0d` would prune every off-server copy: both would still print `ok`."""
    rig = Rig(tmp_path / "rig")
    result = rig.run(**{variable: value})
    assert result.returncode != 0
    assert "alert=backup_failed" in result.stderr
    assert "at least 1" in result.stderr
    assert rig.files() == [] and list(rig.tmp.iterdir()) == []
    assert not (rig.log / "age.recipients").exists()  # age was never called


@needs_db
async def test_retention_keeps_exactly_keep_files_by_name_date(source: str, tmp_path: Path) -> None:
    rig = Rig(tmp_path / "rig")
    # 20 old backups; the oldest NAMES carry the newest modification times on purpose
    for n in range(20):
        stem = f"yawmi-2026010{n}T030000" if n < 10 else f"yawmi-202601{n}T030000"
        for suffix in (".dump.age", ".sha256", ".counts"):
            path = rig.backups / f"{stem}{suffix}"
            path.write_text("old", encoding="utf-8")
            os.utime(path, (2_000_000_000 - n * 1000, 2_000_000_000 - n * 1000))
    (rig.backups / "notes.txt").write_text("not ours", encoding="utf-8")
    result = rig.run(YAWMI_BACKUP_KEEP="14")
    assert result.returncode == 0, result.stdout + result.stderr
    kept = sorted(n for n in rig.files() if n.endswith(".dump.age"))
    assert len(kept) == 14
    assert kept[-1] > "yawmi-20260119T030000.dump.age"  # today's file has the newest name
    assert kept[0] == "yawmi-20260107T030000.dump.age"  # 20 old + 1 new: the 7 oldest names went
    assert "notes.txt" in rig.files()
    for name in kept:  # the companions of a deleted file went with it, the others stay
        stem = name.removesuffix(".dump.age")
        assert f"{stem}.sha256" in rig.files() and f"{stem}.counts" in rig.files()
    assert len([n for n in rig.files() if n.endswith(".sha256")]) == 14


@needs_db
async def test_the_off_server_hook_copies_and_prunes_a_remote(source: str, tmp_path: Path) -> None:
    rig = Rig(tmp_path / "rig")
    result = rig.run(YAWMI_BACKUP_REMOTE="offsite:yawmi", YAWMI_BACKUP_REMOTE_KEEP_DAYS="56")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "alert=offsite_missing" not in result.stderr
    calls = (rig.log / "rclone.calls").read_text(encoding="utf-8").splitlines()
    assert any(c.startswith("copy ") and "offsite:yawmi" in c for c in calls)
    assert any(c.startswith("delete offsite:yawmi") and "--min-age 56d" in c for c in calls)
    failing = rig.run(YAWMI_BACKUP_REMOTE="offsite:yawmi", STUB_RCLONE_FAIL="1")
    assert failing.returncode != 0 and "alert=backup_failed" in failing.stderr


@needs_db
async def test_alert_posts_kind_and_time_only_with_the_url_off_the_command_line(
    source: str, tmp_path: Path
) -> None:
    rig = Rig(tmp_path / "rig")
    hook = rig.root / "webhook"
    hook.write_text("https://hooks.example.test/a-path-with-a-token\n", encoding="utf-8")
    result = rig.run(YAWMI_ALERT_WEBHOOK_FILE=hook.as_posix())  # no remote: offsite_missing
    assert result.returncode == 0
    args = (rig.log / "curl.args").read_text(encoding="utf-8")
    config = (rig.log / "curl.config").read_text(encoding="utf-8")
    assert "a-path-with-a-token" not in args and "a-path-with-a-token" in config
    assert '"kind":"offsite_missing"' in args and '"time"' in args
    assert "a-path-with-a-token" not in result.stderr + result.stdout


# --- the real age -------------------------------------------------------------------------------


@needs_db
async def test_backup_round_trip_with_real_age(source: str, tmp_path: Path) -> None:
    age, keygen = shutil.which("age"), shutil.which("age-keygen")
    if age is None or keygen is None:
        if os.environ.get("CI"):
            pytest.fail("age and age-keygen must be installed in CI")
        pytest.skip("age is not on PATH (the CI job installs it)")
    rig = Rig(tmp_path / "rig", stubs=False)
    identity = rig.root / "key.txt"
    _exec([keygen, "-o", identity.as_posix()], check=True, capture_output=True)
    recipient = re.search(r"public key: (age1\S+)", identity.read_text(encoding="utf-8"))
    assert recipient
    result = rig.run(YAWMI_BACKUP_AGE_RECIPIENT=recipient[1], YAWMI_BACKUP_REMOTE="<unset>")
    assert result.returncode == 0, result.stdout + result.stderr
    [name] = [n for n in rig.files() if n.endswith(".dump.age")]
    stem = name.removesuffix(".dump.age")
    plain = rig.root / "plain.dump"
    with plain.open("wb") as handle:
        _exec(
            [age, "-d", "-i", identity.as_posix(), (rig.backups / name).as_posix()],
            check=True,
            stdout=handle,
        )
    assert plain.read_bytes().startswith(b"PGDMP")
    async with fresh_database("yawmi_bk_restored") as target:
        sha, backup = backup_file(tmp_path)
        await run_migrate(target, backup_sha256=sha, backup_file=backup, baseline=True)
        conn = await asyncpg.connect(target)
        try:
            await conn.execute("DELETE FROM yawmi.users")
        finally:
            await conn.close()
        env = rig.env()
        target_name = urlsplit(target).path.lstrip("/")
        listing = _exec(
            ["pg_restore", "--list", plain.as_posix()], capture_output=True, text=True, check=True
        ).stdout
        keep = rig.root / "toc"
        keep.write_text(
            "\n".join(
                line
                for line in listing.splitlines()
                if " TABLE DATA yawmi schema_migrations " not in line
            ),
            encoding="utf-8",
        )
        _exec(
            [
                "pg_restore", "-L", keep.as_posix(), "--data-only", "--disable-triggers",
                "-d", target_name, plain.as_posix(),
            ],
            env=env, check=True, capture_output=True,
        )  # fmt: skip
        conn = await asyncpg.connect(target)
        try:
            restored = {
                t: await conn.fetchval(f"SELECT count(*) FROM yawmi.{t}")
                for t in ("users", "schema_migrations")
            }
        finally:
            await conn.close()
    counts = dict(
        line.split() for line in (rig.backups / f"{stem}.counts").read_text("utf-8").splitlines()
    )
    assert str(restored["users"]) == counts["users"] == "4"


# --- the scheduler ---------------------------------------------------------------------------------


def _wait(at: str, now_utc: str) -> int:
    """Seconds the scheduler sleeps before the next run at `at` (Mecca time) from `now_utc`."""
    sh = shutil.which("sh")
    if sh is None:
        pytest.skip("no POSIX sh on this machine")
    hours, minutes = (int(x) for x in now_utc.split(":"))
    env = {
        **os.environ,
        "YAWMI_BACKUP_AT": at,
        "YAWMI_SCHEDULER_PRINT_WAIT": "1",
        "YAWMI_NOW_EPOCH": str(
            1_800_000_000 - (1_800_000_000 % 86400) + hours * 3600 + minutes * 60
        ),
    }
    out = subprocess.run(
        [sh, SCHEDULER.as_posix()], env=env, capture_output=True, text=True, check=True
    )
    return int(out.stdout.strip())


def test_scheduler_waits_until_the_next_run_in_mecca_time() -> None:
    assert _wait("03:30", "00:30") == 0  # 03:30 in Mecca is 00:30 UTC: now
    assert _wait("03:30", "00:00") == 30 * 60
    assert _wait("03:30", "00:31") == 24 * 3600 - 60
    assert _wait("00:00", "21:00") == 0  # midnight in Mecca is 21:00 UTC the day before
    assert _wait("08:05", "20:00") == 9 * 3600 + 5 * 60  # 05:05 UTC tomorrow
    assert _wait("23:59", "20:58") == 60


def test_scheduler_refuses_a_bad_time() -> None:
    sh = shutil.which("sh")
    if sh is None:
        pytest.skip("no POSIX sh on this machine")
    for bad in ("24:00", "3:30", "03:60", "noon"):
        result = subprocess.run(
            [sh, SCHEDULER.as_posix()],
            env={**os.environ, "YAWMI_BACKUP_AT": bad, "YAWMI_SCHEDULER_PRINT_WAIT": "1"},
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode != 0, bad
