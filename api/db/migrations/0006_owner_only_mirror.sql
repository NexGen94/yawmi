-- 0006_owner_only_mirror.sql: the legacy mirror is the owner's alone.
--
-- The Notion mirror (schema raqib, and the view yawmi_ro.notion_card_fields over it) holds the
-- owner's data. 0002 and 0003 gave the API login yawmi_api read grants on it, and 0005 kept
-- them (loaders 2 and 3 verify them as yawmi_api, and 0005 left them for this step). Since 0005
-- every request reaches the database through yawmi_owner or yawmi_user (TenantPool, SET LOCAL
-- ROLE), so no code path needs the login itself to read the mirror, and a path that skipped the
-- role switch would read the owner's mirror as the login. This file takes that grant away:
--
--   * yawmi_api (the login) and yawmi_user (every tenant but the owner) hold nothing on schema
--     raqib or yawmi_ro: not USAGE, not a table, not a column.
--   * yawmi_owner keeps exactly the reads 0005 gave it, which are those 0002 and 0003 gave
--     yawmi_api (same tables, same column lists): this file does not touch them.
--
-- Design: .superpowers/team/specs/T3-tenancy-0005.md sections 4 and 6 (step T4).
--
-- Requires: 0005 (the role yawmi_owner). The whole file is idempotent and is its own grants
-- section: loader 6 runs it on every run, after any re-application of 0002 or 0003 (their
-- grants give yawmi_api the mirror again, which this file takes back). Rollback:
-- api/db/migrations/down/0006_down.sql, before 0005_down.sql.
--
-- Same recording rule as 0001: a psql loader records the file itself:
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0006_owner_only_mirror.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner') THEN
    RAISE EXCEPTION '0006: yawmi_owner is missing: apply 0005 first';
  END IF;
END
$$;

-- Revoking on a table also revokes the column privileges on it (the two column-level grants of
-- notion_cards and kpi_readings), and the view needs no grant of its own to go.
REVOKE ALL ON ALL TABLES IN SCHEMA raqib, yawmi_ro FROM yawmi_api, yawmi_user;
REVOKE ALL ON SCHEMA raqib, yawmi_ro FROM yawmi_api, yawmi_user;

COMMIT;
