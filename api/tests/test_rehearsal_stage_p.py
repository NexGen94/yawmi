"""W19 Stage P: the rest of the item-3 tests.

The cluster guard of the hand-written files, the PGHOST literal of the fetch file, no content in any
printout, the one-off wrapper loading the JWT secret (sources and copies), `link-user --dry-run`
printing no email, the RC app starting with exactly the rehearsal environment, the count queries
on the test cluster, and the migrate guard taking the pre-flight backup after 0005.

The count queries need `xpath`/`query_to_xml`; where the server has no libxml (a developer's
Windows build) `rehearsal_harness` stands two functions in for them, and CI runs the real ones.
"""

import asyncio
import hashlib
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from uuid import UUID

import asyncpg
import pytest
from conversion_world import build_pre_conversion, seed_mirror
from migrate_harness import backup_file, build_legacy, dsn_for, needs_db, require_dsn
from owned_rows import seed_row
from rehearsal_harness import (
    COMPOSE,
    REHEARSAL,
    as_cluster,
    compose,
    compose_script,
    need_tools,
    run_compose,
    run_dir,
    run_script,
    start_script,
    stop_process,
)
from test_p11_oneoffs import SYNTH_SUB, _exec, _legacy
from test_rehearsal_files import FETCH, FILES, PRODUCTION_NAMES, build_rehearsal

from yawmi.db.migrate import BASELINE_UPTO, MIGRATIONS_DIR, MigrateRefused, run_migrate

REPO = REHEARSAL.parents[1]
SOURCES = [COMPOSE / name for name in build_rehearsal.SOURCES]
OWNER_ID = "00000000-0000-7000-8000-000000000001"
ITEM_ZERO = [
    COMPOSE / f"yawmi-{n}.yml"
    for n in ("convert-mirror", "link-user", "counts", "dump", "drop-db", "restore-dump")
]
JWT_EXPORT = 'YAWMI_JWT_SECRET="$$(cat /run/yawmi/yawmi_jwt_secret)" && export YAWMI_JWT_SECRET'
PG_FILES = ("restore", "counts", "account", "lastresort", "backup")


def _text(path: Path) -> str:
    return path.read_bytes().decode("utf-8")


def _hand(stem: str) -> Path:
    return REHEARSAL / f"yawmi-rehearsal-{stem}.yml"


# ---- fetch ------------------------------------------------------------------------------------


def test_fetch_pghost_equals_backup_restore() -> None:
    """Byte-equal to the plan repo's `backup-restore.yml`; no value is ever printed."""
    literal = compose(FETCH)["services"]["step"]["environment"]["PGHOST"]
    assert re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", literal), (
        "PGHOST is a literal name, no substitution"
    )
    plan = os.environ.get("YAWMI_PLAN_REPO")
    if not plan:
        pytest.skip("YAWMI_PLAN_REPO is not set (CI): the leader runs this before S0")
    source = (Path(plan) / "raqib" / "server" / "backup-restore.yml").read_text(encoding="utf-8")
    match = re.search(r"export PGHOST=(\S+)", source)
    assert match, "backup-restore.yml sets PGHOST"
    equal = match.group(1) == literal
    assert equal, "the PGHOST literal of the fetch file differs from backup-restore.yml"


def test_fetch_declares_and_mounts_every_production_name_read_only() -> None:
    data = compose(FETCH)
    service = data["services"]["step"]
    for section in ("volumes", "networks"):
        for key, spec in data[section].items():
            if not key.startswith("yawmi_rehearsal_"):
                assert spec["external"] is True, key
    mounts = {m.split(":")[0]: m.split(":")[2:] for m in service["volumes"]}
    assert mounts["raqib_secrets"] == ["ro"] and mounts["raqib_backup"] == ["ro"]
    assert (
        service["networks"] == ["raqib"] and data["networks"]["raqib"]["name"] == "raqib_internal"
    )
    assert "environment" not in str(service.get("labels"))
    assert not any(name in _text(FETCH) for name in ("yawmi_secrets", "yawmi_backups", "n8n"))
    assert PRODUCTION_NAMES  # the allowlist test of test_rehearsal_files names the rest


# ---- the cluster guard of the hand-written files ----------------------------------------------


@pytest.mark.parametrize("stem", PG_FILES)
def test_hand_written_postgres_scripts_start_with_the_guard(stem: str) -> None:
    text = _text(_hand(stem))
    guard = build_rehearsal.PG_GUARD.strip()
    if stem in ("account", "lastresort", "backup"):  # their refusal prints its class (round 2 & 3)
        guard = guard.replace(
            "echo guard=refused; exit 1;",
            'echo "guard=refused class=$$(c "$$ERR")"; exit 1;',
        )
    assert guard in text, stem
    # a call has arguments after `psql`; backup's tool check names it in a list (`psql;`)
    first = re.search(r"^[^#\n]*\bpsql\s[^\n]*$", text, re.MULTILINE)
    assert first and guard == first.group(0).strip(), f"{stem}: the guard is the first psql call"


def test_the_probe_wrapper_runs_the_api_guard_before_any_admin_call() -> None:
    text = _text(_hand("e2e"))
    assert build_rehearsal.API_GUARD in text
    assert text.index(build_rehearsal.API_GUARD) < text.index("a pair-code")


# ---- no content in any printout ---------------------------------------------------------------

COMMAND = re.compile(r"(?<![\w./=$-])(pg_restore|pg_dump|pg_dumpall|psql|yawmi-admin)(?=\s)")
SECRETS = re.compile(
    r"\$\$\{?(PGPASSWORD|YAWMI_JWT_SECRET|code|svc|o)\b|\$\$\(cat [^)]*(_pw|jwt_secret)"
)


def _statements(text: str) -> list[str]:
    """The shell lines of a file's scripts, a backslash continuation joined, comments dropped."""
    lines = [ln for ln in text.split("\n") if not ln.lstrip().startswith("#")]
    return re.sub(r"\\\n\s*", " ", "\n".join(lines)).split("\n")


@pytest.mark.parametrize("path", [*FILES, *ITEM_ZERO], ids=lambda p: f"{p.parent.name}/{p.name}")
def test_scripts_print_no_content(path: Path) -> None:
    text = _text(path)
    # the generator's wrapper: a loader's load.sh, or a move file's subshell, with stderr appended
    wrapped = re.search(r"/yawmi/[\w-]+\.sh 2>>|\n *\) 2>>\"\$\$ERR\"; rc=", text) is not None
    for line in _statements(text):
        if re.match(r"\s*(echo|printf)\b", line):
            assert not SECRETS.search(line), (
                f"{path.name}: a secret reaches a printout: {line[:60]}"
            )
            assert "SELECT" not in line.upper().replace("'", ""), f"{path.name}: {line[:60]}"
        if not COMMAND.search(line) or line.lstrip().startswith(("echo", "printf")):
            continue  # the guard line is checked like any other: its stderr goes to $ERR
        if re.match(r"\s*-\s", line) and "sh -c" not in line and "ERR=" not in line:
            continue  # a list item that is text for another script, not a call of its own
        if wrapped or re.match(r"\s*\w+=[\"']", line):
            continue  # the script's own stderr is redirected as a whole / an assignment, used later
        assert "2>" in line or "2>>" in line, f"{path.name}: stderr is not redirected: {line[:70]}"
    if any(COMMAND.search(line) for line in _statements(text)):
        assert "exit=" in text and "class=" in text, f"{path.name}: no exit line"
    for line in _statements(text):
        if (
            re.search(r"(?<![\w./=$-])psql\s", line)
            and "VERBOSITY=terse" not in text
            and path in FILES
        ):
            pytest.fail(f"{path.name}: psql without VERBOSITY=terse anywhere in the file")


# ---- the one-off wrapper loads the JWT secret -------------------------------------------------


@pytest.fixture
def no_yawmi_database():
    async def drop() -> None:
        await _exec(require_dsn(), "DROP DATABASE IF EXISTS yawmi WITH (FORCE)")

    asyncio.run(drop())
    yield
    asyncio.run(drop())


@pytest.mark.parametrize(
    "path", [COMPOSE / "yawmi-convert-mirror.yml", COMPOSE / "yawmi-link-user.yml"]
)
def test_source_files_carry_the_jwt_export(path: Path) -> None:
    assert JWT_EXPORT in _text(path)
    assert JWT_EXPORT in _text(REHEARSAL / f"copy-{path.name}"), "the map adds none, keeps it"


@needs_db
def test_oneoffs_load_the_jwt_secret(tmp_path: Path, no_yawmi_database: None) -> None:
    """`convert-mirror --dry-run`, `link-user --dry-run` and the probe's `pair-code`, as their files
    run them, with no secret in the outer environment: green with the secret file, and a refusal
    with `class=` set (and no secret printed) without it."""
    dsn = require_dsn()
    secret = "j" * 48

    async def world() -> None:
        conn = await build_pre_conversion(dsn)
        try:
            await seed_mirror(conn)
        finally:
            await conn.close()

    asyncio.run(world())
    for source in (False, True):
        folder = tmp_path / ("source" if source else "copy")
        path = (COMPOSE if source else REHEARSAL) / (
            "yawmi-convert-mirror.yml" if source else "copy-yawmi-convert-mirror.yml"
        )
        env = {"YAWMI_DB_NAME": "raqib", "YAWMI_CONVERT_MODE": "dry"}
        done = run_compose(path, folder, dsn, api=True, rehearse=not source, **env)
        assert done.returncode == 0 and done.stdout.rstrip().endswith("exit=0 class=none"), (
            done.stdout
        )
        (run_dir(folder) / "yawmi" / "yawmi_jwt_secret").unlink()
        done = run_compose(path, folder, dsn, api=True, rehearse=not source, **env)
        assert done.returncode != 0 and "class=none" not in done.stdout
        assert secret not in done.stdout + done.stderr
    # the probe's pair-code: the first admin call of the wrapper, on the restored database
    probe = tmp_path / "probe"
    stdout = run_compose(
        REHEARSAL / "yawmi-rehearsal-e2e.yml",
        probe,
        dsn,
        api=True,
        rehearse=True,
        REHEARSAL_PROBE="read",
        YAWMI_DB_NAME="raqib",
    ).stdout
    assert stdout.startswith("exit=0 class=none\nexit=0 class=none\n"), stdout
    (run_dir(probe) / "yawmi" / "yawmi_jwt_secret").unlink()
    done = run_compose(
        REHEARSAL / "yawmi-rehearsal-e2e.yml",
        probe,
        dsn,
        api=True,
        rehearse=True,
        REHEARSAL_PROBE="read",
        YAWMI_DB_NAME="raqib",
    )
    first = done.stdout.splitlines()[0]
    assert done.returncode != 0 and re.fullmatch(r"exit=[1-9]\d* class=(?!none)\w+", first), (
        done.stdout
    )
    assert secret not in done.stdout + done.stderr


@needs_db
@pytest.mark.parametrize("source", [True, False], ids=["production", "rehearsal-copy"])
def test_link_user_dry_run_prints_no_email(
    tmp_path: Path, source: bool, no_yawmi_database: None
) -> None:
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
    path = COMPOSE / "yawmi-link-user.yml" if source else REHEARSAL / "copy-yawmi-link-user.yml"
    env = {"YAWMI_DB_NAME": "raqib", "YAWMI_LINK_SUB": SYNTH_SUB, "YAWMI_LINK_MODE": "dry"}
    done = run_compose(path, tmp_path, dsn, api=True, rehearse=not source, **env)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "@" not in done.stdout and "created_at=" not in done.stdout
    assert "devices=1 active_devices=1 pairing_codes=0" in done.stdout
    env["YAWMI_LINK_SUB"] = "5e000000-0000-4000-8000-0000000000ff"
    done = run_compose(path, tmp_path, dsn, api=True, rehearse=not source, **env)
    assert done.returncode == 1 and done.stdout.rstrip().endswith("exit=1 class=not_found")


# ---- the RC app starts with exactly the rehearsal environment ---------------------------------


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _gets(url: str) -> int | None:
    try:
        return urllib.request.urlopen(url, timeout=2).status
    except OSError:
        return None


@needs_db
@pytest.mark.parametrize("name", ["yawmi-rehearsal-api.yml", "yawmi-rehearsal-api-prod.yml"])
def test_app_starts_with_rehearsal_env(tmp_path: Path, name: str) -> None:
    """The service's own entrypoint string and environment (a local port and entrypoint path, the
    database name), outbound traffic refused: `/v1/health/live` is 200 and the log holds no error."""
    asyncio.run(build_legacy())
    dsn = require_dsn()
    port = _free_port()
    script, resolved = compose_script(
        REHEARSAL / name,
        tmp_path,
        dsn,
        service="api",
        YAWMI_DB_NAME="raqib",
        rewrite={
            "/usr/local/bin/yawmi-entrypoint": "yawmi-entrypoint",
            "--host 0.0.0.0": "--host 127.0.0.1",
            "--port 8000": f"--port {port}",
        },
    )
    assert "ANTHROPIC" not in " ".join(resolved) and "SUPABASE" not in " ".join(resolved)
    dead = "http://127.0.0.1:9"
    proc = start_script(
        script,
        tmp_path,
        dsn,
        api=True,
        HTTPS_PROXY=dead,
        HTTP_PROXY=dead,
        ALL_PROXY=dead,
        **resolved,
    )
    try:
        deadline = time.monotonic() + 40
        status = None
        while time.monotonic() < deadline and status != 200 and proc.poll() is None:
            status = _gets(f"http://127.0.0.1:{port}/v1/health/live")
            time.sleep(0.5)
    finally:
        output = stop_process(proc, port)
    assert status == 200, output[-600:]
    assert not re.search(r"Traceback|\bERROR\b|CRITICAL", output), output[-600:]


# ---- count queries on the test cluster --------------------------------------------------------

COUNTS = REHEARSAL / "yawmi-rehearsal-counts.yml"


def _counts(tmp_path: Path, label: str, db: str = "raqib", compare: str = "") -> str:
    done = run_compose(
        COUNTS,
        tmp_path,
        require_dsn(),
        rehearse=True,
        REHEARSAL_DB=db,
        REHEARSAL_LABEL=label,
        REHEARSAL_COMPARE_TO=compare,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    return done.stdout


async def _habits_as_api(dsn: str, tenant: str) -> asyncpg.Record:
    """The habits a request of `yawmi_api` sees (`SET ROLE yawmi_user`) with `tenant` set:
    row-level security applies to it."""
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("SET ROLE yawmi_api")
        await conn.execute(
            "SET ROLE yawmi_user"
        )  # as a request does: the API's role, then the tenant's
        await conn.fetchval("SELECT set_config('yawmi.user_id', $1, false)", tenant)
        return await conn.fetchrow(
            "SELECT count(*) AS n, count(*) FILTER (WHERE user_id <> $1::uuid) AS other"
            " FROM yawmi.habits",
            tenant,
        )
    finally:
        await conn.close()


@needs_db
def test_counts_queries_on_local_pg(tmp_path: Path, no_yawmi_database: None) -> None:
    dsn = require_dsn()
    _legacy("0004")
    before = _counts(tmp_path, "c0")
    assert "q2=skipped" in before and "m5=n/a" in before and "meditation=n/a" in before
    assert re.search(r"^yawmi\.habits\|0$", before, re.MULTILINE)
    # 0009: an owner habit, a non-owner habit with an old-style outcome, a `G-` one, a second account
    _legacy("0009")
    other = "5e000000-0000-4000-8000-0000000000ab"
    asyncio.run(
        _exec(
            dsn,
            f"INSERT INTO yawmi.users (id, auth_sub, email) VALUES ('{other}', '{SYNTH_SUB}', 'rehearsal@invalid')",
            "SELECT set_config('yawmi.user_id', '00000000-0000-7000-8000-000000000001', false);"
            " INSERT INTO yawmi.habits (user_id, code, title_ar, kind, target_per_period, period, outcome, start_day, created_by)"
            " VALUES ('00000000-0000-7000-8000-000000000001', 'own', 'x', 'boolean', 1, 'day', 'O1', current_date, 'user')",
            f"INSERT INTO yawmi.habits (user_id, code, title_ar, kind, target_per_period, period, outcome, start_day, created_by)"
            f" VALUES ('{other}', 'o2', 'x', 'boolean', 1, 'day', 'O2', current_date, 'user'),"
            f" ('{other}', 'o3', 'x', 'boolean', 1, 'day', 'G-0000000a', current_date, 'user')",
        )
    )
    after = _counts(tmp_path, "c1", compare="c0")
    assert "m5=1" in after and re.search(r"^habits\|owner=1\|other=2$", after, re.MULTILINE)
    assert "q2=skipped" not in after and re.search(r"^yawmi\.habits\|3$", after, re.MULTILINE), (
        after
    )
    assert "diff yawmi.habits" in after  # a changed table is a diff line, never a verdict
    # `other=2` with no tenant set: the counting role is a superuser, so row-level security hides
    # nothing from it. The same table as `yawmi_api` with the owner as tenant shows the owner's
    # row only: the count of a superuser is what the proof is about.
    mine = asyncio.run(_habits_as_api(dsn, "00000000-0000-7000-8000-000000000001"))
    assert (mine["n"], mine["other"]) == (1, 0), mine
    # Q6: one changed value, one shifted timestamp or one missing row changes that table's hash
    # and no other table's
    previous = "c1"
    for number, change in enumerate(
        (
            "UPDATE yawmi.habits SET title_ar = 'y' WHERE code = 'o2'",
            "UPDATE yawmi.habits SET updated_at = updated_at + interval '1 second' WHERE code = 'o2'",
            "DELETE FROM yawmi.habits WHERE code = 'o3'",
        ),
        start=2,
    ):
        asyncio.run(_exec(dsn, change))
        label = f"c{number}"
        out = _counts(tmp_path, label, compare=previous)
        diffs = [line for line in out.splitlines() if line.startswith("diff ")]
        assert diffs and all(line.startswith("diff yawmi.habits q") for line in diffs), out
        assert any(" q6 " in line for line in diffs), out
        previous = label
    _q6_equal_after_a_data_only_restore(tmp_path, dsn)


def _q6_line(out: str, table: str) -> str:
    found = re.search(rf"^yawmi\.{table}\|md5=\S+$", out, re.MULTILINE)
    assert found, out
    return found[0]


def _q6_equal_after_a_data_only_restore(tmp_path: Path, dsn: str) -> None:
    """Q6 of a table restored data-only into a second database built from the baseline equals the
    source's (rows are compared as their `jsonb` text, not by column order or physical layout),
    and one changed value makes it differ. The source is at the baseline's own state."""
    _legacy(BASELINE_UPTO)

    async def seed() -> None:
        pool = await asyncpg.create_pool(dsn, min_size=1, max_size=1)
        try:
            await seed_row(pool, "habits", UUID(OWNER_ID))
        finally:
            await pool.close()

    asyncio.run(seed())
    source = _counts(tmp_path, "q6src")
    port = dsn.rsplit(":", 1)[1].split("/")[0]
    tool = ["-h", "127.0.0.1", "-p", port, "-U", "postgres"]
    dump = tmp_path / "habits-data.sql"
    done = subprocess.run(
        ["pg_dump", *tool, "--data-only", "--disable-triggers", "-t", "yawmi.habits", "-f", str(dump), "raqib"],
        capture_output=True, text=True, check=False,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr

    async def build_target() -> None:
        await _exec(dsn, "DROP DATABASE IF EXISTS yawmi WITH (FORCE)", "CREATE DATABASE yawmi")
        sha, backup = backup_file(tmp_path)
        await run_migrate(dsn_for("yawmi"), backup_sha256=sha, backup_file=backup, baseline=True)

    asyncio.run(build_target())
    loaded = subprocess.run(
        ["psql", *tool, "-q", "-v", "ON_ERROR_STOP=1", "-d", "yawmi", "-f", str(dump)],
        capture_output=True, text=True, check=False,
    )  # fmt: skip
    assert loaded.returncode == 0, loaded.stderr
    target = _counts(tmp_path, "q6dst", db="yawmi")
    assert re.search(r"^yawmi\.habits\|1$", target, re.MULTILINE), target
    assert _q6_line(target, "habits") == _q6_line(source, "habits")
    asyncio.run(_exec(dsn_for("yawmi"), "UPDATE yawmi.habits SET title_ar = title_ar || 'x'"))
    changed = _counts(tmp_path, "q6chg", db="yawmi")
    assert _q6_line(changed, "habits") != _q6_line(source, "habits")


@needs_db
def test_counts_q7_sequences_behind(tmp_path: Path) -> None:
    async def build(sql: str) -> None:
        await _exec(
            require_dsn(), "DROP DATABASE IF EXISTS yawmi WITH (FORCE)", "CREATE DATABASE yawmi"
        )
        dsn = require_dsn().rsplit("/", 1)[0] + "/yawmi"
        await _exec(dsn, sql)

    schema = (
        "CREATE SCHEMA yawmi; CREATE TABLE yawmi.schema_migrations (filename text);"
        " CREATE TABLE yawmi.t (id serial PRIMARY KEY); INSERT INTO yawmi.t (id) VALUES (5);"
    )
    try:
        asyncio.run(build(schema))
        out = _counts(tmp_path, "q7a", db="yawmi")
        assert "q7 sequences=1 behind=1" in out, out
        asyncio.run(
            _exec(require_dsn().rsplit("/", 1)[0] + "/yawmi", "SELECT setval('yawmi.t_id_seq', 5)")
        )
        assert "q7 sequences=1 behind=0" in _counts(tmp_path, "q7b", db="yawmi")
        asyncio.run(
            build("CREATE SCHEMA yawmi; CREATE TABLE yawmi.schema_migrations (filename text);")
        )
        assert "q7 sequences=0 behind=0" in _counts(tmp_path, "q7c", db="yawmi")
    finally:
        asyncio.run(_exec(require_dsn(), "DROP DATABASE IF EXISTS yawmi WITH (FORCE)"))


# ---- the migrate guard takes the pre-flight backup after 0005 ---------------------------------


@needs_db
async def test_backup_file_accepted_after_0005(tmp_path: Path) -> None:
    """A database whose ledger is past 0005 takes the backup file of `yawmi-db-5-backup.yml` (a
    dump taken at 0004) as `--backup-file`/`--backup-sha256`, and refuses a sha256 mismatch."""
    await build_legacy()
    dsn = require_dsn()
    dump = tmp_path / "yawmi-pre-0005-20261209T000000Z.dump"
    dump.write_bytes(b"PGDMP stand-in for the dump taken at 0004")
    sha = hashlib.sha256(dump.read_bytes()).hexdigest()
    conn = await asyncpg.connect(dsn)
    try:
        applied = await conn.fetchval("SELECT count(*) FROM yawmi.schema_migrations")
    finally:
        await conn.close()
    assert applied == len(list(MIGRATIONS_DIR.glob("*.sql"))) and applied > 5
    lines = await run_migrate(dsn, backup_sha256=sha, backup_file=dump, dry_run=True)
    assert lines[0] == f"backup sha256={sha} size={dump.stat().st_size}"
    with pytest.raises(MigrateRefused, match="does not match"):
        await run_migrate(dsn, backup_sha256="0" * 64, backup_file=dump, dry_run=True)


def test_production_tag_settings_need_only_the_jwt_secret() -> None:
    """The production-tag variant is proven locally only on the RC code (above); on tag
    `api-v0.3.1` the settings class needs `jwt_secret` and nothing else the file lacks."""
    done = subprocess.run(
        ["git", "show", "api-v0.3.1:api/yawmi/settings.py"],
        cwd=REPO,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if done.returncode != 0:
        pytest.skip("tag api-v0.3.1 is not in this clone")
    text = done.stdout
    assert re.search(r"^    jwt_secret: SecretStr$", text, re.MULTILINE)
    assert re.search(r"^    anthropic_api_key: SecretStr \| None = None$", text, re.MULTILINE)
    required = re.findall(r"^    ([a-z_]+): [^=\n]+$", text, re.MULTILINE)
    assert [name for name in required if name != "jwt_secret"] == []


# ---- harness pipe deadlock (round 3) & backup step checks (D-136) ----------------------------


def test_start_script_does_not_deadlock_past_4kb_of_output(tmp_path: Path) -> None:
    """`start_script` redirects stdout/stderr to a log file instead of an unread PIPE, so past 4 KB
    (or 64 KB on Linux) of output the child continues running instead of blocking on write."""
    need_tools("sh")
    # The interpreter and its code come through the environment, not the script text: `localise`
    # rewrites `/work` and `/yawmi/` in the text, and CI's checkout path has both.
    code = (
        "import sys, time; sys.stdout.write('x' * (1024 * 1024) + '\\n'); "
        "sys.stdout.flush(); open('after.flag', 'w').write('ok'); time.sleep(30)"
    )
    proc = start_script(
        '"$WRITER_PY" -c "$WRITER_CODE"',
        tmp_path,
        "postgresql://postgres@127.0.0.1:5432/postgres",
        WRITER_PY=sys.executable,
        WRITER_CODE=code,
    )
    try:
        flag = run_dir(tmp_path) / "after.flag"
        deadline = time.monotonic() + 5.0
        while not flag.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert flag.exists(), "child blocked writing >1 MB before completing stdout write"
    finally:
        out = stop_process(proc)
    assert "x" * 1024 in out and len(out) >= 1024 * 1024


@needs_db
def test_backup_step_refuses_missing_tools_and_other_cluster(tmp_path: Path) -> None:
    """D-136: `yawmi-rehearsal-backup.yml` fails closed if yawmi-backup image tools are absent,
    and refuses a wrong cluster name before touching Postgres."""
    dsn = require_dsn()
    # Missing image script (`/opt/yawmi-backup/backup.sh` absent locally without rewrite):
    missing = run_compose(
        _hand("backup"),
        tmp_path / "missing_tool",
        dsn,
        rehearse=True,
        YAWMI_BACKUP_AGE_RECIPIENT="age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p",
        YAWMI_DB_NAME="raqib",
    )
    assert missing.returncode != 0 and "missing yawmi-backup image tools" in missing.stdout
    # Stage backup.sh under /yawmi/ so localise() does not rewrite `/work`/`/yawmi/` in CI's checkout path
    wrong_dir = tmp_path / "wrong_cluster"
    staged_backup_sh = run_dir(wrong_dir) / "cfg" / "backup.sh"
    staged_backup_sh.parent.mkdir(parents=True, exist_ok=True)
    # a stand-in that leaves a mark: the guard must refuse before it could ever run
    staged_backup_sh.write_bytes(b'#!/bin/sh\n: > "$YAWMI_BACKUP_DIR/backup-ran.flag"\n')
    script, env = compose_script(
        _hand("backup"),
        wrong_dir,
        dsn,
        rewrite={"/opt/yawmi-backup/backup.sh": "/yawmi/backup.sh"},
        YAWMI_BACKUP_AGE_RECIPIENT="age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p",
        YAWMI_DB_NAME="raqib",
    )
    # Without `rehearse=True`, the script keeps `= yawmi_rehearsal ]` unless cluster is named so:
    wrong = run_script(
        as_cluster(script, "other_cluster"),
        wrong_dir,
        dsn,
        **env,
    )
    assert wrong.returncode == 1, wrong.stdout + wrong.stderr
    assert wrong.stdout.strip().splitlines()[-1] == "guard=refused class=cluster", wrong.stdout
    backups = run_dir(wrong_dir) / "backups"
    assert not backups.exists() or not any(backups.iterdir()), "backup.sh ran or wrote a file"
