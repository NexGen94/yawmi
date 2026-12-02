-- Rollback for 0012_user_calendar.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE yawmi.user_settings DROP CONSTRAINT IF EXISTS user_settings_calendar_check;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0012_user_calendar.sql';

COMMIT;
