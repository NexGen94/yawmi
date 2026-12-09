"""Helpers of the baseline and `migrate` tests (W16): throwaway databases on the test cluster, a
database built from the migrations on the `raqib` stub, and a fingerprinted dummy backup file."""

import hashlib
import os
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import asyncpg
import pytest

from yawmi.db.migrate import MIGRATIONS_DIR, migrate

DSN = os.environ.get("TEST_DATABASE_URL")
IN_CI = bool(os.environ.get("CI"))
# The CI job with its own fresh Postgres service sets this: the test that needs a cluster
# without the app roles then fails instead of skipping.
FRESH_CLUSTER = bool(os.environ.get("YAWMI_FRESH_CLUSTER"))
needs_db = pytest.mark.skipif(
    not DSN and not IN_CI, reason="TEST_DATABASE_URL is not set (database tests run in CI)"
)
STUB_SQL = Path(__file__).parent / "fixtures" / "raqib_stub.sql"
BASELINE_TEST_DB = "yawmi_bl_test"
PROBE = "9001_probe.sql"


def dsn_for(database: str) -> str:
    assert DSN
    parts = urlsplit(DSN)
    return urlunsplit(parts._replace(path=f"/{database}"))


def require_dsn() -> str:
    if not DSN:
        pytest.fail("CI is set but TEST_DATABASE_URL is not: cannot run the database tests")
    return DSN


@asynccontextmanager
async def fresh_database(name: str = BASELINE_TEST_DB) -> AsyncIterator[str]:
    """An empty database `name` on the test cluster (dropped before and after) and its DSN."""
    admin = await asyncpg.connect(require_dsn())
    try:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.execute(f'CREATE DATABASE "{name}"')
        try:
            yield dsn_for(name)
        finally:
            await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    finally:
        await admin.close()


async def reset_legacy(conn: asyncpg.Connection) -> None:
    """The `raqib` stub applied and schema yawmi (and the role yawmi_api) wiped."""
    await conn.execute(STUB_SQL.read_text(encoding="utf-8"))
    await conn.execute("DROP SCHEMA IF EXISTS yawmi CASCADE")
    await conn.execute("DROP SCHEMA IF EXISTS yawmi_ro CASCADE")
    if await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_api'"):
        await conn.execute("DROP OWNED BY yawmi_api")
        await conn.execute("DROP ROLE yawmi_api")


async def build_legacy(through: Path = MIGRATIONS_DIR) -> None:
    """The test database `raqib` built from the migrations (what production looks like)."""
    dsn = require_dsn()
    conn = await asyncpg.connect(dsn)
    try:
        await reset_legacy(conn)
    finally:
        await conn.close()
    await migrate(dsn, {"yawmi_api_pw": secrets.token_hex(16)}, migrations_dir=through)


def backup_file(directory: Path, content: bytes = b"a stand-in for a dump") -> tuple[str, Path]:
    """A file and the sha256 of its bytes: what `--backup-file` and `--backup-sha256` carry."""
    path = directory / "backup.dump"
    path.write_bytes(content)
    return hashlib.sha256(content).hexdigest(), path


def probe_dir(directory: Path, *, body: str | None = None, down: str | None = None) -> Path:
    """A copy of the real migrations plus the fixture `9001_probe.sql` and its down file."""
    target = directory / "migrations"
    (target / "down").mkdir(parents=True)
    for source in MIGRATIONS_DIR.glob("*.sql"):
        (target / source.name).write_bytes(source.read_bytes())
    for source in (MIGRATIONS_DIR / "down").glob("*.sql"):
        (target / "down" / source.name).write_bytes(source.read_bytes())
    (target / PROBE).write_text(
        body
        or "BEGIN;\nCREATE TABLE yawmi.probe (x int);\n"
        "GRANT SELECT ON yawmi.probe TO yawmi_user;\nCOMMIT;\n",
        encoding="utf-8",
    )
    (target / "down" / "9001_down.sql").write_text(
        down
        or "BEGIN;\nDROP TABLE IF EXISTS yawmi.probe;\n"
        "DELETE FROM yawmi.schema_migrations WHERE filename = '9001_probe.sql';\nCOMMIT;\n",
        encoding="utf-8",
    )
    return target
