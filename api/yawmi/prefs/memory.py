"""In-memory settings store for tests."""

from datetime import datetime
from typing import Any

from yawmi.events import models as event_models
from yawmi.prefs.models import SettingsOut, settings_from_stored, validated_changes
from yawmi.prefs.synced import PrefsSaved, merged_home_layout


class InMemoryPrefsStore:
    def __init__(self) -> None:
        self._values: dict[str, Any] = {}
        self._zone_changed_at: datetime | None = None
        self._stamps: dict[str, datetime] = {}

    async def get(self) -> SettingsOut:
        return settings_from_stored(self._values, self._stamps)

    async def patch(self, changes: dict[str, Any]) -> SettingsOut:
        valid = validated_changes(changes)
        if "time_zone" in valid and valid["time_zone"] != self._values.get("time_zone"):
            self._zone_changed_at = event_models.server_now()
        self._values.update(valid)
        return await self.get()

    async def zone_changed_at(self) -> datetime | None:
        return self._zone_changed_at

    def save_synced(self, intent: PrefsSaved) -> None:
        """What `UPSERT_SYNCED` does: the newest change wins, the later arrival on a tie; a home layout
        is merged with the stored one (`merged_home_layout`), as the Postgres store does."""
        stamp = self._stamps.get(intent.key)
        if stamp is None or intent.logged_at >= stamp:
            value = intent.value
            if intent.key == "home_layout":
                value = merged_home_layout(self._values.get(intent.key), value)
            self._values[intent.key] = value
            self._stamps[intent.key] = intent.logged_at
