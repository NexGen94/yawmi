-- 0015_down.sql: undo 0015_account_deletion.sql (rollback only; the runner never applies it).
--
-- Run as the database admin. It refuses (and changes nothing) while a tombstone exists: a user
-- whose deletion is unfinished still has a Supabase identity to remove, and the restored status
-- check would reject the row. Finish the deletions first (`yawmi-admin finish-deletions`).
-- It drops the two functions, the two `devices` policies, every privilege of the role and the role
-- itself (the same tolerant drop as 0010: a role is cluster-wide, so another database of this
-- server may still hold something of it), the column `deletion_requested_at`, and the third
-- status. Rows already deleted by an account deletion are gone for good.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM yawmi.users WHERE status = 'deleting') THEN
    RAISE EXCEPTION
      '0015 down: a deletion is unfinished (a user in status deleting): run yawmi-admin finish-deletions first';
  END IF;
END
$$;

DROP POLICY IF EXISTS devices_account_select ON yawmi.devices;
DROP POLICY IF EXISTS devices_account_delete ON yawmi.devices;

DROP FUNCTION IF EXISTS yawmi.delete_my_account();
DROP FUNCTION IF EXISTS yawmi.account_data_tables();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_account_delete') THEN
    -- every privilege the role holds in this database (and the objects it owned: none are left)
    DROP OWNED BY yawmi_account_delete;
    BEGIN
      DROP ROLE yawmi_account_delete;
    EXCEPTION WHEN dependent_objects_still_exist THEN
      -- another database of this server may still grant it something; only that is tolerated
      IF EXISTS (
        SELECT 1 FROM pg_shdepend AS d
        WHERE
          d.refclassid = 'pg_authid'::regclass
          AND d.refobjid = (SELECT oid FROM pg_roles WHERE rolname = 'yawmi_account_delete')
          AND d.dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
      ) THEN
        RAISE;
      END IF;
      RAISE WARNING '0015 down: yawmi_account_delete still has privileges in another database: not dropped';
    END;
  END IF;
END
$$;

ALTER TABLE yawmi.users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE yawmi.users
ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'disabled'));
ALTER TABLE yawmi.users DROP COLUMN IF EXISTS deletion_requested_at;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0015_account_deletion.sql';

COMMIT;
