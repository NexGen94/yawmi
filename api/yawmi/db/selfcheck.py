"""The start-up self-check of the database roles: can the API roles still read the mirror?

Since migration 0006 the legacy mirror (schema `raqib` and the view `yawmi_ro.notion_card_fields`)
is the owner role's alone: `yawmi_api` (the login) and `yawmi_user` (every other tenant) hold
nothing on it. Loader 3 re-grants the view to `yawmi_api` on every run (and re-applying loader 2
gives the whole mirror back), until loader 6 runs again; loader 5's checks fail loudly on that, and
so does this, at start-up.

At start-up it **logs an error and starts anyway**; it does not refuse to start. The reason is the
rollout: the image with this check may be started before loader 6 has applied 0006 (the image
does not need 0006 to work: it reaches the mirror as `yawmi_owner` since 0005), and until then
`yawmi_api` legitimately holds the grants of 0002 and 0003. Refusing would lock out the running
production for a state that is expected for a while, and would turn a loader's re-grant into an
outage. The error line says what to run.

Catalog functions only: it reads no mirror data and needs no privilege. The question is asked of
the two role names (not of `current_user`), so it gives the same answer from any connection.
"""

import logging
from typing import Any

log = logging.getLogger("yawmi.db")

# Any privilege on a table, view or column of the two mirror schemas, or USAGE on either schema,
# for a role that exists (`yawmi_user` is 0005's: absent before it).
MIRROR_OPEN_SQL = """
SELECT EXISTS (
  SELECT 1
  FROM pg_class AS r
  CROSS JOIN pg_roles AS m
  WHERE m.rolname IN ('yawmi_api', 'yawmi_user')
    AND r.relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('raqib', 'yawmi_ro'))
    AND r.relkind IN ('r', 'p', 'v', 'm')
    AND has_any_column_privilege(m.oid, r.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
) OR EXISTS (
  SELECT 1
  FROM pg_namespace AS n
  CROSS JOIN pg_roles AS m
  WHERE m.rolname IN ('yawmi_api', 'yawmi_user')
    AND n.nspname IN ('raqib', 'yawmi_ro')
    AND has_schema_privilege(m.oid, n.oid, 'USAGE')
)
"""

MIRROR_OPEN = (
    "yawmi_api or yawmi_user can read the Notion mirror (raqib, yawmi_ro): the mirror is the "
    "owner's alone since 0006. Run loader 6 (yawmi-db-6-mirror.yml), after any run of loader 2 or 3"
)


async def mirror_readable_by_the_api_roles(pool: Any) -> bool:
    """True when `yawmi_api` or `yawmi_user` holds any privilege on the mirror."""
    return bool(await pool.fetchval(MIRROR_OPEN_SQL))


async def check_mirror_grants(pool: Any) -> bool:
    """Log an error when the API roles can read the mirror; return whether they can. It never
    raises (a check that cannot run is a warning naming the exception class) and never stops the
    start."""
    try:
        readable = await mirror_readable_by_the_api_roles(pool)
    except Exception as exc:  # noqa: BLE001  # a self-check must not stop the start
        log.warning("the mirror grants check could not run: %s", type(exc).__name__)
        return False
    if readable:
        log.error(MIRROR_OPEN)
    return readable
