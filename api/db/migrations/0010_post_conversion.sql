-- 0010_post_conversion.sql: after `yawmi-admin convert-mirror`, nothing of the Notion mirror stays.
--
-- W3. The owner's mirrored goals are ordinary local data now (custom G- outcomes, local cards),
-- so this file takes away what only the mirror needed:
--
--   * every grant on schemas raqib and yawmi_ro, from yawmi_api, yawmi_user and yawmi_owner;
--   * the role yawmi_owner (the owner is served through yawmi_user like everyone else);
--     yawmi_api reached yawmi_user only through yawmi_owner, so it is made a direct member
--     first (SET only, no inheritance), or every request of every user would fail;
--   * the tables goal_edits (the overlay over the mirror, written to Notion) and owner_claims
--     (the claim of the owner row, gone since W2): nothing reads or writes them;
--   * the O1..O12 outcome pattern: habits.outcome and outcomes.code accept `G-<8 hex>` only.
--
-- It refuses to run (and changes nothing) while an outcome still has a mirror code, or while the
-- mirror holds goals and the conversion marker (`mirror_converted_at`, written by convert-mirror)
-- is missing: run `yawmi-admin convert-mirror --user <owner>` first. Order of a deployment:
-- 0001 to 0009, seed or sync the mirror, convert-mirror, then this file.
--
-- Rollback: api/db/migrations/down/0010_down.sql (structure, grants and role only; the rows of
-- the two dropped tables are gone for good).
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0010_post_conversion.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF
    EXISTS (SELECT 1 FROM yawmi.outcomes WHERE code !~ '^G-[0-9a-f]{8}$')
    OR EXISTS (SELECT 1 FROM yawmi.habits WHERE outcome IS NOT NULL AND outcome !~ '^G-[0-9a-f]{8}$')
  THEN
    RAISE EXCEPTION '0010: an outcome still has a mirror code: run yawmi-admin convert-mirror first';
  END IF;
  IF
    to_regclass('raqib.goals') IS NOT NULL
    AND EXISTS (SELECT 1 FROM raqib.goals)
    AND NOT EXISTS (SELECT 1 FROM yawmi.user_settings WHERE key = 'mirror_converted_at')
  THEN
    RAISE EXCEPTION '0010: the mirror was not converted: run yawmi-admin convert-mirror first';
  END IF;
END
$$;

-- yawmi_api reaches the tenant role directly: SET (to switch), no INHERIT (no privilege of its
-- own). Run through EXECUTE only because the SQL linter does not parse the Postgres 16 options.
DO $$
BEGIN
  EXECUTE 'GRANT yawmi_user TO yawmi_api WITH INHERIT FALSE, SET TRUE';
END
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA raqib, yawmi_ro, yawmi FROM yawmi_owner;
    REVOKE ALL ON SCHEMA raqib, yawmi_ro, yawmi FROM yawmi_owner;
    REVOKE yawmi_user FROM yawmi_owner;
    REVOKE yawmi_owner FROM yawmi_api;
    BEGIN
      DROP ROLE yawmi_owner;
    EXCEPTION WHEN dependent_objects_still_exist THEN
      -- a role is cluster-wide: another database of this server may still grant it something.
      -- Here it holds nothing and nobody can switch to it; drop it once those are migrated too.
      RAISE WARNING '0010: yawmi_owner still has privileges in another database: not dropped';
    END;
  END IF;
END
$$;

-- Whatever a loader gave back since 0006.
REVOKE ALL ON ALL TABLES IN SCHEMA raqib, yawmi_ro FROM yawmi_api, yawmi_user;
REVOKE ALL ON SCHEMA raqib, yawmi_ro FROM yawmi_api, yawmi_user;

DROP TABLE yawmi.goal_edits;
DROP TABLE yawmi.owner_claims;

ALTER TABLE yawmi.habits DROP CONSTRAINT habits_outcome_check;
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_outcome_check
CHECK (outcome ~ '^G-[0-9a-f]{8}$');
ALTER TABLE yawmi.outcomes DROP CONSTRAINT outcomes_code_chk;
ALTER TABLE yawmi.outcomes ADD CONSTRAINT outcomes_code_chk
CHECK (code ~ '^G-[0-9a-f]{8}$');

COMMIT;
