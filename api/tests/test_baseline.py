"""The baseline (`api/db/baseline.sql`): a new database built from one file equals the migrations.

Database tests: they need `TEST_DATABASE_URL` (a Postgres superuser; the database `raqib` plays
the legacy side) and skip without it; with `CI` set they never skip.
"""

import re
from pathlib import Path

import asyncpg
import pytest
from migrate_harness import (
    BASELINE_TEST_DB,
    FRESH_CLUSTER,
    backup_file,
    build_legacy,
    dsn_for,
    fresh_database,
    needs_db,
    require_dsn,
)
from schema_snapshot import differences, snapshot

from yawmi.db import migrate as runner
from yawmi.db.migrate import BASELINE_FILE, BASELINE_UPTO, MIGRATIONS_DIR, migrate, run_migrate

APP_ROLES = ["yawmi_account_delete", "yawmi_api", "yawmi_push_release", "yawmi_user"]


async def _baseline_database(dsn: str, directory: Path) -> list[str]:
    sha, backup = backup_file(directory)
    return await run_migrate(dsn, backup_sha256=sha, backup_file=backup, baseline=True)


def test_baseline_upto_constant_matches_header() -> None:
    header = re.search(
        r"^-- BASELINE_UPTO: (\d{4})$", BASELINE_FILE.read_text("utf-8"), re.MULTILINE
    )
    assert header is not None
    assert header.group(1) == BASELINE_UPTO == runner.BASELINE_UPTO
    # it is the newest migration the baseline covers, and the ledger rows it inserts are exactly
    # the migration files up to it
    covered = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql") if p.name[:4] <= BASELINE_UPTO)
    text = BASELINE_FILE.read_text("utf-8")
    assert re.findall(r"^  \('(\d{4}_[a-z0-9_]+\.sql)'\)", text, re.MULTILINE) == covered
    assert covered[-1][:4] == BASELINE_UPTO


def test_baseline_ends_with_its_idempotent_grant_section() -> None:
    text = BASELINE_FILE.read_text("utf-8")
    start = re.search(r"^REVOKE ALL ON", text, re.MULTILINE)
    assert start is not None
    section = text[start.start() :]
    for forbidden in ("INSERT INTO", "CREATE ROLE", "CREATE TABLE", "PASSWORD"):
        assert forbidden not in section
    code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("--"))
    assert not re.search(
        r"(?<![a-z_])(raqib|yawmi_ro|yawmi_owner|goal_edits|owner_claims)(?![a-z_])", code
    )
    assert "PASSWORD" not in code


@needs_db
async def test_baseline_equals_all_migrations_without_raqib(tmp_path: Path) -> None:
    await build_legacy()
    legacy = await asyncpg.connect(require_dsn())
    try:
        expected = await snapshot(legacy)
    finally:
        await legacy.close()
    async with fresh_database() as dsn:
        await _baseline_database(dsn, tmp_path)
        # every migration above the baseline applies on top of it (none today)
        await migrate(dsn)
        new = await asyncpg.connect(dsn)
        try:
            actual = await snapshot(new)
            leftovers = await new.fetch(
                "SELECT nspname FROM pg_namespace WHERE nspname IN ('raqib', 'yawmi_ro')"
            )
            roles_in_acl = await new.fetchval(
                "SELECT count(*) FROM pg_class WHERE relacl::text LIKE '%yawmi_owner%'"
            )
        finally:
            await new.close()
    assert differences(expected, actual) == []
    assert actual["ledger"] == expected["ledger"] and len(actual["ledger"]) >= 17
    assert leftovers == [] and roles_in_acl == 0


@needs_db
async def test_baseline_db_has_no_public_connect(tmp_path: Path) -> None:
    await build_legacy()
    async with fresh_database() as dsn:
        await _baseline_database(dsn, tmp_path)
        admin = await asyncpg.connect(require_dsn())
        try:
            acl = await admin.fetchval(
                "SELECT datacl::text FROM pg_database WHERE datname = $1", BASELINE_TEST_DB
            )
            allowed = {
                row["role"]
                for row in await admin.fetch(
                    "SELECT r.rolname AS role FROM pg_roles AS r"
                    " WHERE has_database_privilege(r.oid, $1, 'CONNECT') AND NOT r.rolsuper"
                    " AND r.rolname LIKE 'yawmi%'",
                    BASELINE_TEST_DB,
                )
            }
        finally:
            await admin.close()
    assert acl is not None
    public = [item for item in acl.strip("{}").split(",") if item.startswith("=")]
    assert all("c" not in item.split("/")[0] for item in public)  # PUBLIC may not CONNECT
    # the app roles, and the backup's read-only role, whose grant section (0021) runs after the
    # baseline (C-13)
    assert allowed == set(APP_ROLES) | {"yawmi_backup"}


@needs_db
async def test_baseline_reapply_on_existing_roles_is_safe(tmp_path: Path) -> None:
    await build_legacy()
    admin = await asyncpg.connect(require_dsn())
    try:
        await admin.execute("ALTER ROLE yawmi_api PASSWORD 'kept-as-it-is'")
        before = await admin.fetchval(
            "SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'"
        )
        async with fresh_database() as dsn:
            await _baseline_database(dsn, tmp_path)
        after = await admin.fetchval(
            "SELECT rolpassword FROM pg_authid WHERE rolname = 'yawmi_api'"
        )
        attrs = await admin.fetchrow(
            "SELECT rolcanlogin, rolsuper, rolbypassrls, rolconnlimit FROM pg_roles"
            " WHERE rolname = 'yawmi_api'"
        )
    finally:
        await admin.close()
    assert before == after and before is not None
    assert tuple(attrs) == (True, False, False, 5)


@needs_db
async def test_baseline_creates_missing_roles(tmp_path: Path) -> None:
    """Needs a cluster where the app roles do not exist (the CI job with its own Postgres service,
    or a fresh `local_pg.py start`). Elsewhere it skips, and the job sets YAWMI_FRESH_CLUSTER to
    turn that skip into a failure."""
    admin = await asyncpg.connect(require_dsn())
    try:
        present = await admin.fetchval("SELECT count(*) FROM pg_roles WHERE rolname LIKE 'yawmi%'")
        if present:
            if FRESH_CLUSTER:
                pytest.fail("YAWMI_FRESH_CLUSTER is set but the cluster already has yawmi roles")
            pytest.skip("this cluster already has the yawmi roles (needs a fresh Postgres service)")
        async with fresh_database() as dsn:
            await _baseline_database(dsn, tmp_path)
            roles = {
                row["rolname"]: tuple(row)[1:]
                for row in await admin.fetch(
                    "SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole,"
                    " r.rolreplication, r.rolbypassrls, r.rolconnlimit, a.rolpassword IS NULL"
                    " FROM pg_roles AS r JOIN pg_authid AS a ON a.oid = r.oid"
                    " WHERE r.rolname LIKE 'yawmi%'"
                )
            }
            settings = await admin.fetchval(
                "SELECT setconfig::text FROM pg_db_role_setting WHERE setdatabase = 0"
                " AND setrole = 'yawmi_api'::regrole"
            )
            members = await admin.fetch(
                "SELECT m.rolname AS member, g.rolname AS granted, a.inherit_option AS inherit,"
                ' a.set_option AS "set", a.admin_option AS admin FROM pg_auth_members AS a'
                " JOIN pg_roles AS m ON m.oid = a.member JOIN pg_roles AS g ON g.oid = a.roleid"
                " WHERE g.rolname LIKE 'yawmi%'"
            )
    finally:
        await admin.close()
    login = (True, False, False, False, False, False, 5, True)  # no password set
    nologin = (False, False, False, False, False, False, -1, True)
    assert roles == {
        "yawmi_api": login,
        "yawmi_user": nologin,
        "yawmi_push_release": nologin,
        "yawmi_account_delete": nologin,
        # 0021 runs after the baseline: the backup's read-only login, no password until the
        # operator sets one (RUNBOOK appendix و), BYPASSRLS for pg_dump, CREATEDB for its check
        "yawmi_backup": (True, False, True, False, False, True, 3, True),
    }
    assert settings is not None
    for expected in (
        "search_path=yawmi",
        "statement_timeout=30s",
        "idle_in_transaction_session_timeout=60s",
    ):
        assert expected in settings
    assert [tuple(m) for m in members] == [("yawmi_api", "yawmi_user", False, True, False)]


@needs_db
async def test_migrate_runner_is_noop_on_baseline_db(tmp_path: Path) -> None:
    await build_legacy()
    async with fresh_database() as dsn:
        await _baseline_database(dsn, tmp_path)
        assert await migrate(dsn) == []  # the library runner finds every file recorded
        conn = await asyncpg.connect(dsn)
        try:
            n = await conn.fetchval("SELECT count(*) FROM yawmi.schema_migrations")
        finally:
            await conn.close()
    assert n == len(list(MIGRATIONS_DIR.glob("*.sql")))
    assert dsn_for(BASELINE_TEST_DB) == dsn
