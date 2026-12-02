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
--   * the stored column choices of the goals tables (every user): `notion_edited_at` becomes
--     `updated_at` and `pending` is dropped, so a choice made in the mirror era still validates.
--
-- It refuses to run (and changes nothing) while an outcome still has a mirror code, while the
-- mirror holds goals and the conversion marker (`mirror_converted_at`, written by convert-mirror)
-- is missing, or while the mirror holds rows the marker does not know (the marker records the
-- row counts and the newest `synced_at` of the mirror when convert-mirror read it): the Raqib
-- sync writes to the mirror until it is stopped, and a row it wrote after the conversion would be
-- stranded where nobody can read it. Order of a deployment: stop the Raqib sync, 0001 to 0009,
-- convert-mirror, then this file.
--
-- A habit of a user who is not the owner may carry an `O1`..`O12` outcome (before W3 the API took
-- the code from anyone, with no check). It never resolved for that user (the mirror was the
-- owner's), and no tool could convert it, so this file clears it (the habit stays, and the count
-- is reported as a NOTICE) rather than be blocked for ever. The owner's habits are never cleared
-- here: they must be converted, or the file refuses and names the user.
--
-- Rollback: api/db/migrations/down/0010_down.sql (structure, grants and role only; the rows of
-- the two dropped tables, the cleared codes of non-owner habits and the old names of the stored
-- column choices are gone for good).
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0010_post_conversion.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  cleared bigint;
  blocked text;
  marker jsonb;
  seen record;
BEGIN
  UPDATE yawmi.habits AS h
  SET outcome = NULL, updated_at = now()
  WHERE
    h.outcome IS NOT NULL AND h.outcome !~ '^G-[0-9a-f]{8}$'
    AND NOT EXISTS (SELECT 1 FROM yawmi.users AS u WHERE u.id = h.user_id AND u.is_owner);
  GET DIAGNOSTICS cleared = ROW_COUNT;
  IF cleared > 0 THEN
    RAISE NOTICE '0010: cleared the mirror code of % habit(s) of users who are not the owner', cleared;
  END IF;

  SELECT left(string_agg(DISTINCT t.user_id::text, ', '), 200) INTO blocked
  FROM (
    SELECT user_id FROM yawmi.outcomes WHERE code !~ '^G-[0-9a-f]{8}$'
    UNION ALL
    SELECT user_id FROM yawmi.habits WHERE outcome IS NOT NULL AND outcome !~ '^G-[0-9a-f]{8}$'
  ) AS t;
  IF blocked IS NOT NULL THEN
    RAISE EXCEPTION
      '0010: an outcome of user(s) % still has a mirror code: run yawmi-admin convert-mirror first',
      blocked;
  END IF;

  SELECT value INTO marker FROM yawmi.user_settings WHERE key = 'mirror_converted_at' LIMIT 1;
  IF
    to_regclass('raqib.goals') IS NOT NULL
    AND EXISTS (SELECT 1 FROM raqib.goals)
    AND marker IS NULL
  THEN
    RAISE EXCEPTION '0010: the mirror was not converted: run yawmi-admin convert-mirror first';
  END IF;

  IF
    jsonb_typeof(marker) = 'object' AND marker -> 'mirror' IS NOT NULL
    AND to_regclass('raqib.goals') IS NOT NULL
    AND to_regclass('raqib.notion_cards') IS NOT NULL
    AND to_regclass('raqib.notion_milestones') IS NOT NULL
  THEN
    SELECT
      (SELECT count(*) FROM raqib.goals) AS goals,
      (SELECT count(*) FROM raqib.notion_cards) AS cards,
      (SELECT count(*) FROM raqib.notion_milestones) AS milestones,
      greatest(
        (SELECT max(synced_at) FROM raqib.notion_cards),
        (SELECT max(synced_at) FROM raqib.notion_milestones)
      ) AS newest
    INTO seen;
    IF
      seen.goals > (marker #>> '{mirror,goals}')::bigint
      OR seen.cards > (marker #>> '{mirror,cards}')::bigint
      OR seen.milestones > (marker #>> '{mirror,milestones}')::bigint
      OR (
        seen.newest IS NOT NULL
        AND (
          marker #>> '{mirror,max_synced_at}' IS NULL
          OR seen.newest > (marker #>> '{mirror,max_synced_at}')::timestamptz
        )
      )
    THEN
      RAISE EXCEPTION
        '0010: the mirror holds rows synced after convert-mirror ran (goals %, cards %, milestones %, newest sync %): stop the Raqib sync, restore the backup taken before convert-mirror and convert again; the rows written since are in no local table',
        seen.goals, seen.cards, seen.milestones, seen.newest;
    END IF;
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
      -- Only that is tolerated. An object it owns, or a privilege it holds, in THIS database (or
      -- a shared object) means the role stays here too: the migration stops instead of
      -- reporting success with the role kept.
      IF EXISTS (
        SELECT 1 FROM pg_shdepend AS d
        WHERE
          d.refclassid = 'pg_authid'::regclass
          AND d.refobjid = (SELECT oid FROM pg_roles WHERE rolname = 'yawmi_owner')
          AND d.dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
      ) THEN
        RAISE;
      END IF;
      -- Here it holds nothing and nobody can switch to it; drop it once those are migrated too.
      RAISE WARNING '0010: yawmi_owner still has privileges in another database: not dropped';
    END;
  END IF;
END
$$;

-- Whatever a loader gave back since 0006.
REVOKE ALL ON ALL TABLES IN SCHEMA raqib, yawmi_ro FROM yawmi_api, yawmi_user;
REVOKE ALL ON SCHEMA raqib, yawmi_ro FROM yawmi_api, yawmi_user;

-- From here on every statement may run twice: a loader that commits the file and fails before it
-- writes its ledger line retries the whole file.
DROP TABLE IF EXISTS yawmi.goal_edits;
DROP TABLE IF EXISTS yawmi.owner_claims;

ALTER TABLE yawmi.habits DROP CONSTRAINT IF EXISTS habits_outcome_check;
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_outcome_check
CHECK (outcome ~ '^G-[0-9a-f]{8}$');
ALTER TABLE yawmi.outcomes DROP CONSTRAINT IF EXISTS outcomes_code_chk;
ALTER TABLE yawmi.outcomes ADD CONSTRAINT outcomes_code_chk
CHECK (code ~ '^G-[0-9a-f]{8}$');

-- A stored column choice of the goals tables (user_settings.goal_columns) from the mirror era:
-- the column `notion_edited_at` is `updated_at` now and `pending` is gone. Left as it is, the
-- stored value would no longer validate and the person's whole choice would fall back to the
-- default. Every list keeps its other columns and its order.
UPDATE yawmi.user_settings AS s
SET
  value = (
    SELECT
      jsonb_object_agg(
        t.key,
        CASE
          WHEN jsonb_typeof(t.value) = 'array'
            THEN (
              SELECT
                coalesce(
                  jsonb_agg(
                    CASE
                      WHEN a.col = '"notion_edited_at"'::jsonb THEN '"updated_at"'::jsonb ELSE a.col
                    END
                    ORDER BY a.pos
                  ),
                  '[]'::jsonb
                )
              FROM jsonb_array_elements(t.value) WITH ORDINALITY AS a (col, pos)
              WHERE a.col <> '"pending"'::jsonb
            )
          ELSE t.value
        END
      )
    FROM jsonb_each(s.value) AS t
  ),
  updated_at = now()
WHERE
  s.key = 'goal_columns'
  AND jsonb_typeof(s.value) = 'object'
  AND s.value <> '{}'::jsonb
  AND (s.value::text LIKE '%"notion_edited_at"%' OR s.value::text LIKE '%"pending"%');

COMMIT;
