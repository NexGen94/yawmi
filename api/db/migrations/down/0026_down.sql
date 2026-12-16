-- Rollback for 0026_refresh_prev_hash.sql.
--
-- Run it only once no API image that reads the column (0.4.2 or later) is running: such an image
-- fails every refresh without it. Dropping the column forgets every previous hash; nothing else.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE yawmi.devices DROP COLUMN IF EXISTS prev_refresh_hash;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0026_refresh_prev_hash.sql';

COMMIT;
