-- 0005_accounts_tenancy.sql: accounts and per-user tenancy with row-level security.
--
-- Every data table of schema yawmi (32 tables, the "owned" set) gains user_id, its keys start
-- with it, and a row is visible only when user_id = yawmi.tenant_id(), the transaction-local
-- setting yawmi.user_id that the API sets in every transaction (TenantPool, SET LOCAL) together
-- with SET ROLE yawmi_owner or yawmi_user. A missing tenant fails closed: reads return nothing,
-- an insert violates NOT NULL. Every existing row, device and pairing code becomes the owner's
-- (the reserved users row 00000000-0000-7000-8000-000000000001, the OWNER_ID of
-- api/yawmi/db/tenant.py). Design: .superpowers/team/specs/T3-tenancy-0005.md sections 2, 3, 6.
--
-- Requires: 0001 to 0004. Runs on the populated database in one transaction, with the API
-- stopped (the old image cannot run on the new keys): ALTER and UPDATE on live data, with
-- lock_timeout bounding every lock wait. Rollback: api/db/migrations/down/0005_down.sql.
--
-- System tables (no row-level filter of their own beyond what is said here): schema_migrations,
-- users, owner_claims, pairing_codes (gains user_id), devices (gains user_id, filtered for the
-- tenant roles only) and sync_cursor (filtered through its device).
-- push_subscriptions keeps the global key endpoint (a browser has one endpoint); its stealing
-- from another user goes through yawmi.release_push_endpoint (SECURITY DEFINER).
--
-- No FORCE ROW LEVEL SECURITY: the API never connects as the table owner, and its roles
-- (yawmi_api, yawmi_user, yawmi_owner) are NOBYPASSRLS non-owners, which the policies bind.
-- The loaders run as the owner and see every row, as their verification needs.
--
-- Grants: the section from its first line REVOKE ALL ON to the end is idempotent and must be
-- re-run after any re-application of 0002 and after any run of loader 3 or 4 (their grant
-- sections give yawmi_api the owned tables again, which this section takes back).
--
-- Same recording rule as 0001: a psql loader records the file itself:
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0005_accounts_tenancy.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Roles and the tenant function
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_user') THEN
    CREATE ROLE yawmi_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner') THEN
    CREATE ROLE yawmi_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

-- Enforced again so a role that pre-existed cannot keep wider attributes.
ALTER ROLE yawmi_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE yawmi_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- nullif: once set in a session, the setting reads '' (not NULL) after its transaction ends.
CREATE FUNCTION yawmi.tenant_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('yawmi.user_id', true), '')::uuid $$;

-- ---------------------------------------------------------------------------
-- 2. Users, owner claims, and the reserved owner row
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.users (
  id uuid PRIMARY KEY,
  auth_sub uuid UNIQUE,
  email text,
  is_owner boolean NOT NULL DEFAULT FALSE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);

CREATE UNIQUE INDEX users_one_owner_uidx ON yawmi.users ((TRUE)) WHERE is_owner;

CREATE TABLE yawmi.owner_claims (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES yawmi.users (id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

INSERT INTO yawmi.users (id, is_owner) VALUES ('00000000-0000-7000-8000-000000000001', TRUE);

-- ---------------------------------------------------------------------------
-- 3. Devices and pairing codes belong to a user
-- ---------------------------------------------------------------------------
-- No default names a user: the auth path (pairing, service tokens) runs without a tenant and
-- passes user_id explicitly, so a path that forgets it fails NOT NULL instead of handing a new
-- device to the owner. The default is the tenant, as on the owned tables (fixtures, the admin).

ALTER TABLE yawmi.devices ADD COLUMN user_id uuid;
UPDATE yawmi.devices SET user_id = '00000000-0000-7000-8000-000000000001'
WHERE user_id IS NULL;
ALTER TABLE yawmi.devices
ALTER COLUMN user_id SET NOT NULL,
ALTER COLUMN user_id SET DEFAULT yawmi.tenant_id(),
ADD CONSTRAINT devices_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users (id),
ADD CONSTRAINT devices_user_id_id_key UNIQUE (user_id, id);

ALTER TABLE yawmi.pairing_codes ADD COLUMN user_id uuid;
UPDATE yawmi.pairing_codes SET user_id = '00000000-0000-7000-8000-000000000001'
WHERE user_id IS NULL;
ALTER TABLE yawmi.pairing_codes
ALTER COLUMN user_id SET NOT NULL,
ALTER COLUMN user_id SET DEFAULT yawmi.tenant_id(),
ADD CONSTRAINT pairing_codes_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users (id);

-- ---------------------------------------------------------------------------
-- 4. user_id on the 32 owned tables (no default while backfilling: no table rewrite)
-- 5. Drop every foreign key of an owned table that points at an owned table or at devices
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  owned text[] := ARRAY[
    'events', 'habits', 'habit_reminders', 'habit_logs', 'push_subscriptions', 'reminder_sends',
    'daily_metrics', 'focus_sessions', 'breath_sessions', 'ai_insights', 'user_settings',
    'ai_consents', 'ai_memory', 'journal_entries', 'mood_logs', 'goal_tasks', 'goal_edits',
    'indicators', 'focus_plans', 'notice_sends', 'outcomes', 'cycles', 'cards', 'card_outcomes',
    'milestones', 'milestone_cards', 'kpis', 'kpi_readings', 'goal_changes', 'import_runs',
    'import_items', 'goal_ref_map'
  ];
  t text;
  fk record;
BEGIN
  FOREACH t IN ARRAY owned LOOP
    EXECUTE format('ALTER TABLE yawmi.%I ADD COLUMN user_id uuid', t);
    EXECUTE format(
      'UPDATE yawmi.%I SET user_id = %L WHERE user_id IS NULL',
      t, '00000000-0000-7000-8000-000000000001'
    );
    EXECUTE format(
      'ALTER TABLE yawmi.%I ALTER COLUMN user_id SET NOT NULL, '
      'ALTER COLUMN user_id SET DEFAULT yawmi.tenant_id(), '
      'ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES yawmi.users (id)',
      t, t || '_user_id_fk'
    );
  END LOOP;
  FOR fk IN
    SELECT c.conname, r.relname
    FROM pg_constraint AS c
    INNER JOIN pg_class AS r ON c.conrelid = r.oid
    INNER JOIN pg_class AS p ON c.confrelid = p.oid
    WHERE
      c.contype = 'f'
      AND r.relnamespace = 'yawmi'::regnamespace
      AND r.relname = ANY(owned)
      AND (p.relname = ANY(owned) OR p.relname = 'devices')
  LOOP
    EXECUTE format('ALTER TABLE yawmi.%I DROP CONSTRAINT %I', fk.relname, fk.conname);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Drop the old keys and indexes
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  -- every owned table but push_subscriptions, whose key (endpoint) stays global
  FOREACH t IN ARRAY ARRAY[
    'events', 'habits', 'habit_reminders', 'habit_logs', 'reminder_sends', 'daily_metrics',
    'focus_sessions', 'breath_sessions', 'ai_insights', 'user_settings', 'ai_consents',
    'ai_memory', 'journal_entries', 'mood_logs', 'goal_tasks', 'goal_edits', 'indicators',
    'focus_plans', 'notice_sends', 'outcomes', 'cycles', 'cards', 'card_outcomes', 'milestones',
    'milestone_cards', 'kpis', 'kpi_readings', 'goal_changes', 'import_runs', 'import_items',
    'goal_ref_map'
  ] LOOP
    EXECUTE format('ALTER TABLE yawmi.%I DROP CONSTRAINT %I', t, t || '_pkey');
  END LOOP;
END
$$;

ALTER TABLE yawmi.habit_logs DROP CONSTRAINT habit_logs_habit_code_day_key;
ALTER TABLE yawmi.indicators DROP CONSTRAINT indicators_subject_kind_subject_ref_key;
ALTER TABLE yawmi.kpi_readings DROP CONSTRAINT kpi_readings_kpi_code_reading_date_source_key;

DROP INDEX yawmi.outcomes_external_id_uidx;
DROP INDEX yawmi.cards_external_id_uidx;
DROP INDEX yawmi.milestones_external_id_uidx;
DROP INDEX yawmi.goal_edits_one_pending_idx;
DROP INDEX yawmi.events_occurred_at_idx;
DROP INDEX yawmi.events_type_occurred_at_idx;
DROP INDEX yawmi.events_received_at_idx;
DROP INDEX yawmi.habit_reminders_habit_code_idx;
DROP INDEX yawmi.habit_logs_day_idx;
DROP INDEX yawmi.push_subscriptions_device_id_idx;
DROP INDEX yawmi.focus_sessions_day_idx;
DROP INDEX yawmi.breath_sessions_day_idx;
DROP INDEX yawmi.ai_insights_kind_day_idx;
DROP INDEX yawmi.goal_tasks_goal_ref_idx;
DROP INDEX yawmi.goal_changes_target_at_idx;
DROP INDEX yawmi.goal_changes_at_idx;
DROP INDEX yawmi.import_items_run_id_idx;

-- ---------------------------------------------------------------------------
-- 7. New keys and indexes: user_id leads every one of them
-- ---------------------------------------------------------------------------

ALTER TABLE yawmi.events ADD CONSTRAINT events_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_pkey PRIMARY KEY (user_id, code);
ALTER TABLE yawmi.habit_reminders ADD CONSTRAINT habit_reminders_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.habit_logs
ADD CONSTRAINT habit_logs_pkey PRIMARY KEY (user_id, id),
ADD CONSTRAINT habit_logs_user_id_habit_code_day_key UNIQUE (user_id, habit_code, day);
ALTER TABLE yawmi.reminder_sends
ADD CONSTRAINT reminder_sends_pkey PRIMARY KEY (user_id, reminder_id, day);
ALTER TABLE yawmi.daily_metrics ADD CONSTRAINT daily_metrics_pkey PRIMARY KEY (user_id, day);
ALTER TABLE yawmi.focus_sessions ADD CONSTRAINT focus_sessions_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.breath_sessions ADD CONSTRAINT breath_sessions_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.ai_insights ADD CONSTRAINT ai_insights_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.user_settings ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id, key);
ALTER TABLE yawmi.ai_consents ADD CONSTRAINT ai_consents_pkey PRIMARY KEY (user_id, provider);
ALTER TABLE yawmi.ai_memory ADD CONSTRAINT ai_memory_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.journal_entries
ADD CONSTRAINT journal_entries_pkey PRIMARY KEY (user_id, day, part);
ALTER TABLE yawmi.mood_logs ADD CONSTRAINT mood_logs_pkey PRIMARY KEY (user_id, day);
ALTER TABLE yawmi.goal_tasks ADD CONSTRAINT goal_tasks_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.goal_edits ADD CONSTRAINT goal_edits_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.indicators
ADD CONSTRAINT indicators_pkey PRIMARY KEY (user_id, id),
ADD CONSTRAINT indicators_user_id_subject_kind_subject_ref_key
UNIQUE (user_id, subject_kind, subject_ref);
ALTER TABLE yawmi.focus_plans ADD CONSTRAINT focus_plans_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.notice_sends
ADD CONSTRAINT notice_sends_pkey PRIMARY KEY (user_id, kind, ref, day);
ALTER TABLE yawmi.outcomes ADD CONSTRAINT outcomes_pkey PRIMARY KEY (user_id, code);
ALTER TABLE yawmi.cycles ADD CONSTRAINT cycles_pkey PRIMARY KEY (user_id, cycle_no);
ALTER TABLE yawmi.cards ADD CONSTRAINT cards_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.card_outcomes
ADD CONSTRAINT card_outcomes_pkey PRIMARY KEY (user_id, card_id, outcome);
ALTER TABLE yawmi.milestones ADD CONSTRAINT milestones_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.milestone_cards
ADD CONSTRAINT milestone_cards_pkey PRIMARY KEY (user_id, milestone_id, card_id);
ALTER TABLE yawmi.kpis ADD CONSTRAINT kpis_pkey PRIMARY KEY (user_id, code);
ALTER TABLE yawmi.kpi_readings
ADD CONSTRAINT kpi_readings_pkey PRIMARY KEY (user_id, id),
ADD CONSTRAINT kpi_readings_user_id_kpi_code_reading_date_source_key
UNIQUE (user_id, kpi_code, reading_date, source);
ALTER TABLE yawmi.goal_changes ADD CONSTRAINT goal_changes_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.import_runs ADD CONSTRAINT import_runs_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.import_items ADD CONSTRAINT import_items_pkey PRIMARY KEY (user_id, id);
ALTER TABLE yawmi.goal_ref_map ADD CONSTRAINT goal_ref_map_pkey PRIMARY KEY (user_id, old_ref);

CREATE UNIQUE INDEX outcomes_external_id_uidx ON yawmi.outcomes (user_id, external_id)
WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX cards_external_id_uidx ON yawmi.cards (user_id, external_id)
WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX milestones_external_id_uidx ON yawmi.milestones (user_id, external_id)
WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX goal_edits_one_pending_idx ON yawmi.goal_edits (user_id, page_id, field)
WHERE status = 'pending';
CREATE INDEX events_occurred_at_idx ON yawmi.events (user_id, occurred_at);
CREATE INDEX events_type_occurred_at_idx ON yawmi.events (user_id, type, occurred_at);
CREATE INDEX events_received_at_idx ON yawmi.events (user_id, received_at, id);
CREATE INDEX habit_reminders_habit_code_idx ON yawmi.habit_reminders (user_id, habit_code);
CREATE INDEX habit_logs_day_idx ON yawmi.habit_logs (user_id, day);
CREATE INDEX push_subscriptions_device_id_idx ON yawmi.push_subscriptions (user_id, device_id);
CREATE INDEX focus_sessions_day_idx ON yawmi.focus_sessions (user_id, day);
CREATE INDEX breath_sessions_day_idx ON yawmi.breath_sessions (user_id, day);
CREATE INDEX ai_insights_kind_day_idx ON yawmi.ai_insights (user_id, kind, day);
CREATE INDEX goal_tasks_goal_ref_idx ON yawmi.goal_tasks (user_id, goal_ref);
CREATE INDEX goal_changes_target_at_idx
ON yawmi.goal_changes (user_id, target_kind, target_id, at DESC);
CREATE INDEX goal_changes_at_idx ON yawmi.goal_changes (user_id, at DESC);
CREATE INDEX import_items_run_id_idx ON yawmi.import_items (user_id, run_id);

-- ---------------------------------------------------------------------------
-- 8. Composite foreign keys: a child row can only point at a parent of the same user
-- ---------------------------------------------------------------------------

ALTER TABLE yawmi.events
ADD CONSTRAINT events_device_id_fk FOREIGN KEY (user_id, device_id)
REFERENCES yawmi.devices (user_id, id);
ALTER TABLE yawmi.habit_reminders
ADD CONSTRAINT habit_reminders_habit_code_fk FOREIGN KEY (user_id, habit_code)
REFERENCES yawmi.habits (user_id, code);
ALTER TABLE yawmi.habit_logs
ADD CONSTRAINT habit_logs_habit_code_fk FOREIGN KEY (user_id, habit_code)
REFERENCES yawmi.habits (user_id, code),
ADD CONSTRAINT habit_logs_event_id_fk FOREIGN KEY (user_id, event_id)
REFERENCES yawmi.events (user_id, id);
ALTER TABLE yawmi.push_subscriptions
ADD CONSTRAINT push_subscriptions_device_id_fk FOREIGN KEY (user_id, device_id)
REFERENCES yawmi.devices (user_id, id);
ALTER TABLE yawmi.reminder_sends
ADD CONSTRAINT reminder_sends_reminder_id_fk FOREIGN KEY (user_id, reminder_id)
REFERENCES yawmi.habit_reminders (user_id, id);
ALTER TABLE yawmi.focus_sessions
ADD CONSTRAINT focus_sessions_habit_code_fk FOREIGN KEY (user_id, habit_code)
REFERENCES yawmi.habits (user_id, code),
ADD CONSTRAINT focus_sessions_event_id_fk FOREIGN KEY (user_id, event_id)
REFERENCES yawmi.events (user_id, id),
ADD CONSTRAINT focus_sessions_device_id_fk FOREIGN KEY (user_id, device_id)
REFERENCES yawmi.devices (user_id, id);
ALTER TABLE yawmi.breath_sessions
ADD CONSTRAINT breath_sessions_event_id_fk FOREIGN KEY (user_id, event_id)
REFERENCES yawmi.events (user_id, id),
ADD CONSTRAINT breath_sessions_device_id_fk FOREIGN KEY (user_id, device_id)
REFERENCES yawmi.devices (user_id, id);
ALTER TABLE yawmi.ai_consents
ADD CONSTRAINT ai_consents_device_id_fk FOREIGN KEY (user_id, device_id)
REFERENCES yawmi.devices (user_id, id);
ALTER TABLE yawmi.journal_entries
ADD CONSTRAINT journal_entries_event_id_fk FOREIGN KEY (user_id, event_id)
REFERENCES yawmi.events (user_id, id);
ALTER TABLE yawmi.focus_plans
ADD CONSTRAINT focus_plans_habit_code_fk FOREIGN KEY (user_id, habit_code)
REFERENCES yawmi.habits (user_id, code);
ALTER TABLE yawmi.card_outcomes
ADD CONSTRAINT card_outcomes_card_id_fk FOREIGN KEY (user_id, card_id)
REFERENCES yawmi.cards (user_id, id),
ADD CONSTRAINT card_outcomes_outcome_fk FOREIGN KEY (user_id, outcome)
REFERENCES yawmi.outcomes (user_id, code);
ALTER TABLE yawmi.milestones
ADD CONSTRAINT milestones_outcome_fk FOREIGN KEY (user_id, outcome)
REFERENCES yawmi.outcomes (user_id, code),
ADD CONSTRAINT milestones_cycle_no_fk FOREIGN KEY (user_id, cycle_no)
REFERENCES yawmi.cycles (user_id, cycle_no);
ALTER TABLE yawmi.milestone_cards
ADD CONSTRAINT milestone_cards_milestone_id_fk FOREIGN KEY (user_id, milestone_id)
REFERENCES yawmi.milestones (user_id, id),
ADD CONSTRAINT milestone_cards_card_id_fk FOREIGN KEY (user_id, card_id)
REFERENCES yawmi.cards (user_id, id);
ALTER TABLE yawmi.kpis
ADD CONSTRAINT kpis_goal_code_fk FOREIGN KEY (user_id, goal_code)
REFERENCES yawmi.outcomes (user_id, code);
ALTER TABLE yawmi.kpi_readings
ADD CONSTRAINT kpi_readings_kpi_code_fk FOREIGN KEY (user_id, kpi_code)
REFERENCES yawmi.kpis (user_id, code);
ALTER TABLE yawmi.goal_changes
ADD CONSTRAINT goal_changes_device_id_fk FOREIGN KEY (user_id, device_id)
REFERENCES yawmi.devices (user_id, id);
ALTER TABLE yawmi.import_items
ADD CONSTRAINT import_items_run_id_fk FOREIGN KEY (user_id, run_id)
REFERENCES yawmi.import_runs (user_id, id);

-- ---------------------------------------------------------------------------
-- 9. Outcome codes: O1..O12, or G-<8 hex> for an outcome created in the app
-- ---------------------------------------------------------------------------

ALTER TABLE yawmi.habits DROP CONSTRAINT habits_outcome_check;
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_outcome_check
CHECK (outcome ~ '^(O([1-9]|1[0-2])|G-[0-9a-f]{8})$');

-- ---------------------------------------------------------------------------
-- 10. Row-level security and its policies
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'events', 'habits', 'habit_reminders', 'habit_logs', 'push_subscriptions', 'reminder_sends',
    'daily_metrics', 'focus_sessions', 'breath_sessions', 'ai_insights', 'user_settings',
    'ai_consents', 'ai_memory', 'journal_entries', 'mood_logs', 'goal_tasks', 'goal_edits',
    'indicators', 'focus_plans', 'notice_sends', 'outcomes', 'cycles', 'cards', 'card_outcomes',
    'milestones', 'milestone_cards', 'kpis', 'kpi_readings', 'goal_changes', 'import_runs',
    'import_items', 'goal_ref_map'
  ] LOOP
    EXECUTE format('ALTER TABLE yawmi.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_rows ON yawmi.%I FOR ALL TO public '
      'USING (user_id = yawmi.tenant_id()) WITH CHECK (user_id = yawmi.tenant_id())',
      t
    );
  END LOOP;
END
$$;

-- devices: the auth path (plain yawmi_api) sees every device; after SET ROLE yawmi_owner or
-- yawmi_user only the tenant's (permissive policies are combined with OR).
ALTER TABLE yawmi.devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY devices_auth ON yawmi.devices FOR ALL TO yawmi_api
USING (TRUE) WITH CHECK (TRUE);
CREATE POLICY devices_tenant ON yawmi.devices FOR ALL TO yawmi_user
USING (user_id = yawmi.tenant_id()) WITH CHECK (user_id = yawmi.tenant_id());

-- sync_cursor: through its device, so transitively through the devices policies.
ALTER TABLE yawmi.sync_cursor ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON yawmi.sync_cursor FOR ALL TO public
USING (device_id IN (SELECT d.id FROM yawmi.devices AS d))
WITH CHECK (device_id IN (SELECT d.id FROM yawmi.devices AS d));

-- ---------------------------------------------------------------------------
-- 11. Releasing a push endpoint another user holds (a browser that changed accounts)
-- ---------------------------------------------------------------------------
-- Owned by yawmi_push_release, a NOLOGIN role that holds SELECT and DELETE on
-- push_subscriptions and nothing else, and that one policy lets see every row of that table
-- (no BYPASSRLS, no superuser): it deletes the row of the endpoint only when it belongs to
-- someone other than the calling tenant, and never without one.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_push_release') THEN
    CREATE ROLE yawmi_push_release NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
      NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE yawmi_push_release NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
NOBYPASSRLS;
CREATE POLICY push_release ON yawmi.push_subscriptions FOR ALL TO yawmi_push_release
USING (TRUE);

CREATE FUNCTION yawmi.release_push_endpoint(p_endpoint text) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = yawmi, pg_temp
AS $$
  DELETE FROM yawmi.push_subscriptions
  WHERE endpoint = p_endpoint
    AND yawmi.tenant_id() IS NOT NULL
    AND user_id <> yawmi.tenant_id()
$$;
ALTER FUNCTION yawmi.release_push_endpoint(text) OWNER TO yawmi_push_release;

-- ---------------------------------------------------------------------------
-- 12. Grants (idempotent; re-run after any re-application of 0002, after 0003's and 0004's)
-- ---------------------------------------------------------------------------

REVOKE ALL ON
ALL TABLES IN SCHEMA yawmi
FROM yawmi_api, yawmi_user, yawmi_owner, yawmi_push_release;
REVOKE ALL ON ALL TABLES IN SCHEMA raqib, yawmi_ro FROM yawmi_user, yawmi_owner;
REVOKE ALL ON SCHEMA yawmi, raqib, yawmi_ro FROM yawmi_user, yawmi_owner, yawmi_push_release;
REVOKE ALL ON FUNCTION yawmi.release_push_endpoint(text) FROM public;

-- yawmi_api keeps the system paths only: device auth, pairing and the accounts tables. Every
-- owned table is reached through yawmi_user or yawmi_owner (TenantPool), so a transaction that
-- skipped the role switch reads nothing and writes nothing. (Its read-only mirror grants of 0002
-- and 0003 stay: loaders 2 and 3 verify them as yawmi_api; the mirror is the owner's only.)
GRANT SELECT, INSERT, UPDATE ON yawmi.devices, yawmi.users, yawmi.owner_claims TO yawmi_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON yawmi.pairing_codes TO yawmi_api;
GRANT DELETE ON yawmi.users TO yawmi_api;

-- yawmi_user, the tenant role: what yawmi_api held on the owned tables (0002 to 0004),
-- nothing on the mirror, and nothing on users, owner_claims, pairing_codes or the ledger.
GRANT USAGE ON SCHEMA yawmi TO yawmi_user;
GRANT SELECT, INSERT, UPDATE ON
yawmi.events,
yawmi.habits,
yawmi.habit_reminders,
yawmi.habit_logs,
yawmi.push_subscriptions,
yawmi.reminder_sends,
yawmi.daily_metrics,
yawmi.focus_sessions,
yawmi.breath_sessions,
yawmi.ai_insights,
yawmi.user_settings,
yawmi.ai_consents,
yawmi.ai_memory,
yawmi.journal_entries,
yawmi.mood_logs,
yawmi.goal_tasks,
yawmi.goal_edits,
yawmi.indicators,
yawmi.focus_plans,
yawmi.notice_sends,
yawmi.outcomes,
yawmi.cycles,
yawmi.cards,
yawmi.card_outcomes,
yawmi.milestones,
yawmi.milestone_cards,
yawmi.kpis,
yawmi.kpi_readings,
yawmi.goal_changes,
yawmi.import_runs,
yawmi.import_items,
yawmi.goal_ref_map,
yawmi.sync_cursor
TO yawmi_user;
GRANT DELETE ON
yawmi.push_subscriptions,
yawmi.ai_memory,
yawmi.indicators,
yawmi.outcomes,
yawmi.cycles,
yawmi.cards,
yawmi.card_outcomes,
yawmi.milestones,
yawmi.milestone_cards,
yawmi.kpis,
yawmi.kpi_readings,
yawmi.goal_ref_map
TO yawmi_user;
-- the push store locks the device row (FOR UPDATE needs UPDATE on a column)
GRANT SELECT, UPDATE (revoked_at) ON yawmi.devices TO yawmi_user;
GRANT EXECUTE ON FUNCTION yawmi.release_push_endpoint(text) TO yawmi_user;

-- yawmi_owner: yawmi_user plus the read-only mirror, with the column-level grants of 0002.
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

-- the release function's owner: one table, two privileges
GRANT USAGE ON SCHEMA yawmi TO yawmi_push_release;
GRANT SELECT, DELETE ON yawmi.push_subscriptions TO yawmi_push_release;

-- yawmi_api switches to either tenant role in every tenant transaction (set_config('role', ...)).
-- INHERIT FALSE: the membership lets it switch (SET), and lends it neither the tenant roles'
-- privileges nor their devices policy. Run through EXECUTE only because the SQL linter does not
-- parse the Postgres 16 membership options.
DO $$
BEGIN
  EXECUTE 'GRANT yawmi_owner TO yawmi_api WITH INHERIT FALSE, SET TRUE';
END
$$;

COMMIT;
