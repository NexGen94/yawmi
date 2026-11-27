-- 0005_down.sql: undo 0005_accounts_tenancy.sql (rollback only; the runner never applies it).
--
-- Kept in its own folder: the runner applies every *.sql of api/db/migrations (not of its
-- subfolders) and refuses two files with the same number.
--
-- Run as the database admin with the API stopped, then deploy the image from before 0005. It
-- refuses (and changes nothing) when any row belongs to a user other than the owner, when
-- yawmi.users holds more than the owner's row (then the only way back is a restore of the
-- pre-flight dump of loader 5, which loses the other users' data), or when a habit names an
-- outcome created in the app (G-...), which the old check of 0001 refuses. Otherwise it puts
-- back the keys, indexes, foreign keys and checks of 0001 to 0004 under their original names and
-- yawmi_api's grants of 0002 to 0004 on the owned tables, drops user_id, the policies, users,
-- owner_claims, the two functions and the roles yawmi_user, yawmi_owner and yawmi_push_release,
-- and deletes 0005 from yawmi.schema_migrations.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  t text;
  foreign_rows bigint;
BEGIN
  IF (SELECT count(*) FROM yawmi.users) > 1 THEN
    RAISE EXCEPTION '0005_down: yawmi.users holds more than the owner: restore the dump instead';
  END IF;
  IF EXISTS (SELECT 1 FROM yawmi.habits WHERE outcome LIKE 'G-%') THEN
    RAISE EXCEPTION '0005_down: a habit names a G- outcome, which 0001''s check refuses: '
    'clear those outcomes first, or restore the dump instead';
  END IF;
  FOREACH t IN ARRAY ARRAY[
    'events', 'habits', 'habit_reminders', 'habit_logs', 'push_subscriptions', 'reminder_sends',
    'daily_metrics', 'focus_sessions', 'breath_sessions', 'ai_insights', 'user_settings',
    'ai_consents', 'ai_memory', 'journal_entries', 'mood_logs', 'goal_tasks', 'goal_edits',
    'indicators', 'focus_plans', 'notice_sends', 'outcomes', 'cycles', 'cards', 'card_outcomes',
    'milestones', 'milestone_cards', 'kpis', 'kpi_readings', 'goal_changes', 'import_runs',
    'import_items', 'goal_ref_map', 'devices', 'pairing_codes'
  ] LOOP
    EXECUTE format(
      'SELECT count(*) FROM yawmi.%I WHERE user_id <> %L', t,
      '00000000-0000-7000-8000-000000000001'
    ) INTO foreign_rows;
    IF foreign_rows > 0 THEN
      RAISE EXCEPTION '0005_down: % rows of yawmi.% are not the owner''s: restore the dump instead',
      foreign_rows, t;
    END IF;
  END LOOP;
END
$$;

DROP FUNCTION yawmi.release_push_endpoint(text);

-- policies and row-level security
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
    'import_items', 'goal_ref_map', 'sync_cursor'
  ] LOOP
    EXECUTE format('DROP POLICY tenant_rows ON yawmi.%I', t);
    EXECUTE format('ALTER TABLE yawmi.%I DISABLE ROW LEVEL SECURITY', t);
  END LOOP;
END
$$;

DROP POLICY push_release ON yawmi.push_subscriptions;
DROP POLICY devices_auth ON yawmi.devices;
DROP POLICY devices_tenant ON yawmi.devices;
ALTER TABLE yawmi.devices DISABLE ROW LEVEL SECURITY;

-- user_id goes, and with it (CASCADE) every key, index and foreign key that names it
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
    'import_items', 'goal_ref_map', 'devices', 'pairing_codes'
  ] LOOP
    EXECUTE format('ALTER TABLE yawmi.%I DROP COLUMN user_id CASCADE', t);
  END LOOP;
END
$$;

-- the keys of 0001, 0003 and 0004 (push_subscriptions kept its own: endpoint)
ALTER TABLE yawmi.events ADD CONSTRAINT events_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_pkey PRIMARY KEY (code);
ALTER TABLE yawmi.habit_reminders ADD CONSTRAINT habit_reminders_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.habit_logs
ADD CONSTRAINT habit_logs_pkey PRIMARY KEY (id),
ADD CONSTRAINT habit_logs_habit_code_day_key UNIQUE (habit_code, day);
ALTER TABLE yawmi.reminder_sends ADD CONSTRAINT reminder_sends_pkey PRIMARY KEY (reminder_id, day);
ALTER TABLE yawmi.daily_metrics ADD CONSTRAINT daily_metrics_pkey PRIMARY KEY (day);
ALTER TABLE yawmi.focus_sessions ADD CONSTRAINT focus_sessions_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.breath_sessions ADD CONSTRAINT breath_sessions_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.ai_insights ADD CONSTRAINT ai_insights_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.user_settings ADD CONSTRAINT user_settings_pkey PRIMARY KEY (key);
ALTER TABLE yawmi.ai_consents ADD CONSTRAINT ai_consents_pkey PRIMARY KEY (provider);
ALTER TABLE yawmi.ai_memory ADD CONSTRAINT ai_memory_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.journal_entries ADD CONSTRAINT journal_entries_pkey PRIMARY KEY (day, part);
ALTER TABLE yawmi.mood_logs ADD CONSTRAINT mood_logs_pkey PRIMARY KEY (day);
ALTER TABLE yawmi.goal_tasks ADD CONSTRAINT goal_tasks_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.goal_edits ADD CONSTRAINT goal_edits_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.indicators
ADD CONSTRAINT indicators_pkey PRIMARY KEY (id),
ADD CONSTRAINT indicators_subject_kind_subject_ref_key UNIQUE (subject_kind, subject_ref);
ALTER TABLE yawmi.focus_plans ADD CONSTRAINT focus_plans_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.notice_sends ADD CONSTRAINT notice_sends_pkey PRIMARY KEY (kind, ref, day);
ALTER TABLE yawmi.outcomes ADD CONSTRAINT outcomes_pkey PRIMARY KEY (code);
ALTER TABLE yawmi.cycles ADD CONSTRAINT cycles_pkey PRIMARY KEY (cycle_no);
ALTER TABLE yawmi.cards ADD CONSTRAINT cards_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.card_outcomes ADD CONSTRAINT card_outcomes_pkey PRIMARY KEY (card_id, outcome);
ALTER TABLE yawmi.milestones ADD CONSTRAINT milestones_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.milestone_cards
ADD CONSTRAINT milestone_cards_pkey PRIMARY KEY (milestone_id, card_id);
ALTER TABLE yawmi.kpis ADD CONSTRAINT kpis_pkey PRIMARY KEY (code);
ALTER TABLE yawmi.kpi_readings
ADD CONSTRAINT kpi_readings_pkey PRIMARY KEY (id),
ADD CONSTRAINT kpi_readings_kpi_code_reading_date_source_key
UNIQUE (kpi_code, reading_date, source);
ALTER TABLE yawmi.goal_changes ADD CONSTRAINT goal_changes_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.import_runs ADD CONSTRAINT import_runs_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.import_items ADD CONSTRAINT import_items_pkey PRIMARY KEY (id);
ALTER TABLE yawmi.goal_ref_map ADD CONSTRAINT goal_ref_map_pkey PRIMARY KEY (old_ref);

CREATE UNIQUE INDEX outcomes_external_id_uidx ON yawmi.outcomes (external_id)
WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX cards_external_id_uidx ON yawmi.cards (external_id)
WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX milestones_external_id_uidx ON yawmi.milestones (external_id)
WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX goal_edits_one_pending_idx ON yawmi.goal_edits (page_id, field)
WHERE status = 'pending';
CREATE INDEX events_occurred_at_idx ON yawmi.events (occurred_at);
CREATE INDEX events_type_occurred_at_idx ON yawmi.events (type, occurred_at);
CREATE INDEX events_received_at_idx ON yawmi.events (received_at, id);
CREATE INDEX habit_reminders_habit_code_idx ON yawmi.habit_reminders (habit_code);
CREATE INDEX habit_logs_day_idx ON yawmi.habit_logs (day);
CREATE INDEX push_subscriptions_device_id_idx ON yawmi.push_subscriptions (device_id);
CREATE INDEX focus_sessions_day_idx ON yawmi.focus_sessions (day);
CREATE INDEX breath_sessions_day_idx ON yawmi.breath_sessions (day);
CREATE INDEX ai_insights_kind_day_idx ON yawmi.ai_insights (kind, day);
CREATE INDEX goal_tasks_goal_ref_idx ON yawmi.goal_tasks (goal_ref);
CREATE INDEX goal_changes_target_at_idx ON yawmi.goal_changes (target_kind, target_id, at DESC);
CREATE INDEX goal_changes_at_idx ON yawmi.goal_changes (at DESC);
CREATE INDEX import_items_run_id_idx ON yawmi.import_items (run_id);

-- the foreign keys of 0001, 0003 and 0004, under the names Postgres gave them
ALTER TABLE yawmi.events
ADD CONSTRAINT events_device_id_fkey FOREIGN KEY (device_id) REFERENCES yawmi.devices (id);
ALTER TABLE yawmi.habit_reminders
ADD CONSTRAINT habit_reminders_habit_code_fkey FOREIGN KEY (habit_code)
REFERENCES yawmi.habits (code);
ALTER TABLE yawmi.habit_logs
ADD CONSTRAINT habit_logs_habit_code_fkey FOREIGN KEY (habit_code) REFERENCES yawmi.habits (code),
ADD CONSTRAINT habit_logs_event_id_fkey FOREIGN KEY (event_id) REFERENCES yawmi.events (id);
ALTER TABLE yawmi.push_subscriptions
ADD CONSTRAINT push_subscriptions_device_id_fkey FOREIGN KEY (device_id)
REFERENCES yawmi.devices (id);
ALTER TABLE yawmi.reminder_sends
ADD CONSTRAINT reminder_sends_reminder_id_fkey FOREIGN KEY (reminder_id)
REFERENCES yawmi.habit_reminders (id);
ALTER TABLE yawmi.focus_sessions
ADD CONSTRAINT focus_sessions_device_id_fkey FOREIGN KEY (device_id)
REFERENCES yawmi.devices (id),
ADD CONSTRAINT focus_sessions_habit_code_fkey FOREIGN KEY (habit_code)
REFERENCES yawmi.habits (code),
ADD CONSTRAINT focus_sessions_event_id_fkey FOREIGN KEY (event_id) REFERENCES yawmi.events (id);
ALTER TABLE yawmi.breath_sessions
ADD CONSTRAINT breath_sessions_device_id_fkey FOREIGN KEY (device_id)
REFERENCES yawmi.devices (id),
ADD CONSTRAINT breath_sessions_event_id_fkey FOREIGN KEY (event_id) REFERENCES yawmi.events (id);
ALTER TABLE yawmi.ai_consents
ADD CONSTRAINT ai_consents_device_id_fkey FOREIGN KEY (device_id) REFERENCES yawmi.devices (id);
ALTER TABLE yawmi.journal_entries
ADD CONSTRAINT journal_entries_event_id_fkey FOREIGN KEY (event_id) REFERENCES yawmi.events (id);
ALTER TABLE yawmi.focus_plans
ADD CONSTRAINT focus_plans_habit_code_fkey FOREIGN KEY (habit_code)
REFERENCES yawmi.habits (code);
ALTER TABLE yawmi.card_outcomes
ADD CONSTRAINT card_outcomes_card_id_fkey FOREIGN KEY (card_id) REFERENCES yawmi.cards (id),
ADD CONSTRAINT card_outcomes_outcome_fkey FOREIGN KEY (outcome) REFERENCES yawmi.outcomes (code);
ALTER TABLE yawmi.milestones
ADD CONSTRAINT milestones_outcome_fkey FOREIGN KEY (outcome) REFERENCES yawmi.outcomes (code),
ADD CONSTRAINT milestones_cycle_no_fkey FOREIGN KEY (cycle_no)
REFERENCES yawmi.cycles (cycle_no);
ALTER TABLE yawmi.milestone_cards
ADD CONSTRAINT milestone_cards_milestone_id_fkey FOREIGN KEY (milestone_id)
REFERENCES yawmi.milestones (id),
ADD CONSTRAINT milestone_cards_card_id_fkey FOREIGN KEY (card_id) REFERENCES yawmi.cards (id);
ALTER TABLE yawmi.kpis
ADD CONSTRAINT kpis_goal_code_fkey FOREIGN KEY (goal_code) REFERENCES yawmi.outcomes (code);
ALTER TABLE yawmi.kpi_readings
ADD CONSTRAINT kpi_readings_kpi_code_fkey FOREIGN KEY (kpi_code) REFERENCES yawmi.kpis (code);
ALTER TABLE yawmi.goal_changes
ADD CONSTRAINT goal_changes_device_id_fkey FOREIGN KEY (device_id) REFERENCES yawmi.devices (id);
ALTER TABLE yawmi.import_items
ADD CONSTRAINT import_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES yawmi.import_runs (id);

ALTER TABLE yawmi.habits DROP CONSTRAINT habits_outcome_check;
ALTER TABLE yawmi.habits ADD CONSTRAINT habits_outcome_check
CHECK (outcome ~ '^O([1-9]|1[0-2])$');

DROP TABLE yawmi.owner_claims;
DROP TABLE yawmi.users;
DROP FUNCTION yawmi.tenant_id();

-- yawmi_api's grants of 0002 to 0004 on the owned tables, which 0005 moved to yawmi_user
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA yawmi TO yawmi_api;
REVOKE ALL ON yawmi.schema_migrations FROM yawmi_api;
GRANT DELETE ON
yawmi.pairing_codes,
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
TO yawmi_api;

-- the roles: their privileges first (in this database), then the roles themselves
DROP OWNED BY yawmi_user, yawmi_owner, yawmi_push_release;
DROP ROLE yawmi_owner;
DROP ROLE yawmi_user;
DROP ROLE yawmi_push_release;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0005_accounts_tenancy.sql';

COMMIT;
