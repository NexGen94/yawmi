-- Rollback for 0022_admin_audit.sql.
--
-- It drops every audit record for good: copy the table out first if its history matters.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS admin_audit_insert ON yawmi.admin_audit;
DROP TABLE IF EXISTS yawmi.admin_audit;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0022_admin_audit.sql';

COMMIT;
