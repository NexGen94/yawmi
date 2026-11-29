-- 0009_down.sql: undo 0009_goal_child_weights.sql (rollback only; the runner never applies it).

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS tenant_rows ON yawmi.goal_child_weights;
ALTER TABLE IF EXISTS yawmi.goal_child_weights DISABLE ROW LEVEL SECURITY;
DROP TABLE IF EXISTS yawmi.goal_child_weights;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0009_goal_child_weights.sql';

COMMIT;
