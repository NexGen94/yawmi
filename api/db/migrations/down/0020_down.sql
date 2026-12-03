-- 0020_down.sql: undo 0020_account_deletion_grants.sql (rollback only; the runner never runs it).
--
-- Run as the database admin. It takes back what 0020 added on a database migrated in filename
-- order: the two privileges of `yawmi_account_delete` on `ai_usage`, the one owned table that
-- 0016 to 0019 added after 0015's own grant loop ran. Nothing else changes. On a database where
-- 0019 was applied before 0015 the role held those grants from 0015 itself: roll 0015 back instead
-- (its down file drops the role and every privilege), or the deletion of an account would fail
-- on `ai_usage`.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF
    to_regclass('yawmi.ai_usage') IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_account_delete')
  THEN
    REVOKE DELETE ON yawmi.ai_usage FROM yawmi_account_delete;
    REVOKE SELECT (user_id) ON yawmi.ai_usage FROM yawmi_account_delete;
  END IF;
END
$$;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0020_account_deletion_grants.sql';

COMMIT;
