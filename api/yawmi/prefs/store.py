"""Settings store protocol and Postgres implementation."""

import json
from datetime import datetime
from typing import Any, Protocol

import asyncpg

from yawmi.prefs.models import SettingsOut, settings_from_stored, validated_changes
from yawmi.prefs.synced import SYNCED_KEYS

SELECT_SETTINGS = "SELECT key, value, updated_at FROM yawmi.user_settings"
ZONE_CHANGED_AT = "SELECT updated_at FROM yawmi.user_settings WHERE key = 'time_zone'"
UPSERT_SETTING = """
INSERT INTO yawmi.user_settings (key, value, updated_at)
VALUES ($1, $2::jsonb, now())
ON CONFLICT (user_id, key) DO UPDATE SET
    value = EXCLUDED.value,
    -- the time zone keeps the time it last really changed (V2-P9: a rest change soon after a zone
    -- change is floored, and the same zone sent again is no change)
    updated_at = CASE
        WHEN EXCLUDED.key = 'time_zone' AND yawmi.user_settings.value = EXCLUDED.value
            THEN yawmi.user_settings.updated_at
        ELSE now()
    END
"""


class PrefsStore(Protocol):
    async def get(self) -> SettingsOut: ...
    async def patch(self, changes: dict[str, Any]) -> SettingsOut: ...
    async def zone_changed_at(self) -> datetime | None:
        """When `time_zone` was last written, or None if never (V2-P9: a zone moved west brings
        today back, so a rest change soon after is floored)."""
        ...


class AsyncpgPrefsStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def get(self) -> SettingsOut:
        rows = await self._pool.fetch(SELECT_SETTINGS)
        stored = {
            r["key"]: json.loads(r["value"]) if isinstance(r["value"], str) else r["value"]
            for r in rows
        }
        stamps = {r["key"]: r["updated_at"] for r in rows if r["key"] in SYNCED_KEYS}
        return settings_from_stored(stored, stamps)

    async def zone_changed_at(self) -> datetime | None:
        changed: datetime | None = await self._pool.fetchval(ZONE_CHANGED_AT)
        return changed

    async def patch(self, changes: dict[str, Any]) -> SettingsOut:
        # every key of one PATCH in one transaction: a failure halfway keeps none of them
        # (R-handover m-12)
        rows = [(key, json.dumps(value)) for key, value in validated_changes(changes).items()]
        async with self._pool.acquire() as conn, conn.transaction():
            await conn.executemany(UPSERT_SETTING, rows)
        return await self.get()
