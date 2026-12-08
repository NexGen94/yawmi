"""Apply ``api/db/migrations/*.sql`` to Postgres, one transaction per file.

Conventions
-----------
* Files are named ``NNNN_slug.sql`` and applied in filename order. Applied names are
  recorded in ``yawmi.schema_migrations`` inside the *same* transaction as the file, so
  a file is either fully applied and recorded, or not applied at all.
* A file may wrap itself in ``BEGIN;`` / ``COMMIT;`` (each on its own line) so it also
  runs standalone under ``psql``. The runner removes that one pair and supplies its own
  transaction. Any other transaction control (ROLLBACK, a second BEGIN, ...) is refused.
* Secrets never live in the SQL. Values passed in ``params`` are exposed to the file for
  the duration of its transaction as the settings ``yawmi_migrate.<name>`` (set with
  ``set_config``, bound as parameters, never spliced into the SQL text), and a file reads
  them with ``current_setting('yawmi_migrate.<name>', true)``. Only ``0002`` uses this,
  for the ``yawmi_api`` role password. Trailing whitespace (a newline from a secret file)
  is stripped from every value, like psql's backtick; values must not end in whitespace.
* The runner refuses a missing or empty migrations directory instead of silently doing nothing.
* A concurrent runner waits on an advisory lock instead of racing.

``migrate()`` is the library entry (bootstraps schema ``yawmi`` on any database, applies up only).
``run_migrate()`` is the operator command behind ``yawmi-admin migrate`` (W16): up or down to a
target, a baseline for a new database, and the guards of the RUNBOOK (service stopped, backup
fingerprint, lock_timeout, password statements with logging off, grants re-applied and checked).
"""

import hashlib
import hmac
import os
import re
from collections.abc import Sequence
from pathlib import Path

import asyncpg

from yawmi.db.selfcheck import LEGACY_SCHEMA_EXISTS_SQL

# api/yawmi/db/migrate.py -> api/db/migrations. A source-tree default: an installed wheel
# does not ship the SQL, so callers outside the repository layout pass ``migrations_dir``.
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "db" / "migrations"

# The last migration the baseline covers (api/db/baseline.sql repeats it in its header; a test
# asserts the two agree). A later migration applies on top of the baseline; the baseline is frozen.
BASELINE_UPTO = "0020"
BASELINE_FILE = MIGRATIONS_DIR.parent / "baseline.sql"
DEFAULT_LOCK_TIMEOUT = "5s"

PARAM_PREFIX = "yawmi_migrate"
_ADVISORY_LOCK_KEY = 0x7961776D69  # "yawmi"

_FILE_NAME = re.compile(r"^(\d{4})_[a-z0-9_]+\.sql$")
_PARAM_NAME = re.compile(r"^[a-z][a-z0-9_]*$")
_BEGIN = re.compile(r"^[ \t]*BEGIN[ \t]*;[ \t]*$", re.IGNORECASE | re.MULTILINE)
_COMMIT = re.compile(r"^[ \t]*COMMIT[ \t]*;[ \t]*$", re.IGNORECASE | re.MULTILINE)
_OTHER_TRANSACTION_CONTROL = re.compile(
    r"^[ \t]*(ROLLBACK|START[ \t]+TRANSACTION|PREPARE[ \t]+TRANSACTION)\b",
    re.IGNORECASE | re.MULTILINE,
)

_BOOTSTRAP = """
CREATE SCHEMA IF NOT EXISTS yawmi;
CREATE TABLE IF NOT EXISTS yawmi.schema_migrations (
  filename text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
"""


class MigrationError(RuntimeError):
    """A migration file or parameter is malformed (the database was not touched)."""


def strip_transaction(name: str, sql: str) -> str:
    """Return ``sql`` without its own ``BEGIN;``/``COMMIT;`` wrapper, or raise.

    Accepts a file with no wrapper or with exactly one BEGIN followed by one COMMIT.
    """
    begins = list(_BEGIN.finditer(sql))
    commits = list(_COMMIT.finditer(sql))
    if _OTHER_TRANSACTION_CONTROL.search(sql):
        raise MigrationError(f"{name}: ROLLBACK/START/PREPARE TRANSACTION is not allowed")
    if len(begins) != len(commits) or len(begins) > 1:
        raise MigrationError(f"{name}: expected at most one BEGIN; ... COMMIT; pair")
    if not begins:
        return sql
    begin, commit = begins[0], commits[0]
    if begin.start() > commit.start():
        raise MigrationError(f"{name}: COMMIT; appears before BEGIN;")
    # Cut the later span first so the earlier offsets stay valid.
    return sql[: begin.start()] + sql[begin.end() : commit.start()] + sql[commit.end() :]


def _discover(directory: Path) -> list[Path]:
    if not directory.is_dir():
        raise MigrationError(f"migrations directory not found: {directory}")
    seen: dict[str, str] = {}
    files: list[Path] = []
    for path in sorted(directory.glob("*.sql")):
        match = _FILE_NAME.match(path.name)
        if not match:
            raise MigrationError(f"{path.name}: migration names must look like 0001_slug.sql")
        number = match.group(1)
        if number in seen:
            raise MigrationError(f"{path.name}: number {number} already used by {seen[number]}")
        seen[number] = path.name
        files.append(path)
    if not files:
        raise MigrationError(f"no migration files (*.sql) in {directory}")
    return files


def clean_params(params: dict[str, str]) -> dict[str, str]:
    """Validate parameter names and strip trailing whitespace from the values.

    Reading a secret file with ``read_text()`` keeps its final newline; psql's backtick
    drops it; the Python path does the same so the stored password never ends in a newline.
    """
    cleaned: dict[str, str] = {}
    for name, value in params.items():
        if not _PARAM_NAME.match(name):
            raise MigrationError(f"bad parameter name {name!r}: use lowercase letters, digits, _")
        if not isinstance(value, str):
            raise MigrationError(f"parameter {name!r} must be a string")
        cleaned[name] = value.rstrip()
    return cleaned


async def migrate(
    dsn: str,
    params: dict[str, str] | None = None,
    *,
    migrations_dir: Path | None = None,
) -> list[str]:
    """Apply every pending migration and return the filenames applied by this call.

    ``params`` are exposed to each migration as ``yawmi_migrate.<name>`` settings for the
    duration of its transaction (see the module docstring); they are never written to SQL.
    Raises ``MigrationError`` for a bad parameter, a bad file name, or a missing/empty
    migrations directory, before connecting.
    """
    params = clean_params(params or {})
    files = _discover(migrations_dir or MIGRATIONS_DIR)

    applied: list[str] = []
    conn = await asyncpg.connect(dsn)
    try:
        # Session-level lock; released when the connection closes.
        await conn.execute("SELECT pg_advisory_lock($1)", _ADVISORY_LOCK_KEY)
        await conn.execute(_BOOTSTRAP)
        done = {
            row["filename"]
            for row in await conn.fetch("SELECT filename FROM yawmi.schema_migrations")
        }
        for path in files:
            if path.name in done:
                continue
            sql = strip_transaction(path.name, path.read_text(encoding="utf-8"))
            async with conn.transaction():
                for name, value in params.items():
                    await conn.execute(
                        "SELECT set_config($1, $2, true)", f"{PARAM_PREFIX}.{name}", value
                    )
                await conn.execute(sql)
                await conn.execute(
                    "INSERT INTO yawmi.schema_migrations (filename) VALUES ($1)", path.name
                )
            applied.append(path.name)
    finally:
        await conn.close()
    return applied


# --- the operator command -----------------------------------------------------------------------


class MigrateRefused(MigrationError):
    """The command refused before changing anything (the reason is one line, no connection detail)."""


APP_ROLES = ("yawmi_api", "yawmi_user", "yawmi_push_release", "yawmi_account_delete", "yawmi_owner")
# 0005 is the first file after which yawmi_api holds nothing on the owned tables.
_TENANCY_FILE = "0005_accounts_tenancy.sql"
_LOGGING_OFF = (
    "SET LOCAL log_statement = 'none'",
    "SET LOCAL log_min_error_statement = 'panic'",
    "SET LOCAL log_min_duration_statement = -1",
)
_LOCK_TIMEOUT = re.compile(r"^\d{1,6}(ms|s|min)?$")
_REVOKE_LINE = re.compile(r"^REVOKE ALL ON", re.MULTILINE)
_NUMBER = re.compile(r"^\d{4}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_BASELINE_HEADER = re.compile(r"^-- BASELINE_UPTO: (\d{4})$", re.MULTILINE)
_OWNED_TABLES = """
SELECT c.relname FROM pg_class AS c
WHERE c.relnamespace = 'yawmi'::regnamespace AND c.relkind = 'r'
  AND EXISTS (SELECT 1 FROM pg_policy AS p WHERE p.polrelid = c.oid AND p.polname = 'tenant_rows')
  AND EXISTS (
    SELECT 1 FROM pg_attribute AS a
    WHERE a.attrelid = c.oid AND a.attname = 'user_id' AND a.attnum > 0 AND NOT a.attisdropped
  )
ORDER BY c.relname
"""


def default_migrations_dir() -> Path:
    """`YAWMI_MIGRATIONS_DIR` (set in the image) or the source-tree default."""
    env = os.environ.get("YAWMI_MIGRATIONS_DIR")
    return Path(env) if env else MIGRATIONS_DIR


def file_number(name: str) -> str:
    return name[:4]


def grant_section(sql: str) -> str | None:
    """The part of a (transaction-stripped) file from its first `REVOKE ALL ON` line to its end,
    or `None` when it has none. The files write it so that it can run again and again."""
    match = _REVOKE_LINE.search(sql)
    return None if match is None else sql[match.start() :]


def fingerprint(path: Path) -> tuple[str, int]:
    """(sha256 hex, size in bytes) of a file, read in chunks."""
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as handle:
        while chunk := handle.read(1 << 20):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def checked_lock_timeout(value: str | None) -> str:
    value = value or os.environ.get("YAWMI_MIGRATE_LOCK_TIMEOUT") or DEFAULT_LOCK_TIMEOUT
    if not _LOCK_TIMEOUT.match(value):
        raise MigrationError("YAWMI_MIGRATE_LOCK_TIMEOUT must look like 5s, 500ms or 1min")
    return value


async def _apply(
    conn: asyncpg.Connection,
    name: str,
    sql: str,
    *,
    params: dict[str, str],
    lock_timeout: str,
    record: str | None,
    forget: str | None = None,
) -> None:
    """One file in one transaction: lock_timeout, then (only when the file reads a password
    parameter) logging switched off, then the file, then the ledger line (`record`: insert it;
    `None` for a down file, whose own SQL removes the line of the file `forget` names: when it did
    not, the whole file is rolled back). Any error leaves nothing behind."""
    carries_password = bool(params) and f"{PARAM_PREFIX}." in sql
    try:
        async with conn.transaction():
            await conn.execute("SELECT set_config('lock_timeout', $1, true)", lock_timeout)
            if carries_password:
                try:
                    for statement in _LOGGING_OFF:
                        await conn.execute(statement)
                except asyncpg.PostgresError as exc:
                    raise MigrationError(
                        f"{name}: the server refused to switch statement logging off "
                        f"({type(exc).__name__}); stopped before the password statement"
                    ) from None
                for key, value in params.items():
                    await conn.execute(
                        "SELECT set_config($1, $2, true)", f"{PARAM_PREFIX}.{key}", value
                    )
            await conn.execute(sql)
            if record is not None:
                await conn.execute(
                    "INSERT INTO yawmi.schema_migrations (filename) VALUES ($1)", record
                )
            if forget is not None and await conn.fetchval(
                "SELECT 1 FROM yawmi.schema_migrations WHERE filename = $1", forget
            ):
                raise MigrationError(
                    f"{name}: the down file did not remove {forget} from the ledger"
                )
    except asyncpg.PostgresError as exc:
        # a RAISE EXCEPTION of the file itself (P0001) is the file's own reason and safe to show;
        # any other error is named by its class only (the message may quote data)
        reason = exc.message if exc.sqlstate == "P0001" else type(exc).__name__
        raise MigrationError(f"{name}: failed ({reason}); nothing recorded") from None


async def _verify(conn: asyncpg.Connection, applied: set[str]) -> None:
    """Read-only checks after the grants: no app role bypasses RLS or owns a table (RLS is not
    forced, so an owner reads every row), every owned table keeps row-level security and its
    `tenant_rows` policy, `yawmi_api` holds nothing directly on an owned table (any right, on the
    table or on a column), and `yawmi_user` without a tenant reads no row. Raises."""
    problems: list[str] = []
    bypass = await conn.fetch(
        "SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[]) AND (rolsuper OR rolbypassrls)",
        list(APP_ROLES),
    )
    problems += [f"{row['rolname']} bypasses row-level security" for row in bypass]
    owners = await conn.fetch(
        "SELECT c.relname, pg_get_userbyid(c.relowner) AS owner FROM pg_class AS c"
        " WHERE c.relnamespace = 'yawmi'::regnamespace AND c.relkind IN ('r', 'p')"
        " AND pg_get_userbyid(c.relowner) = ANY($1::text[]) ORDER BY 1",
        list(APP_ROLES),
    )
    problems += [f"{row['owner']} owns yawmi.{row['relname']}" for row in owners]
    if _TENANCY_FILE in applied:
        # the list the checks run over: the code's own list of owned tables (so a table that lost
        # its policy is still checked and named) and whatever the catalog marks as tenant-owned
        from yawmi.auth.users import OWNED_TABLES

        guarded = await conn.fetch(
            "SELECT c.relname, c.relrowsecurity, EXISTS (SELECT 1 FROM pg_policy AS p"
            " WHERE p.polrelid = c.oid AND p.polname = 'tenant_rows') AS has_policy"
            " FROM pg_class AS c WHERE c.relnamespace = 'yawmi'::regnamespace AND c.relkind = 'r'"
            " AND c.relname = ANY($1::text[]) ORDER BY 1",
            list(OWNED_TABLES),
        )
        for row in guarded:
            if not (row["relrowsecurity"] and row["has_policy"]):
                problems.append(
                    f"yawmi.{row['relname']} has no row-level security or no tenant_rows policy"
                )
        owned = sorted(
            {row["relname"] for row in guarded}
            | {row["relname"] for row in await conn.fetch(_OWNED_TABLES)}
        )
        for table in owned:
            direct = await conn.fetchval(
                "SELECT has_table_privilege('yawmi_api', $1::regclass,"
                " 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')"
                " OR has_any_column_privilege('yawmi_api', $1::regclass,"
                " 'SELECT, INSERT, UPDATE, REFERENCES')",
                f"yawmi.{table}",
            )
            if direct:
                problems.append(f"yawmi_api holds a direct grant on yawmi.{table}")
        for table in owned:
            try:
                async with conn.transaction(readonly=True):
                    await conn.execute("SET LOCAL ROLE yawmi_user")
                    await conn.execute("SELECT set_config('yawmi.user_id', '', true)")
                    seen = await conn.fetchval(f"SELECT count(*) FROM yawmi.{table}")
                    if seen:
                        problems.append(f"yawmi_user with no tenant reads {seen} row(s) of {table}")
            except asyncpg.InsufficientPrivilegeError:
                continue  # no SELECT at all: it reads nothing
            except asyncpg.PostgresError as exc:
                problems.append(f"the tenant check of {table} could not run ({type(exc).__name__})")
    if problems:
        raise MigrationError("grant verification failed: " + "; ".join(problems))


async def run_migrate(
    dsn: str,
    *,
    backup_sha256: str,
    backup_file: Path,
    to: str | None = None,
    dry_run: bool = False,
    baseline: bool = False,
    params: dict[str, str] | None = None,
    migrations_dir: Path | None = None,
    baseline_file: Path | None = None,
    lock_timeout: str | None = None,
) -> list[str]:
    """`yawmi-admin migrate`: go up or down to `to` (default: the newest file) and print what
    happened as lines. Raises `MigrateRefused` (nothing changed) or `MigrationError`.

    A database is *legacy* when the old mirror's schema is still in it (`selfcheck`), *baseline-built*
    otherwise. A database
    without schema `yawmi` is initialised from the baseline file, and only with `baseline=True`.
    """
    out: list[str] = []
    params = clean_params(params or {})
    lock_timeout = checked_lock_timeout(lock_timeout)
    if to is not None and not _NUMBER.match(to):
        raise MigrationError("--to takes a four-digit migration number such as 0012")
    # guard (b): the backup is the one the operator fingerprinted
    wanted = backup_sha256.strip().lower()
    if not _SHA256.match(wanted):
        raise MigrateRefused("--backup-sha256 must be 64 hexadecimal characters")
    if not backup_file.is_file():
        raise MigrateRefused("--backup-file does not exist")
    actual, size = fingerprint(backup_file)
    if not hmac.compare_digest(actual, wanted):
        raise MigrateRefused("the backup file's sha256 does not match --backup-sha256")
    out.append(f"backup sha256={actual} size={size}")

    directory = migrations_dir or default_migrations_dir()
    files = _discover(directory)
    names = [path.name for path in files]
    beside = directory.parent / "baseline.sql"
    baseline_path = baseline_file or (beside if beside.is_file() else BASELINE_FILE)
    target = to or file_number(names[-1])

    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("SELECT pg_advisory_lock($1)", _ADVISORY_LOCK_KEY)
        # guard (a): the service is stopped (cluster-wide, as loader 5)
        sessions = await conn.fetchval(
            "SELECT count(*) FROM pg_stat_activity WHERE usename = 'yawmi_api' AND pid <> pg_backend_pid()"
        )
        if sessions:
            raise MigrateRefused(f"yawmi_api has {sessions} open sessions: stop yawmi-api first")
        legacy = bool(await conn.fetchval(LEGACY_SCHEMA_EXISTS_SQL))
        has_schema = bool(
            await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'yawmi')"
            )
        )
        has_ledger = bool(
            await conn.fetchval("SELECT to_regclass('yawmi.schema_migrations') IS NOT NULL")
        )
        if has_schema and not has_ledger:
            raise MigrateRefused("schema yawmi exists but has no schema_migrations ledger")
        if not has_schema and not baseline:
            raise MigrateRefused("the database has no schema yawmi: pass --baseline to build it")
        if has_schema and baseline:
            raise MigrateRefused("--baseline refused: the database already has schema yawmi")
        if baseline and legacy:
            raise MigrateRefused(
                "--baseline refused: a legacy database is never rebuilt from the baseline"
            )
        kind = "legacy" if legacy else "baseline"
        done: set[str] = set()
        baseline_sql = ""
        if baseline:
            if target < BASELINE_UPTO:
                raise MigrateRefused(f"--to {target} is below the baseline ({BASELINE_UPTO})")
            raw = baseline_path.read_text(encoding="utf-8")
            header = _BASELINE_HEADER.search(raw)
            if header is None or header.group(1) != BASELINE_UPTO:
                raise MigrationError("the baseline header does not carry BASELINE_UPTO")
            baseline_sql = strip_transaction(baseline_path.name, raw)
            done = {name for name in names if file_number(name) <= BASELINE_UPTO}
        else:
            done = {
                row["filename"]
                for row in await conn.fetch("SELECT filename FROM yawmi.schema_migrations")
            }
        ups = [
            path
            for path in files
            if path.name not in done
            and file_number(path.name) <= target
            and not (baseline and file_number(path.name) <= BASELINE_UPTO)
        ]
        downs = sorted((n for n in done if file_number(n) > target), reverse=True)
        if ups and downs:
            raise MigrateRefused("applied files above the target and pending files below it")
        if downs:
            if not legacy and target < BASELINE_UPTO:
                raise MigrateRefused(
                    f"--to {target} is below the baseline ({BASELINE_UPTO}): "
                    "its down files re-grant on the old mirror, which this database does not have"
                )
            for name in downs:
                down = directory / "down" / f"{file_number(name)}_down.sql"
                if not down.is_file():
                    raise MigrateRefused(
                        f"no down file for {name}: the lowest target for this database is "
                        f"{file_number(name)}"
                    )
        out.append(f"database={'new' if baseline else kind} target={target}")
        if baseline:
            out.append(f"plan: baseline up to {BASELINE_UPTO}")
        if ups:
            out.append("plan: up " + " ".join(path.name for path in ups))
        if downs:
            out.append("plan: down " + " ".join(downs))
        if not ups and not downs and not baseline:
            out.append("plan: nothing to apply")
        grants = "verify-only" if legacy else "reapplied"
        if dry_run:
            out.append(f"grants={grants} (dry run: nothing changed)")
            return out

        if baseline:
            await _apply(
                conn,
                baseline_path.name,
                baseline_sql,
                params={},
                lock_timeout=lock_timeout,
                record=None,
            )
            out.append(f"applied baseline {BASELINE_UPTO}")
        for name in downs:
            down = directory / "down" / f"{file_number(name)}_down.sql"
            sql = strip_transaction(down.name, down.read_text(encoding="utf-8"))
            await _apply(
                conn,
                down.name,
                sql,
                params=params,
                lock_timeout=lock_timeout,
                record=None,
                forget=name,
            )
            done.discard(name)
            out.append(f"reverted {name}")
        for path in ups:
            sql = strip_transaction(path.name, path.read_text(encoding="utf-8"))
            await _apply(
                conn, path.name, sql, params=params, lock_timeout=lock_timeout, record=path.name
            )
            done.add(path.name)
            out.append(f"applied {path.name}")

        # guard (e): grants after the DDL
        if not legacy:
            sections = [
                grant_section(
                    baseline_sql
                    or strip_transaction(
                        baseline_path.name, baseline_path.read_text(encoding="utf-8")
                    )
                )
            ]
            for path in files:
                if file_number(path.name) > BASELINE_UPTO and path.name in done:
                    sections.append(
                        grant_section(
                            strip_transaction(path.name, path.read_text(encoding="utf-8"))
                        )
                    )
            for section in filter(None, sections):
                await _apply(
                    conn, "grants", section, params={}, lock_timeout=lock_timeout, record=None
                )
        out.append(f"grants={grants}")
        await _verify(conn, done)
        out.append("verify=ok")
        return out
    finally:
        await conn.close()


def parse_param_files(items: Sequence[str]) -> dict[str, str]:
    """`name=path` pairs to `{name: file contents}`: a password never travels in argv or env."""
    values: dict[str, str] = {}
    for item in items:
        name, separator, path = item.partition("=")
        if not separator or not path:
            raise MigrationError("--param-file takes name=path")
        values[name] = Path(path).read_text(encoding="utf-8")
    return values
