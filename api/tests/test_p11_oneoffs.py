"""The production one-off files of W20 P11 (a)-(f), written by W19's Stage P.

(a) `yawmi-convert-mirror.yml` and (b) `yawmi-link-user.yml` run `yawmi-admin` with the API image
as `yawmi_api`; (c) `yawmi-counts.yml`, (d) `yawmi-dump.yml`, (e) `yawmi-drop-db.yml` and
(f) `yawmi-restore-dump.yml` run the `postgres` image as the operator. All six: project
`yawmi-loader`, network `raqib_internal` only, pinned image, limits, nothing published, and a
printout of counts, fingerprints and fixed `key=value` words only (`exit=<n> class=<word>` last).
"""

import asyncio
import hashlib
import re
import subprocess
from pathlib import Path
from uuid import UUID

import asyncpg
import pytest
from migrate_harness import DSN, build_legacy, dsn_for, needs_db, require_dsn
from rehearsal_harness import COMPOSE, OWNER, compose, config, run_compose, run_dir

from yawmi.db.migrate import MIGRATIONS_DIR

CONVERT = COMPOSE / "yawmi-convert-mirror.yml"
LINK = COMPOSE / "yawmi-link-user.yml"
COUNTS = COMPOSE / "yawmi-counts.yml"
DUMP = COMPOSE / "yawmi-dump.yml"
DROP = COMPOSE / "yawmi-drop-db.yml"
RESTORE = COMPOSE / "yawmi-restore-dump.yml"
API_FILES = [CONVERT, LINK]
PG_FILES = [COUNTS, DUMP, DROP, RESTORE]
ALL = API_FILES + PG_FILES
HOSTINGER = COMPOSE / "yawmi-api.hostinger-api.yml"
JWT_EXPORT = 'YAWMI_JWT_SECRET="$(cat /run/yawmi/yawmi_jwt_secret)" && export YAWMI_JWT_SECRET'
SYNTH_SUB = "5e000000-0000-4000-8000-0000000000aa"
EXIT_LINE = re.compile(r"^exit=(\d+) class=[a-z_]+$", re.MULTILINE)


def _service(path: Path) -> dict:
    data = compose(path)
    assert list(data["services"]) == ["yawmi-loader"]
    return data["services"]["yawmi-loader"]


# --- static ---------------------------------------------------------------------------------


@pytest.mark.parametrize("path", ALL, ids=lambda p: p.name)
def test_project_network_limits_and_nothing_published(path: Path) -> None:
    data = compose(path)
    assert data["name"] == "yawmi-loader"
    service = _service(path)
    assert service["restart"] == "no"
    assert service["networks"] == ["raqib"]
    assert data["networks"]["raqib"] == {
        "name": "${RAQIB_NETWORK:-raqib_internal}",
        "external": True,
    }
    assert service["read_only"] is True and service["cap_drop"] == ["ALL"]
    assert "no-new-privileges:true" in service["security_opt"]
    assert service["mem_limit"] in {"256m", "384m"} and float(service["cpus"]) == 0.5
    assert "ports" not in service and "env_file" not in service
    for name in data.get("volumes", {}):
        assert data["volumes"][name] == {"name": name, "external": True}
    host = "${YAWMI_DB_HOST:?YAWMI_DB_HOST is required}"
    assert host in (
        service["environment"].get("YAWMI_DB_HOST"),
        service["environment"].get("PGHOST"),
    )


@pytest.mark.parametrize("path", API_FILES, ids=lambda p: p.name)
def test_api_one_offs_run_the_release_image_as_yawmi_api_with_the_jwt_file(path: Path) -> None:
    service = _service(path)
    api_image = compose(HOSTINGER)["services"]["yawmi-api"]["image"]
    assert service["image"] == api_image  # raised together with the product files (W20 P6)
    assert service["volumes"] == ["yawmi_secrets:/run/yawmi:ro"]
    assert "YAWMI_DB_USER" not in service["environment"]  # the entrypoint's default, yawmi_api
    # the script inline (read_only rules out a configs: content: file, docker/compose#12031)
    assert service["entrypoint"] == ["/bin/sh", "-c"] and len(service["command"]) == 1
    assert "configs" not in service and "configs" not in compose(path)
    script = config(path, "run")
    # the same export as the product's start line, so settings() finds its secret
    hostinger = compose(HOSTINGER)["services"]["yawmi-api"]["entrypoint"][2].replace("$$", "$")
    assert JWT_EXPORT in hostinger and JWT_EXPORT in script
    assert re.search(r"^yawmi-entrypoint yawmi-admin .* 2>>\"\$ERR\"", script, re.MULTILINE)
    assert 'echo "exit=$rc class=$(c "$ERR")"' in script and "exec " not in script


def test_convert_is_fixed_to_the_owner_and_link_takes_the_sub_from_env() -> None:
    assert f"convert-mirror --user {OWNER}" in config(CONVERT, "run")
    env = _service(CONVERT)["environment"]
    assert env["YAWMI_CONVERT_MODE"] == "${YAWMI_CONVERT_MODE:?YAWMI_CONVERT_MODE is required}"
    assert env["YAWMI_DB_NAME"] == "${YAWMI_DB_NAME:?YAWMI_DB_NAME is required}"
    link = config(LINK, "run")
    assert 'link-user --user "$YAWMI_LINK_SUB"' in link
    env = _service(LINK)["environment"]
    assert env["YAWMI_LINK_SUB"] == "${YAWMI_LINK_SUB:?YAWMI_LINK_SUB is required}"
    assert env["YAWMI_LINK_MODE"] == "${YAWMI_LINK_MODE:?YAWMI_LINK_MODE is required}"
    # stdout into a file, then only count lines: the dry run's email line never reaches the log
    assert "> /tmp/out-link.txt" in link and "| grep" not in link


@pytest.mark.parametrize("path", PG_FILES, ids=lambda p: p.name)
def test_pg_one_offs_are_the_operator_on_postgres_16(path: Path) -> None:
    service = _service(path)
    assert service["image"] == "postgres:16-alpine"
    assert service["environment"]["PGUSER"] == "raqib_admin"
    assert "raqib_secrets:/run/raqib:ro" in service["volumes"]
    script = config(path, "run")
    assert 'PGPASSWORD="$(cat /run/raqib/admin_pw)"' in script


def test_backup_volume_access() -> None:
    assert "yawmi_backup_daily:/backups" in _service(DUMP)["volumes"]
    assert "yawmi_backup_daily:/backups:ro" in _service(RESTORE)["volumes"]
    assert not [v for v in _service(DUMP)["volumes"] if v.startswith("yawmi_backups:")]
    assert not [v for v in _service(RESTORE)["volumes"] if v.startswith("yawmi_backups:")]
    assert not [
        v for v in _service(COUNTS)["volumes"] + _service(DROP)["volumes"] if "backups" in v
    ]


def test_dump_and_restore_dump_run_as_70_70_with_no_cap_add_and_0400() -> None:
    for path in (DUMP, RESTORE):
        service = _service(path)
        assert service["user"] == "70:70", path.name
        assert service["cap_drop"] == ["ALL"] and "cap_add" not in service, path.name
    script = config(DUMP, "run")
    assert 'chmod 0400 "$f"' in script
    assert script.index("pg_dump ") < script.index('chmod 0400 "$f"')


def test_p11_dump_in_daily_is_never_pruned_or_copied_by_backup_sh() -> None:
    """`yawmi-dump.yml` shares `yawmi_backup_daily` with `backup.sh`: its filename pattern must
    neither match `backup.sh`'s retention regex nor `rclone copy --include "$name.*"`."""
    backup_sh = (COMPOSE.parent / "backup" / "backup.sh").read_text(encoding="utf-8")
    prune = re.search(r"grep -E '([^']+)'", backup_sh.split("# retention", 1)[1])
    assert prune is not None
    retention = re.compile(prune.group(1))
    assert 'rclone copy --include "$name.*"' in backup_sh
    assert 'name="yawmi-$stamp"' in backup_sh
    stamp_pat = re.search(r"stamp=\$\(date [^\n]+ \+%(\w+)\)", backup_sh)
    assert stamp_pat and "%Y%m%dT%H%M%S" in backup_sh
    rclone_name = re.compile(r"^yawmi-\d{8}T\d{6}\.")
    dump_script = config(DUMP, "run")
    assert "f=/backups/yawmi-$YAWMI_DB_NAME-$(date -u +%Y%m%dT%H%M%SZ).dump" in dump_script
    for db in ("yawmi", "raqib", "custom_db_1"):
        sample = f"yawmi-{db}-20261211T200000Z.dump"
        assert not retention.search(sample), sample
        assert not rclone_name.search(sample), sample
    assert retention.search("yawmi-20261211T230000.dump.age")
    assert rclone_name.search("yawmi-20261211T230000.dump.age")


def test_counts_run_in_one_read_only_transaction() -> None:
    env = _service(COUNTS)["environment"]
    assert env["PGOPTIONS"] == "-c default_transaction_read_only=on"
    sql = config(COUNTS, "q")
    assert sql.startswith("BEGIN READ ONLY;\n") and sql.rstrip().endswith("\nCOMMIT;")
    assert sql.count("BEGIN") == 1 and sql.count("COMMIT") == 1
    assert config(COUNTS, "run").count("psql ") == 1  # one session, one transaction


def test_m5_filter_is_the_one_of_0010() -> None:
    body = (MIGRATIONS_DIR / "0010_post_conversion.sql").read_text(encoding="utf-8")
    want = re.search(r"WHERE\s+(h\.outcome IS NOT NULL.*?u\.is_owner\))", body, re.DOTALL)
    assert want
    flat = " ".join(want[1].split())
    assert flat in " ".join(config(COUNTS, "q").split())


# --- on the test cluster --------------------------------------------------------------------


def _legacy(upto: str) -> None:
    """The test database `raqib` with the stub and the migrations up to `upto` (inclusive)."""

    async def build(folder: Path) -> None:
        await _exec(require_dsn(), "DROP DATABASE IF EXISTS yawmi WITH (FORCE)")
        await build_legacy(folder)

    folder = Path(__import__("tempfile").mkdtemp(prefix="yawmi-p11-"))
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        if path.name[:4] <= upto:
            (folder / path.name).write_bytes(path.read_bytes())
    asyncio.run(build(folder))


async def _exec(dsn: str, *sql: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        for statement in sql:
            await conn.execute(statement)
    finally:
        await conn.close()


async def _fetch(dsn: str, sql: str):
    conn = await asyncpg.connect(dsn)
    try:
        return await conn.fetchval(sql)
    finally:
        await conn.close()


@pytest.fixture(autouse=True)
def _no_database_yawmi():
    """Database `yawmi` holds yawmi_api's grants, which would keep the legacy rebuild from dropping
    the role: it is gone before and after every test here."""
    if DSN:
        asyncio.run(_exec(DSN, "DROP DATABASE IF EXISTS yawmi WITH (FORCE)"))
    yield
    if DSN:
        asyncio.run(_exec(DSN, "DROP DATABASE IF EXISTS yawmi WITH (FORCE)"))


def _exit(out: str) -> int:
    lines = EXIT_LINE.findall(out)
    assert lines, out
    return int(lines[-1])


@needs_db
def test_convert_dry_run_prints_counts_and_needs_the_jwt_file(tmp_path: Path) -> None:
    from conversion_world import build_pre_conversion, seed_mirror

    async def world() -> None:
        conn = await build_pre_conversion(require_dsn())
        try:
            await seed_mirror(conn)
        finally:
            await conn.close()

    asyncio.run(world())
    env = {"YAWMI_DB_NAME": "raqib", "YAWMI_CONVERT_MODE": "dry"}
    done = run_compose(CONVERT, tmp_path, require_dsn(), api=True, **env)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "outcomes.created=3" in done.stdout and done.stdout.rstrip().endswith(
        "exit=0 class=none"
    )
    (run_dir(tmp_path) / "yawmi" / "yawmi_jwt_secret").unlink()
    done = run_compose(CONVERT, tmp_path, require_dsn(), api=True, **env)
    assert done.returncode != 0 and _exit(done.stdout) != 0
    assert "class=none" not in done.stdout and "j" * 32 not in done.stdout + done.stderr


@needs_db
def test_link_dry_run_prints_counts_only(tmp_path: Path) -> None:
    _legacy("9999")
    dsn = require_dsn()
    asyncio.run(
        _exec(
            dsn,
            "INSERT INTO yawmi.users (id, auth_sub, email) VALUES"
            f" ('5e000000-0000-4000-8000-0000000000ab', '{SYNTH_SUB}', 'rehearsal@invalid')",
            "INSERT INTO yawmi.devices (id, name, kind, refresh_hash, paired_at,"
            " refresh_rotated_at, user_id) VALUES ('5e000000-0000-4000-8000-0000000000ac',"
            " 'rehearsal', 'web', 'x', now(), now(), '5e000000-0000-4000-8000-0000000000ab')",
        )
    )
    env = {"YAWMI_DB_NAME": "raqib", "YAWMI_LINK_SUB": SYNTH_SUB, "YAWMI_LINK_MODE": "dry"}
    done = run_compose(LINK, tmp_path, dsn, api=True, **env)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "@" not in done.stdout and "created_at=" not in done.stdout
    assert "devices=1 active_devices=1 pairing_codes=0" in done.stdout
    assert done.stdout.rstrip().endswith("exit=0 class=none")
    # a refusal keeps the command's own exit code (no pipe)
    env["YAWMI_LINK_SUB"] = "5e000000-0000-4000-8000-0000000000ff"
    done = run_compose(LINK, tmp_path, dsn, api=True, **env)
    assert done.returncode == 1 and done.stdout.rstrip().endswith("exit=1 class=not_found")


@needs_db
def test_counts_before_0005(tmp_path: Path) -> None:
    _legacy("0004")
    done = run_compose(COUNTS, tmp_path, require_dsn(), YAWMI_DB_NAME="raqib")
    out = done.stdout
    assert done.returncode == 0, out + done.stderr
    for line in ("q2=skipped no user_id", "q4=n/a", "meditation=n/a", "m5=n/a", "users=n/a"):
        assert line in out.splitlines()
    assert re.search(r"^ledger=.*0004_local_goals\.sql$", out, re.MULTILINE)
    assert re.search(r"^yawmi\.habits\|0$", out, re.MULTILINE)
    assert re.search(r"^mirror\|raqib\.goals\|\d+\|synced=", out, re.MULTILINE)
    assert re.search(r"^size\|raqib\|\d+$", out, re.MULTILINE)
    assert out.rstrip().endswith("exit=0 class=none")


def _yawmi_db(dsn: str) -> str:
    asyncio.run(_exec(dsn, "DROP DATABASE IF EXISTS yawmi WITH (FORCE)", "CREATE DATABASE yawmi"))
    return dsn_for("yawmi")


@needs_db
def test_counts_after_0005_with_m5_and_q2(tmp_path: Path) -> None:
    _legacy("0009")  # 0010 would refuse these outcomes; M5 is the count before it
    dsn = require_dsn()
    asyncio.run(
        _exec(
            dsn,
            "INSERT INTO yawmi.users (id) VALUES ('0b000000-0000-4000-8000-00000000000b')",
            "INSERT INTO yawmi.habits (user_id, code, title_ar, outcome, kind, target_per_period,"
            " period, start_day, created_by) VALUES"
            " ('0b000000-0000-4000-8000-00000000000b', 'x', 'ع', 'O1', 'boolean', 1, 'day',"
            " '2026-11-20', 'user'),"
            f" ('{OWNER}', 'y', 'ع', 'O2', 'boolean', 1, 'day', '2026-11-20', 'user'),"
            " ('0b000000-0000-4000-8000-00000000000b', 'z', 'ع', 'G-0123abcd', 'boolean', 1,"
            " 'day', '2026-11-20', 'user')",
        )
    )
    done = run_compose(COUNTS, tmp_path, dsn, YAWMI_DB_NAME="raqib")
    lines = done.stdout.splitlines()
    assert "m5=1" in lines and "habits|owner=1|other=2" in lines and "users=2" in lines
    assert "meditation=n/a" in lines and "q4=n/a" in lines


@needs_db
def test_dump_then_restore_and_drop(tmp_path: Path) -> None:
    _legacy("9999")
    dsn = require_dsn()
    target = _yawmi_db(dsn)
    run = run_dir(tmp_path)
    # a source database `yawmi` with schema yawmi: the move's result
    done = subprocess.run(
        ["pg_dump", "-d", dsn, "-n", "yawmi", "-Fc", "-f", str(run / "src.dump")],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        ["pg_restore", "-d", target, str(run / "src.dump")], check=True, capture_output=True
    )
    asyncio.run(
        _exec(
            target, "INSERT INTO yawmi.users (id) VALUES ('0b000000-0000-4000-8000-00000000000b')"
        )
    )
    done = run_compose(DUMP, tmp_path, dsn, YAWMI_DB_NAME="yawmi")
    assert done.returncode == 0, done.stdout + done.stderr
    found = re.search(
        r"^dump file=(yawmi-yawmi-\S+\.dump) bytes=(\d+) sha256=([0-9a-f]{64})$",
        done.stdout,
        re.MULTILINE,
    )
    assert found, done.stdout
    name, size, sha = found.groups()
    dumped = run / "backups" / name
    assert (
        int(size) == dumped.stat().st_size
        and sha == hashlib.sha256(dumped.read_bytes()).hexdigest()
    )
    asyncio.run(_exec(target, "DELETE FROM yawmi.users WHERE id <> '" + OWNER + "'"))

    env = {"YAWMI_DB_NAME": "yawmi", "YAWMI_RESTORE_FILE": name, "YAWMI_RESTORE_SHA256": "0" * 64}
    done = run_compose(RESTORE, tmp_path, dsn, **env)
    assert done.returncode != 0 and "sha256" in done.stdout and "yawmi.users|" not in done.stdout
    env["YAWMI_RESTORE_SHA256"] = sha
    done = run_compose(RESTORE, tmp_path, dsn, **{**env, "YAWMI_DB_NAME": "raqib"})
    assert done.returncode != 0 and "YAWMI_DB_NAME" in done.stdout
    done = run_compose(RESTORE, tmp_path, dsn, **env)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "yawmi.users|2" in done.stdout.splitlines()
    assert re.search(r"^ledger=0001_yawmi_schema\.sql,", done.stdout, re.MULTILINE)
    assert asyncio.run(_fetch(target, "SELECT count(*) FROM yawmi.users")) == 2

    for bad in ("raqib", "postgres", "Yawmi", "yawmi "):
        done = run_compose(DROP, tmp_path, dsn, YAWMI_DROP_DB=bad)
        assert done.returncode != 0 and "=dropped" not in done.stdout
    done = run_compose(DROP, tmp_path, dsn, YAWMI_DROP_DB="yawmi")
    assert done.returncode == 0 and "drop-db yawmi=dropped" in done.stdout.splitlines()
    done = run_compose(DROP, tmp_path, dsn, YAWMI_DROP_DB="yawmi")
    assert done.returncode == 0 and "drop-db yawmi=absent" in done.stdout.splitlines()


@needs_db
def test_drop_and_restore_refuse_while_yawmi_api_has_a_session(tmp_path: Path) -> None:
    _legacy("0004")
    dsn = require_dsn()
    target = _yawmi_db(dsn)
    run = run_dir(tmp_path)
    (run / "backups" / "x.dump").write_bytes(b"x")
    sha = hashlib.sha256(b"x").hexdigest()
    url = dsn.replace("://postgres@", "://yawmi_api@", 1)

    async def with_session() -> list[subprocess.CompletedProcess[str]]:
        held = await asyncpg.connect(url)
        try:
            env = {
                "YAWMI_DB_NAME": "yawmi",
                "YAWMI_RESTORE_FILE": "x.dump",
                "YAWMI_RESTORE_SHA256": sha,
            }
            return [
                run_compose(DROP, tmp_path, dsn, YAWMI_DROP_DB="yawmi"),
                run_compose(RESTORE, tmp_path, dsn, **env),
            ]
        finally:
            await held.close()

    for done in asyncio.run(with_session()):
        assert done.returncode == 1 and "open sessions" in done.stdout, done.stdout
    assert asyncio.run(_fetch(target, "SELECT 1")) == 1  # still there
    asyncio.run(_exec(dsn, "DROP DATABASE IF EXISTS yawmi WITH (FORCE)"))
    assert UUID(OWNER)
