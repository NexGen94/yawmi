-- 0021_down.sql: undo 0021_backup_role.sql (`yawmi-admin migrate --to 0020` runs it, or by hand).
--
-- Run as the database admin. It takes back every privilege yawmi_backup holds in this database
-- and drops the role. Before running it, point the backup container back at the admin login
-- (RUNBOOK step 12 as it was), or its next run fails to log in and raises alert=backup_failed.
-- A scratch database `yawmi_restore_check` left by a killed run belongs to the role: drop it
-- first, or the role stays, disarmed (NOLOGIN, no BYPASSRLS, no CREATEDB, no password: it can
-- never log in again), with only the privileges here gone; a warning says so.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_backup') THEN
    -- every privilege the role holds in this database (it owns no object here)
    DROP OWNED BY yawmi_backup;
    BEGIN
      DROP ROLE yawmi_backup;
    EXCEPTION WHEN dependent_objects_still_exist THEN
      -- another database of this server may still grant it something, or be owned by it (a
      -- leftover scratch copy); only that is tolerated
      IF EXISTS (
        SELECT 1 FROM pg_shdepend AS d
        WHERE
          d.refclassid = 'pg_authid'::regclass
          AND d.refobjid = (SELECT oid FROM pg_roles WHERE rolname = 'yawmi_backup')
          AND d.dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
          AND d.classid <> 'pg_database'::regclass
      ) THEN
        RAISE;
      END IF;
      ALTER ROLE yawmi_backup NOLOGIN NOBYPASSRLS NOCREATEDB PASSWORD NULL;
      RAISE WARNING '0021 down: yawmi_backup still has privileges or a database elsewhere: disarmed, not dropped';
    END;
  END IF;
END
$$;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0021_backup_role.sql';

COMMIT;
