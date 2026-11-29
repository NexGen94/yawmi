-- 0007_tasks_notes_categories.sql: standalone tasks, completion notes, and habit categories.
--
-- Extends yawmi.goal_tasks (goal_ref nullable, note, saved_logged_at, partial open/due index),
-- adds note to yawmi.habit_logs, creates the owned table yawmi.habit_categories with RLS and
-- per-user name uniqueness, and links yawmi.habits.category_id via a composite foreign key.
--
-- Design: .superpowers/team/specs/H-10-tasks-notes-categories.md (with rulings L-10 and
-- multi-user tenancy per 0005_accounts_tenancy.sql).
--
-- Requires: 0001, 0003, 0005. Runs on a populated database in one transaction.
-- Rollback: api/db/migrations/down/0007_down.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Standalone tasks and notes on goal_tasks
-- ---------------------------------------------------------------------------

ALTER TABLE yawmi.goal_tasks
ALTER COLUMN goal_ref DROP NOT NULL;

ALTER TABLE yawmi.goal_tasks
ADD COLUMN note text CHECK (note IS NULL OR char_length(note) <= 500),
ADD COLUMN saved_logged_at timestamptz,
ADD CONSTRAINT goal_tasks_note_not_blank_chk CHECK (note IS NULL OR btrim(note) <> '');

CREATE INDEX goal_tasks_open_due_idx ON yawmi.goal_tasks (user_id, due_day)
WHERE archived_at IS NULL AND done_at IS NULL;

COMMENT ON TABLE yawmi.goal_tasks IS 'مهام المستخدم؛ goal_ref فارغ لمهمة مستقلة (H-10)';

-- ---------------------------------------------------------------------------
-- 2. Completion notes on habit_logs
-- ---------------------------------------------------------------------------

ALTER TABLE yawmi.habit_logs
ADD COLUMN note text CHECK (note IS NULL OR char_length(note) <= 500),
ADD CONSTRAINT habit_logs_note_not_blank_chk CHECK (note IS NULL OR btrim(note) <> '');

-- ---------------------------------------------------------------------------
-- 3. Habit categories (owned table with RLS) and habits.category_id
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.habit_categories (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  id uuid NOT NULL,
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 60),
  position integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE UNIQUE INDEX habit_categories_name_uidx
ON yawmi.habit_categories (user_id, lower(btrim(name_ar)))
WHERE archived_at IS NULL;

ALTER TABLE yawmi.habit_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON yawmi.habit_categories FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

ALTER TABLE yawmi.habits
ADD COLUMN category_id uuid,
ADD CONSTRAINT habits_category_id_fk FOREIGN KEY (user_id, category_id)
REFERENCES yawmi.habit_categories (user_id, id);

CREATE INDEX habits_category_idx ON yawmi.habits (user_id, category_id)
WHERE category_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Grants (0005 pattern: yawmi_api holds nothing on owned tables; no DELETE)
-- ---------------------------------------------------------------------------

REVOKE ALL ON yawmi.habit_categories FROM yawmi_api, yawmi_user, yawmi_owner;
GRANT SELECT, INSERT, UPDATE ON yawmi.habit_categories TO yawmi_user;

COMMIT;
