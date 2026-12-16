-- 0022_admin_audit.sql: yawmi.admin_audit, a durable insert-only record of admin commands (C-50).
--
-- Why. Since C-50 every `yawmi-admin` command writes one JSON audit line to stderr, and that line
-- lives only as long as the job's or the container's log. This table keeps the same record in
-- the database, so the operator's actions outlive the logs.
--
-- What a row holds: the command's kind, the UTC time it ended, its outcome and exit code. Nothing
-- else, by design: no argument (a user id, a device id, a name, a file), no output (a code, a
-- token), no error text and no user_id. So the table carries no secret and no personal data, and
-- belongs to no tenant: it is not in OWNED_TABLES and account deletion does not touch it.
--
-- Who may do what:
--   * yawmi_api (the role `yawmi-admin` connects as): INSERT only. No SELECT, UPDATE, DELETE or
--     TRUNCATE, so a row once written cannot be changed or removed through the API's credentials.
--     Row-level security is on with one policy, INSERT for yawmi_api; with no SELECT policy an
--     `INSERT ... RETURNING` is refused too, so the writer reads nothing back.
--   * every other role (yawmi_user, yawmi_push_release, yawmi_account_delete): nothing, as a new
--     table grants nothing until a GRANT does.
--   * yawmi_backup: SELECT, granted here (0021's grant section, replayed after `yawmi-admin
--     migrate` on a baseline-built database, would give it too; a loader that runs the files
--     one by one does not replay it).
--   * The database admin (the table's owner) keeps every right, as it does on every table.
--
-- What it proves: a record once written is never changed or removed by the API's login. It does
-- not prove every record is genuine: the running API logs in as the same yawmi_api, so a
-- compromised API process could add records. A login of its own for `yawmi-admin` would close
-- that; it is not part of this migration.
--
-- A database built with `--baseline --to 0020` (the rehearsal, RUNBOOK step 15.2) has no such
-- table until 0022 runs; `yawmi-admin` then marks its line `"stored":false` and carries on.
--
-- Rollback: api/db/migrations/down/0022_down.sql.
--
-- Recording rule (psql loaders):
--   INSERT INTO yawmi.schema_migrations (filename) VALUES ('0022_admin_audit.sql')
--   ON CONFLICT DO NOTHING;

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE yawmi.admin_audit (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  command text NOT NULL,
  ended_at timestamptz NOT NULL,
  outcome text NOT NULL,
  exit_code integer,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  CONSTRAINT admin_audit_command CHECK (command ~ '^[a-z][a-z0-9-]{0,39}$'),
  CONSTRAINT admin_audit_outcome CHECK (outcome IN ('ok', 'failed', 'error')),
  CONSTRAINT admin_audit_exit_code CHECK (exit_code BETWEEN 0 AND 255),
  -- error: ended on an unexpected exception, so no exit code; ok: exit code 0; failed: any other
  CONSTRAINT admin_audit_outcome_code CHECK (
    (outcome = 'error' AND exit_code IS NULL)
    OR (outcome = 'ok' AND exit_code IS NOT DISTINCT FROM 0)
    OR (outcome = 'failed' AND coalesce(exit_code, 0) > 0)
  )
);

CREATE INDEX admin_audit_ended_at ON yawmi.admin_audit (ended_at);

ALTER TABLE yawmi.admin_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY admin_audit_insert ON yawmi.admin_audit FOR INSERT TO yawmi_api
WITH CHECK (TRUE);

REVOKE ALL ON yawmi.admin_audit FROM public;
GRANT INSERT ON yawmi.admin_audit TO yawmi_api;
GRANT SELECT ON yawmi.admin_audit TO yawmi_backup;

COMMENT ON TABLE yawmi.admin_audit IS
'سجل دائم لأوامر yawmi-admin: نوع الأمر ووقته ونتيجته فقط، للإضافة وحدها من دور الـAPI';

COMMIT;
