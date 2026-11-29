-- 0008_custom_outcomes.sql: custom big goals created by each user (`yawmi.outcomes`).
--
-- Adds `description` (nullable, max 2000 chars) and enforces the outcome code format
-- (`O1..O12` for imported owner outcomes, `G-<8 hex>` for user-created outcomes). The
-- per-user cap of 50 custom outcomes is enforced transactionally in the API. RLS (`tenant_rows`)
-- and composite tenant keys already cover `yawmi.outcomes` since 0005.
--
-- Design: .superpowers/team/specs/H-14-custom-big-goals.md and L-10 rulings (H-14, D-096).
--
-- Rollback: api/db/migrations/down/0008_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0008_custom_outcomes.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE yawmi.outcomes
ADD COLUMN description text
CONSTRAINT outcomes_description_chk
CHECK (description IS NULL OR char_length(description) <= 2000),
ADD CONSTRAINT outcomes_code_chk
CHECK (code ~ '^(O([1-9]|1[0-2])|G-[0-9a-f]{8})$');

COMMIT;
