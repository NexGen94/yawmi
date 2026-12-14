-- 0024_rest_days_achievements.sql: the weekly rest day with an effective date, and the milestones
-- earned, never taken back (V2-P9).
--
-- Why. The kept streak (`yawmi.domain.kept`, rulesVersion 3) reads the rest day in force on each
-- day: a change takes effect from the day it is made, so a past day never changes. And a milestone
-- once earned stays earned whatever happens to the streak afterwards (a lapse, a back-filled log,
-- a new rest day). Task: .superpowers/team/tasks/V2-P9.md.
--
-- yawmi.rest_days: one row per change. `weekday` uses the mask numbering (0 = Sunday ... 6 =
-- Saturday); NULL means no rest day from `effective_from` on. No row at all means Friday from the
-- start. The API sets `effective_from` to the person's own today and never takes it from the
-- client; a second change on the same day replaces that day's row (UNIQUE (user_id,
-- effective_from), INSERT ... ON CONFLICT DO UPDATE), so yawmi_user has SELECT, INSERT and UPDATE
-- and no DELETE.
--
-- yawmi.achievements: one row per habit and kind (`week`, `month`, `hundred`, `goal`), the day it
-- was earned, and one `return` for each break (the key holds the day; the partial unique index
-- `achievements_once` keeps every other kind once). yawmi_user has no DELETE, and it holds
-- UPDATE only because every owned table gives the tenant role SELECT, INSERT and UPDATE (0005):
-- the trigger `achievements_keep` refuses every UPDATE, so a milestone is never changed nor
-- removed through the API (the API writes INSERT ... ON CONFLICT DO NOTHING, which keeps the
-- first date). Account deletion empties both tables through `yawmi.delete_my_account()`, whose
-- role gets its grants here (as 0020 explains, a later owned table needs its own).
--
-- Rollback: api/db/migrations/down/0024_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0024_rest_days_achievements.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE yawmi.rest_days (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  id uuid NOT NULL,
  -- "weekday" is the specified column name, a non-reserved word in Postgres.
  weekday smallint,  -- noqa: RF04
  effective_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id),
  CONSTRAINT rest_days_one_change_a_day UNIQUE (user_id, effective_from),
  CONSTRAINT rest_days_weekday CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT rest_days_effective_from CHECK (
    effective_from BETWEEN date '2000-01-01' AND date '2099-12-31'
  )
);

CREATE TABLE yawmi.achievements (
  user_id uuid NOT NULL DEFAULT yawmi.tenant_id() REFERENCES yawmi.users (id),
  habit_code text NOT NULL,
  kind text NOT NULL,
  earned_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, habit_code, kind, earned_on),
  CONSTRAINT achievements_habit_code CHECK (char_length(habit_code) BETWEEN 1 AND 64),
  CONSTRAINT achievements_kind CHECK (kind IN ('week', 'month', 'hundred', 'goal', 'return')),
  CONSTRAINT achievements_earned_on CHECK (
    earned_on BETWEEN date '2000-01-01' AND date '2099-12-31'
  )
);

-- «عودة» is earned once for each break (its day is in the key); every other kind once for each
-- habit, whatever its day. A milestone kept again (ON CONFLICT DO NOTHING) keeps its first date.
CREATE UNIQUE INDEX achievements_once ON yawmi.achievements (user_id, habit_code, kind)
WHERE kind <> 'return';

-- A milestone names a habit of its own user. No route deletes a habit (it is archived), and
-- account deletion orders its deletes by the foreign keys it reads from the catalog (0015).
ALTER TABLE yawmi.achievements
ADD CONSTRAINT achievements_habit FOREIGN KEY (user_id, habit_code)
REFERENCES yawmi.habits (user_id, code);

ALTER TABLE yawmi.rest_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE yawmi.achievements ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_rows ON yawmi.rest_days FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

CREATE POLICY tenant_rows ON yawmi.achievements FOR ALL TO public
USING (user_id = yawmi.tenant_id())
WITH CHECK (user_id = yawmi.tenant_id());

-- An earned milestone is kept as earned: no UPDATE changes its kind, habit or date.
CREATE FUNCTION yawmi.achievements_keep() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an earned milestone is never changed' USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER achievements_keep BEFORE UPDATE ON yawmi.achievements
FOR EACH ROW EXECUTE FUNCTION yawmi.achievements_keep();

-- Grants (replayed after every migrate, so everything from here on runs again and again).
REVOKE ALL ON yawmi.rest_days FROM yawmi_api, yawmi_user;
REVOKE ALL ON yawmi.achievements FROM yawmi_api, yawmi_user;
GRANT SELECT, INSERT, UPDATE ON yawmi.rest_days TO yawmi_user;
GRANT SELECT, INSERT, UPDATE ON yawmi.achievements TO yawmi_user;

GRANT DELETE ON yawmi.rest_days, yawmi.achievements TO yawmi_account_delete;
GRANT SELECT (user_id) ON yawmi.rest_days, yawmi.achievements TO yawmi_account_delete;
GRANT SELECT ON yawmi.rest_days, yawmi.achievements TO yawmi_backup;

COMMENT ON TABLE yawmi.rest_days IS 'يوم الراحة الأسبوعي: تغيير لكل يوم يسري من تاريخه';
COMMENT ON TABLE yawmi.achievements IS 'المعالم المكتسبة: لا تُعدَّل ولا تُحذف إلا مع الحساب';

COMMIT;
