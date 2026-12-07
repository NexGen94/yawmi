-- 0015_account_deletion.sql: a user can delete their own account, data included (W15, S1).
--
-- Stores and the two public rules this serves: the app lets a person delete the account from
-- inside it (Apple and Google require it). What the file adds:
--
--   * `users.status` accepts `deleting`: the tombstone. It is set, and committed, before any data
--     is touched; the row keeps its `auth_sub` (so a sign-in with the same Supabase identity can
--     never create a fresh account while the deletion is unfinished) and loses its email. The
--     column `deletion_requested_at` says since when.
--   * `yawmi.delete_my_account()`, SECURITY DEFINER, owned by the new role `yawmi_account_delete`
--     (NOLOGIN NOSUPERUSER NOBYPASSRLS, owns no table). It takes no argument: it acts on
--     `yawmi.tenant_id()` only, and does nothing without a tenant, for an account that is not a
--     tombstone, or for the owner's row (a database-level owner guard).
--   * `yawmi.account_data_tables()`: the owned tables, found in the catalog at run time (the tables
--     that carry the `tenant_rows` policy and a `user_id` column; `sync_cursor` shares the policy
--     name and has no `user_id`). The function iterates exactly that set, and a test pins it to
--     `OWNED_TABLES`.
--
-- Who deletes what, in order, and why each grant exists (one transaction, the tenant bound, every
-- foreign key ON; no `session_replication_role`, no trigger switched off, no cascade added):
--
--   1. Every owned table except `push_subscriptions`, children before parents. The order is read
--      from `pg_constraint` on each run (a table is deleted once no table still to delete points
--      at it; a self-reference is ignored; a real cycle raises). Grants: DELETE on the table, and
--      SELECT (user_id) because its WHERE reads that column. The policy `tenant_rows` (to public,
--      `user_id = yawmi.tenant_id()`) is what binds this role on those tables.
--   2. `push_subscriptions`, then `sync_cursor`, `devices` and `pairing_codes` of that user, each
--      with an explicit `user_id = yawmi.tenant_id()` predicate (for `sync_cursor`, through the
--      user's own devices). The definer role does these, so `yawmi_api` gains no standing DELETE
--      on `devices`, `sync_cursor` or the owned tables. Grants: DELETE and SELECT (user_id) on
--      `pairing_codes`; DELETE and SELECT (id, user_id) on `devices`; DELETE and SELECT (device_id)
--      on `sync_cursor` (its policy reads it). `devices` has row-level security with policies for
--      `yawmi_api` and `yawmi_user` only, so this role gets its own two, scoped to the tenant:
--      `USING (user_id = yawmi.tenant_id())`, never `USING (TRUE)` as `push_release` has. The
--      `sync_cursor` policy (`device_id IN (SELECT id FROM devices)`) then sees the same devices.
--   3. (the Supabase identity: the API, outside the database, after step 2)
--   4. The `users` row: plain `yawmi_api` deletes it (`WHERE id = $1 AND status = 'deleting' AND
--      NOT is_owner`) after the identity step has succeeded. `yawmi_api` already holds DELETE on
--      `users`, and UPDATE (the tombstone is an UPDATE).
--
-- Grants on `users`: SELECT (id, is_owner, status), for the guard above and nothing else.
--
-- THE INVARIANT THIS BREAKS ON PURPOSE: until now "a device row is never deleted" (see
-- `yawmi.auth.users`, and the hand-over of devices in `link_user`: `sync_cursor` and the
-- composite keys point at a device). Account deletion deletes the devices of the deleted user,
-- and only through this function, with the rows that point at them already gone.
--
-- EXECUTE is revoked from public and granted to `yawmi_user` (the tenant role the routes use)
-- and to no one else; `yawmi_api` holds the tenant role without inheritance, so it cannot call it
-- unless a transaction has switched to that role (`bind_tenant`). A later owned table needs its
-- own grant here: the grants test and the catalog test fail when one is missing.
--
-- Deleted data survives in backups (see deploy/RUNBOOK.md).
--
-- Requires: 0001 to 0013. Rollback: api/db/migrations/down/0015_down.sql (refuses while a
-- tombstone exists).
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0015_account_deletion.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. The tombstone
-- ---------------------------------------------------------------------------

ALTER TABLE yawmi.users ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz;

ALTER TABLE yawmi.users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE yawmi.users
ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'disabled', 'deleting'));

COMMENT ON COLUMN yawmi.users.deletion_requested_at IS
'متى طُلب حذف الحساب؛ يوجد مع الحالة deleting';

-- ---------------------------------------------------------------------------
-- 2. The role (cluster-wide: created only when absent, attributes enforced again)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_account_delete') THEN
    CREATE ROLE yawmi_account_delete NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
      NOBYPASSRLS;
  END IF;
END
$$;

ALTER ROLE yawmi_account_delete NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
NOBYPASSRLS;

-- ---------------------------------------------------------------------------
-- 3. The tables the deletion empties, found in the catalog
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION yawmi.account_data_tables() RETURNS text[]
LANGUAGE sql STABLE
SET search_path = yawmi, pg_temp
AS $$
  SELECT coalesce(array_agg(DISTINCT c.relname::text ORDER BY c.relname::text), ARRAY[]::text[])
  FROM pg_policy AS p
  INNER JOIN pg_class AS c ON c.oid = p.polrelid
  WHERE
    c.relnamespace = 'yawmi'::regnamespace
    AND c.relkind IN ('r', 'p')
    AND p.polname = 'tenant_rows'
    AND EXISTS (
      SELECT 1 FROM pg_attribute AS a
      WHERE a.attrelid = c.oid AND a.attname = 'user_id' AND a.attnum > 0 AND NOT a.attisdropped
    )
$$;

-- ---------------------------------------------------------------------------
-- 4. The function
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION yawmi.delete_my_account() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = yawmi, pg_temp
AS $$
DECLARE
  me uuid := yawmi.tenant_id();
  pending text[];
  pick text;
  total bigint := 0;
  n bigint;
BEGIN
  IF me IS NULL THEN
    RETURN 0;
  END IF;
  -- only the tombstone of an ordinary account: never an active one, never the owner's row
  IF NOT EXISTS (
    SELECT 1 FROM yawmi.users AS u WHERE u.id = me AND u.status = 'deleting' AND NOT u.is_owner
  ) THEN
    RETURN 0;
  END IF;

  -- 1. every owned table but push_subscriptions, children before parents
  pending := array_remove(yawmi.account_data_tables(), 'push_subscriptions');
  WHILE cardinality(pending) > 0 LOOP
    pick := NULL;
    SELECT t.name INTO pick
    FROM unnest(pending) AS t (name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_constraint AS k
      INNER JOIN pg_class AS child ON child.oid = k.conrelid
      WHERE
        k.contype = 'f'
        AND k.confrelid = to_regclass(format('yawmi.%I', t.name))
        AND k.conrelid <> k.confrelid
        AND child.relnamespace = 'yawmi'::regnamespace
        AND child.relname = ANY (pending)
    )
    ORDER BY t.name
    LIMIT 1;
    IF pick IS NULL THEN
      RAISE EXCEPTION 'account deletion: the foreign keys of the owned tables form a cycle';
    END IF;
    EXECUTE format('DELETE FROM yawmi.%I WHERE user_id = yawmi.tenant_id()', pick);
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
    pending := array_remove(pending, pick);
  END LOOP;

  -- 2. push endpoints, sync cursors, devices, pairing codes of this user
  DELETE FROM yawmi.push_subscriptions WHERE user_id = yawmi.tenant_id();
  GET DIAGNOSTICS n = ROW_COUNT;
  total := total + n;
  DELETE FROM yawmi.sync_cursor
  WHERE device_id IN (SELECT d.id FROM yawmi.devices AS d WHERE d.user_id = yawmi.tenant_id());
  GET DIAGNOSTICS n = ROW_COUNT;
  total := total + n;
  DELETE FROM yawmi.devices WHERE user_id = yawmi.tenant_id();
  GET DIAGNOSTICS n = ROW_COUNT;
  total := total + n;
  DELETE FROM yawmi.pairing_codes WHERE user_id = yawmi.tenant_id();
  GET DIAGNOSTICS n = ROW_COUNT;
  total := total + n;
  RETURN total;
END
$$;

ALTER FUNCTION yawmi.account_data_tables() OWNER TO yawmi_account_delete;
ALTER FUNCTION yawmi.delete_my_account() OWNER TO yawmi_account_delete;

COMMENT ON FUNCTION yawmi.delete_my_account() IS
'يحذف بيانات المستأجر الحالي كلها (حساب في حالة deleting فقط، وليس المالك)؛ بلا معامل';

-- ---------------------------------------------------------------------------
-- 5. Policies on devices (tenant-scoped, for this role only) and grants
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS devices_account_select ON yawmi.devices;
DROP POLICY IF EXISTS devices_account_delete ON yawmi.devices;
CREATE POLICY devices_account_select ON yawmi.devices FOR SELECT TO yawmi_account_delete
USING (user_id = yawmi.tenant_id());
CREATE POLICY devices_account_delete ON yawmi.devices FOR DELETE TO yawmi_account_delete
USING (user_id = yawmi.tenant_id());

REVOKE ALL ON FUNCTION yawmi.delete_my_account() FROM public;
REVOKE ALL ON FUNCTION yawmi.account_data_tables() FROM public;
GRANT EXECUTE ON FUNCTION yawmi.delete_my_account() TO yawmi_user;

GRANT USAGE ON SCHEMA yawmi TO yawmi_account_delete;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY yawmi.account_data_tables() LOOP
    EXECUTE format('GRANT DELETE ON yawmi.%I TO yawmi_account_delete', t);
    EXECUTE format('GRANT SELECT (user_id) ON yawmi.%I TO yawmi_account_delete', t);
  END LOOP;
END
$$;

GRANT DELETE ON yawmi.devices, yawmi.pairing_codes, yawmi.sync_cursor TO yawmi_account_delete;
GRANT SELECT (id, user_id) ON yawmi.devices TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.pairing_codes TO yawmi_account_delete;
GRANT SELECT (device_id) ON yawmi.sync_cursor TO yawmi_account_delete;
GRANT SELECT (id, is_owner, status) ON yawmi.users TO yawmi_account_delete;

COMMIT;
