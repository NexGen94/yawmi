-- 0016_push_release_own_only.sql: yawmi.release_push_endpoint frees only the caller's own row.
--
-- SEC-4, finding F36. Since 0005 the function (SECURITY DEFINER, owned by the narrow role
-- yawmi_push_release, whose policy push_release was USING (TRUE)) deleted the push subscription
-- of whoever held an endpoint, given only the endpoint string, so any signed-in user could evict
-- another user's browser and take its endpoint. The API no longer calls it: POST /v1/push/subscribe
-- answers 409 endpoint_taken for an endpoint another user holds, and the browser rotates its
-- subscription (api/yawmi/push/store.py, web/src/push/subscribe.ts).
--
-- This file narrows what is left in the database, as defence in depth and for loader
-- compatibility (the loaders of 0005 name the function, the policy and the role):
--
--   * the function keeps its name, signature, return type, owner (yawmi_push_release), ACL and
--     search_path; CREATE OR REPLACE keeps owner and ACL. Its body now deletes the caller's own
--     row only (user_id = yawmi.tenant_id()) instead of every other user's;
--   * the policy push_release becomes USING (user_id = yawmi.tenant_id()): even the definer
--     role no longer sees another tenant's rows;
--   * the function gets a comment saying so.
--
-- Apply it only after the new API image is deployed, and it is safe to run twice. The new image
-- works with or without this file. The old store calls the function and then an ON CONFLICT DO
-- UPDATE, which fails on another user's row once the function frees only the caller's own.
--
-- Rollback: api/db/migrations/down/0016_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0016_push_release_own_only.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION yawmi.release_push_endpoint(p_endpoint text) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = yawmi, pg_temp
AS $$
  DELETE FROM yawmi.push_subscriptions
  WHERE endpoint = p_endpoint
    AND yawmi.tenant_id() IS NOT NULL
    AND user_id = yawmi.tenant_id()
$$;

ALTER POLICY push_release ON yawmi.push_subscriptions
USING (user_id = yawmi.tenant_id());

COMMENT ON FUNCTION yawmi.release_push_endpoint(text) IS
'Releases the calling tenant''s own push subscription for an endpoint, never another user''s;
kept for loader compatibility (SEC-4, F36), no longer called by the API.';

COMMIT;
