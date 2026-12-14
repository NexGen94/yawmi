"""Settings store protocol and Postgres implementation."""

import json
from typing import Any, Protocol

import asyncpg

from yawmi.prefs.models import SettingsOut, settings_from_stored, validated_changes
from yawmi.prefs.synced import SYNCED_KEYS

SELECT_SETTINGS = "SELECT key, value, updated_at FROM yawmi.user_settings"
UPSERT_SETTING = """
INSERT INTO yawmi.user_settings (key, value, updated_at)
VALUES ($1, $2::jsonb, now())
ON CONFLICT (user_id, key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_at = now()
"""


class PrefsStore(Protocol):
    async def get(self) -> SettingsOut: ...
    async def patch(self, changes: dict[str, Any]) -> SettingsOut: ...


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

    async def patch(self, changes: dict[str, Any]) -> SettingsOut:
        # every key of one PATCH in one transaction: a failure halfway keeps none of them
        # (R-handover m-12)
        rows = [(key, json.dumps(value)) for key, value in validated_changes(changes).items()]
        async with self._pool.acquire() as conn, conn.transaction():
            await conn.executemany(UPSERT_SETTING, rows)
        return await self.get()
