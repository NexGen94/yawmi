-- 0023_item_notes.sql: the dated notes thread a person writes on a task or a habit (V2-P7).
--
-- D-158 (item 4, "the conversation"): a thread of dated notes on one task or one habit, on the
-- server. No AI reply (deferred with D-118). The single `note` of `goal_tasks` and the completion
-- note of `habit_logs` (0007) stay as they are; this table sits beside them.
--
-- Shape. `item_kind` names the table and `item_id` the item's key as text (a task's uuid, a
-- habit's code). Tasks are keyed (user_id, id uuid) and habits (user_id, code text), so one column
-- cannot carry a composite foreign key: `task_id` and `habit_code` are stored generated columns
-- read from `item_id`, each with a composite foreign key that leads with user_id. A foreign key
-- check does not go through row-level security, so it is the key, not the policy, that refuses a
-- note on another person's item: (user_id, item) must name a row of the same person. Removing an
-- item removes its notes (ON DELETE CASCADE); the account deletion empties this table first anyway,
-- since it points at both.
--
-- Times. `created_at` is written by the API from the server clock, never from the client, so the
-- 24-hour edit window cannot be moved. `edited_at` marks the last change of the text; `deleted_at`
-- a soft delete, which also blanks the text (a CHECK holds it): the row stays so a replayed create
-- of the same id cannot bring the note back, and no deleted text is kept or exported.
--
-- Grants. SELECT and INSERT for yawmi_user, UPDATE on the text and the two dates only (a note
-- cannot be moved to another item or re-dated), and no DELETE: a delete is the soft one, and the
-- account deletion runs through `yawmi.delete_my_account()`, whose role gets its grants here
-- (0015 and 0020 granted the owned tables that existed when they ran), and SELECT for yawmi_backup
-- (0021, as 0022 does). Nothing for yawmi_api.
--
-- Rollback: api/db/migrations/down/0023_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0023_item_notes.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS yawmi.item_notes (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  -- UUIDv7 from the client: a replayed create is the same row
  id uuid NOT NULL,
  item_kind text NOT NULL CHECK (item_kind IN ('task', 'habit')),
  item_id text NOT NULL CHECK (char_length(item_id) BETWEEN 1 AND 64),
  task_id uuid GENERATED ALWAYS AS (
    CASE WHEN item_kind = 'task' THEN item_id::uuid END
  ) STORED,
  habit_code text GENERATED ALWAYS AS (
    CASE WHEN item_kind = 'habit' THEN item_id END
  ) STORED,
  body text NOT NULL CHECK (char_length(body) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  PRIMARY KEY (user_id, id),
  CONSTRAINT item_notes_task_fkey FOREIGN KEY (user_id, task_id)
  REFERENCES yawmi.goal_tasks (user_id, id) ON DELETE CASCADE,
  CONSTRAINT item_notes_habit_fkey FOREIGN KEY (user_id, habit_code)
  REFERENCES yawmi.habits (user_id, code) ON DELETE CASCADE,
  -- a live note has text; a deleted one keeps none
  CONSTRAINT item_notes_body_chk CHECK (
    (deleted_at IS NULL AND btrim(body) <> '')
    OR (deleted_at IS NOT NULL AND body = '')
  ),
  CONSTRAINT item_notes_edited_chk CHECK (edited_at IS NULL OR edited_at >= created_at),
  CONSTRAINT item_notes_deleted_chk CHECK (deleted_at IS NULL OR deleted_at >= created_at)
);

-- the thread of one item, oldest first
CREATE INDEX IF NOT EXISTS item_notes_thread_idx
ON yawmi.item_notes (user_id, item_kind, item_id, created_at);

-- the two foreign keys: deleting a task or a habit (CASCADE) finds its notes by index
CREATE INDEX IF NOT EXISTS item_notes_task_idx
ON yawmi.item_notes (user_id, task_id);

CREATE INDEX IF NOT EXISTS item_notes_habit_idx
ON yawmi.item_notes (user_id, habit_code);

ALTER TABLE yawmi.item_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_rows ON yawmi.item_notes;
CREATE POLICY tenant_rows ON yawmi.item_notes FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

REVOKE ALL ON yawmi.item_notes FROM yawmi_api, yawmi_user;
GRANT SELECT, INSERT ON yawmi.item_notes TO yawmi_user;
GRANT UPDATE (body, edited_at, deleted_at) ON yawmi.item_notes TO yawmi_user;

GRANT DELETE ON yawmi.item_notes TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.item_notes TO yawmi_account_delete;
-- the backup reads every table of yawmi (0021, replayed by `yawmi-admin migrate`; granted here too)
GRANT SELECT ON yawmi.item_notes TO yawmi_backup;

COMMENT ON TABLE yawmi.item_notes IS
'ملاحظات مؤرخة يكتبها المستخدم على مهمة أو عادة (سلسلة الملاحظات، D-158)';

COMMIT;
