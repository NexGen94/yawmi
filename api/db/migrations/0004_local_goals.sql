-- 0004_local_goals.sql: local goals (twelve tables in schema yawmi), the expand step of Phase A.
--
-- Goals, cards, milestones, cycles and KPIs move from the read-only Notion mirror (schema
-- raqib) into these local tables, behind a runtime switch. This file only adds the tables:
-- nothing reads them yet, and nothing in raqib, yawmi.goal_edits or yawmi_ro is touched, so
-- switching back to the mirror stays possible.
--
-- Requires: 0001 (schema yawmi, yawmi.devices) and 0002 (role yawmi_api). 0003 is frozen.
--
-- Grants: like 0003, this file grants to yawmi_api itself. Least privilege:
--   * SELECT, INSERT, UPDATE on the twelve new tables.
--   * DELETE on the nine data tables (undoing an import and rewriting relations need it),
--     never on the logs goal_changes, import_runs and import_items.
-- RE-APPLYING 0002 resets every grant in schema yawmi, the DELETE grants below included.
-- The GRANT section (everything from its REVOKE on) is idempotent and must be re-run after
-- any re-application of 0002, after 0003's own GRANT section.
--
-- Same recording rule as 0001: the runner records every applied file in
-- yawmi.schema_migrations; a psql loader must do the same:
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0004_local_goals.sql')
--   ON CONFLICT DO NOTHING;
-- Conventions as in 0001: timestamptz always, never serial, one user (no user_id).
-- external_id holds the source key of an imported row (the Notion page); local rows leave it
-- NULL, so its unique indexes are partial.

BEGIN;

-- ---------------------------------------------------------------------------
-- Outcomes and cycles
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.outcomes (
  code text PRIMARY KEY,
  title text NOT NULL,
  track text NOT NULL,
  target_date date NOT NULL,
  acceptance text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  domain text CHECK (domain IN ('career', 'health', 'mind', 'science')),
  position integer NOT NULL DEFAULT 0,
  external_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX outcomes_external_id_uidx ON yawmi.outcomes (external_id)
WHERE external_id IS NOT NULL;

CREATE TABLE yawmi.cycles (
  cycle_no smallint PRIMARY KEY,
  stage_no smallint NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  review_start date NOT NULL,
  review_end date NOT NULL,
  theme text NOT NULL,
  gate text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date AND review_end >= review_start)
);

-- ---------------------------------------------------------------------------
-- Cards and milestones
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.cards (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  status text,
  target_date date,
  next_step text,
  why text,
  position integer NOT NULL DEFAULT 0,
  external_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX cards_external_id_uidx ON yawmi.cards (external_id)
WHERE external_id IS NOT NULL;

CREATE TABLE yawmi.card_outcomes (
  card_id uuid NOT NULL REFERENCES yawmi.cards (id),
  outcome text NOT NULL REFERENCES yawmi.outcomes (code),
  PRIMARY KEY (card_id, outcome)
);

CREATE TABLE yawmi.milestones (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  outcome text REFERENCES yawmi.outcomes (code),
  cycle_no smallint REFERENCES yawmi.cycles (cycle_no),
  due_date date,
  done boolean NOT NULL DEFAULT FALSE,
  done_at timestamptz,
  criterion text,
  evidence text,
  external_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX milestones_external_id_uidx ON yawmi.milestones (external_id)
WHERE external_id IS NOT NULL;

CREATE TABLE yawmi.milestone_cards (
  milestone_id uuid NOT NULL REFERENCES yawmi.milestones (id),
  card_id uuid NOT NULL REFERENCES yawmi.cards (id),
  PRIMARY KEY (milestone_id, card_id)
);

-- ---------------------------------------------------------------------------
-- KPIs and readings
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.kpis (
  code text PRIMARY KEY,
  name text NOT NULL,
  unit text NOT NULL,
  direction text NOT NULL,
  target numeric,
  target_low numeric,
  target_high numeric,
  frequency text NOT NULL,
  goal_code text REFERENCES yawmi.outcomes (code),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE yawmi.kpi_readings (
  id uuid PRIMARY KEY,
  kpi_code text NOT NULL REFERENCES yawmi.kpis (code),
  reading_date date NOT NULL,
  value numeric NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kpi_code, reading_date, source)
);

-- ---------------------------------------------------------------------------
-- Change log (append-only: undoing sets undone_at, the row stays)
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.goal_changes (
  id uuid PRIMARY KEY,
  target_kind text NOT NULL CHECK (target_kind IN ('outcome', 'card', 'milestone')),
  target_id text NOT NULL,
  field text NOT NULL,
  old_value jsonb,
  new_value jsonb NOT NULL,
  note text NOT NULL,
  device_id uuid REFERENCES yawmi.devices (id),
  at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  -- done_at of a milestone a change reopened (done true -> false): put back by its undo
  old_done_at timestamptz
);

CREATE INDEX goal_changes_target_at_idx ON yawmi.goal_changes (target_kind, target_id, at DESC);
CREATE INDEX goal_changes_at_idx ON yawmi.goal_changes (at DESC);

-- ---------------------------------------------------------------------------
-- Import runs from the mirror, and the map from old goal references to new ones
-- ---------------------------------------------------------------------------

CREATE TABLE yawmi.import_runs (
  id uuid PRIMARY KEY,
  source text NOT NULL CHECK (source IN ('mirror')),
  started_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  undone_at timestamptz
);

CREATE TABLE yawmi.import_items (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES yawmi.import_runs (id),
  table_name text NOT NULL,
  record_id text NOT NULL,
  external_id text,
  action text NOT NULL CHECK (action IN ('insert', 'update', 'skip', 'conflict')),
  -- what the run writes for this record, set at preview
  incoming_row jsonb,
  -- the row as it was just before the run wrote it, set at apply (NULL for insert and skip)
  previous_row jsonb
);

CREATE INDEX import_items_run_id_idx ON yawmi.import_items (run_id);

CREATE TABLE yawmi.goal_ref_map (
  old_ref text PRIMARY KEY,
  target_kind text NOT NULL CHECK (target_kind IN ('outcome', 'card', 'milestone')),
  new_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Grants (idempotent; re-run after any re-application of 0002)
-- ---------------------------------------------------------------------------

REVOKE ALL ON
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
yawmi.goal_ref_map
FROM yawmi_api;
GRANT SELECT, INSERT, UPDATE ON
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
yawmi.goal_ref_map
TO yawmi_api;
GRANT DELETE ON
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

COMMIT;
