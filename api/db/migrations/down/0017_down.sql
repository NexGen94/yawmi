-- Rollback for 0017_probe_indexes.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS yawmi.goal_changes_live_field_idx;
DROP INDEX IF EXISTS yawmi.goal_tasks_position_idx;
DROP INDEX IF EXISTS yawmi.goal_tasks_standalone_position_idx;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0017_probe_indexes.sql';

COMMIT;
