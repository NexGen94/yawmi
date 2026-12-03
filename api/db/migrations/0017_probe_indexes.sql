-- 0017_probe_indexes.sql: three indexes that make two per-row probes index lookups (SEC-2).
--
-- F38: GET /v1/goal-changes computes `undoable` per row with a correlated EXISTS over the same
-- target and field, newer, not undone. The only index, goal_changes_target_at_idx, has no `field`,
-- so every probe visited each newer row of the target and filtered it on the heap: the cost grew
-- with the caller's own history. The partial index below holds exactly the rows the probe looks
-- at (undone_at IS NULL), keyed by field, so a probe is one index lookup.
--
-- F9 (holder speed): each task_saved event and each new task asks for the next position of its
-- goal (max(position) + 1 of the same goal_ref, or of the standalone tasks). The old subquery used
-- IS NOT DISTINCT FROM, which matches no index, so it scanned every task of the user once per
-- task event of a batch. The new fragment (events.store / goals.tasks_store) reads one backward index
-- probe per branch: goal_tasks_position_idx for goal_ref = $2, and the partial
-- goal_tasks_standalone_position_idx for goal_ref IS NULL (the planner's min/max rewrite needs an
-- equality on every column before `position`, and IS NULL is not one, so the three-column index
-- cannot serve the standalone branch).
--
-- goal_tasks_goal_ref_idx (user_id, goal_ref) is kept: it is now a prefix of
-- goal_tasks_position_idx and can be dropped in a later clean-up, which is the owner's call,
-- not this file's.
--
-- No CONCURRENTLY: the runner wraps the file in a transaction, and the tables are small.
-- Indexes need no grant.
--
-- Rollback: api/db/migrations/down/0017_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0017_probe_indexes.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS goal_changes_live_field_idx
ON yawmi.goal_changes (user_id, target_kind, target_id, field, at, id)
WHERE undone_at IS NULL;

COMMENT ON INDEX yawmi.goal_changes_live_field_idx IS
'فهرس تغييرات الأهداف غير المتراجَع عنها بحسب الحقل: يجعل فحص "قابل للتراجع" بحثاً واحداً';

CREATE INDEX IF NOT EXISTS goal_tasks_position_idx ON yawmi.goal_tasks (user_id, goal_ref, position);

COMMENT ON INDEX yawmi.goal_tasks_position_idx IS
'فهرس مواضع مهام الهدف الواحد: أكبر موضع لهدف بحث واحد عكسي';

CREATE INDEX IF NOT EXISTS goal_tasks_standalone_position_idx
ON yawmi.goal_tasks (user_id, position) WHERE goal_ref IS NULL;

COMMENT ON INDEX yawmi.goal_tasks_standalone_position_idx IS
'فهرس مواضع المهام المستقلة: أكبر موضع بحث واحد عكسي';

COMMIT;
