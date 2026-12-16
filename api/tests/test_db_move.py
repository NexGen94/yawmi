"""The move of schema yawmi from the legacy database `raqib` to its own database (W16, stage 2).

Three one-off files run in order, sharing `yawmi_backup_daily` as 70:70 (D-132): `yawmi-db-move-1-dump.yml`
(guards, dump, create the database), `yawmi-migrate.yml --baseline` (the empty target gets its
schema), `yawmi-db-move-2-restore.yml` (data only, per-table counts compared, exit non-zero on any
mismatch). The inline scripts run here for real with `sh`, `psql`, `pg_dump` and `pg_restore`
(from `PATH`; locally from the uv cache's `pgserver/pginstall/bin`); a machine without them skips
these tests, and CI (which sets `CI`) fails instead.
"""

import hashlib
import os
import re
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

import asyncpg
import pytest
from migrate_harness import (
    backup_file,
    build_legacy,
    fresh_database,
    needs_db,
    require_dsn,
)
from owned_rows import SEED, seed_row
from rehearsal_rows import created_by

from yawmi.auth.users import OWNED_TABLES
from yawmi.db.migrate import BASELINE_UPTO, MIGRATIONS_DIR, run_migrate

REPO = Path(__file__).resolve().parents[2]
MOVE_1 = REPO / "deploy" / "compose" / "yawmi-db-move-1-dump.yml"
MOVE_2 = REPO / "deploy" / "compose" / "yawmi-db-move-2-restore.yml"
TARGET = "yawmi_mv_test"
EMPTY_SOURCE = "yawmi_mv_empty"
ALL_FILES = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql"))
# the move contract is the baseline set: a migration after it is applied by `migrate`, not moved
BASELINE_SET = [n for n in ALL_FILES if n[:4] <= BASELINE_UPTO]
# owned tables a migration after the baseline creates (0025 appointments): the baseline database
# cannot hold them yet, so the legacy seed leaves them out
AFTER_BASELINE = {
    t.removeprefix("yawmi.") for t in created_by(f"{int(BASELINE_UPTO) + 1:04d}", "9999")
}
TOOLS = ("sh", "psql", "pg_dump", "pg_restore")
MOVE_2_FAILED = (
    "yawmi-move: the data restore failed in table {table} (no data row was restored; the "
    "baseline's owner row was removed, so file 3 can be re-run once the cause is fixed)"
)


def _script(path: Path) -> str:
    yaml = pytest.importorskip("yaml")
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    # read_only: true rules out a `configs: content:` file (docker/compose#12031): the script is
    # the one `command` argument of `sh -c`
    service = data["services"]["yawmi-move"]
    assert service["entrypoint"] == ["/bin/sh", "-c"], path.name
    assert "configs" not in data and "configs" not in service, path.name
    (script,) = service["command"]
    return script.replace("$$", "$")


def _need_tools() -> dict[str, str]:
    found = {name: shutil.which(name) for name in TOOLS}
    missing = [name for name, where in found.items() if where is None]
    if missing:
        if os.environ.get("CI"):
            pytest.fail(f"{', '.join(missing)} must be on PATH in CI")
        pytest.skip(f"{', '.join(missing)} not on PATH")
    return {name: where for name, where in found.items() if where}


def _run(
    compose: Path, work: Path, path_first: Path | None = None, **env: str
) -> subprocess.CompletedProcess[str]:
    """The compose file's script as the container runs it, with its paths in a scratch folder."""
    sh = _need_tools()["sh"]
    url = urlsplit(require_dsn())
    script = (
        _script(compose)
        .replace("/backups/", "../backups/")
        .replace('PGPASSWORD="$(cat /run/raqib/admin_pw)"', "PGPASSWORD=unused")
        .replace("/tmp/", "tmp/")
        .replace("until pg_isready -q", "until true")
    )
    folder = work / compose.stem
    (folder / "tmp").mkdir(parents=True, exist_ok=True)
    (work / "backups").mkdir(exist_ok=True)
    (folder / "load.sh").write_text(script, encoding="utf-8", newline="\n")
    full = {
        **os.environ,
        "PGHOST": url.hostname or "127.0.0.1",
        "PGPORT": str(url.port or 5432),
        "PGUSER": url.username or "postgres",
        "YAWMI_TARGET_DB": TARGET,
        **env,
    }
    if path_first is not None:  # a stub tool found before the real one
        full["PATH"] = f"{path_first}{os.pathsep}{full.get('PATH', '')}"
    return subprocess.run(
        [sh, "load.sh"], cwd=folder, env=full, check=False, capture_output=True, text=True
    )


async def _seed_two_users(work: Path) -> tuple[str, str]:
    """The legacy database `raqib`, the baseline migrations applied, one row in every owned table
    for each of two users."""
    upto = work / "baseline-migrations"
    upto.mkdir(exist_ok=True)
    for name in BASELINE_SET:
        shutil.copyfile(MIGRATIONS_DIR / name, upto / name)
    await build_legacy(upto)
    pool = await asyncpg.create_pool(require_dsn(), min_size=1, max_size=1)
    users = ("0a000000-0000-4000-8000-00000000000a", "0b000000-0000-4000-8000-00000000000b")
    try:
        later = {
            r["table_name"]
            for r in await pool.fetch(
                "SELECT table_name FROM information_schema.tables"
                " WHERE table_schema = 'yawmi' AND table_name = ANY($1::text[])",
                sorted(AFTER_BASELINE),
            )
        }
        assert not later, later  # each is made after the baseline, so the legacy has none
        for user in users:
            await pool.execute("INSERT INTO yawmi.users (id) VALUES ($1::uuid)", UUID(user))
            for table in sorted(set(OWNED_TABLES) - AFTER_BASELINE):
                try:
                    await seed_row(pool, table, UUID(user))
                except asyncpg.UniqueViolationError:
                    pass  # a key the seed shares across users (a push endpoint): one user has it
    finally:
        await pool.close()
    return users


async def _counts(dsn: str) -> dict[str, int]:
    conn = await asyncpg.connect(dsn)
    try:
        tables = [
            r[0]
            for r in await conn.fetch(
                "SELECT relname FROM pg_class WHERE relnamespace = 'yawmi'::regnamespace"
                " AND relkind = 'r' AND relname <> 'schema_migrations' ORDER BY 1"
            )
        ]
        return {t: await conn.fetchval(f"SELECT count(*) FROM yawmi.{t}") for t in tables}
    finally:
        await conn.close()


def _dump_name_and_sha(out: str, work: Path) -> tuple[str, str]:
    name = re.search(r"dump (yawmi-move-\S+\.dump)", out)
    sha = re.search(r"sha256=([0-9a-f]{64})", out)
    assert name and sha, out
    return name[1], sha[1]


async def _baseline_target(work: Path, dsn: str) -> None:
    sha, backup = backup_file(work)
    # RUNBOOK 15.2: the move carries the baseline's set exactly, so a later file (0021) waits
    await run_migrate(dsn, backup_sha256=sha, backup_file=backup, baseline=True, to=BASELINE_UPTO)


def _target_dsn() -> str:
    from migrate_harness import dsn_for

    return dsn_for(TARGET)


@needs_db
async def test_move_counts_match(tmp_path: Path) -> None:
    _need_tools()
    users = await _seed_two_users(tmp_path)
    first = _run(MOVE_1, tmp_path)
    assert first.returncode == 0, first.stdout + first.stderr
    name, sha = _dump_name_and_sha(first.stdout, tmp_path)
    assert hashlib.sha256((tmp_path / "backups" / name).read_bytes()).hexdigest() == sha
    try:
        await _baseline_target(tmp_path, _target_dsn())
        second = _run(MOVE_2, tmp_path, YAWMI_MOVE_DUMP=name, YAWMI_MOVE_SHA256=sha)
        assert second.returncode == 0, second.stdout + second.stderr
        assert "counts equal" in second.stdout
        source = await _counts(require_dsn())
        target = await _counts(_target_dsn())
        # two rows for each table the seed fills (the tables after the baseline are not seeded)
        assert source == target and sum(source.values()) >= 2 * len(set(SEED) - AFTER_BASELINE)
        # the ledger was written by the baseline and not by the restore
        conn = await asyncpg.connect(_target_dsn())
        try:
            assert [
                r[0]
                for r in await conn.fetch("SELECT filename FROM yawmi.schema_migrations ORDER BY 1")
            ] == BASELINE_SET
            # RLS isolates user A from user B on the target
            await conn.execute("SET ROLE yawmi_user")
            await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", users[0])
            seen = await conn.fetch("SELECT DISTINCT user_id::text FROM yawmi.habits")
            assert [r[0] for r in seen] == [users[0]]
            await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", users[1])
            seen = await conn.fetch("SELECT DISTINCT user_id::text FROM yawmi.habits")
            assert [r[0] for r in seen] == [users[1]]
        finally:
            await conn.close()
        # the output carries counts and fingerprints, never a row of data
        assert "@" not in second.stdout
    finally:
        await _drop_target()


async def _drop_target() -> None:
    admin = await asyncpg.connect(require_dsn())
    try:
        await admin.execute(f'DROP DATABASE IF EXISTS "{TARGET}" WITH (FORCE)')
    finally:
        await admin.close()


@needs_db
async def test_move_refuses_on_count_mismatch(tmp_path: Path) -> None:
    """The source changed after the dump (the API came back): the restore's counts differ, and the
    step exits non-zero. A row deleted on the target afterwards is caught the same way."""
    _need_tools()
    await _seed_two_users(tmp_path)
    first = _run(MOVE_1, tmp_path)
    assert first.returncode == 0, first.stdout + first.stderr
    name, sha = _dump_name_and_sha(first.stdout, tmp_path)
    try:
        await _baseline_target(tmp_path, _target_dsn())
        source = await asyncpg.connect(require_dsn())
        try:
            await source.execute("DELETE FROM yawmi.habit_reminders")  # written after the dump
            await source.execute(
                "INSERT INTO yawmi.users (id) VALUES ('0c000000-0000-4000-8000-00000000000c')"
            )
        finally:
            await source.close()
        late = _run(MOVE_2, tmp_path, YAWMI_MOVE_DUMP=name, YAWMI_MOVE_SHA256=sha)
        assert late.returncode != 0 and "count mismatch" in late.stdout
        # a target that is not empty is refused before anything is restored again
        again = _run(MOVE_2, tmp_path, YAWMI_MOVE_DUMP=name, YAWMI_MOVE_SHA256=sha)
        assert again.returncode != 0 and "not empty" in again.stdout
        # compare-only mode: one row deleted on the target, the source put back as it was dumped
        await _drop_target()
        await _seed_two_users(tmp_path)
        first = _run(MOVE_1, tmp_path)
        name, sha = _dump_name_and_sha(first.stdout, tmp_path)
        await _baseline_target(tmp_path, _target_dsn())
        ok = _run(MOVE_2, tmp_path, YAWMI_MOVE_DUMP=name, YAWMI_MOVE_SHA256=sha)
        assert ok.returncode == 0, ok.stdout + ok.stderr
        target = await asyncpg.connect(_target_dsn())
        try:
            await target.execute(
                "DELETE FROM yawmi.mood_logs WHERE ctid IN (SELECT ctid FROM yawmi.mood_logs LIMIT 1)"
            )
        finally:
            await target.close()
        check = _run(
            MOVE_2,
            tmp_path,
            YAWMI_MOVE_DUMP=name,
            YAWMI_MOVE_SHA256=sha,
            YAWMI_MOVE_COMPARE_ONLY="1",
        )
        assert check.returncode != 0 and "count mismatch: mood_logs" in check.stdout
    finally:
        await _drop_target()


@needs_db
async def test_move_1_removes_its_plaintext_dump_when_it_fails_after_writing_it(
    tmp_path: Path,
) -> None:
    """A run that stops after `pg_dump` (here `pg_restore --list` fails) must not leave every
    user's data unencrypted in the daily volume: the EXIT trap removes it unless the run ended."""
    _need_tools()
    await _seed_two_users(tmp_path)
    stub = tmp_path / "stub"
    stub.mkdir()
    fake = stub / "pg_restore"
    fake.write_text("#!/bin/sh\nexit 1\n", encoding="utf-8", newline="\n")
    fake.chmod(0o755)
    out = _run(MOVE_1, tmp_path, path_first=stub)
    assert out.returncode != 0, out.stdout
    assert "step 1 done" not in out.stdout
    assert list((tmp_path / "backups").glob("*.dump")) == []


@needs_db
async def test_move_refuses_on_migration_set_mismatch(tmp_path: Path) -> None:
    _need_tools()
    await _seed_two_users(tmp_path)
    conn = await asyncpg.connect(require_dsn())
    try:
        await conn.execute("DELETE FROM yawmi.schema_migrations WHERE filename LIKE '0020%'")
    finally:
        await conn.close()
    out = _run(MOVE_1, tmp_path)
    assert out.returncode != 0 and "migration set" in out.stdout
    assert list((tmp_path / "backups").glob("*.dump")) == []  # nothing was dumped


@needs_db
async def test_move_refuses_while_yawmi_api_session_open(tmp_path: Path) -> None:
    _need_tools()
    await _seed_two_users(tmp_path)
    url = urlsplit(require_dsn())
    api = await asyncpg.connect(
        user="yawmi_api", host=url.hostname, port=url.port, database="raqib"
    )
    try:
        out = _run(MOVE_1, tmp_path)
        assert out.returncode != 0 and "yawmi_api has 1 open sessions" in out.stdout
        assert list((tmp_path / "backups").glob("*.dump")) == []
    finally:
        await api.close()


@needs_db
async def test_move_with_no_yawmi_schema_moves_nothing(tmp_path: Path) -> None:
    _need_tools()
    async with fresh_database(EMPTY_SOURCE):
        out = _run(MOVE_1, tmp_path, YAWMI_SOURCE_DB=EMPTY_SOURCE)
    assert out.returncode == 0 and "schema yawmi is absent" in out.stdout
    assert list((tmp_path / "backups").glob("*.dump")) == []


def test_move_scripts_have_valid_shell_syntax(tmp_path: Path) -> None:
    sh = shutil.which("sh")
    if sh is None:
        pytest.skip("no POSIX sh on this machine")
    for compose in (MOVE_1, MOVE_2):
        script = tmp_path / f"{compose.stem}.sh"
        script.write_text(_script(compose), encoding="utf-8", newline="\n")
        result = subprocess.run(
            [sh, "-n", str(script)], check=False, capture_output=True, text=True
        )
        assert result.returncode == 0, result.stderr


def test_move_files_list_the_baseline_migration_set_inline() -> None:
    for compose in (MOVE_1, MOVE_2):
        script = _script(compose)
        listed = re.findall(r"\b\d{4}_[a-z0-9_]+\.sql\b", script)
        assert listed == BASELINE_SET, compose.name


def test_move_scripts_double_every_dollar_for_compose() -> None:
    """A lone `$` in `command` is interpolated by Compose before the shell sees it."""
    yaml = pytest.importorskip("yaml")
    for compose in (MOVE_1, MOVE_2):
        data = yaml.safe_load(compose.read_text(encoding="utf-8"))
        (raw,) = data["services"]["yawmi-move"]["command"]
        assert "$" not in raw.replace("$$", ""), compose.name  # also catches `$$$VAR`


@needs_db
async def test_move_2_prints_no_row_when_the_target_rejects_one(tmp_path: Path) -> None:
    """A row the target refuses (a CHECK the source lacks) stops the data-only restore. Postgres
    would print `Failing row contains (...)` with the row; the step prints one plain line and
    exits 1, and the single transaction leaves the target as it was."""
    _need_tools()
    users = await _seed_two_users(tmp_path)
    first = _run(MOVE_1, tmp_path)
    assert first.returncode == 0, first.stdout + first.stderr
    name, sha = _dump_name_and_sha(first.stdout, tmp_path)
    try:
        await _baseline_target(tmp_path, _target_dsn())
        target = await asyncpg.connect(_target_dsn())
        try:
            await target.execute(
                "ALTER TABLE yawmi.habits ADD CONSTRAINT yawmi_mv_reject CHECK (false) NOT VALID"
            )
        finally:
            await target.close()
        out = _run(MOVE_2, tmp_path, YAWMI_MOVE_DUMP=name, YAWMI_MOVE_SHA256=sha)
        both = out.stdout + out.stderr
        assert out.returncode != 0, both
        # the table is named (its name is a schema fact); the row, its values and the user are not
        assert MOVE_2_FAILED.format(table="habits") in out.stdout, both
        for leak in ("Failing row", "DETAIL", "CONTEXT", "COPY", "violates", *users):
            assert leak not in both, leak
        assert not (tmp_path / MOVE_2.stem / "tmp" / "restore.err").exists()  # removed, unread
        counts = await _counts(_target_dsn())
        assert sum(n for t, n in counts.items() if t != "users") == 0
    finally:
        await _drop_target()
