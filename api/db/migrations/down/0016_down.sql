-- Rollback for 0016_push_release_own_only.sql: the 0005 release function and policy again.
--
-- Restores the 0005 body word for word (it frees an endpoint held by anyone but the calling
-- tenant), the policy push_release as USING (TRUE), and no comment on the function (no earlier
-- migration comments it). Apply this before rolling the API image back to one that calls the
-- function. Idempotent.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION yawmi.release_push_endpoint(p_endpoint text) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = yawmi, pg_temp
AS $$
  DELETE FROM yawmi.push_subscriptions
  WHERE endpoint = p_endpoint
    AND yawmi.tenant_id() IS NOT NULL
    AND user_id <> yawmi.tenant_id()
$$;

ALTER POLICY push_release ON yawmi.push_subscriptions
USING (TRUE);

COMMENT ON FUNCTION yawmi.release_push_endpoint(text) IS NULL;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0016_push_release_own_only.sql';

COMMIT;
