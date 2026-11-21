"""In-memory settings store for tests."""

from typing import Any

from yawmi.prefs.models import SettingsOut, settings_from_stored, validated_changes
from yawmi.prefs.store import DEFAULT_GOALS_SOURCE, GOALS_SOURCE_KEY, GoalsSourceName


class InMemoryPrefsStore:
    def __init__(self) -> None:
        self._values: dict[str, Any] = {}

    async def get(self) -> SettingsOut:
        return settings_from_stored(self._values)

    async def patch(self, changes: dict[str, Any]) -> SettingsOut:
        self._values.update(validated_changes(changes))
        return await self.get()

    async def get_goals_source(self) -> GoalsSourceName:
        return "local" if self._values.get(GOALS_SOURCE_KEY) == "local" else DEFAULT_GOALS_SOURCE

    async def set_goals_source(self, source: GoalsSourceName) -> None:
        if source not in ("mirror", "local"):
            raise ValueError(f"unknown goals source: {source!r}")
        self._values[GOALS_SOURCE_KEY] = source
