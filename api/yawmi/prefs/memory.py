"""In-memory settings store for tests."""

from datetime import datetime
from typing import Any

from yawmi.prefs.models import SettingsOut, settings_from_stored, validated_changes
from yawmi.prefs.synced import PrefsSaved


class InMemoryPrefsStore:
    def __init__(self) -> None:
        self._values: dict[str, Any] = {}
        self._stamps: dict[str, datetime] = {}

    async def get(self) -> SettingsOut:
        return settings_from_stored(self._values, self._stamps)

    async def patch(self, changes: dict[str, Any]) -> SettingsOut:
        self._values.update(validated_changes(changes))
        return await self.get()

    def save_synced(self, intent: PrefsSaved) -> None:
        """What `UPSERT_SYNCED` does: the newest change wins, the later arrival on a tie."""
        stamp = self._stamps.get(intent.key)
        if stamp is None or intent.logged_at >= stamp:
            self._values[intent.key] = intent.value
            self._stamps[intent.key] = intent.logged_at
