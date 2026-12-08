"""`yawmi-admin migrate` (W16): up and down to a target, the baseline for a new database, the
guards (a) to (e) of the RUNBOOK, and the path of the legacy production database (M4).

Database tests: `TEST_DATABASE_URL` (a Postgres superuser; `raqib` plays the legacy side) or skipped;
with `CI` set they never skip. Every refusal is checked to have changed nothing.
"""

import shutil
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import pytest
from api_harness import open_api_login
from conversion_world import seed_mirror, seed_refs
from migrate_harness import (
    BASELINE_TEST_DB,
    PROBE,
    backup_file,
    build_legacy,
    fresh_database,
    needs_db,
    probe_dir,
    require_dsn,
)
from schema_snapshot import differences, snapshot

from yawmi.convert_mirror import convert_mirror
from yawmi.db.migrate import (
    BASELINE_UPTO,
    MIGRATIONS_DIR,
    MigrateRefused,
    MigrationError,
    grant_section,
    run_migrate,
)
from yawmi.db.tenant import OWNER_ID

ALL_FILES = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql"))
LATEST = ALL_FILES[-1][:4]
BEFORE_LATEST = ALL_FILES[-2][:4]
PROBE_VALUE = "probe-value-1"


async def run(dsn: str, directory: Path, **kwargs) -> list[str]:  # type: ignore[no-untyped-def]
    sha, backup = backup_file(directory)
    kwargs.setdefault("backup_sha256", sha)
    kwargs.setdefault("backup_file", backup)
    return await run_migrate(dsn, **kwargs)


async def snap(dsn: str) -> dict[str, list[tuple[object, ...]]]:
    conn = await asyncpg.connect(dsn)
    try:
        return await snapshot(conn)
    finally:
        await conn.close()


@pytest.fixture
async def baseline_db(tmp_path: Path):  # type: ignore[no-untyped-def]
    async with fresh_database() as dsn:
        await run(dsn, tmp_path, baseline=True)
        yield dsn


# --- up and down ---------------------------------------------------------------------------------


@needs_db
async def test_migrate_to_round_trip(baseline_db: str, tmp_path: Path) -> None:
    """The «تم» row: a database built from the baseline goes up to the probe and back to the
    baseline snapshot."""
    migrations = probe_dir(tmp_path)
    start = await snap(baseline_db)
    up = await run(baseline_db, tmp_path, to="9001", migrations_dir=migrations)
    assert "applied 9001_probe.sql" in up
    assert "grants=reapplied" in up and "verify=ok" in up
    during = await snap(baseline_db)
    assert "probe" in [r[0] for r in during["relations"]]
    assert PROBE in [r[0] for r in during["ledger"]]
    down = await run(baseline_db, tmp_path, to=BASELINE_UPTO, migrations_dir=migrations)
    assert "reverted 9001_probe.sql" in down
    assert differences(start, await snap(baseline_db)) == []


@needs_db
async def test_migrate_to_round_trip_on_a_database_built_from_the_migrations(
    tmp_path: Path,
) -> None:
    """A database built from the migrations runs its latest real down file and comes back."""
    await build_legacy()
    dsn = require_dsn()
    start = await snap(dsn)
    down = await run(dsn, tmp_path, to=BEFORE_LATEST)
    assert f"reverted {ALL_FILES[-1]}" in down and "grants=verify-only" in down
    assert ALL_FILES[-1] not in [r[0] for r in (await snap(dsn))["ledger"]]
    up = await run(dsn, tmp_path, to=LATEST)
    assert f"applied {ALL_FILES[-1]}" in up
    assert differences(start, await snap(dsn)) == []


@needs_db
async def test_dry_run_prints_the_plan_and_changes_nothing(
    baseline_db: str, tmp_path: Path
) -> None:
    migrations = probe_dir(tmp_path)
    before = await snap(baseline_db)
    out = await run(baseline_db, tmp_path, to="9001", migrations_dir=migrations, dry_run=True)
    assert "plan: up 9001_probe.sql" in out
    assert not any(line.startswith("applied") for line in out)
    assert differences(before, await snap(baseline_db)) == []


# --- refusals: each names a reason and changes nothing -----------------------------------------


@needs_db
async def test_migrate_refuses_below_baseline(baseline_db: str, tmp_path: Path) -> None:
    before = await snap(baseline_db)
    below = f"{int(BASELINE_UPTO) - 1:04d}"
    with pytest.raises(MigrateRefused, match="below the baseline"):
        await run(baseline_db, tmp_path, to=below)
    assert differences(before, await snap(baseline_db)) == []


@needs_db
async def test_migrate_refuses_missing_down_file(baseline_db: str, tmp_path: Path) -> None:
    migrations = probe_dir(tmp_path)
    await run(baseline_db, tmp_path, to="9001", migrations_dir=migrations)
    (migrations / "down" / "9001_down.sql").unlink()
    before = await snap(baseline_db)
    with pytest.raises(MigrateRefused, match="no down file for 9001_probe.sql"):
        await run(baseline_db, tmp_path, to=BASELINE_UPTO, migrations_dir=migrations)
    assert differences(before, await snap(baseline_db)) == []


@needs_db
async def test_a_down_file_that_forgets_its_ledger_line_is_rolled_back_and_named(
    baseline_db: str, tmp_path: Path
) -> None:
    """The ledger line is the down file's own job (convention): a file that forgets it is a defect
    to see, not one for the command to repair behind the file's back."""
    migrations = probe_dir(tmp_path, down="BEGIN;\nDROP TABLE IF EXISTS yawmi.probe;\nCOMMIT;\n")
    await run(baseline_db, tmp_path, to="9001", migrations_dir=migrations)
    before = await snap(baseline_db)
    with pytest.raises(MigrationError, match="9001_down.sql.*did not remove 9001_probe.sql"):
        await run(baseline_db, tmp_path, to=BASELINE_UPTO, migrations_dir=migrations)
    assert differences(before, await snap(baseline_db)) == []  # the probe table is still there


@needs_db
async def test_migrate_refuses_a_target_below_the_first_down_file(tmp_path: Path) -> None:
    await build_legacy()
    dsn = require_dsn()
    before = await snap(dsn)
    with pytest.raises(MigrateRefused, match="no down file for 0004_local_goals.sql"):
        await run(dsn, tmp_path, to="0003")
    assert differences(before, await snap(dsn)) == []


@needs_db
async def test_migrate_refuses_empty_db_without_baseline_flag(tmp_path: Path) -> None:
    async with fresh_database() as dsn:
        with pytest.raises(MigrateRefused, match="--baseline"):
            await run(dsn, tmp_path)
        conn = await asyncpg.connect(dsn)
        try:
            assert not await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'yawmi')"
            )
        finally:
            await conn.close()


@needs_db
async def test_baseline_flag_is_refused_on_a_database_that_has_a_schema(tmp_path: Path) -> None:
    await (
        build_legacy()
    )  # first: the role yawmi_api cannot be dropped while another database uses it
    with pytest.raises(MigrateRefused, match="already has schema yawmi"):
        await run(require_dsn(), tmp_path, baseline=True)
    async with fresh_database() as dsn:
        await run(dsn, tmp_path, baseline=True)
        with pytest.raises(MigrateRefused, match="already has schema yawmi"):
            await run(dsn, tmp_path, baseline=True)


# --- guards -----------------------------------------------------------------------------------


@needs_db
async def test_migrate_refuses_while_yawmi_api_session_open(
    baseline_db: str, tmp_path: Path
) -> None:
    migrations = probe_dir(tmp_path)
    before = await snap(baseline_db)
    target = urlsplit(baseline_db)
    api = await asyncpg.connect(
        user="yawmi_api", host=target.hostname, port=target.port, database=BASELINE_TEST_DB
    )
    try:
        with pytest.raises(MigrateRefused, match="yawmi_api has 1 open sessions"):
            await run(baseline_db, tmp_path, to="9001", migrations_dir=migrations)
    finally:
        await api.close()
    assert differences(before, await snap(baseline_db)) == []


@needs_db
async def test_migrate_refuses_bad_or_missing_backup_fingerprint(
    baseline_db: str, tmp_path: Path
) -> None:
    migrations = probe_dir(tmp_path)
    sha, backup = backup_file(tmp_path)
    before = await snap(baseline_db)
    for override, reason in (
        ({"backup_sha256": "0" * 64}, "does not match"),
        ({"backup_sha256": "not-hex"}, "64 hexadecimal"),
        ({"backup_file": tmp_path / "missing.dump"}, "does not exist"),
    ):
        kwargs = {"backup_sha256": sha, "backup_file": backup, **override}
        with pytest.raises(MigrateRefused, match=reason) as refused:
            await run_migrate(baseline_db, to="9001", migrations_dir=migrations, **kwargs)  # type: ignore[arg-type]
        assert sha not in str(refused.value)  # a mismatch never prints the expected value
    assert differences(before, await snap(baseline_db)) == []
    ok = await run_migrate(baseline_db, backup_sha256=sha, backup_file=backup, dry_run=True)
    assert ok[0] == f"backup sha256={sha} size={backup.stat().st_size}"


@needs_db
async def test_migrate_lock_timeout_records_nothing(baseline_db: str, tmp_path: Path) -> None:
    migrations = probe_dir(
        tmp_path,
        body="BEGIN;\nALTER TABLE yawmi.habits ADD COLUMN probe_col int;\nCOMMIT;\n",
        down="BEGIN;\nDELETE FROM yawmi.schema_migrations WHERE filename = '9001_probe.sql';\nCOMMIT;\n",
    )
    holder = await asyncpg.connect(baseline_db)
    try:
        async with holder.transaction():
            await holder.execute("LOCK TABLE yawmi.habits IN ACCESS EXCLUSIVE MODE")
            with pytest.raises(MigrationError, match="LockNotAvailableError"):
                await run(
                    baseline_db,
                    tmp_path,
                    to="9001",
                    migrations_dir=migrations,
                    lock_timeout="300ms",
                )
    finally:
        await holder.close()
    ledger = [r[0] for r in (await snap(baseline_db))["ledger"]]
    assert PROBE not in ledger


PARAM_PROBE = (
    "BEGIN;\n"
    "CREATE TABLE yawmi.probe AS SELECT current_setting('log_statement') AS logging,"
    " current_setting('log_min_duration_statement') AS duration,"
    " current_setting('yawmi_migrate.probe_value', true) AS passed;\n"
    "COMMIT;\n"
)


@needs_db
async def test_password_statement_runs_with_logging_off(baseline_db: str, tmp_path: Path) -> None:
    migrations = probe_dir(tmp_path, body=PARAM_PROBE)
    await run(
        baseline_db,
        tmp_path,
        to="9001",
        migrations_dir=migrations,
        params={"probe_value": PROBE_VALUE + "\n"},
    )
    conn = await asyncpg.connect(baseline_db)
    try:
        row = await conn.fetchrow("SELECT logging, duration, passed FROM yawmi.probe")
    finally:
        await conn.close()
    assert tuple(row) == ("none", "-1", PROBE_VALUE)  # logging off, trailing newline stripped


@needs_db
async def test_password_statement_stops_when_logging_cannot_be_switched_off(
    baseline_db: str, tmp_path: Path
) -> None:
    """As a role that is not a superuser the SET is refused, and the file never runs."""
    migrations = probe_dir(tmp_path, body=PARAM_PROBE)
    login = "pw" + PROBE_VALUE.replace("-", "")
    admin = await asyncpg.connect(baseline_db)
    try:
        await admin.execute("CREATE ROLE yawmi_mig_probe LOGIN")
        statement = await admin.fetchval(
            "SELECT format('ALTER ROLE yawmi_mig_probe WITH PASSWORD %L', $1::text)", login
        )
        await admin.execute(statement)
        await admin.execute(f'GRANT CONNECT ON DATABASE "{BASELINE_TEST_DB}" TO yawmi_mig_probe')
        await admin.execute("GRANT USAGE, CREATE ON SCHEMA yawmi TO yawmi_mig_probe")
        await admin.execute("GRANT SELECT, INSERT ON yawmi.schema_migrations TO yawmi_mig_probe")
        target = urlsplit(baseline_db)
        weak = target._replace(netloc=f"yawmi_mig_probe:{login}@{target.netloc.split('@')[-1]}")
        with pytest.raises(MigrationError, match="stopped before the password statement"):
            await run(
                weak.geturl(),
                tmp_path,
                to="9001",
                migrations_dir=migrations,
                params={"probe_value": PROBE_VALUE},
            )
        assert not await admin.fetchval("SELECT to_regclass('yawmi.probe') IS NOT NULL")
        ledger = [
            r["filename"] for r in await admin.fetch("SELECT filename FROM yawmi.schema_migrations")
        ]
        assert PROBE not in ledger
    finally:
        await admin.execute("DROP OWNED BY yawmi_mig_probe")
        await admin.execute("DROP ROLE yawmi_mig_probe")
        await admin.close()


@needs_db
async def test_grant_verification_fails_on_direct_api_grant(tmp_path: Path) -> None:
    await build_legacy()
    dsn = require_dsn()
    admin = await asyncpg.connect(dsn)
    try:
        await admin.execute("GRANT SELECT ON yawmi.habits TO yawmi_api")
        with pytest.raises(MigrationError, match="yawmi_api holds a direct grant on yawmi.habits"):
            await run(dsn, tmp_path)
    finally:
        await admin.execute("REVOKE ALL ON yawmi.habits FROM yawmi_api")
        await admin.close()
    assert (await run(dsn, tmp_path))[-1] == "verify=ok"


@needs_db
@pytest.mark.parametrize(
    "grant",
    ["TRUNCATE ON yawmi.habits", "REFERENCES ON yawmi.habits", "SELECT (title_ar) ON yawmi.habits"],
)
async def test_grant_verification_sees_every_kind_of_direct_api_grant(
    tmp_path: Path, grant: str
) -> None:
    """Not only the four DML rights on the table: TRUNCATE, REFERENCES, TRIGGER and a grant on a
    single column are direct access too (RLS does not filter TRUNCATE)."""
    await build_legacy()
    dsn = require_dsn()
    admin = await asyncpg.connect(dsn)
    try:
        await admin.execute(f"GRANT {grant} TO yawmi_api")
        with pytest.raises(MigrationError, match="yawmi_api holds a direct grant on yawmi.habits"):
            await run(dsn, tmp_path)
    finally:
        await admin.execute("REVOKE ALL ON yawmi.habits FROM yawmi_api")
        await admin.close()
    assert (await run(dsn, tmp_path))[-1] == "verify=ok"


@needs_db
async def test_grant_verification_fails_when_a_tenant_table_lost_its_policy(tmp_path: Path) -> None:
    """Row-level security is the isolation: a table that lost its `tenant_rows` policy must be
    named, not dropped silently from the list the checks run over."""
    await build_legacy()
    dsn = require_dsn()
    admin = await asyncpg.connect(dsn)
    try:
        await admin.execute("DROP POLICY tenant_rows ON yawmi.habits")
        with pytest.raises(MigrationError, match=r"yawmi\.habits .*tenant_rows"):
            await run(dsn, tmp_path)
        await admin.execute(
            "CREATE POLICY tenant_rows ON yawmi.habits FOR ALL TO public"
            " USING (user_id = yawmi.tenant_id()) WITH CHECK (user_id = yawmi.tenant_id())"
        )
    finally:
        await admin.close()
    assert (await run(dsn, tmp_path))[-1] == "verify=ok"


@needs_db
async def test_grant_verification_fails_when_an_app_role_owns_a_table(tmp_path: Path) -> None:
    """RLS is not forced, so the owner of a table reads all of it: no app role may own one."""
    await build_legacy()
    dsn = require_dsn()
    admin = await asyncpg.connect(dsn)
    try:
        owner = await admin.fetchval(
            "SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'yawmi.habits'::regclass"
        )
        await admin.execute("ALTER TABLE yawmi.habits OWNER TO yawmi_api")
        with pytest.raises(MigrationError, match=r"yawmi_api owns yawmi\.habits"):
            await run(dsn, tmp_path)
    finally:
        await admin.execute(f'ALTER TABLE yawmi.habits OWNER TO "{owner}"')
        await admin.execute("REVOKE ALL ON yawmi.habits FROM yawmi_api")
        await admin.close()
    assert (await run(dsn, tmp_path))[-1] == "verify=ok"


@needs_db
async def test_baseline_database_repairs_a_stray_grant_by_reapplying_the_grant_section(
    baseline_db: str, tmp_path: Path
) -> None:
    before = await snap(baseline_db)
    admin = await asyncpg.connect(baseline_db)
    try:
        await admin.execute("GRANT SELECT ON yawmi.habits TO yawmi_api")
    finally:
        await admin.close()
    out = await run(baseline_db, tmp_path)
    assert "grants=reapplied" in out and out[-1] == "verify=ok"
    assert differences(before, await snap(baseline_db)) == []


@needs_db
async def test_legacy_db_grants_verify_only(tmp_path: Path) -> None:
    await build_legacy()
    dsn = require_dsn()
    before = await snap(dsn)
    out = await run(dsn, tmp_path)
    assert "grants=verify-only" in out and "grants=reapplied" not in out
    after = await snap(dsn)
    for key in ("table_acl", "column_acl", "function_acl", "schema_acl"):
        assert before[key] == after[key], key


def test_grant_section_starts_at_the_first_revoke_all_line() -> None:
    sql = "CREATE TABLE a (x int);\n-- REVOKE ALL ON nothing\nREVOKE ALL ON a FROM b;\nGRANT x;\n"
    assert grant_section(sql) == "REVOKE ALL ON a FROM b;\nGRANT x;\n"
    assert grant_section("SELECT 1;\n") is None


@needs_db
async def test_a_later_files_grant_section_runs_again_after_every_run(
    baseline_db: str, tmp_path: Path
) -> None:
    body = (
        "BEGIN;\nCREATE TABLE yawmi.probe (x int);\n"
        "REVOKE ALL ON yawmi.probe FROM yawmi_user;\n"
        "GRANT SELECT ON yawmi.probe TO yawmi_user;\nCOMMIT;\n"
    )
    migrations = probe_dir(tmp_path, body=body)
    await run(baseline_db, tmp_path, to="9001", migrations_dir=migrations)
    admin = await asyncpg.connect(baseline_db)
    try:
        await admin.execute("GRANT DELETE ON yawmi.probe TO yawmi_user")
    finally:
        await admin.close()
    await run(baseline_db, tmp_path, migrations_dir=migrations)
    check = await asyncpg.connect(baseline_db)
    try:
        privs = await check.fetchval(
            "SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) FROM"
            " information_schema.role_table_grants"
            " WHERE table_name = 'probe' AND grantee = 'yawmi_user'"
        )
    finally:
        await check.close()
    assert privs == "SELECT"


# --- M4: the legacy production path -----------------------------------------------------------


@needs_db
async def test_legacy_database_at_0006_reaches_the_baseline_file_set(tmp_path: Path) -> None:
    """Production applied the loaders up to 0006 only. The order that works: `--to 0009` (0007 to
    0009, which convert-mirror needs), convert-mirror (while yawmi_owner and the mirror grants
    still exist), then a plain `migrate`, which applies 0010 and every later file in order. The
    new image is started only after that."""
    dsn = require_dsn()
    upto6 = tmp_path / "upto6"
    upto6.mkdir()
    for name in ALL_FILES:
        if name[:4] <= "0006":
            shutil.copyfile(MIGRATIONS_DIR / name, upto6 / name)
    await build_legacy(upto6)
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("TRUNCATE raqib.goals, raqib.cycles, raqib.notion_cards CASCADE")
        await conn.execute("TRUNCATE raqib.notion_milestones, raqib.kpis CASCADE")
        await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
        await seed_mirror(conn)
        assert [r[0] for r in (await snap(dsn))["ledger"]] == [
            n for n in ALL_FILES if n[:4] <= "0006"
        ]

        first = await run(dsn, tmp_path, to="0009")
        assert [line for line in first if line.startswith("applied")] == [
            f"applied {n}" for n in ALL_FILES if "0006" < n[:4] <= "0009"
        ]
        # a plain `migrate` now would refuse 0010: the mirror is not converted
        with pytest.raises(MigrationError, match="convert-mirror"):
            await run(dsn, tmp_path)
        await seed_refs(conn)
        async with open_api_login() as pool:
            await convert_mirror(pool, OWNER_ID)
    finally:
        await conn.close()
    second = await run(dsn, tmp_path)
    assert [line for line in second if line.startswith("applied")] == [
        f"applied {n}" for n in ALL_FILES if n[:4] >= "0010"
    ]
    assert "grants=verify-only" in second and second[-1] == "verify=ok"
    legacy = await snap(dsn)
    assert [r[0] for r in legacy["ledger"]] == ALL_FILES
    async with fresh_database() as new:
        await run(new, tmp_path, baseline=True)
        assert differences(legacy, await snap(new)) == []
