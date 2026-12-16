-- 0026_refresh_prev_hash.sql: yawmi.devices keeps the refresh hash its last rotation replaced.
--
-- C-27 fix (isolation review of PR 158). Reuse detection revoked a device whenever any wrong
-- refresh token arrived for it past the 60 s grace, because no previous hash was stored: a device
-- id (the access token's `sub`, the first part of the `yawmi_rt` cookie) and random text logged
-- that person out and dropped their push subscriptions, with no auth on POST /v1/auth/refresh.
-- With this column the store revokes only when the presented hash is exactly the one the last
-- rotation replaced (api/yawmi/auth/pg_store.py, `_REVOKE_REUSED`); any other wrong token is a
-- plain 401 that changes nothing. A rotation writes the old hash here; a revocation clears it.
--
-- Nullable, no default: an existing device has no previous hash until its next rotation, and a
-- metadata-only ADD COLUMN rewrites no row. `yawmi_api` holds SELECT, INSERT and UPDATE on the
-- whole table (0005) and so on this column; the tenant roles may update `revoked_at` only, as
-- before. No new grant is needed. Not exported (export.py lists a device's name, kind and dates).
--
-- Order: apply this file BEFORE the API image that reads the column (0.4.2): that image fails
-- every refresh on a database without it. The image before it never names the column and runs
-- unchanged with it. Safe to run twice.
--
-- Rollback: stop the 0.4.2 image (or deploy the one before it) first, then
-- api/db/migrations/down/0026_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0026_refresh_prev_hash.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE yawmi.devices ADD COLUMN IF NOT EXISTS prev_refresh_hash text;

COMMENT ON COLUMN yawmi.devices.prev_refresh_hash IS
'بصمة رمز التجديد الذي استبدله آخر تدوير، لكشف إعادة استعماله؛ تُمحى عند الإبطال';

COMMIT;
