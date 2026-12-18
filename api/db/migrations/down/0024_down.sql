-- Rollback for 0024_rest_days_achievements.sql.
--
-- It drops every rest-day change and every earned milestone for good: copy the two tables out
-- first if they matter. With no rest_days rows the kept streak reads Friday from the start.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS tenant_rows ON yawmi.achievements;
DROP POLICY IF EXISTS tenant_rows ON yawmi.rest_days;
DROP TABLE IF EXISTS yawmi.achievements;
DROP FUNCTION IF EXISTS yawmi.achievements_keep();
DROP TABLE IF EXISTS yawmi.rest_days;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0024_rest_days_achievements.sql';

COMMIT;
