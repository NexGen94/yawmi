-- Rollback for 0008_custom_outcomes.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE yawmi.outcomes
DROP CONSTRAINT IF EXISTS outcomes_code_chk,
DROP CONSTRAINT IF EXISTS outcomes_description_chk,
DROP COLUMN IF EXISTS description;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0008_custom_outcomes.sql';

COMMIT;
