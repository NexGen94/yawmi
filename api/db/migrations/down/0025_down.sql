-- Rollback for 0025_appointments.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS tenant_rows ON yawmi.appointments;
ALTER TABLE IF EXISTS yawmi.appointments DISABLE ROW LEVEL SECURITY;
DROP TABLE IF EXISTS yawmi.appointments;

ALTER TABLE yawmi.goal_tasks
DROP CONSTRAINT IF EXISTS goal_tasks_due_time_chk,
DROP CONSTRAINT IF EXISTS goal_tasks_alerts_chk,
DROP COLUMN IF EXISTS due_time,
DROP COLUMN IF EXISTS alert_minutes;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0025_appointments.sql';

COMMIT;
