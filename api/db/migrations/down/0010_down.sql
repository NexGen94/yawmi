-- 0010_down.sql: undo 0010_post_conversion.sql (rollback only; the runner never applies it).
--
-- Run as the database admin. It gives back the role yawmi_owner with the grants 0005 gave it
-- (yawmi_user's, and the reads of the mirror that 0006 left it), the membership that lets
-- yawmi_api switch to it, the two tables as 0005 left them (empty: their rows are gone), and the
-- wider outcome pattern. The direct yawmi_api membership of yawmi_user 0010 added is removed
-- again (before 0010 it reached the tenant role through yawmi_owner). The mirror grants of
-- yawmi_api and yawmi_user, taken by 0006, stay taken.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner') THEN
    CREATE ROLE yawmi_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

GRANT yawmi_user TO yawmi_owner;
GRANT USAGE ON SCHEMA raqib TO yawmi_owner;
GRANT SELECT ON
raqib.notion_milestones,
raqib.goals,
raqib.cycles,
raqib.kpis,
raqib.v_journal_daily
TO yawmi_owner;
GRANT SELECT (
  page_id, title, status, outcome_codes, notion_edited_at, first_seen_at, synced_at
) ON raqib.notion_cards TO yawmi_owner;
GRANT SELECT (
  id, kpi_code, reading_date, value, source, created_at
) ON raqib.kpi_readings TO yawmi_owner;
GRANT USAGE ON SCHEMA yawmi_ro TO yawmi_owner;
GRANT SELECT ON yawmi_ro.notion_card_fields TO yawmi_owner;

DO $$
BEGIN
  EXECUTE 'GRANT yawmi_owner TO yawmi_api WITH INHERIT FALSE, SET TRUE';
  EXECUTE 'REVOKE yawmi_user FROM yawmi_api';
END
$$;

CREATE TABLE yawmi.owner_claims (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES yawmi.users (id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
GRANT SELECT, INSERT, UPDATE ON yawmi.owner_claims TO yawmi_api;

CREATE TABLE yawmi.goal_edits (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  id uuid NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('milestone', 'card')),
  page_id text NOT NULL,
  field text NOT NULL,
  old_value jsonb,
  new_value jsonb NOT NULL,
  note text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
  CHECK (
    status IN ('pending', 'applied', 'failed', 'superseded', 'conflict', 'cancelled')
  ),
  device_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  error text,
  PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX goal_edits_one_pending_idx ON yawmi.goal_edits (user_id, page_id, field)
WHERE status = 'pending';
ALTER TABLE yawmi.goal_edits ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON yawmi.goal_edits FOR ALL TO public
USING (user_id = yawmi.tenant_id()) WITH CHECK (user_id = yawmi.tenant_id());
GRANT SELECT, INSERT, UPDATE ON yawmi.goal_edits TO yawmi_user;

ALTER TABLE yawmi.habits DROP CONSTRAINT habits_outcome_check;
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_outcome_check
CHECK (outcome ~ '^(O([1-9]|1[0-2])|G-[0-9a-f]{8})$');
ALTER TABLE yawmi.outcomes DROP CONSTRAINT outcomes_code_chk;
ALTER TABLE yawmi.outcomes ADD CONSTRAINT outcomes_code_chk
CHECK (code ~ '^(O([1-9]|1[0-2])|G-[0-9a-f]{8})$');

DELETE FROM yawmi.schema_migrations
WHERE filename = '0010_post_conversion.sql';

COMMIT;
