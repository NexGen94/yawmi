-- 0013_breath_kind.sql: a calm session says which practice it was (breath or meditation).
--
-- W5, H-13 section 4. `breath_sessions` keeps one row per calm session, so a meditation is a
-- row of the same table with `kind = 'meditation'` rather than a second table: the life cycle,
-- the read and the projection are the same, only the practice differs. No table is added, and the
-- policy, grants and indexes of the table are untouched (owner-only through `tenant_rows`; the
-- `(user_id, day)` index serves the read by kind). Every existing row is a breath session, which
-- is the column default, so nothing is backfilled.
--
-- A meditation has a length and it is at most an hour (H-13 section 4): the API refuses a
-- longer one, and the second CHECK is the fence for a row written by anything else. A breath
-- row is not limited here (the hold and exhale tests have their own limits in the API).
--
-- Rollback: api/db/migrations/down/0013_down.sql (deletes the meditation rows, which a table
-- without `kind` could only show as breath sessions, then drops the column).
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0013_breath_kind.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

-- IF NOT EXISTS / DROP IF EXISTS, so the file can be run again outside the runner
ALTER TABLE yawmi.breath_sessions
ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'breath';

ALTER TABLE yawmi.breath_sessions DROP CONSTRAINT IF EXISTS breath_sessions_kind_check;
ALTER TABLE yawmi.breath_sessions
ADD CONSTRAINT breath_sessions_kind_check CHECK (kind IN ('breath', 'meditation'));

ALTER TABLE yawmi.breath_sessions DROP CONSTRAINT IF EXISTS breath_sessions_meditation_length;
ALTER TABLE yawmi.breath_sessions
ADD CONSTRAINT breath_sessions_meditation_length CHECK (
  kind <> 'meditation'
  OR (duration_seconds IS NOT NULL AND duration_seconds BETWEEN 0 AND 3600)
);

COMMENT ON COLUMN yawmi.breath_sessions.kind IS
'نوع الجلسة: تنفّس أو تأمل (التأمل لا يتجاوز ساعة)';

COMMIT;
