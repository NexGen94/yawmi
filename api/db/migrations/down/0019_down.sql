-- Rollback for 0019_ai_usage.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS tenant_rows ON yawmi.ai_usage;
ALTER TABLE IF EXISTS yawmi.ai_usage DISABLE ROW LEVEL SECURITY;
DROP TABLE IF EXISTS yawmi.ai_usage;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0019_ai_usage.sql';

COMMIT;
