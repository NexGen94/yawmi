"""The start-up self-check of the database roles: has migration 0010 taken the old mirror away?

Since 0010 (W3) nothing of the Notion mirror is readable by the API: `yawmi_api` (the login) and
`yawmi_user` (the role every user is served through) hold nothing on schema `raqib` or on the view
`yawmi_ro.notion_card_fields`, and the role `yawmi_owner` that could read it is gone. The
new image may start before 0010 is applied (it does not need it to work: every request goes
through `yawmi_user` from the first start), and until then the grants of 0002, 0003 and 0005
legitimately stand.

At start-up it **logs an error and starts anyway**; it does not refuse to start. Refusing would
lock out the running production for a state that is expected for a while. The error line says what
to run.

Catalog functions only: it reads no data and needs no privilege. The question is asked of the
role names (not of `current_user`), so it gives the same answer from any connection.
"""

import logging
from typing import Any

log = logging.getLogger("yawmi.db")

# W16: a database is *legacy* when the old mirror's schema is still in it (the product was built
# inside the Raqib database). `yawmi-admin migrate` asks this, and the one place that may name the
# schema is this file.
LEGACY_SCHEMA_EXISTS_SQL = "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'raqib')"

# Any privilege on a table, view or column of the two legacy schemas, or USAGE on either schema,
# for a role that exists; or the role `yawmi_owner` itself.
LEGACY_OPEN_SQL = """
SELECT EXISTS (
  SELECT 1
  FROM pg_class AS r
  CROSS JOIN pg_roles AS m
  WHERE m.rolname IN ('yawmi_api', 'yawmi_user', 'yawmi_owner')
    AND r.relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('raqib', 'yawmi_ro'))
    AND r.relkind IN ('r', 'p', 'v', 'm')
    AND has_any_column_privilege(m.oid, r.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
) OR EXISTS (
  SELECT 1
  FROM pg_namespace AS n
  CROSS JOIN pg_roles AS m
  WHERE m.rolname IN ('yawmi_api', 'yawmi_user', 'yawmi_owner')
    AND n.nspname IN ('raqib', 'yawmi_ro')
    AND has_schema_privilege(m.oid, n.oid, 'USAGE')
) OR EXISTS (
  SELECT 1 FROM pg_roles WHERE rolname = 'yawmi_owner'
)
"""

LEGACY_OPEN = (
    "the legacy raqib schema is still readable by an API role, or the role yawmi_owner still "
    "exists: migration 0010_post_conversion.sql has not been applied (run yawmi-admin "
    "convert-mirror first)"
)


async def legacy_readable_by_the_api_roles(pool: Any) -> bool:
    """True when an API role holds any privilege on the legacy schemas, or `yawmi_owner` exists."""
    return bool(await pool.fetchval(LEGACY_OPEN_SQL))


async def check_legacy_grants(pool: Any) -> bool:
    """Log an error when the legacy grants or the owner role are still there; return whether they
    are. It never raises (a check that cannot run is a warning naming the exception class) and
    never stops the start."""
    try:
        readable = await legacy_readable_by_the_api_roles(pool)
    except Exception as exc:  # noqa: BLE001  # a self-check must not stop the start
        log.warning("the legacy grants check could not run: %s", type(exc).__name__)
        return False
    if readable:
        log.error(LEGACY_OPEN)
    return readable
