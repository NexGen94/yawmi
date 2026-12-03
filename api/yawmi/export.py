"""The data export (W15, S2): what `GET /v1/export` reads, and what it leaves out.

Every table of `OWNED_TABLES` is exported unless it is in `EXPORT_EXCLUDED` with its reason (a test
pins the two together, so a new owned table is exported, or justified, before it merges). A row is
the table's own columns without `user_id` (the file is one person's) and without the columns of
`DROPPED_COLUMNS`. Devices are exported as name, kind and dates only: never `refresh_hash`, never the
rotation time. The read runs as the tenant role in one transaction, so row-level security binds it and
the file is one consistent snapshot.
"""

import json
from datetime import UTC, datetime
from typing import Any, Protocol

from yawmi.auth.users import OWNED_TABLES
from yawmi.db.tenant import TenantPool

FORMAT = "yawmi-export"
VERSION = 1

# a table that is not exported, and why (one line each)
EXPORT_EXCLUDED: dict[str, str] = {
    "push_subscriptions": (
        "browser push endpoints and their encryption keys (p256dh, auth) are device secrets, not"
        " the person's content; they are recreated by turning notifications on again"
    ),
}

# columns left out of an exported row, per table
DROPPED_COLUMNS: dict[str, frozenset[str]] = {
    "ai_insights": frozenset({"request_hash"}),  # an internal digest of the prompt, not content
}
ALWAYS_DROPPED = frozenset({"user_id"})

EXPORT_TABLES = tuple(t for t in OWNED_TABLES if t not in EXPORT_EXCLUDED)

_DEVICES = (
    "SELECT jsonb_build_object('name', name, 'kind', kind, 'paired_at', paired_at,"
    " 'revoked_at', revoked_at) AS r FROM yawmi.devices ORDER BY paired_at, name"
)


def utc_now() -> datetime:
    return datetime.now(UTC)


class ExportStore(Protocol):
    async def tables(self) -> dict[str, list[dict[str, Any]]]:
        """Every exported table of the caller (and `devices`): name -> rows, JSON-ready."""
        ...


class EmptyExportStore:
    """An app with no database: every table, no rows."""

    async def tables(self) -> dict[str, list[dict[str, Any]]]:
        return {name: [] for name in (*EXPORT_TABLES, "devices")}


class AsyncpgExportStore:
    def __init__(self, db: TenantPool) -> None:
        self._db = db

    async def tables(self) -> dict[str, list[dict[str, Any]]]:
        found: dict[str, list[dict[str, Any]]] = {}
        async with self._db.acquire() as conn:  # one transaction: one snapshot
            for table in EXPORT_TABLES:
                dropped = sorted(ALWAYS_DROPPED | DROPPED_COLUMNS.get(table, frozenset()))
                rows = await conn.fetch(
                    f"SELECT to_jsonb(t.*) - $1::text[] AS r FROM yawmi.{table} AS t ORDER BY 1",  # a name of the catalog
                    dropped,
                )
                found[table] = [json.loads(r["r"]) for r in rows]
            found["devices"] = [json.loads(r["r"]) for r in await conn.fetch(_DEVICES)]
        return found
