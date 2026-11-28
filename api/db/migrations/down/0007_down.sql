-- 0007_down.sql: undo 0007_tasks_notes_categories.sql (rollback only; the runner never applies it).
--
-- Refuses if any standalone task (goal_ref IS NULL) exists, since goal_tasks.goal_ref was NOT NULL
-- before 0007. Otherwise removes habits.category_id, yawmi.habit_categories, habit_logs.note,
-- goal_tasks.note / saved_logged_at / goal_tasks_open_due_idx, restores goal_ref NOT NULL, and
-- deletes 0007 from yawmi.schema_migrations.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM yawmi.goal_tasks WHERE goal_ref IS NULL) THEN
    RAISE EXCEPTION '0007_down: standalone tasks exist (goal_ref IS NULL): remove them first';
  END IF;
END
$$;

DROP INDEX yawmi.habits_category_idx;

ALTER TABLE yawmi.habits
DROP CONSTRAINT habits_category_id_fk,
DROP COLUMN category_id;

DROP POLICY tenant_rows ON yawmi.habit_categories;
ALTER TABLE yawmi.habit_categories DISABLE ROW LEVEL SECURITY;
DROP TABLE yawmi.habit_categories;

ALTER TABLE yawmi.habit_logs
DROP CONSTRAINT habit_logs_note_not_blank_chk,
DROP COLUMN note;

DROP INDEX yawmi.goal_tasks_open_due_idx;

ALTER TABLE yawmi.goal_tasks
DROP CONSTRAINT goal_tasks_note_not_blank_chk,
DROP COLUMN note,
DROP COLUMN saved_logged_at;

COMMENT ON TABLE yawmi.goal_tasks IS NULL;

ALTER TABLE yawmi.goal_tasks
ALTER COLUMN goal_ref SET NOT NULL;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0007_tasks_notes_categories.sql';

COMMIT;
