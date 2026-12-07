-- 0020_account_deletion_grants.sql: the account-deletion role learns the owned tables added after
-- 0015 ran, by migrations 0016 to 0019 (W15, S1; found in review round 1).
--
-- Why. 0015 grants `yawmi_account_delete` DELETE and SELECT (user_id) on the owned tables that
-- exist when it runs, in a one-time loop. The runner applies files in filename order, so on a fresh
-- database 0015 runs before 0019 and the loop never sees `ai_usage` (SEC-6). `delete_my_account()`
-- then reads the owned set from the catalog, reaches `ai_usage`, gets "permission denied" and rolls
-- the whole data step back: every deletion would end as `pending_data`, the account locked out by
-- its tombstone and its data still stored. The order of two files must not decide that.
--
-- What. The same loop again, over `yawmi.account_data_tables()` (the catalog set: the tables that
-- carry the `tenant_rows` policy and a `user_id` column). A grant is idempotent, so it changes
-- nothing for a table the role already holds, and it completes the grants of any owned table added
-- since. A later owned table still needs its own grant (a later migration, or this loop run again):
-- `test_delete_function_grants_are_exactly_what_it_empties` and
-- `test_delete_function_catalog_matches_owned_tables` fail when one is missing.
--
-- Requires: 0015 (the role and the function). Rollback: api/db/migrations/down/0020_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0020_account_deletion_grants.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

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

COMMIT;
