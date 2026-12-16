-- Rollback for 0023_item_notes.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS tenant_rows ON yawmi.item_notes;
ALTER TABLE IF EXISTS yawmi.item_notes DISABLE ROW LEVEL SECURITY;
DROP TABLE IF EXISTS yawmi.item_notes;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0023_item_notes.sql';

COMMIT;
