-- 0025_appointments.sql: the appointments of the calendar, and the time and alerts of a task.
--
-- Why (V2-P10, v2 note 3). The calendar adds things of its own: an appointment with a start, an
-- end or a whole day, a note and up to two alerts (Apple's «Alert» and «2nd Alert», each a number
-- of minutes before, 0 being at the time). A task gains a due time and the same two alerts.
-- Spec: .superpowers/team/tasks/V2-P10.md. The table is `appointments`, not `events`: that name
-- is the sync event log (api/yawmi/events).
--
-- What.
-- * yawmi.appointments: an owned table (user_id, tenant_rows from this first migration). The id
--   is the client's UUIDv7, so a resent create is a no-op (ON CONFLICT (user_id, id) DO NOTHING).
--   An appointment is never removed by its user: `deleted_at` hides it (soft delete), so a resent
--   create of a deleted id cannot bring it back. An all-day appointment keeps the instants of its
--   local midnights as the client sent them (starts_at at the first day, ends_at at the day after
--   the last); the calendar reads its days in the zone it was made in (`tz`).
-- * yawmi.goal_tasks.due_time (a wall-clock time on due_day, optional) and alert_minutes.
--
-- Guards. A title of 1 to 120 characters that is not blank; ends_at after starts_at; a note of at
-- most 500 characters that is not blank; at most two alerts, distinct, none NULL, each from 0 to
-- 40320 minutes (four weeks). A task's time and alerts need its due day.
--
-- Grants. SELECT, INSERT and UPDATE for yawmi_user and NO DELETE: deletion is an UPDATE of
-- deleted_at, and the account deletion empties the table through its own role
-- (yawmi_account_delete: DELETE and SELECT (user_id), as 0020 grants the others). The backup
-- reads it (yawmi_backup). Nothing for yawmi_api.
--
-- Rollback: api/db/migrations/down/0025_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0025_appointments.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS yawmi.appointments (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  id uuid NOT NULL,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT FALSE,
  -- the IANA zone the appointment was made in: the zone its all-day dates are read in
  tz text NOT NULL DEFAULT 'Asia/Riyadh',
  note text,
  alert_minutes integer[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (user_id, id),
  CONSTRAINT appointments_title_chk CHECK (
    char_length(title) <= 120 AND btrim(title) <> ''
  ),
  CONSTRAINT appointments_span_chk CHECK (ends_at > starts_at),
  CONSTRAINT appointments_tz_chk CHECK (char_length(tz) BETWEEN 1 AND 64),
  CONSTRAINT appointments_note_chk CHECK (
    note IS NULL OR (char_length(note) <= 500 AND btrim(note) <> '')
  ),
  CONSTRAINT appointments_alerts_chk CHECK (
    cardinality(alert_minutes) <= 2
    AND coalesce(array_ndims(alert_minutes), 1) = 1
    AND coalesce(array_lower(alert_minutes, 1), 1) = 1
    AND array_position(alert_minutes, NULL) IS NULL
    AND 0 <= all(alert_minutes)
    AND 40320 >= all(alert_minutes)
    AND (cardinality(alert_minutes) < 2 OR alert_minutes[1] <> alert_minutes[2])
  )
);

-- the calendar's reads: a user's live appointments by start (range overlap and the paged list)
CREATE INDEX IF NOT EXISTS appointments_live_starts_idx
ON yawmi.appointments (user_id, starts_at, id)
WHERE deleted_at IS NULL;

ALTER TABLE yawmi.appointments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_rows ON yawmi.appointments;
CREATE POLICY tenant_rows ON yawmi.appointments FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

REVOKE ALL ON yawmi.appointments FROM yawmi_api, yawmi_user;
GRANT SELECT, INSERT, UPDATE ON yawmi.appointments TO yawmi_user;
GRANT DELETE ON yawmi.appointments TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.appointments TO yawmi_account_delete;
GRANT SELECT ON yawmi.appointments TO yawmi_backup;

COMMENT ON TABLE yawmi.appointments IS
'مواعيد التقويم: عنوان وبداية ونهاية أو يوم كامل، وملاحظة وتنبيهان؛ الحذف بـdeleted_at (V2-P10)';

-- A task's due time and alerts. Existing rows get no time and no alert.
ALTER TABLE yawmi.goal_tasks
ADD COLUMN IF NOT EXISTS due_time time,
ADD COLUMN IF NOT EXISTS alert_minutes integer[] NOT NULL DEFAULT '{}';

ALTER TABLE yawmi.goal_tasks
DROP CONSTRAINT IF EXISTS goal_tasks_due_time_chk,
DROP CONSTRAINT IF EXISTS goal_tasks_alerts_chk;

ALTER TABLE yawmi.goal_tasks
ADD CONSTRAINT goal_tasks_due_time_chk CHECK (due_time IS NULL OR due_day IS NOT NULL),
ADD CONSTRAINT goal_tasks_alerts_chk CHECK (
  (cardinality(alert_minutes) = 0 OR due_day IS NOT NULL)
  AND cardinality(alert_minutes) <= 2
  AND coalesce(array_ndims(alert_minutes), 1) = 1
  AND coalesce(array_lower(alert_minutes, 1), 1) = 1
  AND array_position(alert_minutes, NULL) IS NULL
  AND 0 <= all(alert_minutes)
  AND 40320 >= all(alert_minutes)
  AND (cardinality(alert_minutes) < 2 OR alert_minutes[1] <> alert_minutes[2])
);

COMMIT;
