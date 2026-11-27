"""Settings store protocol and Postgres implementation.

`goals_source` is a server-side switch kept in `yawmi.user_settings` beside the settings but not
one of them: `GET /v1/settings` does not show it and `PATCH /v1/settings` cannot change it
(`SettingsPatch` forbids unknown keys). It is read from the table on every call, never cached,
so flipping the row takes effect on the next request without a redeploy. Anything stored there
but `"mirror"` or `"local"` (a corrupt or hand-written value) reads as `"mirror"`.

The switch is the owner's alone, because the mirror it chooses is (design T3 section 4): on the
pool of any other tenant `get_goals_source` is `"local"` without a query, whatever is stored, and
`set_goals_source` raises `MirrorUnavailable` and writes nothing.
"""

import json
from typing import Any, Literal, Protocol

import asyncpg

from yawmi.db.tenant import MirrorUnavailable, TenantPool
from yawmi.prefs.models import SettingsOut, settings_from_stored, validated_changes

GoalsSourceName = Literal["mirror", "local"]
GOALS_SOURCE_KEY = "goals_source"
DEFAULT_GOALS_SOURCE: GoalsSourceName = "mirror"

SELECT_SETTINGS = "SELECT key, value FROM yawmi.user_settings"
SELECT_GOALS_SOURCE = "SELECT value FROM yawmi.user_settings WHERE key = 'goals_source'"
UPSERT_SETTING = """
INSERT INTO yawmi.user_settings (key, value, updated_at)
VALUES ($1, $2::jsonb, now())
ON CONFLICT (user_id, key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_at = now()
"""


def goals_source_from_stored(value: Any) -> GoalsSourceName:
    """The stored switch value, or `"mirror"` for a missing or corrupt one.

    Either the value itself (`"local"`: a JSON codec on the pool, a fake) or its jsonb text
    (`'"local"'`: asyncpg without a codec) is accepted.
    """
    if value in ("mirror", "local"):
        return value  # type: ignore[no-any-return]
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return DEFAULT_GOALS_SOURCE
    return "local" if value == "local" else DEFAULT_GOALS_SOURCE


class PrefsStore(Protocol):
    async def get(self) -> SettingsOut: ...
    async def patch(self, changes: dict[str, Any]) -> SettingsOut: ...
    async def get_goals_source(self) -> GoalsSourceName: ...
    async def set_goals_source(self, source: GoalsSourceName) -> None: ...


class AsyncpgPrefsStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def get(self) -> SettingsOut:
        rows = await self._pool.fetch(SELECT_SETTINGS)
        stored = {
            r["key"]: json.loads(r["value"]) if isinstance(r["value"], str) else r["value"]
            for r in rows
        }
        return settings_from_stored(stored)

    async def patch(self, changes: dict[str, Any]) -> SettingsOut:
        # every key of one PATCH in one transaction: a failure halfway keeps none of them
        # (R-handover m-12)
        rows = [(key, json.dumps(value)) for key, value in validated_changes(changes).items()]
        async with self._pool.acquire() as conn, conn.transaction():
            await conn.executemany(UPSERT_SETTING, rows)
        return await self.get()

    def _not_the_owner(self) -> bool:
        return isinstance(self._pool, TenantPool) and not self._pool.tenant.is_owner

    async def get_goals_source(self) -> GoalsSourceName:
        if self._not_the_owner():
            return "local"
        return goals_source_from_stored(await self._pool.fetchval(SELECT_GOALS_SOURCE))

    async def set_goals_source(self, source: GoalsSourceName) -> None:
        if source not in ("mirror", "local"):
            raise ValueError(f"unknown goals source: {source!r}")
        if self._not_the_owner():
            raise MirrorUnavailable
        await self._pool.execute(UPSERT_SETTING, GOALS_SOURCE_KEY, json.dumps(source))
