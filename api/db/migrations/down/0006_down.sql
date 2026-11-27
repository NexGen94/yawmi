-- 0006_down.sql: undo 0006_owner_only_mirror.sql (rollback only; the runner never applies it).
--
-- Kept in its own folder, like 0005_down.sql. Run as the database admin, and before 0005_down.sql
-- when both are to be undone: it gives yawmi_api back the read-only mirror grants of 0002 and
-- 0003 (the same tables, the same two column lists, the view in yawmi_ro) and deletes 0006 from
-- yawmi.schema_migrations. yawmi_user stays without any.

BEGIN;

GRANT USAGE ON SCHEMA raqib TO yawmi_api;
GRANT SELECT ON
raqib.notion_milestones,
raqib.goals,
raqib.cycles,
raqib.kpis,
raqib.v_journal_daily
TO yawmi_api;
GRANT SELECT (
  page_id, title, status, outcome_codes, notion_edited_at, first_seen_at, synced_at
) ON raqib.notion_cards TO yawmi_api;
GRANT SELECT (
  id, kpi_code, reading_date, value, source, created_at
) ON raqib.kpi_readings TO yawmi_api;
GRANT USAGE ON SCHEMA yawmi_ro TO yawmi_api;
GRANT SELECT ON yawmi_ro.notion_card_fields TO yawmi_api;

DELETE FROM yawmi.schema_migrations
WHERE filename = '0006_owner_only_mirror.sql';

COMMIT;
