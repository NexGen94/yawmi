-- Rollback for 0022_admin_audit.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS admin_audit_insert ON yawmi.admin_audit;
DROP TABLE IF EXISTS yawmi.admin_audit;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0022_admin_audit.sql';

COMMIT;
