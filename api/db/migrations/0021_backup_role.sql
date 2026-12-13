-- 0021_backup_role.sql: yawmi_backup, a read-only login for the daily backup job (C-13, D-151).
--
-- Why. The backup container (`deploy/backup/backup.sh`) logged in as the database admin and held
-- its password for as long as it ran (S-38, T-24). It needs far less: read schema yawmi whole
-- for `pg_dump -n yawmi`, and make, fill and drop its own scratch database for the restore check.
--
-- What the role is:
--   * LOGIN, CONNECTION LIMIT 3 (pg_dump, and psql one call at a time beside it).
--   * BYPASSRLS: pg_dump reads with row_security off and refuses a table whose policy would hide
--     rows from it. A backup that holds only the rows of no tenant is worthless. This reads every
--     account's rows, as any backup must; it writes none of them.
--   * CREATEDB: the restore check creates `yawmi_restore_check`, restores the dump into it, counts
--     and drops it (it owns that database, and only that). This is the one attribute beyond what
--     pg_dump needs; without it the check cannot run. It grants nothing on any existing database.
--   * NOSUPERUSER NOCREATEROLE NOREPLICATION NOINHERIT: nothing else.
--   * Privileges here: CONNECT on this database, USAGE on schema yawmi, SELECT on its tables
--     (views included) and sequences. No INSERT, UPDATE, DELETE, TRUNCATE, CREATE, and no explicit
--     grant on any other schema. LOGIN and BYPASSRLS are cluster-wide, so what PUBLIC may do in
--     another database of the server (CONNECT by default) it may do too: RUNBOOK appendix و
--     checks which databases it reaches.
--
-- THE PASSWORD IS NEVER WRITTEN IN THIS FILE, AND THIS FILE SETS NONE: the role is created
-- without one and cannot log in over the network until the operator sets it from a file on the
-- server with one logged-off ALTER ROLE (RUNBOOK appendix و (F), which also rotates it). An
-- existing password is left untouched.
--
-- The grant section (from the first `REVOKE ALL ON` line to the end) is replayed by
-- `yawmi-admin migrate` after every run on a baseline-built database, so a table a later migration
-- adds is readable by the backup at once, and the CONNECT grant follows the database the command
-- runs on (after the move to database yawmi too). Requires: 0001 (schema yawmi). Run as the
-- database admin (a superuser: BYPASSRLS can only be given by one). Rollback:
-- api/db/migrations/down/0021_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0021_backup_role.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_backup') THEN
    CREATE ROLE yawmi_backup LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION
      BYPASSRLS NOINHERIT CONNECTION LIMIT 3;
  END IF;
END
$$;

-- Enforced again so a role that pre-existed cannot keep wider attributes.
ALTER ROLE yawmi_backup LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION
BYPASSRLS NOINHERIT CONNECTION LIMIT 3;

-- Reset, then grant: read-only on schema yawmi, nothing else (replayed after every migrate run).
REVOKE ALL ON ALL TABLES IN SCHEMA yawmi FROM yawmi_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA yawmi FROM yawmi_backup;
REVOKE ALL ON SCHEMA yawmi FROM yawmi_backup;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO yawmi_backup', current_database());
END
$$;

GRANT USAGE ON SCHEMA yawmi TO yawmi_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA yawmi TO yawmi_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA yawmi TO yawmi_backup;

COMMIT;
