-- Rollback for 0013_breath_kind.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- a meditation row cannot be shown as a breath session: it goes before the column does. Only while
-- the column exists, so the script is safe to run again once it has been dropped.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'yawmi' AND table_name = 'breath_sessions' AND column_name = 'kind'
  ) THEN
    DELETE FROM yawmi.breath_sessions
    WHERE kind = 'meditation';
  END IF;
END
$$;

-- the constraints go with the column; named here so the intent is plain
ALTER TABLE yawmi.breath_sessions DROP CONSTRAINT IF EXISTS breath_sessions_meditation_length;
ALTER TABLE yawmi.breath_sessions DROP CONSTRAINT IF EXISTS breath_sessions_kind_check;
ALTER TABLE yawmi.breath_sessions DROP COLUMN IF EXISTS kind;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0013_breath_kind.sql';

COMMIT;
