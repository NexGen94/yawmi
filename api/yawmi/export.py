"""The data export (W15, S2): what `GET /v1/export` reads, and what it leaves out.

Every table of `OWNED_TABLES` is exported unless it is in `EXPORT_EXCLUDED` with its reason (a test
pins the two together, so a new owned table is exported, or justified, before it merges). A row is
the table's own columns without `user_id` (the file is one person's) and without the columns of
`DROPPED_COLUMNS`. Devices are exported as name, kind and dates only: never `refresh_hash`, never the
rotation time.

The read runs as the tenant role (row-level security binds it) in one repeatable-read, read-only
transaction, so every table comes from the same snapshot. The document is built by Postgres, in one
statement (`jsonb_agg` per table), and read as text: the API does no per-row work and the route
splices that text into the file, so a person with a long history cannot hold the event loop with
a decode and an encode of every row. `ExportGate` lets one person run one export at a time (a second
is a 429): the other half of the same bound.
"""

import json
from datetime import UTC, datetime
from typing import Protocol
from uuid import UUID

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
    # read from `item_id` for the composite foreign keys of 0023; `item_kind` and `item_id` say it
    "item_notes": frozenset({"task_id", "habit_code"}),
}
ALWAYS_DROPPED = frozenset({"user_id"})

EXPORT_TABLES = tuple(t for t in OWNED_TABLES if t not in EXPORT_EXCLUDED)

_CHUNK = 20  # key/value pairs per jsonb_build_object (it takes at most 100 arguments)
_DEVICES = (
    "'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('name', d.name, 'kind', d.kind,"
    " 'paired_at', d.paired_at, 'revoked_at', d.revoked_at) ORDER BY d.paired_at, d.name)"
    " FROM yawmi.devices AS d WHERE d.user_id = yawmi.tenant_id()), '[]'::jsonb)"
)


def tables_sql() -> str:
    """One statement: the JSON text of `{table: [row, ...]}` for every exported table and `devices`.
    Names come from the catalog constants above, never from a request. Every table is read with its own
    `user_id = yawmi.tenant_id()` as well as row-level security (the double guard the deletion function
    has): `devices` in particular has a policy for the auth path that lets every row through, so the
    predicate is what keeps another person's devices out should the tenant ever not be bound."""
    pairs = []
    for table in EXPORT_TABLES:
        dropped = ", ".join(
            f"'{c}'" for c in sorted(ALWAYS_DROPPED | DROPPED_COLUMNS.get(table, frozenset()))
        )
        pairs.append(
            f"'{table}', coalesce((SELECT jsonb_agg(to_jsonb(t.*) - ARRAY[{dropped}]"
            f" ORDER BY to_jsonb(t.*)) FROM yawmi.{table} AS t"
            f" WHERE t.user_id = yawmi.tenant_id()), '[]'::jsonb)"
        )
    pairs.append(_DEVICES)
    chunks = [pairs[i : i + _CHUNK] for i in range(0, len(pairs), _CHUNK)]
    return (
        "SELECT (" + " || ".join(f"jsonb_build_object({', '.join(c)})" for c in chunks) + ")::text"
    )


def utc_now() -> datetime:
    return datetime.now(UTC)


class ExportStore(Protocol):
    async def tables_json(self) -> str:
        """The JSON text of `{table: [rows]}` for every exported table of the caller (and
        `devices`), as the database wrote it."""
        ...


class EmptyExportStore:
    """An app with no database: every table, no rows."""

    async def tables_json(self) -> str:
        return json.dumps({name: [] for name in (*EXPORT_TABLES, "devices")}, separators=(",", ":"))


class AsyncpgExportStore:
    def __init__(self, db: TenantPool) -> None:
        self._db = db

    async def tables_json(self) -> str:
        async with self._db.snapshot() as conn:  # one snapshot for every table
            text: str = await conn.fetchval(tables_sql())
        return text


class ExportGate:
    """One export at a time per person, in this process (the API runs one). A second request while
    one runs is refused by the route with a 429 and `Retry-After`; the place is freed when the first
    ends, however it ends."""

    def __init__(self) -> None:
        self._running: set[UUID] = set()

    def enter(self, user_id: UUID) -> bool:
        if user_id in self._running:
            return False
        self._running.add(user_id)
        return True

    def leave(self, user_id: UUID) -> None:
        self._running.discard(user_id)


GATE = ExportGate()
RETRY_AFTER_SECONDS = 5
