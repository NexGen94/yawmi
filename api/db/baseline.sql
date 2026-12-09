-- baseline.sql: the whole of schema yawmi as migrations 0001 to 0020 leave it, for a NEW database.
--
-- W16. A database that has no `raqib` schema is built from this one file instead of from the
-- migrations (the early ones grant on `raqib.*`, which does not exist there). It holds the end
-- state only: no mirror, no `yawmi_ro`, no `yawmi_owner`, no `goal_edits` or `owner_claims`.
-- It is frozen: a later migration (a number above BASELINE_UPTO) applies on top of it and this
-- file is never edited for it. `api/yawmi/db/migrate.py` reads the same number from
-- `BASELINE_UPTO`; a test asserts the two agree and that this file equals the migrations.
--
-- BASELINE_UPTO: 0020
--
-- Roles are cluster-wide: created only when missing, attributes enforced again, and NO password
-- is ever set here (`yawmi_api` gets its password from RUNBOOK step 3, never from SQL).
-- The grant section is the end of the file, from the first line that starts `REVOKE ALL ON`; it
-- is idempotent, and `yawmi-admin migrate` re-runs it after every run. Nothing that is not
-- idempotent (inserts, role creation) may be written after that line.
--
-- Run it through `yawmi-admin migrate --baseline`, which also refuses a database that already
-- has schema yawmi. Rollback: none (drop the new database).

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------------------
-- 1. Roles (cluster-wide)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_api') THEN
    CREATE ROLE yawmi_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
      NOBYPASSRLS CONNECTION LIMIT 5;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_user') THEN
    CREATE ROLE yawmi_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_push_release') THEN
    CREATE ROLE yawmi_push_release NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
      NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_account_delete') THEN
    CREATE ROLE yawmi_account_delete NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
      NOBYPASSRLS;
  END IF;
END
$$;

-- Enforced again so a role that pre-existed cannot keep wider attributes (no PASSWORD here).
ALTER ROLE yawmi_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
NOBYPASSRLS CONNECTION LIMIT 5;
ALTER ROLE yawmi_api SET search_path = yawmi;
ALTER ROLE yawmi_api SET statement_timeout = '30s';
ALTER ROLE yawmi_api SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE yawmi_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE yawmi_push_release NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
NOBYPASSRLS;
ALTER ROLE yawmi_account_delete NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
NOBYPASSRLS;

-- ---------------------------------------------------------------------------
-- 2. Objects (schema, tables, constraints, indexes, functions, RLS and policies)
-- ---------------------------------------------------------------------------

CREATE SCHEMA yawmi;

CREATE FUNCTION yawmi.account_data_tables() RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO 'yawmi', 'pg_temp'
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

CREATE FUNCTION yawmi.delete_my_account() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'yawmi', 'pg_temp'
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

COMMENT ON FUNCTION yawmi.delete_my_account() IS 'يحذف بيانات المستأجر الحالي كلها (حساب في حالة deleting فقط، وليس المالك)؛ بلا معامل';

CREATE FUNCTION yawmi.release_push_endpoint(p_endpoint text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'yawmi', 'pg_temp'
    AS $$
  DELETE FROM yawmi.push_subscriptions
  WHERE endpoint = p_endpoint
    AND yawmi.tenant_id() IS NOT NULL
    AND user_id = yawmi.tenant_id()
$$;

COMMENT ON FUNCTION yawmi.release_push_endpoint(p_endpoint text) IS 'Releases the calling tenant''s own push subscription for an endpoint, never another user''s;
kept for loader compatibility (SEC-4, F36), no longer called by the API.';

CREATE FUNCTION yawmi.tenant_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('yawmi.user_id', true), '')::uuid $$;


CREATE TABLE yawmi.ai_consents (
    provider text NOT NULL,
    personal_text boolean DEFAULT false NOT NULL,
    granted_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    device_id uuid,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.ai_insights (
    id uuid NOT NULL,
    kind text NOT NULL,
    day date NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    request_hash text NOT NULL,
    lines jsonb NOT NULL,
    question text,
    source_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    priorities jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cards jsonb DEFAULT '[]'::jsonb NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT ai_insights_cards_check CHECK ((jsonb_typeof(cards) = 'array'::text)),
    CONSTRAINT ai_insights_lines_check CHECK (
CASE
    WHEN (jsonb_typeof(lines) = 'array'::text) THEN (jsonb_array_length(lines) <= 2)
    ELSE false
END),
    CONSTRAINT ai_insights_priorities_check CHECK (
CASE
    WHEN (jsonb_typeof(priorities) = 'array'::text) THEN (jsonb_array_length(priorities) <= 3)
    ELSE false
END),
    CONSTRAINT ai_insights_source_ids_check CHECK ((jsonb_typeof(source_ids) = 'array'::text))
);

CREATE TABLE yawmi.ai_memory (
    id uuid NOT NULL,
    kind text NOT NULL,
    text text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT ai_memory_kind_check CHECK ((kind = ANY (ARRAY['rule'::text, 'note'::text]))),
    CONSTRAINT ai_memory_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 300)))
);

CREATE TABLE yawmi.ai_usage (
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    bucket text NOT NULL,
    day date NOT NULL,
    used smallint DEFAULT 0 NOT NULL,
    refunded smallint DEFAULT 0 NOT NULL,
    window_end timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_usage_bucket_check CHECK ((bucket = ANY (ARRAY['user'::text, 'closure'::text, 'insight'::text]))),
    CONSTRAINT ai_usage_check CHECK (((bucket = 'user'::text) = (window_end IS NOT NULL))),
    CONSTRAINT ai_usage_refunded_check CHECK ((refunded >= 0)),
    CONSTRAINT ai_usage_used_check CHECK ((used >= 0))
);

COMMENT ON TABLE yawmi.ai_usage IS 'عدّاد طلبات الذكاء لكل مستخدم: الرصيد اليومي والإغلاق المجاني والرؤية الصباحية المجانية (SEC-6)';

CREATE TABLE yawmi.breath_sessions (
    id uuid NOT NULL,
    device_id uuid,
    day date NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    pattern text NOT NULL,
    breaths_per_min numeric,
    duration_seconds integer,
    completed boolean DEFAULT true NOT NULL,
    event_id uuid,
    feeling text,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    kind text DEFAULT 'breath'::text NOT NULL,
    CONSTRAINT breath_sessions_breaths_per_min_check CHECK ((breaths_per_min > (0)::numeric)),
    CONSTRAINT breath_sessions_check CHECK (((ended_at IS NULL) OR (ended_at >= started_at))),
    CONSTRAINT breath_sessions_duration_seconds_check CHECK ((duration_seconds >= 0)),
    CONSTRAINT breath_sessions_feeling_check CHECK ((feeling = ANY (ARRAY['calmer'::text, 'same'::text, 'tense'::text]))),
    CONSTRAINT breath_sessions_kind_check CHECK ((kind = ANY (ARRAY['breath'::text, 'meditation'::text]))),
    CONSTRAINT breath_sessions_meditation_length CHECK (((kind <> 'meditation'::text) OR ((duration_seconds IS NOT NULL) AND ((duration_seconds >= 0) AND (duration_seconds <= 3600)))))
);

COMMENT ON COLUMN yawmi.breath_sessions.kind IS 'نوع الجلسة: تنفّس أو تأمل (التأمل لا يتجاوز ساعة)';

CREATE TABLE yawmi.card_outcomes (
    card_id uuid NOT NULL,
    outcome text NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.cards (
    id uuid NOT NULL,
    title text NOT NULL,
    status text,
    target_date date,
    next_step text,
    why text,
    "position" integer DEFAULT 0 NOT NULL,
    external_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.cycles (
    cycle_no smallint NOT NULL,
    stage_no smallint NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    review_start date NOT NULL,
    review_end date NOT NULL,
    theme text NOT NULL,
    gate text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT cycles_check CHECK (((end_date >= start_date) AND (review_end >= review_start)))
);

CREATE TABLE yawmi.daily_metrics (
    day date NOT NULL,
    hrv_ms numeric,
    hrv_rmssd_ms numeric,
    rhr_bpm numeric,
    sleeping_hr_bpm numeric,
    walking_hr_bpm numeric,
    resp_rate_bpm numeric,
    wrist_temp_delta_c numeric,
    spo2_pct numeric,
    sleep_minutes integer,
    sleep_core_minutes integer,
    sleep_deep_minutes integer,
    sleep_rem_minutes integer,
    sleep_awake_minutes integer,
    in_bed_minutes integer,
    sleep_start timestamp with time zone,
    sleep_end timestamp with time zone,
    steps integer,
    active_kcal numeric,
    exercise_minutes integer,
    mindful_minutes integer,
    recovery_score smallint,
    strain_score numeric(4,1),
    sleep_score smallint,
    stress_score smallint,
    data_quality text DEFAULT 'missing'::text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT daily_metrics_active_kcal_check CHECK ((active_kcal >= (0)::numeric)),
    CONSTRAINT daily_metrics_data_quality_check CHECK ((data_quality = ANY (ARRAY['missing'::text, 'low'::text, 'ok'::text]))),
    CONSTRAINT daily_metrics_exercise_minutes_check CHECK ((exercise_minutes >= 0)),
    CONSTRAINT daily_metrics_hrv_ms_check CHECK ((hrv_ms >= (0)::numeric)),
    CONSTRAINT daily_metrics_hrv_rmssd_ms_check CHECK ((hrv_rmssd_ms >= (0)::numeric)),
    CONSTRAINT daily_metrics_in_bed_minutes_check CHECK ((in_bed_minutes >= 0)),
    CONSTRAINT daily_metrics_mindful_minutes_check CHECK ((mindful_minutes >= 0)),
    CONSTRAINT daily_metrics_recovery_score_check CHECK (((recovery_score >= 0) AND (recovery_score <= 100))),
    CONSTRAINT daily_metrics_resp_rate_bpm_check CHECK ((resp_rate_bpm >= (0)::numeric)),
    CONSTRAINT daily_metrics_rhr_bpm_check CHECK ((rhr_bpm > (0)::numeric)),
    CONSTRAINT daily_metrics_sleep_awake_minutes_check CHECK ((sleep_awake_minutes >= 0)),
    CONSTRAINT daily_metrics_sleep_core_minutes_check CHECK ((sleep_core_minutes >= 0)),
    CONSTRAINT daily_metrics_sleep_deep_minutes_check CHECK ((sleep_deep_minutes >= 0)),
    CONSTRAINT daily_metrics_sleep_minutes_check CHECK ((sleep_minutes >= 0)),
    CONSTRAINT daily_metrics_sleep_rem_minutes_check CHECK ((sleep_rem_minutes >= 0)),
    CONSTRAINT daily_metrics_sleep_score_check CHECK (((sleep_score >= 0) AND (sleep_score <= 100))),
    CONSTRAINT daily_metrics_sleeping_hr_bpm_check CHECK ((sleeping_hr_bpm > (0)::numeric)),
    CONSTRAINT daily_metrics_spo2_pct_check CHECK (((spo2_pct >= (0)::numeric) AND (spo2_pct <= (100)::numeric))),
    CONSTRAINT daily_metrics_steps_check CHECK ((steps >= 0)),
    CONSTRAINT daily_metrics_strain_score_check CHECK (((strain_score >= (0)::numeric) AND (strain_score <= (21)::numeric))),
    CONSTRAINT daily_metrics_stress_score_check CHECK (((stress_score >= 0) AND (stress_score <= 100))),
    CONSTRAINT daily_metrics_walking_hr_bpm_check CHECK ((walking_hr_bpm > (0)::numeric))
);

COMMENT ON COLUMN yawmi.daily_metrics.hrv_ms IS 'Nightly HRV as SDNN (HealthKit exposes SDNN only on this watch).';

COMMENT ON COLUMN yawmi.daily_metrics.strain_score IS 'Saturating exertion curve 0..21; the other three scores are 0..100.';

COMMENT ON COLUMN yawmi.daily_metrics.data_quality IS 'Overall label for the day: missing (no watch data), low, or ok; never used to invent zeros.';

CREATE TABLE yawmi.devices (
    id uuid NOT NULL,
    name text NOT NULL,
    kind text,
    refresh_hash text,
    refresh_rotated_at timestamp with time zone,
    paired_at timestamp with time zone,
    revoked_at timestamp with time zone,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT devices_kind_check CHECK ((kind = ANY (ARRAY['iphone'::text, 'watch'::text, 'web'::text, 'service'::text])))
);

CREATE TABLE yawmi.events (
    id uuid NOT NULL,
    device_id uuid,
    type text NOT NULL,
    payload jsonb NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    tz text DEFAULT 'Asia/Riyadh'::text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.focus_plans (
    id uuid NOT NULL,
    title_ar text NOT NULL,
    minutes smallint NOT NULL,
    goal_ref text,
    habit_code text,
    favorite boolean DEFAULT false NOT NULL,
    weekday_mask smallint,
    start_time time without time zone,
    active boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT focus_plans_mask_and_time_chk CHECK (((weekday_mask IS NULL) = (start_time IS NULL))),
    CONSTRAINT focus_plans_minutes_check CHECK (((minutes >= 5) AND (minutes <= 240))),
    CONSTRAINT focus_plans_weekday_mask_check CHECK (((weekday_mask >= 1) AND (weekday_mask <= 127)))
);

CREATE TABLE yawmi.focus_sessions (
    id uuid NOT NULL,
    device_id uuid,
    habit_code text,
    goal_ref text,
    day date NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    planned_minutes integer,
    actual_minutes numeric,
    focus_rating smallint,
    next_step text,
    event_id uuid,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT focus_sessions_actual_minutes_check CHECK ((actual_minutes >= (0)::numeric)),
    CONSTRAINT focus_sessions_check CHECK (((ended_at IS NULL) OR (ended_at >= started_at))),
    CONSTRAINT focus_sessions_focus_rating_check CHECK (((focus_rating >= 1) AND (focus_rating <= 5))),
    CONSTRAINT focus_sessions_planned_minutes_check CHECK ((planned_minutes > 0))
);

CREATE TABLE yawmi.goal_changes (
    id uuid NOT NULL,
    target_kind text NOT NULL,
    target_id text NOT NULL,
    field text NOT NULL,
    old_value jsonb,
    new_value jsonb NOT NULL,
    note text NOT NULL,
    device_id uuid,
    at timestamp with time zone DEFAULT now() NOT NULL,
    undone_at timestamp with time zone,
    old_done_at timestamp with time zone,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT goal_changes_target_kind_check CHECK ((target_kind = ANY (ARRAY['outcome'::text, 'card'::text, 'milestone'::text])))
);

CREATE TABLE yawmi.goal_child_weights (
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    outcome text NOT NULL,
    card_id uuid NOT NULL,
    weight numeric NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT goal_child_weights_weight_check CHECK (((weight > (0)::numeric) AND (weight <= (100)::numeric)))
);

COMMENT ON TABLE yawmi.goal_child_weights IS 'وزن الهدف الصغير داخل الكبير (H-11)؛ بلا صف = 1';

CREATE TABLE yawmi.goal_ref_map (
    old_ref text NOT NULL,
    target_kind text NOT NULL,
    new_ref text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT goal_ref_map_target_kind_check CHECK ((target_kind = ANY (ARRAY['outcome'::text, 'card'::text, 'milestone'::text])))
);

CREATE TABLE yawmi.goal_tasks (
    id uuid NOT NULL,
    goal_ref text,
    title text NOT NULL,
    due_day date,
    done_at timestamp with time zone,
    done_logged_at timestamp with time zone,
    "position" integer DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    note text,
    saved_logged_at timestamp with time zone,
    CONSTRAINT goal_tasks_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT goal_tasks_note_not_blank_chk CHECK (((note IS NULL) OR (btrim(note) <> ''::text)))
);

COMMENT ON TABLE yawmi.goal_tasks IS 'مهام المستخدم؛ goal_ref فارغ لمهمة مستقلة (H-10)';

CREATE TABLE yawmi.habit_categories (
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    id uuid NOT NULL,
    name_ar text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT habit_categories_name_ar_check CHECK (((char_length(btrim(name_ar)) >= 1) AND (char_length(btrim(name_ar)) <= 60)))
);

CREATE TABLE yawmi.habit_logs (
    id uuid NOT NULL,
    habit_code text NOT NULL,
    day date NOT NULL,
    value numeric,
    status text,
    source text NOT NULL,
    event_id uuid,
    logged_at timestamp with time zone NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    note text,
    CONSTRAINT habit_logs_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT habit_logs_note_not_blank_chk CHECK (((note IS NULL) OR (btrim(note) <> ''::text))),
    CONSTRAINT habit_logs_status_check CHECK ((status = ANY (ARRAY['done'::text, 'skip'::text, 'vacation'::text, 'missed'::text])))
);

COMMENT ON COLUMN yawmi.habit_logs.source IS 'Device kind of the last writer (iphone, watch, web); not part of the key.';

CREATE TABLE yawmi.habit_reminders (
    id uuid NOT NULL,
    habit_code text NOT NULL,
    at_time time without time zone NOT NULL,
    weekday_mask smallint DEFAULT 127 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT habit_reminders_weekday_mask_check CHECK (((weekday_mask >= 1) AND (weekday_mask <= 127)))
);

CREATE TABLE yawmi.habits (
    code text NOT NULL,
    title_ar text NOT NULL,
    goal_ref text,
    outcome text,
    ac_ref text,
    kind text NOT NULL,
    unit text,
    target_per_period numeric NOT NULL,
    period text NOT NULL,
    schedule_kind text DEFAULT 'every_day'::text NOT NULL,
    weekday_mask smallint,
    every_n smallint,
    anchor_day date,
    anchor text,
    start_day date NOT NULL,
    end_day date,
    system boolean DEFAULT false NOT NULL,
    created_by text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    polarity text DEFAULT 'build'::text NOT NULL,
    identity_text text,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    category_id uuid,
    CONSTRAINT habits_abstain_daily_boolean_chk CHECK (((polarity = 'build'::text) OR ((kind = 'boolean'::text) AND (period = 'day'::text) AND (target_per_period = (1)::numeric)))),
    CONSTRAINT habits_anchor_check CHECK ((anchor = ANY (ARRAY['after_wake'::text, 'before_sleep'::text, 'free'::text]))),
    CONSTRAINT habits_created_by_check CHECK ((created_by = ANY (ARRAY['seed'::text, 'user'::text]))),
    CONSTRAINT habits_end_after_start_chk CHECK (((end_day IS NULL) OR (end_day >= start_day))),
    CONSTRAINT habits_every_n_anchor_chk CHECK (((schedule_kind <> 'every_n_days'::text) OR ((every_n IS NOT NULL) AND (anchor_day IS NOT NULL)))),
    CONSTRAINT habits_every_n_check CHECK ((every_n >= 2)),
    CONSTRAINT habits_identity_text_check CHECK ((char_length(identity_text) <= 300)),
    CONSTRAINT habits_kind_check CHECK ((kind = ANY (ARRAY['boolean'::text, 'count'::text, 'duration'::text]))),
    CONSTRAINT habits_outcome_check CHECK ((outcome ~ '^G-[0-9a-f]{8}$'::text)),
    CONSTRAINT habits_period_check CHECK ((period = ANY (ARRAY['day'::text, 'week'::text, 'month'::text]))),
    CONSTRAINT habits_period_schedule_chk CHECK (((period = 'day'::text) OR (schedule_kind = 'every_day'::text))),
    CONSTRAINT habits_polarity_check CHECK ((polarity = ANY (ARRAY['build'::text, 'abstain'::text]))),
    CONSTRAINT habits_schedule_kind_check CHECK ((schedule_kind = ANY (ARRAY['every_day'::text, 'weekdays'::text, 'every_n_days'::text]))),
    CONSTRAINT habits_target_per_period_check CHECK ((target_per_period > (0)::numeric)),
    CONSTRAINT habits_unit_check CHECK ((unit = ANY (ARRAY['session'::text, 'min'::text, 'hour'::text]))),
    CONSTRAINT habits_weekday_mask_check CHECK (((weekday_mask >= 1) AND (weekday_mask <= 127))),
    CONSTRAINT habits_weekdays_mask_chk CHECK (((schedule_kind <> 'weekdays'::text) OR (weekday_mask IS NOT NULL)))
);

COMMENT ON COLUMN yawmi.habits.weekday_mask IS 'Scheduled weekdays when schedule_kind = weekdays: bit 0 = Sunday ... bit 6 = Saturday.';

COMMENT ON COLUMN yawmi.habits.anchor_day IS 'Reference day for schedule_kind = every_n_days: due on anchor_day + k * every_n.';

COMMENT ON COLUMN yawmi.habits.anchor IS 'Execution cue (after waking, before sleep, free); not the every-N-days anchor.';

COMMENT ON COLUMN yawmi.habits.system IS 'Seeded from GOAL-2031.md: only anchor and reminders are editable on these.';

CREATE TABLE yawmi.import_items (
    id uuid NOT NULL,
    run_id uuid NOT NULL,
    table_name text NOT NULL,
    record_id text NOT NULL,
    external_id text,
    action text NOT NULL,
    incoming_row jsonb,
    previous_row jsonb,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT import_items_action_check CHECK ((action = ANY (ARRAY['insert'::text, 'update'::text, 'skip'::text, 'conflict'::text])))
);

CREATE TABLE yawmi.import_runs (
    id uuid NOT NULL,
    source text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_at timestamp with time zone,
    undone_at timestamp with time zone,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT import_runs_source_check CHECK ((source = 'mirror'::text))
);

CREATE TABLE yawmi.indicators (
    id uuid NOT NULL,
    subject_kind text NOT NULL,
    subject_ref text NOT NULL,
    title_ar text,
    source text NOT NULL,
    measure text NOT NULL,
    target numeric,
    period text NOT NULL,
    display text NOT NULL,
    reminder_time time without time zone,
    reminder_mask smallint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT indicators_display_check CHECK ((display = ANY (ARRAY['ring'::text, 'bar'::text, 'number'::text, 'sparkline'::text]))),
    CONSTRAINT indicators_measure_check CHECK ((measure = ANY (ARRAY['completion'::text, 'total'::text, 'avg_7d'::text, 'avg_30d'::text, 'strength'::text]))),
    CONSTRAINT indicators_period_check CHECK ((period = ANY (ARRAY['day'::text, 'week'::text, 'month'::text, 'cycle'::text, 'all'::text]))),
    CONSTRAINT indicators_reminder_mask_check CHECK (((reminder_mask >= 1) AND (reminder_mask <= 127))),
    CONSTRAINT indicators_reminder_pair_chk CHECK (((reminder_time IS NULL) = (reminder_mask IS NULL))),
    CONSTRAINT indicators_source_check CHECK ((source = ANY (ARRAY['habit_logs'::text, 'linked_habits'::text, 'milestones'::text, 'tasks'::text]))),
    CONSTRAINT indicators_subject_kind_check CHECK ((subject_kind = ANY (ARRAY['habit'::text, 'goal'::text]))),
    CONSTRAINT indicators_subject_shape_chk CHECK ((((subject_kind = 'habit'::text) AND (source = 'habit_logs'::text) AND (reminder_time IS NULL) AND (reminder_mask IS NULL)) OR ((subject_kind = 'goal'::text) AND (source = ANY (ARRAY['linked_habits'::text, 'milestones'::text, 'tasks'::text])) AND (measure = 'completion'::text)))),
    CONSTRAINT indicators_target_check CHECK ((target > (0)::numeric))
);

CREATE TABLE yawmi.journal_entries (
    day date NOT NULL,
    part text NOT NULL,
    answers jsonb NOT NULL,
    event_id uuid,
    logged_at timestamp with time zone NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT journal_entries_part_check CHECK ((part = ANY (ARRAY['morning'::text, 'evening'::text])))
);

CREATE TABLE yawmi.kpi_readings (
    id uuid NOT NULL,
    kpi_code text NOT NULL,
    reading_date date NOT NULL,
    value numeric NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.kpis (
    code text NOT NULL,
    name text NOT NULL,
    unit text NOT NULL,
    direction text NOT NULL,
    target numeric,
    target_low numeric,
    target_high numeric,
    frequency text NOT NULL,
    goal_code text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.milestone_cards (
    milestone_id uuid NOT NULL,
    card_id uuid NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.milestones (
    id uuid NOT NULL,
    title text NOT NULL,
    outcome text,
    cycle_no smallint,
    due_date date,
    done boolean DEFAULT false NOT NULL,
    done_at timestamp with time zone,
    criterion text,
    evidence text,
    external_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.mood_logs (
    day date NOT NULL,
    score smallint NOT NULL,
    feelings jsonb DEFAULT '[]'::jsonb NOT NULL,
    activities jsonb DEFAULT '[]'::jsonb NOT NULL,
    event_id uuid,
    logged_at timestamp with time zone NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT mood_logs_activities_check CHECK ((jsonb_typeof(activities) = 'array'::text)),
    CONSTRAINT mood_logs_feelings_check CHECK ((jsonb_typeof(feelings) = 'array'::text)),
    CONSTRAINT mood_logs_score_check CHECK (((score >= 1) AND (score <= 5)))
);

CREATE TABLE yawmi.notice_sends (
    kind text NOT NULL,
    ref text NOT NULL,
    day date NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.outcomes (
    code text NOT NULL,
    title text NOT NULL,
    track text NOT NULL,
    target_date date NOT NULL,
    acceptance text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    domain text,
    "position" integer DEFAULT 0 NOT NULL,
    external_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    description text,
    CONSTRAINT outcomes_code_chk CHECK ((code ~ '^G-[0-9a-f]{8}$'::text)),
    CONSTRAINT outcomes_description_chk CHECK (((description IS NULL) OR (char_length(description) <= 2000))),
    CONSTRAINT outcomes_domain_check CHECK ((domain = ANY (ARRAY['career'::text, 'health'::text, 'mind'::text, 'science'::text])))
);

CREATE TABLE yawmi.pairing_codes (
    code text NOT NULL,
    kind text,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.push_subscriptions (
    endpoint text NOT NULL,
    device_id uuid,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_ok_at timestamp with time zone,
    retry_after timestamp with time zone,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.reminder_sends (
    reminder_id uuid NOT NULL,
    day date NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL
);

CREATE TABLE yawmi.schema_migrations (
    filename text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE yawmi.sync_cursor (
    device_id uuid NOT NULL,
    stream text NOT NULL,
    cursor_at timestamp with time zone,
    cursor_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE yawmi.user_settings (
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT yawmi.tenant_id() NOT NULL,
    CONSTRAINT user_settings_calendar_check CHECK ((((key <> 'time_zone'::text) OR ((jsonb_typeof(value) = 'string'::text) AND ((char_length((value #>> '{}'::text[])) >= 1) AND (char_length((value #>> '{}'::text[])) <= 64)))) AND ((key <> 'week_start'::text) OR (value = ANY (ARRAY['"sat"'::jsonb, '"sun"'::jsonb, '"mon"'::jsonb])))))
);

COMMENT ON CONSTRAINT user_settings_calendar_check ON yawmi.user_settings IS 'المنطقة الزمنية وبداية الأسبوع: نص IANA حتى 64 محرفاً، وأحد sat وsun وmon';

CREATE TABLE yawmi.users (
    id uuid NOT NULL,
    auth_sub uuid,
    email text,
    is_owner boolean DEFAULT false NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    deletion_requested_at timestamp with time zone,
    CONSTRAINT users_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text, 'deleting'::text])))
);

COMMENT ON COLUMN yawmi.users.deletion_requested_at IS 'متى طُلب حذف الحساب؛ يوجد مع الحالة deleting';

ALTER TABLE ONLY yawmi.ai_consents
    ADD CONSTRAINT ai_consents_pkey PRIMARY KEY (user_id, provider);

ALTER TABLE ONLY yawmi.ai_insights
    ADD CONSTRAINT ai_insights_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.ai_memory
    ADD CONSTRAINT ai_memory_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.ai_usage
    ADD CONSTRAINT ai_usage_pkey PRIMARY KEY (user_id, bucket, day);

ALTER TABLE ONLY yawmi.breath_sessions
    ADD CONSTRAINT breath_sessions_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.card_outcomes
    ADD CONSTRAINT card_outcomes_pkey PRIMARY KEY (user_id, card_id, outcome);

ALTER TABLE ONLY yawmi.cards
    ADD CONSTRAINT cards_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.cycles
    ADD CONSTRAINT cycles_pkey PRIMARY KEY (user_id, cycle_no);

ALTER TABLE ONLY yawmi.daily_metrics
    ADD CONSTRAINT daily_metrics_pkey PRIMARY KEY (user_id, day);

ALTER TABLE ONLY yawmi.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY yawmi.devices
    ADD CONSTRAINT devices_user_id_id_key UNIQUE (user_id, id);

ALTER TABLE ONLY yawmi.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.focus_plans
    ADD CONSTRAINT focus_plans_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.focus_sessions
    ADD CONSTRAINT focus_sessions_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.goal_changes
    ADD CONSTRAINT goal_changes_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.goal_child_weights
    ADD CONSTRAINT goal_child_weights_pkey PRIMARY KEY (user_id, outcome, card_id);

ALTER TABLE ONLY yawmi.goal_ref_map
    ADD CONSTRAINT goal_ref_map_pkey PRIMARY KEY (user_id, old_ref);

ALTER TABLE ONLY yawmi.goal_tasks
    ADD CONSTRAINT goal_tasks_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.habit_categories
    ADD CONSTRAINT habit_categories_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.habit_logs
    ADD CONSTRAINT habit_logs_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.habit_logs
    ADD CONSTRAINT habit_logs_user_id_habit_code_day_key UNIQUE (user_id, habit_code, day);

ALTER TABLE ONLY yawmi.habit_reminders
    ADD CONSTRAINT habit_reminders_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.habits
    ADD CONSTRAINT habits_pkey PRIMARY KEY (user_id, code);

ALTER TABLE ONLY yawmi.import_items
    ADD CONSTRAINT import_items_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.import_runs
    ADD CONSTRAINT import_runs_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.indicators
    ADD CONSTRAINT indicators_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.indicators
    ADD CONSTRAINT indicators_user_id_subject_kind_subject_ref_key UNIQUE (user_id, subject_kind, subject_ref);

ALTER TABLE ONLY yawmi.journal_entries
    ADD CONSTRAINT journal_entries_pkey PRIMARY KEY (user_id, day, part);

ALTER TABLE ONLY yawmi.kpi_readings
    ADD CONSTRAINT kpi_readings_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.kpi_readings
    ADD CONSTRAINT kpi_readings_user_id_kpi_code_reading_date_source_key UNIQUE (user_id, kpi_code, reading_date, source);

ALTER TABLE ONLY yawmi.kpis
    ADD CONSTRAINT kpis_pkey PRIMARY KEY (user_id, code);

ALTER TABLE ONLY yawmi.milestone_cards
    ADD CONSTRAINT milestone_cards_pkey PRIMARY KEY (user_id, milestone_id, card_id);

ALTER TABLE ONLY yawmi.milestones
    ADD CONSTRAINT milestones_pkey PRIMARY KEY (user_id, id);

ALTER TABLE ONLY yawmi.mood_logs
    ADD CONSTRAINT mood_logs_pkey PRIMARY KEY (user_id, day);

ALTER TABLE ONLY yawmi.notice_sends
    ADD CONSTRAINT notice_sends_pkey PRIMARY KEY (user_id, kind, ref, day);

ALTER TABLE ONLY yawmi.outcomes
    ADD CONSTRAINT outcomes_pkey PRIMARY KEY (user_id, code);

ALTER TABLE ONLY yawmi.pairing_codes
    ADD CONSTRAINT pairing_codes_pkey PRIMARY KEY (code);

ALTER TABLE ONLY yawmi.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (endpoint);

ALTER TABLE ONLY yawmi.reminder_sends
    ADD CONSTRAINT reminder_sends_pkey PRIMARY KEY (user_id, reminder_id, day);

ALTER TABLE ONLY yawmi.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (filename);

ALTER TABLE ONLY yawmi.sync_cursor
    ADD CONSTRAINT sync_cursor_pkey PRIMARY KEY (device_id, stream);

ALTER TABLE ONLY yawmi.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id, key);

ALTER TABLE ONLY yawmi.users
    ADD CONSTRAINT users_auth_sub_key UNIQUE (auth_sub);

ALTER TABLE ONLY yawmi.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

CREATE INDEX ai_insights_kind_day_idx ON yawmi.ai_insights USING btree (user_id, kind, day);

CREATE INDEX breath_sessions_day_idx ON yawmi.breath_sessions USING btree (user_id, day);

CREATE UNIQUE INDEX cards_external_id_uidx ON yawmi.cards USING btree (user_id, external_id) WHERE (external_id IS NOT NULL);

CREATE INDEX events_occurred_at_idx ON yawmi.events USING btree (user_id, occurred_at);

CREATE INDEX events_received_at_idx ON yawmi.events USING btree (user_id, received_at, id);

CREATE INDEX events_type_occurred_at_idx ON yawmi.events USING btree (user_id, type, occurred_at);

CREATE INDEX focus_sessions_day_idx ON yawmi.focus_sessions USING btree (user_id, day);

CREATE INDEX goal_changes_at_idx ON yawmi.goal_changes USING btree (user_id, at DESC);

CREATE INDEX goal_changes_live_field_idx ON yawmi.goal_changes USING btree (user_id, target_kind, target_id, field, at, id) WHERE (undone_at IS NULL);

COMMENT ON INDEX yawmi.goal_changes_live_field_idx IS 'فهرس تغييرات الأهداف غير المتراجَع عنها بحسب الحقل: يجعل فحص "قابل للتراجع" بحثاً واحداً';

CREATE INDEX goal_changes_target_at_idx ON yawmi.goal_changes USING btree (user_id, target_kind, target_id, at DESC);

CREATE INDEX goal_tasks_goal_ref_idx ON yawmi.goal_tasks USING btree (user_id, goal_ref);

CREATE INDEX goal_tasks_open_due_idx ON yawmi.goal_tasks USING btree (user_id, due_day) WHERE ((archived_at IS NULL) AND (done_at IS NULL));

CREATE INDEX goal_tasks_position_idx ON yawmi.goal_tasks USING btree (user_id, goal_ref, "position");

COMMENT ON INDEX yawmi.goal_tasks_position_idx IS 'فهرس مواضع مهام الهدف الواحد: أكبر موضع لهدف بحث واحد عكسي';

CREATE INDEX goal_tasks_standalone_position_idx ON yawmi.goal_tasks USING btree (user_id, "position") WHERE (goal_ref IS NULL);

COMMENT ON INDEX yawmi.goal_tasks_standalone_position_idx IS 'فهرس مواضع المهام المستقلة: أكبر موضع بحث واحد عكسي';

CREATE UNIQUE INDEX habit_categories_name_uidx ON yawmi.habit_categories USING btree (user_id, lower(btrim(name_ar))) WHERE (archived_at IS NULL);

CREATE INDEX habit_logs_day_idx ON yawmi.habit_logs USING btree (user_id, day);

CREATE INDEX habit_reminders_habit_code_idx ON yawmi.habit_reminders USING btree (user_id, habit_code);

CREATE INDEX habits_category_idx ON yawmi.habits USING btree (user_id, category_id) WHERE (category_id IS NOT NULL);

CREATE INDEX import_items_run_id_idx ON yawmi.import_items USING btree (user_id, run_id);

CREATE UNIQUE INDEX milestones_external_id_uidx ON yawmi.milestones USING btree (user_id, external_id) WHERE (external_id IS NOT NULL);

CREATE UNIQUE INDEX outcomes_external_id_uidx ON yawmi.outcomes USING btree (user_id, external_id) WHERE (external_id IS NOT NULL);

CREATE INDEX push_subscriptions_device_id_idx ON yawmi.push_subscriptions USING btree (user_id, device_id);

CREATE UNIQUE INDEX users_one_owner_uidx ON yawmi.users USING btree ((true)) WHERE is_owner;

ALTER TABLE ONLY yawmi.ai_consents
    ADD CONSTRAINT ai_consents_device_id_fk FOREIGN KEY (user_id, device_id) REFERENCES yawmi.devices(user_id, id);

ALTER TABLE ONLY yawmi.ai_consents
    ADD CONSTRAINT ai_consents_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.ai_insights
    ADD CONSTRAINT ai_insights_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.ai_memory
    ADD CONSTRAINT ai_memory_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.ai_usage
    ADD CONSTRAINT ai_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.breath_sessions
    ADD CONSTRAINT breath_sessions_device_id_fk FOREIGN KEY (user_id, device_id) REFERENCES yawmi.devices(user_id, id);

ALTER TABLE ONLY yawmi.breath_sessions
    ADD CONSTRAINT breath_sessions_event_id_fk FOREIGN KEY (user_id, event_id) REFERENCES yawmi.events(user_id, id);

ALTER TABLE ONLY yawmi.breath_sessions
    ADD CONSTRAINT breath_sessions_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.card_outcomes
    ADD CONSTRAINT card_outcomes_card_id_fk FOREIGN KEY (user_id, card_id) REFERENCES yawmi.cards(user_id, id);

ALTER TABLE ONLY yawmi.card_outcomes
    ADD CONSTRAINT card_outcomes_outcome_fk FOREIGN KEY (user_id, outcome) REFERENCES yawmi.outcomes(user_id, code);

ALTER TABLE ONLY yawmi.card_outcomes
    ADD CONSTRAINT card_outcomes_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.cards
    ADD CONSTRAINT cards_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.cycles
    ADD CONSTRAINT cycles_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.daily_metrics
    ADD CONSTRAINT daily_metrics_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.devices
    ADD CONSTRAINT devices_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.events
    ADD CONSTRAINT events_device_id_fk FOREIGN KEY (user_id, device_id) REFERENCES yawmi.devices(user_id, id);

ALTER TABLE ONLY yawmi.events
    ADD CONSTRAINT events_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.focus_plans
    ADD CONSTRAINT focus_plans_habit_code_fk FOREIGN KEY (user_id, habit_code) REFERENCES yawmi.habits(user_id, code);

ALTER TABLE ONLY yawmi.focus_plans
    ADD CONSTRAINT focus_plans_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.focus_sessions
    ADD CONSTRAINT focus_sessions_device_id_fk FOREIGN KEY (user_id, device_id) REFERENCES yawmi.devices(user_id, id);

ALTER TABLE ONLY yawmi.focus_sessions
    ADD CONSTRAINT focus_sessions_event_id_fk FOREIGN KEY (user_id, event_id) REFERENCES yawmi.events(user_id, id);

ALTER TABLE ONLY yawmi.focus_sessions
    ADD CONSTRAINT focus_sessions_habit_code_fk FOREIGN KEY (user_id, habit_code) REFERENCES yawmi.habits(user_id, code);

ALTER TABLE ONLY yawmi.focus_sessions
    ADD CONSTRAINT focus_sessions_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.goal_changes
    ADD CONSTRAINT goal_changes_device_id_fk FOREIGN KEY (user_id, device_id) REFERENCES yawmi.devices(user_id, id);

ALTER TABLE ONLY yawmi.goal_changes
    ADD CONSTRAINT goal_changes_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.goal_child_weights
    ADD CONSTRAINT goal_child_weights_card_fk FOREIGN KEY (user_id, card_id) REFERENCES yawmi.cards(user_id, id);

ALTER TABLE ONLY yawmi.goal_child_weights
    ADD CONSTRAINT goal_child_weights_outcome_fk FOREIGN KEY (user_id, outcome) REFERENCES yawmi.outcomes(user_id, code);

ALTER TABLE ONLY yawmi.goal_child_weights
    ADD CONSTRAINT goal_child_weights_user_id_fkey FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.goal_ref_map
    ADD CONSTRAINT goal_ref_map_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.goal_tasks
    ADD CONSTRAINT goal_tasks_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.habit_categories
    ADD CONSTRAINT habit_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.habit_logs
    ADD CONSTRAINT habit_logs_event_id_fk FOREIGN KEY (user_id, event_id) REFERENCES yawmi.events(user_id, id);

ALTER TABLE ONLY yawmi.habit_logs
    ADD CONSTRAINT habit_logs_habit_code_fk FOREIGN KEY (user_id, habit_code) REFERENCES yawmi.habits(user_id, code);

ALTER TABLE ONLY yawmi.habit_logs
    ADD CONSTRAINT habit_logs_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.habit_reminders
    ADD CONSTRAINT habit_reminders_habit_code_fk FOREIGN KEY (user_id, habit_code) REFERENCES yawmi.habits(user_id, code);

ALTER TABLE ONLY yawmi.habit_reminders
    ADD CONSTRAINT habit_reminders_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.habits
    ADD CONSTRAINT habits_category_id_fk FOREIGN KEY (user_id, category_id) REFERENCES yawmi.habit_categories(user_id, id);

ALTER TABLE ONLY yawmi.habits
    ADD CONSTRAINT habits_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.import_items
    ADD CONSTRAINT import_items_run_id_fk FOREIGN KEY (user_id, run_id) REFERENCES yawmi.import_runs(user_id, id);

ALTER TABLE ONLY yawmi.import_items
    ADD CONSTRAINT import_items_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.import_runs
    ADD CONSTRAINT import_runs_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.indicators
    ADD CONSTRAINT indicators_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.journal_entries
    ADD CONSTRAINT journal_entries_event_id_fk FOREIGN KEY (user_id, event_id) REFERENCES yawmi.events(user_id, id);

ALTER TABLE ONLY yawmi.journal_entries
    ADD CONSTRAINT journal_entries_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.kpi_readings
    ADD CONSTRAINT kpi_readings_kpi_code_fk FOREIGN KEY (user_id, kpi_code) REFERENCES yawmi.kpis(user_id, code);

ALTER TABLE ONLY yawmi.kpi_readings
    ADD CONSTRAINT kpi_readings_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.kpis
    ADD CONSTRAINT kpis_goal_code_fk FOREIGN KEY (user_id, goal_code) REFERENCES yawmi.outcomes(user_id, code);

ALTER TABLE ONLY yawmi.kpis
    ADD CONSTRAINT kpis_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.milestone_cards
    ADD CONSTRAINT milestone_cards_card_id_fk FOREIGN KEY (user_id, card_id) REFERENCES yawmi.cards(user_id, id);

ALTER TABLE ONLY yawmi.milestone_cards
    ADD CONSTRAINT milestone_cards_milestone_id_fk FOREIGN KEY (user_id, milestone_id) REFERENCES yawmi.milestones(user_id, id);

ALTER TABLE ONLY yawmi.milestone_cards
    ADD CONSTRAINT milestone_cards_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.milestones
    ADD CONSTRAINT milestones_cycle_no_fk FOREIGN KEY (user_id, cycle_no) REFERENCES yawmi.cycles(user_id, cycle_no);

ALTER TABLE ONLY yawmi.milestones
    ADD CONSTRAINT milestones_outcome_fk FOREIGN KEY (user_id, outcome) REFERENCES yawmi.outcomes(user_id, code);

ALTER TABLE ONLY yawmi.milestones
    ADD CONSTRAINT milestones_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.mood_logs
    ADD CONSTRAINT mood_logs_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.notice_sends
    ADD CONSTRAINT notice_sends_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.outcomes
    ADD CONSTRAINT outcomes_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.pairing_codes
    ADD CONSTRAINT pairing_codes_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.push_subscriptions
    ADD CONSTRAINT push_subscriptions_device_id_fk FOREIGN KEY (user_id, device_id) REFERENCES yawmi.devices(user_id, id);

ALTER TABLE ONLY yawmi.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.reminder_sends
    ADD CONSTRAINT reminder_sends_reminder_id_fk FOREIGN KEY (user_id, reminder_id) REFERENCES yawmi.habit_reminders(user_id, id);

ALTER TABLE ONLY yawmi.reminder_sends
    ADD CONSTRAINT reminder_sends_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE ONLY yawmi.sync_cursor
    ADD CONSTRAINT sync_cursor_device_id_fkey FOREIGN KEY (device_id) REFERENCES yawmi.devices(id);

ALTER TABLE ONLY yawmi.user_settings
    ADD CONSTRAINT user_settings_user_id_fk FOREIGN KEY (user_id) REFERENCES yawmi.users(id);

ALTER TABLE yawmi.ai_consents ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.ai_insights ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.ai_memory ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.ai_usage ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.breath_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.card_outcomes ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.cards ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.cycles ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.daily_metrics ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.devices ENABLE ROW LEVEL SECURITY;

CREATE POLICY devices_account_delete ON yawmi.devices FOR DELETE TO yawmi_account_delete USING ((user_id = yawmi.tenant_id()));

CREATE POLICY devices_account_select ON yawmi.devices FOR SELECT TO yawmi_account_delete USING ((user_id = yawmi.tenant_id()));

CREATE POLICY devices_auth ON yawmi.devices TO yawmi_api USING (true) WITH CHECK (true);

CREATE POLICY devices_tenant ON yawmi.devices TO yawmi_user USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

ALTER TABLE yawmi.events ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.focus_plans ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.focus_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.goal_changes ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.goal_child_weights ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.goal_ref_map ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.goal_tasks ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.habit_categories ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.habit_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.habit_reminders ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.habits ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.import_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.import_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.indicators ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.journal_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.kpi_readings ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.kpis ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.milestone_cards ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.milestones ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.mood_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.notice_sends ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.outcomes ENABLE ROW LEVEL SECURITY;

CREATE POLICY push_release ON yawmi.push_subscriptions TO yawmi_push_release USING ((user_id = yawmi.tenant_id()));

ALTER TABLE yawmi.push_subscriptions ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.reminder_sends ENABLE ROW LEVEL SECURITY;

ALTER TABLE yawmi.sync_cursor ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON yawmi.ai_consents USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.ai_insights USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.ai_memory USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.ai_usage USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.breath_sessions USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.card_outcomes USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.cards USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.cycles USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.daily_metrics USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.events USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.focus_plans USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.focus_sessions USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.goal_changes USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.goal_child_weights USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.goal_ref_map USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.goal_tasks USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.habit_categories USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.habit_logs USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.habit_reminders USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.habits USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.import_items USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.import_runs USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.indicators USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.journal_entries USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.kpi_readings USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.kpis USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.milestone_cards USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.milestones USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.mood_logs USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.notice_sends USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.outcomes USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.push_subscriptions USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.reminder_sends USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

CREATE POLICY tenant_rows ON yawmi.sync_cursor USING ((device_id IN ( SELECT d.id
   FROM yawmi.devices d))) WITH CHECK ((device_id IN ( SELECT d.id
   FROM yawmi.devices d)));

CREATE POLICY tenant_rows ON yawmi.user_settings USING ((user_id = yawmi.tenant_id())) WITH CHECK ((user_id = yawmi.tenant_id()));

ALTER TABLE yawmi.user_settings ENABLE ROW LEVEL SECURITY;

-- The two security-definer functions run as their own NOLOGIN owners, as 0005 and 0015 leave them.
ALTER FUNCTION yawmi.release_push_endpoint(text) OWNER TO yawmi_push_release;
ALTER FUNCTION yawmi.account_data_tables() OWNER TO yawmi_account_delete;
ALTER FUNCTION yawmi.delete_my_account() OWNER TO yawmi_account_delete;

-- ---------------------------------------------------------------------------
-- 3. Rows the migrations seed: the ledger, and the reserved owner row of 0005
-- ---------------------------------------------------------------------------

INSERT INTO yawmi.schema_migrations (filename) VALUES
  ('0001_yawmi_schema.sql'),
  ('0002_yawmi_role.sql'),
  ('0003_yawmi_web.sql'),
  ('0004_local_goals.sql'),
  ('0005_accounts_tenancy.sql'),
  ('0006_owner_only_mirror.sql'),
  ('0007_tasks_notes_categories.sql'),
  ('0008_custom_outcomes.sql'),
  ('0009_goal_child_weights.sql'),
  ('0010_post_conversion.sql'),
  ('0012_user_calendar.sql'),
  ('0013_breath_kind.sql'),
  ('0015_account_deletion.sql'),
  ('0016_push_release_own_only.sql'),
  ('0017_probe_indexes.sql'),
  ('0019_ai_usage.sql'),
  ('0020_account_deletion_grants.sql')
ON CONFLICT DO NOTHING;

INSERT INTO yawmi.users (id, is_owner) VALUES ('00000000-0000-7000-8000-000000000001', TRUE)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Database access: nobody connects by default (current_database(), never a literal name)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete', current_database()
  );
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Grants (idempotent; the part `yawmi-admin migrate` re-applies). No default privileges and
--    no sequences exist in schema yawmi today.
--    Order: revoke all, schema usage, tables, sequences, functions, memberships.
-- ---------------------------------------------------------------------------

REVOKE ALL ON ALL TABLES IN SCHEMA yawmi FROM yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA yawmi FROM yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;
REVOKE ALL ON FUNCTION yawmi.release_push_endpoint(text) FROM public, yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;
REVOKE ALL ON FUNCTION yawmi.account_data_tables() FROM public, yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;
REVOKE ALL ON FUNCTION yawmi.delete_my_account() FROM public, yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;
REVOKE ALL ON SCHEMA yawmi FROM yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;

GRANT USAGE ON SCHEMA yawmi TO yawmi_api, yawmi_user, yawmi_push_release, yawmi_account_delete;

-- yawmi_api keeps the system paths only: device auth, pairing and the accounts tables. Every
-- owned table is reached through yawmi_user (TenantPool).
GRANT SELECT, INSERT, UPDATE ON yawmi.devices TO yawmi_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON yawmi.users, yawmi.pairing_codes TO yawmi_api;

-- yawmi_user, the tenant role.
GRANT SELECT, INSERT, UPDATE ON
yawmi.ai_consents,
yawmi.ai_insights,
yawmi.ai_usage,
yawmi.breath_sessions,
yawmi.daily_metrics,
yawmi.events,
yawmi.focus_plans,
yawmi.focus_sessions,
yawmi.goal_changes,
yawmi.goal_tasks,
yawmi.habit_categories,
yawmi.habit_logs,
yawmi.habit_reminders,
yawmi.habits,
yawmi.import_items,
yawmi.import_runs,
yawmi.journal_entries,
yawmi.mood_logs,
yawmi.notice_sends,
yawmi.reminder_sends,
yawmi.sync_cursor,
yawmi.user_settings
TO yawmi_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON
yawmi.ai_memory,
yawmi.card_outcomes,
yawmi.cards,
yawmi.cycles,
yawmi.goal_child_weights,
yawmi.goal_ref_map,
yawmi.indicators,
yawmi.kpi_readings,
yawmi.kpis,
yawmi.milestone_cards,
yawmi.milestones,
yawmi.outcomes,
yawmi.push_subscriptions
TO yawmi_user;
-- the push store locks the device row (FOR UPDATE needs UPDATE on a column)
GRANT SELECT ON yawmi.devices TO yawmi_user;
GRANT UPDATE (revoked_at) ON yawmi.devices TO yawmi_user;

-- the release function's owner: one table, two privileges
GRANT SELECT, DELETE ON yawmi.push_subscriptions TO yawmi_push_release;

-- the account-deletion function's owner (0015, 0020): read the owner column, delete the rows
GRANT DELETE ON
yawmi.ai_consents,
yawmi.ai_insights,
yawmi.ai_memory,
yawmi.ai_usage,
yawmi.breath_sessions,
yawmi.card_outcomes,
yawmi.cards,
yawmi.cycles,
yawmi.daily_metrics,
yawmi.devices,
yawmi.events,
yawmi.focus_plans,
yawmi.focus_sessions,
yawmi.goal_changes,
yawmi.goal_child_weights,
yawmi.goal_ref_map,
yawmi.goal_tasks,
yawmi.habit_categories,
yawmi.habit_logs,
yawmi.habit_reminders,
yawmi.habits,
yawmi.import_items,
yawmi.import_runs,
yawmi.indicators,
yawmi.journal_entries,
yawmi.kpi_readings,
yawmi.kpis,
yawmi.milestone_cards,
yawmi.milestones,
yawmi.mood_logs,
yawmi.notice_sends,
yawmi.outcomes,
yawmi.pairing_codes,
yawmi.push_subscriptions,
yawmi.reminder_sends,
yawmi.sync_cursor,
yawmi.user_settings
TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.ai_consents TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.ai_insights TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.ai_memory TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.ai_usage TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.breath_sessions TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.card_outcomes TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.cards TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.cycles TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.daily_metrics TO yawmi_account_delete;
GRANT SELECT (id, user_id) ON yawmi.devices TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.events TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.focus_plans TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.focus_sessions TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.goal_changes TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.goal_child_weights TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.goal_ref_map TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.goal_tasks TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.habit_categories TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.habit_logs TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.habit_reminders TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.habits TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.import_items TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.import_runs TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.indicators TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.journal_entries TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.kpi_readings TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.kpis TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.milestone_cards TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.milestones TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.mood_logs TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.notice_sends TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.outcomes TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.pairing_codes TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.push_subscriptions TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.reminder_sends TO yawmi_account_delete;
GRANT SELECT (device_id) ON yawmi.sync_cursor TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.user_settings TO yawmi_account_delete;
GRANT SELECT (id, is_owner, status) ON yawmi.users TO yawmi_account_delete;

-- (no sequences)

GRANT EXECUTE ON FUNCTION yawmi.release_push_endpoint(text) TO yawmi_push_release, yawmi_user;
GRANT EXECUTE ON FUNCTION yawmi.account_data_tables() TO yawmi_account_delete;
GRANT EXECUTE ON FUNCTION yawmi.delete_my_account() TO yawmi_account_delete, yawmi_user;

-- yawmi_api switches to the tenant role in every tenant transaction (set_config('role', ...)).
-- INHERIT FALSE: the membership lets it switch (SET), and lends it neither the tenant role's
-- privileges nor its devices policy. Through EXECUTE because the SQL linter does not parse the
-- Postgres 16 membership options.
DO $$
BEGIN
  EXECUTE 'GRANT yawmi_user TO yawmi_api WITH INHERIT FALSE, SET TRUE';
END
$$;

COMMIT;
