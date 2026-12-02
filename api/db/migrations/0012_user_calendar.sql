-- 0012_user_calendar.sql: the database guards the two settings that decide a user's day and week.
--
-- W4. A user's time zone (`time_zone`, an IANA name) and week start (`week_start`: sat, sun or
-- mon) are two keys of `user_settings`, the key/value table every preference already lives in:
-- no column and no table is added, and the policy and grants of the table are untouched
-- (owner-only through `tenant_rows`). A user who has not set them has no row for them, and the
-- API answers Asia/Riyadh and Sunday: that is how every user who existed before this file gets
-- the defaults, and why no row is backfilled.
--
-- The API validates both values (the zone against its tz database); this CHECK is the second
-- fence, for a row written by anything else: `time_zone` is a JSON string of 1 to 64 characters
-- and `week_start` one of the three words. It names its two keys and leaves every other key
-- alone. No row can break it (no row of these keys exists before this file).
--
-- Rollback: api/db/migrations/down/0012_down.sql (the constraint only; the values stay).
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0012_user_calendar.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

-- drop first, so the file can be run again outside the runner (as 0010 does)
ALTER TABLE yawmi.user_settings DROP CONSTRAINT IF EXISTS user_settings_calendar_check;
ALTER TABLE yawmi.user_settings
ADD CONSTRAINT user_settings_calendar_check CHECK (
  (
    key <> 'time_zone'
    OR (jsonb_typeof(value) = 'string' AND char_length(value #>> '{}') BETWEEN 1 AND 64)
  )
  AND (key <> 'week_start' OR value IN ('"sat"'::jsonb, '"sun"'::jsonb, '"mon"'::jsonb))
);

COMMENT ON CONSTRAINT user_settings_calendar_check ON yawmi.user_settings IS
'المنطقة الزمنية وبداية الأسبوع: نص IANA حتى 64 محرفاً، وأحد sat وsun وmon';

COMMIT;
