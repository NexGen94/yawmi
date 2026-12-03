-- 0019_ai_usage.sql: the per-user meter of AI provider calls (SEC-6, F5; D-118 amendment 2).
--
-- One row counts what a user may still ask of the provider: bucket 'user' is the daily quota,
-- keyed by the user's local date of the window and carrying the instant the window ends
-- (window_end); buckets 'closure' and 'insight' are the free first closing summary and the free
-- first morning insight of a target day (window_end is NULL). `used` is reserved by one
-- conditional UPDATE before the provider is called, so concurrent requests cannot pass the cap;
-- `refunded` counts billed failures given back to a 'user' row (a cap, so a crafted question that
-- provokes failures cannot reopen F5).
--
-- Why a new table. `user_settings` is a key/value store of preferences the user edits through
-- PATCH /v1/settings: an enforcement counter must not sit in a store the user writes.
--
-- Grants. SELECT, INSERT and UPDATE for yawmi_user, nothing for yawmi_api, and NO DELETE, for
-- three reasons. A refund is an UPDATE. A user must not be able to reset the quota by deleting
-- their own rows. And W15's account deletion will need a SECURITY DEFINER path for this table, as
-- for the other owned tables without DELETE. (yawmi_owner is not named: 0010 dropped that role.)
--
-- Rollback: api/db/migrations/down/0019_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0019_ai_usage.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS yawmi.ai_usage (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  bucket text NOT NULL CHECK (bucket IN ('user', 'closure', 'insight')),
  -- 'user': the user's local date of the window; else the target day
  day date NOT NULL,
  used smallint NOT NULL DEFAULT 0 CHECK (used >= 0),
  -- billed failures given back to this row
  refunded smallint NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  -- 'user' only: the instant this window ends
  window_end timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, bucket, day),
  CHECK ((bucket = 'user') = (window_end IS NOT NULL))
);

ALTER TABLE yawmi.ai_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_rows ON yawmi.ai_usage;
CREATE POLICY tenant_rows ON yawmi.ai_usage FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

REVOKE ALL ON yawmi.ai_usage FROM yawmi_api, yawmi_user;
GRANT SELECT, INSERT, UPDATE ON yawmi.ai_usage TO yawmi_user;

COMMENT ON TABLE yawmi.ai_usage IS
'عدّاد طلبات الذكاء لكل مستخدم: الرصيد اليومي والإغلاق المجاني والرؤية الصباحية المجانية (SEC-6)';

COMMIT;
