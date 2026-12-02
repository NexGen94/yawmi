-- post_conversion_revoke.sql: close the legacy schemas again, as many times as needed (W3).
--
-- Not a migration: it is not recorded and has no number. After 0010_post_conversion.sql nothing
-- of the Notion mirror is readable by the API roles, but a loader that re-applies 0002 or 0003
-- (loader 2 or 3 of deploy/RUNBOOK.md) grants yawmi_api the reads of schema raqib and the view
-- yawmi_ro again. Loader 6 would take them back, but it requires the role yawmi_owner, which 0010
-- drops, so after 0010 this file is what runs after any such loader. The start-up self-check
-- (yawmi.db.selfcheck) logs an error while a grant stands.
--
-- Run as the database admin. Safe to repeat. A schema that does not exist is skipped.

BEGIN;

DO $$
BEGIN
  IF to_regnamespace('raqib') IS NOT NULL THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA raqib FROM yawmi_api, yawmi_user;
    REVOKE ALL ON SCHEMA raqib FROM yawmi_api, yawmi_user;
  END IF;
  IF to_regnamespace('yawmi_ro') IS NOT NULL THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA yawmi_ro FROM yawmi_api, yawmi_user;
    REVOKE ALL ON SCHEMA yawmi_ro FROM yawmi_api, yawmi_user;
  END IF;
END
$$;

COMMIT;
