-- 0009_goal_child_weights.sql: optional weights for small goals (cards) under big goals (outcomes).
--
-- Owned side table yawmi.goal_child_weights (H-11 J4): keyed by (user_id, outcome, card_id),
-- with composite foreign keys to the user's outcome and card, RLS (tenant_rows), grants per the
-- 0005 pattern (yawmi_user holds SELECT, INSERT, UPDATE, DELETE; yawmi_api holds nothing), and a
-- positive bounded weight (0, 100]. Absent row = default weight 1.
--
-- Design: .superpowers/team/specs/H-11-goal-hierarchy.md (J4, §4) and L-10 rulings (H-11).
--
-- Requires: 0004, 0005. Runs on a populated database in one transaction.
-- Rollback: api/db/migrations/down/0009_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0009_goal_child_weights.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE yawmi.goal_child_weights (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  outcome text NOT NULL,
  card_id uuid NOT NULL,
  weight numeric NOT NULL CHECK (weight > 0 AND weight <= 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, outcome, card_id),
  CONSTRAINT goal_child_weights_outcome_fk FOREIGN KEY (user_id, outcome)
  REFERENCES yawmi.outcomes (user_id, code),
  CONSTRAINT goal_child_weights_card_fk FOREIGN KEY (user_id, card_id)
  REFERENCES yawmi.cards (user_id, id)
);

ALTER TABLE yawmi.goal_child_weights ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON yawmi.goal_child_weights FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

REVOKE ALL ON yawmi.goal_child_weights FROM yawmi_api, yawmi_user, yawmi_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON yawmi.goal_child_weights TO yawmi_user;

COMMENT ON TABLE yawmi.goal_child_weights IS 'وزن الهدف الصغير داخل الكبير (H-11)؛ بلا صف = 1';

COMMIT;
