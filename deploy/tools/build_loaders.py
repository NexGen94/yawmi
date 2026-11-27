"""Generate the eight one-shot loader compose files from the SQL sources.

    python -I deploy/tools/build_loaders.py            # write deploy/compose/yawmi-db-*.yml
    python -I deploy/tools/build_loaders.py --check    # fail if a file differs from a fresh render

The Hostinger Docker Manager takes one compose file of at most 8192 characters and has no file
upload, so each SQL file travels inside the compose file as gzip + base64 (the pattern of
gate0/build_loader_chunks.py) and the loader refuses to run it unless its sha256 matches the one
written next to it. Sources, all read from this repository:

    api/db/migrations/0001_yawmi_schema.sql   loader 1  (schema, plus the generated API password)
    api/db/migrations/0002_yawmi_role.sql     loader 2  (role and grants)
    api/db/seed/habits.sql                    loader 2  (the system habits, written by task 4)
    api/db/migrations/0003_yawmi_web.sql      loader 3  (desktop web tables, columns, view, grants)
    api/db/migrations/0004_local_goals.sql    loader 4  (local goals tables and their grants)
    api/db/migrations/0005_accounts_tenancy.sql  loader 5  (users, per-user rows, row-level
                                                         security, roles and grants), after
                                                         yawmi-db-5-backup.yml and before
                                                         yawmi-db-5-verify.yml (both payload-free)
    api/db/migrations/0006_owner_only_mirror.sql  loader 6  (the mirror is the owner's alone:
                                                         yawmi_api and yawmi_user lose their reads;
                                                         it verifies itself)

Comment-only and blank lines are dropped before packing (`minify_sql`): without that, 0001 and
0002 do not fit beside their scripts. Nothing else changes, and the packed text is what the
loader hashes. If the seed does not exist yet, loader 2 is generated with a guard that stops it
before it touches anything; regenerate once the seed is committed.

Standard library only. `$` is doubled for compose in every script, and no real value is written
anywhere: host and network names are compose variables, and the password lives in the
`yawmi_secrets` volume.
"""

import argparse
import base64
import gzip
import hashlib
import re
import sys
import textwrap
import zlib
from collections.abc import Sequence
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DEFAULT_MIGRATIONS = REPO / "api" / "db" / "migrations"
DEFAULT_SEED = REPO / "api" / "db" / "seed" / "habits.sql"
DEFAULT_OUT = REPO / "deploy" / "compose"

MAX_CHARS = 8192
LOADER_1 = "yawmi-db-1-schema.yml"
LOADER_2 = "yawmi-db-2-role.yml"
LOADER_3 = "yawmi-db-3-web.yml"
LOADER_4 = "yawmi-db-4-goals.yml"
LOADER_5 = "yawmi-db-5-tenancy.yml"
LOADER_5_VERIFY = "yawmi-db-5-verify.yml"
LOADER_5_BACKUP = "yawmi-db-5-backup.yml"
LOADER_6 = "yawmi-db-6-mirror.yml"
SCHEMA_FILE = "0001_yawmi_schema.sql"
ROLE_FILE = "0002_yawmi_role.sql"
WEB_FILE = "0003_yawmi_web.sql"
GOALS_FILE = "0004_local_goals.sql"
TENANCY_FILE = "0005_accounts_tenancy.sql"
MIRROR_FILE = "0006_owner_only_mirror.sql"
OWNER_ID = "00000000-0000-7000-8000-000000000001"  # api/yawmi/db/tenant.py, 0005

# --- shell scripts (plain `$` here; `_compose_escape` doubles it for compose) --------------------

_HEAD = r"""#!/bin/sh
set -e
umask 077
trap 'rm -f /tmp/*.sql' EXIT
PGPASSWORD="$(cat /run/raqib/admin_pw)"
export PGPASSWORD
n=0
until pg_isready -q; do n=$((n+1)); [ $n -lt 60 ] || { echo "yawmi-loader: database not ready"; exit 1; }; sleep 2; done
PSQL="psql -v ON_ERROR_STOP=1 -v VERBOSITY=terse --no-psqlrc -q"
"""

# Unpack, refuse on a hash mismatch, print the hash, and cut the file's own BEGIN;/COMMIT; pair
# (the loader wraps the file and its ledger row in one transaction, as api/yawmi/db/migrate.py).
_UNPACK = r"""base64 -d /yawmi/in/@KEY@.b64 | gunzip -c > /tmp/@KEY@.sql
printf '%s  %s\n' @SHA@ /tmp/@KEY@.sql | sha256sum -c -
sha256sum /tmp/@KEY@.sql
sed -i -e '/^[[:space:]]*BEGIN;[[:space:]]*$/d' -e '/^[[:space:]]*COMMIT;[[:space:]]*$/d' /tmp/@KEY@.sql
"""

_LOADER_1 = (
    _HEAD
    + "@UNPACK_SCHEMA@"
    + r"""if [ ! -s /run/yawmi/yawmi_api_pw ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /run/yawmi/yawmi_api_pw
  echo "yawmi-loader: generated yawmi_api_pw in yawmi_secrets"
fi
chown 10001:10001 /run/yawmi/yawmi_api_pw
chmod 0400 /run/yawmi/yawmi_api_pw
$PSQL -At <<'SQL'
CREATE SCHEMA IF NOT EXISTS yawmi;
CREATE TABLE IF NOT EXISTS yawmi.schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
SELECT count(*) = 0 AS todo FROM yawmi.schema_migrations WHERE filename = '@SCHEMA@' \gset
\if :todo
BEGIN;
\i /tmp/0001.sql
INSERT INTO yawmi.schema_migrations (filename) VALUES ('@SCHEMA@') ON CONFLICT DO NOTHING;
COMMIT;
\echo yawmi-loader: applied @SCHEMA@
\else
\echo yawmi-loader: @SCHEMA@ already applied, skipped
\endif
SELECT 'yawmi-verify schema_tables=' || count(*) FROM information_schema.tables
 WHERE table_schema = 'yawmi' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations';
SELECT 'yawmi-verify migrations=' || string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;
SQL
stat -c 'yawmi-verify secret_bytes=%s mode=%a owner=%u' /run/yawmi/yawmi_api_pw
echo "yawmi-loader: schema step done"
"""
)

_NO_SEED_GUARD = r"""echo "yawmi-loader: api/db/seed/habits.sql is not embedded in this file: regenerate with deploy/tools/build_loaders.py once the seed exists"
exit 1
"""

# The seed is an upsert (ON CONFLICT (user_id, code) DO UPDATE that keeps anchor, reminders and
# start_day), so it runs every time: a changed seed is picked up by regenerating and re-running
# loader 2. Its rows name the owner's user_id, a column of 0005: before loader 5 has run (a new
# server) the seed waits, and loader 2 runs again after loader 5.
_SEED_STEP = r"""SELECT to_regclass('yawmi.users') IS NOT NULL AS tenancy \gset
\if :tenancy
BEGIN;
\i /tmp/seed.sql
COMMIT;
\echo yawmi-loader: system habits upserted
\else
\echo yawmi-loader: system habits wait for 0005: run loader 5, then loader 2 again
\endif
"""

# The password reaches the database in exactly one statement: the ALTER ROLE below, run in a
# transaction that turns statement logging off for itself (log_statement, log_min_error_statement,
# log_min_duration_statement; all superuser-only, and raqib_admin is the bootstrap superuser).
# 0002 is therefore applied WITHOUT its optional yawmi_migrate.yawmi_api_pw setting, so it only
# creates the role and says so in a NOTICE; the ALTER ROLE, which runs on every execution, sets
# (or re-syncs) the password.
_LOADER_2 = (
    _HEAD.replace("#!/bin/sh\n", "#!/bin/sh\n@SEED_GUARD@", 1)
    + "@UNPACK_ROLE@@UNPACK_SEED@"
    + r"""[ -s /run/yawmi/yawmi_api_pw ] || { echo "yawmi-loader: yawmi_api_pw is missing: run loader 1 first"; exit 1; }
$PSQL -At <<'SQL'
DO $$
DECLARE miss text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM yawmi.schema_migrations WHERE filename = '@SCHEMA@') THEN
    RAISE EXCEPTION 'yawmi-loader: @SCHEMA@ is not applied: run loader 1 first';
  END IF;
  SELECT string_agg(r, ',') INTO miss FROM unnest(ARRAY['raqib.notion_milestones','raqib.notion_cards','raqib.goals','raqib.cycles','raqib.kpis','raqib.kpi_readings','raqib.v_journal_daily']) AS r WHERE to_regclass(r) IS NULL;
  IF miss IS NOT NULL THEN
    RAISE EXCEPTION 'yawmi-loader: raqib objects missing: % (apply the W9 tables loader first)', miss;
  END IF;
END $$;
SELECT count(*) = 0 AS todo FROM yawmi.schema_migrations WHERE filename = '@ROLE@' \gset
\if :todo
BEGIN;
\i /tmp/0002.sql
INSERT INTO yawmi.schema_migrations (filename) VALUES ('@ROLE@') ON CONFLICT DO NOTHING;
COMMIT;
\echo yawmi-loader: applied @ROLE@
\else
\echo yawmi-loader: @ROLE@ already applied, skipped
\endif
\set yawmi_api_pw `cat /run/yawmi/yawmi_api_pw`
BEGIN;
SET LOCAL log_statement = 'none';
SET LOCAL log_min_error_statement = 'panic';
SET LOCAL log_min_duration_statement = -1;
ALTER ROLE yawmi_api PASSWORD :'yawmi_api_pw';
COMMIT;
\unset yawmi_api_pw
\echo yawmi-loader: yawmi_api password synced
@SEED_STEP@SELECT 'yawmi-verify migrations=' || string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;
SELECT 'yawmi-verify system_habits=' || count(*) FROM yawmi.habits WHERE system;
SELECT 'yawmi-verify api_role=' || concat_ws(',', rolsuper, rolcreatedb, rolcreaterole, rolconnlimit, rolpassword IS NOT NULL) FROM pg_authid WHERE rolname = 'yawmi_api';
SQL
(
  PGUSER=yawmi_api
  PGPASSWORD="$(cat /run/yawmi/yawmi_api_pw)"
  export PGUSER PGPASSWORD
  $PSQL -At <<'SQL'
SELECT 'yawmi-verify api_login=' || current_user || ',search_path=' || current_setting('search_path');
SELECT 'yawmi-verify api_reads_devices=' || count(*) FROM yawmi.devices;
DO $$
DECLARE
  t text;
  denied int := 0;
  probes text[] := ARRAY['DELETE FROM yawmi.events WHERE false', 'SELECT 1 FROM yawmi.schema_migrations',
    'CREATE TABLE yawmi.api_probe (x int)', 'SELECT 1 FROM raqib.facts'];
BEGIN
  FOREACH t IN ARRAY probes LOOP
    BEGIN
      EXECUTE t;
      RAISE EXCEPTION 'yawmi-verify DENIED=NO: %', t;
    EXCEPTION WHEN insufficient_privilege THEN
      denied := denied + 1;
    END;
  END LOOP;
  RAISE NOTICE 'yawmi-verify denied_probes=%/%', denied, array_length(probes, 1);
END $$;
SQL
)
echo "yawmi-loader: role step done"
"""
)

# Loader 3 has loader 1's shape without the password step: unpack, check, apply one file and
# its ledger row in one transaction (the grants section of the file runs on every run, since re-applying
# loader 2 resets them), then verify read-only (as yawmi_api through SET ROLE, which
# the bootstrap superuser may do, so no password is involved).
_LOADER_3 = (
    _HEAD
    + "@UNPACK_WEB@"
    + r"""sed -n '/^REVOKE ALL ON ALL TABLES IN SCHEMA yawmi_ro/,$p' /tmp/0003.sql > /tmp/grants.sql
[ -s /tmp/grants.sql ] || { echo "yawmi-loader: grants section not found in 0003"; exit 1; }
$PSQL -At <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM yawmi.schema_migrations WHERE filename = '@ROLE@') THEN
    RAISE EXCEPTION 'yawmi-loader: @ROLE@ is not applied: run loader 2 first';
  END IF;
  IF to_regclass('raqib.notion_cards') IS NULL THEN
    RAISE EXCEPTION 'yawmi-loader: raqib.notion_cards is missing (apply the W9 tables loader first)';
  END IF;
END $$;
SELECT count(*) = 0 AS todo FROM yawmi.schema_migrations WHERE filename = '@WEB@' \gset
\if :todo
BEGIN;
\i /tmp/0003.sql
INSERT INTO yawmi.schema_migrations (filename) VALUES ('@WEB@') ON CONFLICT DO NOTHING;
COMMIT;
\echo yawmi-loader: applied @WEB@
\else
\echo yawmi-loader: @WEB@ already applied, skipped
\endif
BEGIN;
\i /tmp/grants.sql
COMMIT;
\echo yawmi-loader: grants re-asserted
SELECT 'yawmi-verify migrations=' || string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;
SELECT 'yawmi-verify schema_tables=' || count(*) FROM information_schema.tables
 WHERE table_schema = 'yawmi' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations';
SET ROLE yawmi_api;
SELECT 'yawmi-verify api_reads_card_fields=' || count(*) FROM yawmi_ro.notion_card_fields;
SELECT 'yawmi-verify api_reads_goal_edits=' || count(*) FROM yawmi.goal_edits;
DO $$
DECLARE
  t text;
  denied int := 0;
  probes text[] := ARRAY['SELECT props FROM raqib.notion_cards', 'DELETE FROM yawmi.goal_edits WHERE false',
    'SELECT 1 FROM yawmi.schema_migrations'];
BEGIN
  FOREACH t IN ARRAY probes LOOP
    BEGIN
      EXECUTE t;
      RAISE EXCEPTION 'yawmi-verify DENIED=NO: %', t;
    EXCEPTION WHEN insufficient_privilege THEN
      denied := denied + 1;
    END;
  END LOOP;
  RAISE NOTICE 'yawmi-verify denied_probes=%/%', denied, array_length(probes, 1);
END $$;
RESET ROLE;
SQL
echo "yawmi-loader: web step done"
"""
)

# Loader 4 has loader 3's shape for 0004: it refuses to run before 0003 is recorded, applies the
# file and its ledger row in one transaction, and re-runs 0004's GRANT section (from its single
# `REVOKE ALL ON` line to the end) on every run, since re-applying loader 2 strips every table grant
# in schema yawmi, the DELETE grants import undo needs included. Then it verifies read-only: as the
# admin that yawmi_api holds DELETE on exactly the nine data tables and on none of the three logs
# (the run fails otherwise), then as yawmi_api through SET ROLE that it reads and is denied the rest.
_LOADER_4 = (
    _HEAD
    + "@UNPACK_GOALS@"
    + r"""sed -n '/^REVOKE ALL ON$/,$p' /tmp/0004.sql > /tmp/grants.sql
[ -s /tmp/grants.sql ] || { echo "yawmi-loader: grants section not found in 0004"; exit 1; }
$PSQL -At <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM yawmi.schema_migrations WHERE filename = '@WEB@') THEN
    RAISE EXCEPTION 'yawmi-loader: @WEB@ is not applied: run loader 3 first';
  END IF;
END $$;
SELECT count(*) = 0 AS todo FROM yawmi.schema_migrations WHERE filename = '@GOALS@' \gset
\if :todo
BEGIN;
\i /tmp/0004.sql
INSERT INTO yawmi.schema_migrations (filename) VALUES ('@GOALS@') ON CONFLICT DO NOTHING;
COMMIT;
\echo yawmi-loader: applied @GOALS@
\else
\echo yawmi-loader: @GOALS@ already applied, skipped
\endif
BEGIN;
\i /tmp/grants.sql
COMMIT;
\echo yawmi-loader: grants re-asserted
SELECT 'yawmi-verify migrations=' || string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;
SELECT 'yawmi-verify schema_tables=' || count(*) FROM information_schema.tables
 WHERE table_schema = 'yawmi' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations';
DO $$
DECLARE d int; l int;
BEGIN
  SELECT count(*) FILTER (WHERE has_table_privilege('yawmi_api', t, 'DELETE')) INTO d
    FROM unnest(ARRAY['yawmi.outcomes', 'yawmi.cycles', 'yawmi.cards', 'yawmi.card_outcomes', 'yawmi.milestones',
      'yawmi.milestone_cards', 'yawmi.kpis', 'yawmi.kpi_readings', 'yawmi.goal_ref_map']) AS t;
  SELECT count(*) FILTER (WHERE has_table_privilege('yawmi_api', t, 'DELETE')) INTO l
    FROM unnest(ARRAY['yawmi.goal_changes', 'yawmi.import_runs', 'yawmi.import_items']) AS t;
  IF d <> 9 OR l <> 0 THEN
    RAISE EXCEPTION 'yawmi-verify delete_grants=%/9 logs=%/3 (expected 9/9 logs=0/3)', d, l;
  END IF;
  RAISE NOTICE 'yawmi-verify delete_grants=%/9 logs=%/3', d, l;
END $$;
SET ROLE yawmi_api;
SELECT 'yawmi-verify api_reads_outcomes=' || count(*) FROM yawmi.outcomes;
SELECT 'yawmi-verify api_reads_import_runs=' || count(*) FROM yawmi.import_runs;
DO $$
DECLARE
  t text;
  denied int := 0;
  probes text[] := ARRAY['DELETE FROM yawmi.goal_changes WHERE false', 'DELETE FROM yawmi.import_runs WHERE false',
    'DELETE FROM yawmi.import_items WHERE false', 'SELECT 1 FROM yawmi.schema_migrations',
    'DELETE FROM yawmi.schema_migrations WHERE false'];
BEGIN
  FOREACH t IN ARRAY probes LOOP
    BEGIN
      EXECUTE t;
      RAISE EXCEPTION 'yawmi-verify DENIED=NO: %', t;
    EXCEPTION WHEN insufficient_privilege THEN
      denied := denied + 1;
    END;
  END LOOP;
  RAISE NOTICE 'yawmi-verify denied_probes=%/%', denied, array_length(probes, 1);
END $$;
RESET ROLE;
SQL
echo "yawmi-loader: goals step done"
"""
)

# Loader 5 comes in three files: the 0005 payload with its apply step barely fits in 8192
# characters, so the pre-flight backup and the checks are files of their own, run in this order:
# yawmi-db-5-backup.yml, yawmi-db-5-tenancy.yml, yawmi-db-5-verify.yml.
#
# While 0005 is not recorded, the backup and the apply step refuse to run if the API is still up:
# the API keeps at least one session of yawmi_api open as long as it runs (its pool's min_size),
# so an open yawmi_api session in pg_stat_activity means it has not been stopped. The check reads
# the database the loader already connects to; it names no host. (loader 2's own check logs in as
# yawmi_api for a moment only, so the two never overlap.)

# The backup: a custom-format dump of schema yawmi to the yawmi_backups volume, proven readable by
# `pg_restore --list` (the object count is printed) before anything else runs, with its sha256.
_LOADER_5_BACKUP = (
    _HEAD
    + r"""q() { $PSQL -At -c "$1"; }
[ "$(q "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '@GOALS@'")" = 1 ] || { echo "yawmi-loader: @GOALS@ is not applied: run loader 4 first"; exit 1; }
if [ "$(q "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '@TENANCY@'")" != 0 ]; then
  echo "yawmi-loader: @TENANCY@ already applied: no pre-flight dump to take"
  exit 0
fi
api=$(q "SELECT count(*) FROM pg_stat_activity WHERE usename = 'yawmi_api'")
[ "$api" = 0 ] || { echo "yawmi-loader: yawmi_api has $api open sessions: stop yawmi-api first"; exit 1; }
dump=/backups/yawmi-pre-0005-$(date -u +%Y%m%dT%H%M%SZ).dump
pg_dump -n yawmi -Fc -f "$dump"
pg_restore --list "$dump" > /tmp/toc.sql
objects=$(grep -c -v '^;' /tmp/toc.sql || true)
[ "$objects" -gt 0 ] || { echo "yawmi-loader: $dump lists no object: not restorable"; exit 1; }
echo "yawmi-loader: pre-flight dump $dump objects=$objects"
sha256sum "$dump"
echo "yawmi-loader: backup step done (now run yawmi-db-5-tenancy.yml)"
"""
)

# The apply step: it refuses before 0004 is recorded, and while 0005 is not recorded it refuses
# again if the API is up or if yawmi_backups holds no pre-flight dump; it applies the file and its
# ledger row in one transaction, and re-runs 0005's GRANT section on every run (from its single
# `REVOKE ALL ON` line to the end): re-applying loader 2, or running loader 3 or 4, gives yawmi_api
# grants that this section takes back.
_LOADER_5 = (
    _HEAD
    + "@UNPACK_TENANCY@"
    + r"""sed -n '/^REVOKE ALL ON$/,$p' /tmp/0005.sql > /tmp/grants.sql
[ -s /tmp/grants.sql ] || { echo "yawmi-loader: grants section not found in 0005"; exit 1; }
q() { $PSQL -At -c "$1"; }
[ "$(q "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '@GOALS@'")" = 1 ] || { echo "yawmi-loader: @GOALS@ is not applied: run loader 4 first"; exit 1; }
if [ "$(q "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '@TENANCY@'")" = 0 ]; then
  [ "$(q "SELECT count(*) FROM pg_stat_activity WHERE usename = 'yawmi_api'")" = 0 ] || { echo "yawmi-loader: yawmi_api has open sessions: stop yawmi-api first"; exit 1; }
  ls /backups/yawmi-pre-0005-*.dump >/dev/null 2>&1 || { echo "yawmi-loader: no pre-flight dump: run yawmi-db-5-backup.yml first"; exit 1; }
fi
$PSQL -At <<'SQL'
SELECT count(*) = 0 AS todo FROM yawmi.schema_migrations WHERE filename = '@TENANCY@' \gset
\if :todo
BEGIN;
\i /tmp/0005.sql
INSERT INTO yawmi.schema_migrations (filename) VALUES ('@TENANCY@') ON CONFLICT DO NOTHING;
COMMIT;
\echo yawmi-loader: applied @TENANCY@
\else
\echo yawmi-loader: @TENANCY@ already applied, skipped
\endif
BEGIN;
\i /tmp/grants.sql
COMMIT;
\echo yawmi-loader: grants re-asserted
SQL
echo "yawmi-loader: tenancy step done (now run yawmi-db-5-verify.yml)"
"""
)

# The checks, payload-free and read-only, failing on any miss: 32 tables of schema yawmi filtered
# by row-level security with a NOT NULL user_id and no row of another user; no tenant role and no
# API role that bypasses row-level security; yawmi_api a member of yawmi_owner that may switch to
# it (SET) and inherits nothing, with no privilege on any owned table. Then as yawmi_api itself
# (SET SESSION AUTHORIZATION, so the role switch is checked against the API role, not against the
# superuser): denied the owned tables; as yawmi_user with no tenant no row and no mirror; as the
# owner the habits counted (as the admin) right before. A miss in a SELECT check divides by
# `count(*) * 0` (not by a constant 0: the planner would fold it and fail on every run).
# Once 0006 is recorded it also fails if yawmi_api or yawmi_user can read the mirror again (loader 3
# re-grants the card-fields view to yawmi_api on every run, and loader 2 may be re-applied): the
# check is what makes loader 6's place after them structural, not a matter of remembering.
_LOADER_5_VERIFY = (
    _HEAD
    + r"""q() { $PSQL -At -c "$1"; }
[ "$(q "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = '@TENANCY@'")" = 1 ] || { echo "yawmi-loader: @TENANCY@ is not applied: run loader 5 first"; exit 1; }
before=$(q "SELECT count(*) FROM yawmi.habits")
$PSQL -At -v before="$before" <<'SQL'
SELECT 'yawmi-verify migrations=' || string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;
DO $$ DECLARE t text; n int := 0; o bigint := 0; c bigint; BEGIN
FOR t IN SELECT r.relname FROM pg_class r JOIN pg_policy p ON p.polrelid = r.oid AND p.polname = 'tenant_rows'
 JOIN pg_attribute a ON a.attrelid = r.oid AND a.attname = 'user_id' AND a.attnotnull
 WHERE r.relnamespace = 'yawmi'::regnamespace AND r.relrowsecurity LOOP
 EXECUTE format('SELECT count(*) FROM yawmi.%I WHERE user_id <> %L', t, '@OWNER@') INTO c; n := n + 1; o := o + c;
END LOOP;
IF n <> 32 OR o <> 0 THEN RAISE EXCEPTION 'yawmi-verify rls_tables=%/32 other_rows=%', n, o; END IF;
RAISE NOTICE 'yawmi-verify rls_tables=%/32 other_rows=%', n, o; END $$;
DO $$ BEGIN
IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('yawmi_api', 'yawmi_user', 'yawmi_owner', 'yawmi_push_release')
 AND (rolsuper OR rolbypassrls)) THEN RAISE EXCEPTION 'yawmi-verify roles_bypass=YES'; END IF;
IF NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid = 'yawmi_owner'::regrole AND member = 'yawmi_api'::regrole
 AND set_option AND NOT inherit_option) THEN RAISE EXCEPTION 'yawmi-verify api_membership=WRONG'; END IF;
IF EXISTS (SELECT 1 FROM pg_class r WHERE r.relnamespace = 'yawmi'::regnamespace AND r.relkind IN ('r', 'p')
 AND r.relname NOT IN ('devices', 'pairing_codes', 'users', 'owner_claims', 'schema_migrations', 'sync_cursor')
 AND has_table_privilege('yawmi_api', r.oid, 'SELECT, INSERT, UPDATE, DELETE')) THEN
 RAISE EXCEPTION 'yawmi-verify api_owned_grants=YES'; END IF;
RAISE NOTICE 'yawmi-verify roles=ok'; END $$;
DO $$ BEGIN
IF NOT EXISTS (SELECT 1 FROM yawmi.schema_migrations WHERE filename = '@MIRROR@') THEN
 RAISE NOTICE 'yawmi-verify api_mirror_grants=skipped (@MIRROR@ not applied)';
ELSIF EXISTS (SELECT 1 FROM pg_class r, unnest(ARRAY['yawmi_api', 'yawmi_user']) m
 WHERE r.relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('raqib', 'yawmi_ro')) AND r.relkind IN ('r', 'p', 'v', 'm')
 AND has_any_column_privilege(m, r.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
 OR EXISTS (SELECT 1 FROM pg_namespace n, unnest(ARRAY['yawmi_api', 'yawmi_user']) m
 WHERE n.nspname IN ('raqib', 'yawmi_ro') AND has_schema_privilege(m, n.oid, 'USAGE')) THEN
 RAISE EXCEPTION 'yawmi-verify api_mirror_grants=YES: yawmi_api or yawmi_user can read the mirror again: run loader 6';
ELSE RAISE NOTICE 'yawmi-verify api_mirror_grants=none'; END IF; END $$;
SET SESSION AUTHORIZATION yawmi_api;
DO $$ BEGIN PERFORM 1 FROM yawmi.habits; RAISE EXCEPTION 'yawmi-verify DENIED=NO: habits as yawmi_api';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'yawmi-verify api_owned=denied'; END $$;
BEGIN;
SET LOCAL ROLE yawmi_user;
SELECT 'yawmi-verify no_tenant_rows=' || CASE count(*) WHEN 0 THEN 0 ELSE 1 / (count(*) * 0) END FROM yawmi.habits;
DO $$ BEGIN PERFORM 1 FROM raqib.goals; RAISE EXCEPTION 'yawmi-verify DENIED=NO: raqib.goals';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'yawmi-verify user_mirror=denied'; END $$;
COMMIT;
BEGIN;
SET LOCAL yawmi.user_id = '@OWNER@';
SET LOCAL ROLE yawmi_owner;
SELECT 'yawmi-verify owner_habits=' || CASE count(*) WHEN :before THEN count(*) ELSE 1 / (count(*) * 0) END FROM yawmi.habits;
COMMIT;
RESET SESSION AUTHORIZATION;
SQL
echo "yawmi-loader: tenancy verified"
"""
)

# Loader 6 (0006: the legacy mirror is the owner's alone). It refuses before 0005 is recorded, then
# runs the whole file on every run: the file only revokes, so it is idempotent, and re-applying
# loader 2 or running loader 3 gives yawmi_api the mirror again, which this takes back (the ledger
# row is written once). Then it verifies, read-only and failing on any miss: the catalog says
# yawmi_api and yawmi_user hold nothing on schema raqib or yawmi_ro; as yawmi_api itself (SET
# SESSION AUTHORIZATION) and as yawmi_user the mirror is denied; as yawmi_owner it reads, and
# `props` (the column 0002 hides) does not.
_LOADER_6 = (
    _HEAD
    + "@UNPACK_MIRROR@"
    + r"""$PSQL -At <<'SQL'
DO $$ BEGIN
IF NOT EXISTS (SELECT 1 FROM yawmi.schema_migrations WHERE filename = '@TENANCY@') THEN
 RAISE EXCEPTION 'yawmi-loader: @TENANCY@ is not applied: run loader 5 first'; END IF; END $$;
BEGIN;
\i /tmp/0006.sql
INSERT INTO yawmi.schema_migrations (filename) VALUES ('@MIRROR@') ON CONFLICT DO NOTHING;
COMMIT;
\echo yawmi-loader: @MIRROR@ applied (idempotent: it runs every time)
SELECT 'yawmi-verify migrations=' || string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;
DO $$ BEGIN
IF EXISTS (SELECT 1 FROM pg_class r WHERE r.relnamespace IN ('raqib'::regnamespace, 'yawmi_ro'::regnamespace)
 AND r.relkind IN ('r', 'p', 'v', 'm') AND (has_any_column_privilege('yawmi_api', r.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
 OR has_any_column_privilege('yawmi_user', r.oid, 'SELECT, INSERT, UPDATE, REFERENCES')))
 OR has_schema_privilege('yawmi_api', 'raqib', 'USAGE') OR has_schema_privilege('yawmi_api', 'yawmi_ro', 'USAGE')
 OR has_schema_privilege('yawmi_user', 'raqib', 'USAGE') OR has_schema_privilege('yawmi_user', 'yawmi_ro', 'USAGE')
 THEN RAISE EXCEPTION 'yawmi-verify mirror_grants=YES'; END IF;
RAISE NOTICE 'yawmi-verify mirror_grants=none'; END $$;
SET SESSION AUTHORIZATION yawmi_api;
DO $$ BEGIN PERFORM 1 FROM raqib.goals; RAISE EXCEPTION 'yawmi-verify DENIED=NO: raqib.goals as yawmi_api';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'yawmi-verify api_mirror=denied'; END $$;
BEGIN;
SET LOCAL ROLE yawmi_user;
DO $$ BEGIN PERFORM 1 FROM yawmi_ro.notion_card_fields; RAISE EXCEPTION 'yawmi-verify DENIED=NO: card fields as yawmi_user';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'yawmi-verify user_mirror=denied'; END $$;
COMMIT;
BEGIN;
SET LOCAL ROLE yawmi_owner;
SELECT 'yawmi-verify owner_goals=' || count(*) FROM raqib.goals;
SELECT 'yawmi-verify owner_card_fields=' || count(*) FROM yawmi_ro.notion_card_fields;
DO $$ BEGIN PERFORM props FROM raqib.notion_cards; RAISE EXCEPTION 'yawmi-verify DENIED=NO: props as yawmi_owner';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'yawmi-verify owner_props=denied'; END $$;
COMMIT;
RESET SESSION AUTHORIZATION;
SQL
echo "yawmi-loader: mirror step done"
"""
)

_COMPOSE = """# Yawmi loader @STEP@: @WHAT@. One-shot, re-runnable.
# Generated by deploy/tools/build_loaders.py (SQL minified); do not edit by hand.
# Env: YAWMI_DB_HOST (required), YAWMI_DB_NAME (raqib), RAQIB_NETWORK (raqib_internal).
@SECRETS_NOTE@name: yawmi-loader
services:
  yawmi-loader:
    image: postgres:16-alpine
    entrypoint: ["/bin/sh", "/yawmi/load.sh"]
    restart: "no"
    environment:
      PGHOST: ${YAWMI_DB_HOST:?YAWMI_DB_HOST is required}
      PGDATABASE: ${YAWMI_DB_NAME:-raqib}
      PGUSER: raqib_admin
    networks:
      - raqib
    volumes:
      - raqib_secrets:/run/raqib:ro
@SECRETS_MOUNT@@BACKUPS_MOUNT@    configs:
      - source: load
        target: /yawmi/load.sh
@CONFIG_SOURCES@configs:
  load:
    content: |
@SCRIPT@
@BLOBS@volumes:
  raqib_secrets:
    name: raqib_secrets
    external: true
@SECRETS_DEF@@BACKUPS_DEF@networks:
  raqib:
    name: ${RAQIB_NETWORK:-raqib_internal}
    external: true
"""


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def minify_sql(text: str, label: str = "sql") -> str:
    """Drop blank and `--` comment-only lines; refuse input where that could change meaning.

    Refused: `/* */` comments, and a comment-looking line inside an unterminated single-quoted
    string (so a string literal can never lose a line).
    """
    if "/*" in text:
        raise ValueError(f"{label}: block comments are not supported by the minifier")
    kept: list[str] = []
    open_quote = False
    for line in text.split("\n"):
        stripped = line.strip()
        if stripped.startswith("--") and open_quote:
            raise ValueError(f"{label}: a `--` line inside a string literal cannot be minified")
        if not stripped or stripped.startswith("--"):
            continue
        if line.count("'") % 2:
            open_quote = not open_quote
        kept.append(line)
    return "\n".join(kept) + "\n"


def _blob(data: bytes) -> str:
    """gzip (mtime 0, so the same input gives the same bytes) then base64 in 100-column lines."""
    packed = base64.b64encode(gzip.compress(data, 9, mtime=0)).decode("ascii")
    return "\n".join(textwrap.wrap(packed, 100))


def _indent(text: str, spaces: int) -> str:
    pad = " " * spaces
    return "\n".join(pad + line if line else line for line in text.rstrip("\n").split("\n"))


def _compose_escape(script: str) -> str:
    return script.replace("$", "$$")


def _fill(template: str, **values: str) -> str:
    """Replace every `@KEY@` in `template`; a key left over is a bug, so it raises."""
    for key, value in values.items():
        template = template.replace(f"@{key}@", value)
    leftover = re.search(r"@[A-Z_]+@", template)
    if leftover:
        raise ValueError(f"placeholder not filled: {leftover.group()}")
    return template


def _unpack(key: str, packed: bytes) -> str:
    return _fill(_UNPACK, KEY=key, SHA=sha256(packed))


def _payload(key: str, packed: bytes) -> tuple[str, str]:
    """`(config source line for the service, config definition)` for one packed SQL file."""
    source = f"      - source: p{key}\n        target: /yawmi/in/{key}.b64\n"
    return source, f"  p{key}:\n    content: |\n{_indent(_blob(packed), 6)}\n"


def _render(
    step: str,
    what: str,
    script: str,
    keys: dict[str, bytes],
    *,
    secrets: str | None,
    backups: bool | str = False,
) -> str:
    """`secrets`: the mode suffix of the yawmi_secrets mount (`""` read-write, `":ro"`),
    or None when the loader never reads that volume (then it is neither mounted nor declared).
    `backups`: mount the external volume yawmi_backups at /backups (loader 5's pre-flight dump),
    `True` read-write or a mode suffix such as `":ro"`."""
    mode = backups if isinstance(backups, str) else ""
    backups_mount = f"      - yawmi_backups:/backups{mode}\n" if backups else ""
    sources = ""
    blobs = ""
    for key, packed in keys.items():
        source, blob = _payload(key, packed)
        sources += source
        blobs += blob
    return _fill(
        _COMPOSE,
        STEP=step,
        WHAT=what,
        SECRETS_NOTE=""
        if secrets is None
        else "# External volume yawmi_secrets: create it first (RUNBOOK step 3).\n",
        SECRETS_MOUNT=""
        if secrets is None
        else f"      - yawmi_secrets:/run/yawmi{secrets}\n",
        SECRETS_DEF=""
        if secrets is None
        else "  yawmi_secrets:\n    name: yawmi_secrets\n    external: true\n",
        BACKUPS_MOUNT=backups_mount,
        BACKUPS_DEF="  yawmi_backups:\n    name: yawmi_backups\n    external: true\n"
        if backups
        else "",
        CONFIG_SOURCES=sources,
        SCRIPT=_indent(_compose_escape(script), 6),
        BLOBS=blobs,
    )


def render_loader_1(schema: bytes) -> str:
    """`schema` is the minified 0001 text."""
    script = _fill(_LOADER_1, UNPACK_SCHEMA=_unpack("0001", schema), SCHEMA=SCHEMA_FILE)
    return _render(
        "1/2",
        "applies the yawmi schema (0001) and generates the API password secret",
        script,
        {"0001": schema},
        secrets="",
    )


def render_loader_3(web: bytes) -> str:
    """`web` is the minified 0003 text."""
    script = _fill(_LOADER_3, UNPACK_WEB=_unpack("0003", web), ROLE=ROLE_FILE, WEB=WEB_FILE)
    return _render(
        "3/3",
        "applies the desktop web schema (0003) and verifies it as yawmi_api",
        script,
        {"0003": web},
        secrets=None,
    )


def render_loader_4(goals: bytes) -> str:
    """`goals` is the minified 0004 text."""
    script = _fill(_LOADER_4, UNPACK_GOALS=_unpack("0004", goals), WEB=WEB_FILE, GOALS=GOALS_FILE)
    return _render(
        "4/5",
        "applies the local goals schema (0004), re-asserts its grants, verifies as yawmi_api",
        script,
        {"0004": goals},
        secrets=None,
    )


def render_loader_5(tenancy: bytes) -> str:
    """`tenancy` is the minified 0005 text."""
    script = _fill(
        _LOADER_5,
        UNPACK_TENANCY=_unpack("0005", tenancy),
        GOALS=GOALS_FILE,
        TENANCY=TENANCY_FILE,
        OWNER=OWNER_ID,
    )
    return _render(
        "5/5",
        "per-user tenancy (0005): apply after the backup, re-assert grants",
        script,
        {"0005": tenancy},
        secrets=None,
        backups=":ro",
    )


def render_loader_6(mirror: bytes) -> str:
    """`mirror` is the minified 0006 text."""
    script = _fill(
        _LOADER_6, UNPACK_MIRROR=_unpack("0006", mirror), TENANCY=TENANCY_FILE, MIRROR=MIRROR_FILE
    )
    return _render(
        "6/6",
        "the mirror is the owner's alone (0006): revoke yawmi_api's reads, then verify, read-only",
        script,
        {"0006": mirror},
        secrets=None,
    )


def render_loader_5_backup() -> str:
    """The pre-flight backup of loader 5 (no payload)."""
    script = _fill(_LOADER_5_BACKUP, GOALS=GOALS_FILE, TENANCY=TENANCY_FILE)
    return _render(
        "5/5 (backup)",
        "dumps schema yawmi before 0005 and proves the dump readable",
        script,
        {},
        secrets=None,
        backups=True,
    )


def render_loader_5_verify() -> str:
    """The checks of loader 5 (no payload)."""
    script = _fill(_LOADER_5_VERIFY, TENANCY=TENANCY_FILE, OWNER=OWNER_ID, MIRROR=MIRROR_FILE)
    return _render(
        "5/5 (verify)",
        "checks the per-user tenancy of 0005, read-only",
        script,
        {},
        secrets=None,
    )


def render_loader_2(role: bytes, seed: bytes | None) -> str:
    """`role` and `seed` are the minified 0002 and habits.sql texts (`seed` may be absent)."""
    keys = {"0002": role}
    if seed is None:
        guard, unpack_seed, seed_step = _NO_SEED_GUARD, "", ""
    else:
        keys["seed"] = seed
        guard, unpack_seed, seed_step = "", _unpack("seed", seed), _SEED_STEP
    script = _fill(
        _LOADER_2,
        SEED_GUARD=guard,
        UNPACK_ROLE=_unpack("0002", role),
        UNPACK_SEED=unpack_seed,
        SEED_STEP=seed_step,
        SCHEMA=SCHEMA_FILE,
        ROLE=ROLE_FILE,
    )
    return _render(
        "2/2",
        "applies the yawmi_api role (0002), seeds the system habits, verifies as yawmi_api",
        script,
        keys,
        secrets=":ro",
    )


_DECLARED = re.compile(r"printf '%s  %s\\n' (?P<sha>[0-9a-f]{64}) /tmp/(?P<key>\w+)\.sql \|")
_BLOB = re.compile(
    r"^  p(?P<key>\w+):\n    content: \|\n(?P<body>(?:      [A-Za-z0-9+/=]+\n?)+)", re.MULTILINE
)


def embedded_hashes(compose_text: str) -> dict[str, tuple[str, str]]:
    """`{payload key: (sha256 the script demands, sha256 of the text the blob really holds)}`.

    Equal members mean the loader will accept its own payload; the first member compared with
    `sha256(minify_sql(source))` tells whether the compose file is stale.
    """
    declared = {m["key"]: m["sha"] for m in _DECLARED.finditer(compose_text)}
    result: dict[str, tuple[str, str]] = {}
    for match in _BLOB.finditer(compose_text):
        key = match["key"]
        if key in declared:
            raw = base64.b64decode("".join(match["body"].split()))
            result[key] = (declared[key], sha256(gzip.decompress(raw)))
    return result


def _normalized(compose_text: str) -> str:
    """The file with each packed payload replaced by the sha256 of the SQL it unpacks to.

    Everything else (scripts, compose keys, header comments) is kept verbatim. Packed bytes are
    the one thing compared by meaning instead: gzip output may differ between zlib builds while
    the SQL the loader runs cannot.
    """

    def unpacked(match: re.Match[str]) -> str:
        raw = base64.b64decode("".join(match["body"].split()))
        digest = sha256(gzip.decompress(raw))
        return f"  p{match['key']}:\n    content: |\n      sha256:{digest}\n"

    return _BLOB.sub(unpacked, compose_text)


def is_current(committed: str, fresh: str) -> bool:
    """True when `committed` is what `fresh` (a new render) says it should be.

    The full text must match, payloads aside (`_normalized`), and each payload must be a gzip of
    exactly the SQL whose hash its own script demands. A hand edit of a committed loader, a change
    to a script or compose template, a changed SQL source or a damaged payload all return False.
    """
    try:
        own = embedded_hashes(committed)
        return all(a == b for a, b in own.values()) and _normalized(committed) == _normalized(fresh)
    except (ValueError, OSError, EOFError, zlib.error):  # bad base64 or gzip
        return False


def _read(path: Path) -> str:
    if not path.is_file():
        raise SystemExit(f"المصدر غير موجود: {path.name}")
    text = path.read_bytes().decode("utf-8")
    if "\r" in text:
        raise SystemExit(f"{path.name} فيه \\r: المطلوب LF فقط")
    return text


def sources_to_payloads(migrations: Path, seed_path: Path) -> dict[str, bytes | None]:
    """Minified, UTF-8 payloads by key: `0001` to `0006`, and `seed` (None while missing)."""
    return {
        "0001": minify_sql(_read(migrations / SCHEMA_FILE), SCHEMA_FILE).encode(),
        "0002": minify_sql(_read(migrations / ROLE_FILE), ROLE_FILE).encode(),
        "0003": minify_sql(_read(migrations / WEB_FILE), WEB_FILE).encode(),
        "0004": minify_sql(_read(migrations / GOALS_FILE), GOALS_FILE).encode(),
        "0005": minify_sql(_read(migrations / TENANCY_FILE), TENANCY_FILE).encode(),
        "0006": minify_sql(_read(migrations / MIRROR_FILE), MIRROR_FILE).encode(),
        "seed": minify_sql(_read(seed_path), seed_path.name).encode()
        if seed_path.is_file()
        else None,
    }


def build(migrations: Path, seed_path: Path) -> dict[str, str]:
    payloads = sources_to_payloads(migrations, seed_path)
    schema, role = payloads["0001"], payloads["0002"]
    web, goals, tenancy = payloads["0003"], payloads["0004"], payloads["0005"]
    assert schema is not None and role is not None and web is not None and goals is not None
    assert tenancy is not None
    mirror = payloads["0006"]
    assert mirror is not None
    return {
        LOADER_1: render_loader_1(schema),
        LOADER_2: render_loader_2(role, payloads["seed"]),
        LOADER_3: render_loader_3(web),
        LOADER_4: render_loader_4(goals),
        LOADER_5: render_loader_5(tenancy),
        LOADER_5_VERIFY: render_loader_5_verify(),
        LOADER_5_BACKUP: render_loader_5_backup(),
        LOADER_6: render_loader_6(mirror),
    }


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--migrations-dir", type=Path, default=DEFAULT_MIGRATIONS)
    parser.add_argument("--seed", type=Path, default=DEFAULT_SEED)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--check", action="store_true", help="لا يكتب: يفشل إن اختلفت البصمات")
    args = parser.parse_args(argv)

    files = build(args.migrations_dir, args.seed)
    status = 0
    for name, text in files.items():
        if len(text) > MAX_CHARS:
            print(f"{name}: {len(text)} حرفاً، فوق الحد {MAX_CHARS}")
            status = 1
            continue
        target = args.out / name
        if args.check:
            # bytes, not read_text(): a CRLF copy must not be quietly normalised into a match
            committed = target.read_bytes().decode("utf-8", "replace") if target.is_file() else ""
            ok = is_current(committed, text)
            print(f"{name}: {'مطابق' if ok else 'قديم أو معدَّل يدوياً: أعد التوليد'}")
            status |= 0 if ok else 1
        else:
            args.out.mkdir(parents=True, exist_ok=True)
            target.write_bytes(text.encode("utf-8"))
            print(f"{name}: {len(text)} حرفاً")
    return status


if __name__ == "__main__":
    sys.exit(main())
