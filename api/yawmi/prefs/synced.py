"""The preferences each device keeps and the server merges (V2-P8, D-158): the quick rail, the
favorites, the home layout and the smart nudges.

A device shows its own copy at once and writes a change through its event queue: a `prefs_saved`
event `{key, value}` whose `occurred_at` is the moment the person made the change. The server keeps,
per key, the value of the newest change (`updated_at` = that `occurred_at`); an older change that
arrives late changes nothing, so a queue replayed after days cannot undo a newer choice made on
another device. `PATCH /v1/settings` does not write these keys: one writer, one clock.

`GET /v1/settings` returns each key as `{value, updated_at}`, or `null` while no device has saved
it, and the device keeps whichever of its copy and the server's is newer.

Every value is checked strictly here, with a bound on its size, and an unknown key is refused: a
refused event refuses its batch (422) and nothing is stored.

The home layout is the one value that is merged rather than replaced (V3-04): a page from before v3
knows nine cards and writes those nine, so a change it makes keeps the cards the stored layout has
and it omits, at their stored place and with their stored visibility (`merged_home_layout`). The
release order is the API first: an older API refuses a layout with the v3 cards.
"""

import json
from collections.abc import Callable, Hashable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal, get_args
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    TypeAdapter,
    ValidationError,
)
from pydantic_core import PydanticCustomError

from yawmi.habits.models import Clock
from yawmi.text import StorableText

# the ids of `QUICK_ACTIONS` in web/src/shell/quick-actions.ts
QuickActionId = Literal[
    "habit", "task", "calendar", "focus", "breath", "morning", "evening", "mood"
]
MAX_RAIL = 8  # MAX_VISIBLE of the web rail

# the cards of HOME_CARDS in web/src/home/layout.ts; the first three are the core cards. «late» is no
# longer drawn (V3-04 folds it into the tasks card) and stays accepted, so an older page's layout is taken.
HomeCardId = Literal[
    "indicators",
    "tasks",
    "habits",
    "late",
    "mission",
    "quick",
    "entries",
    "summary",
    "domains",
    "review",
    "closed",
    "plan",
    "goals",
]
CORE_CARDS: frozenset[str] = frozenset({"indicators", "tasks", "habits"})

FavoriteKind = Literal["goal", "habit", "task"]
MAX_FAVORITES = 50
MAX_FAVORITE_TITLE = 120
MAX_FAVORITE_ID = 64  # a habit code, a goal ref or a task UUID

NudgeTone = Literal["calm", "direct"]
MAX_NUDGES_PER_DAY = 5

SyncedKey = Literal["quick_rail", "favorites", "home_layout", "nudges"]
SYNCED_KEYS: tuple[str, ...] = get_args(SyncedKey)


def _unique_by[T](key: Callable[[T], Hashable]) -> Callable[[list[T]], list[T]]:
    def check(items: list[T]) -> list[T]:
        if len({key(item) for item in items}) != len(items):
            raise PydanticCustomError("duplicate_items", "العنصر لا يتكرر في القائمة")
        return items

    return check


def _same[T](item: T) -> T:
    return item


def _no_core(cards: list[str]) -> list[str]:
    if CORE_CARDS.intersection(cards):
        raise PydanticCustomError("core_card_hidden", "البطاقات الأساسية الثلاث لا تُخفى")
    return cards


QuickRail = Annotated[
    list[QuickActionId], Field(max_length=MAX_RAIL), AfterValidator(_unique_by(_same))
]
HomeCards = Annotated[
    list[HomeCardId],
    Field(max_length=len(get_args(HomeCardId))),
    AfterValidator(_unique_by(_same)),
]


class FavoriteIO(BaseModel):
    """One starred goal, habit or task: what opens it and the title it had when it was starred."""

    model_config = ConfigDict(extra="forbid")

    kind: FavoriteKind
    id: Annotated[StorableText, Field(min_length=1, max_length=MAX_FAVORITE_ID)]
    title: Annotated[StorableText, Field(min_length=1, max_length=MAX_FAVORITE_TITLE)]


Favorites = Annotated[
    list[FavoriteIO],
    Field(max_length=MAX_FAVORITES),
    AfterValidator(_unique_by(lambda f: (f.kind, f.id))),
]


class HomeLayoutIO(BaseModel):
    """The cards of the home board, top to bottom, and the ones turned off (never a core card).
    The density of the page (`compact`) is the device's own and is not here."""

    model_config = ConfigDict(extra="forbid")

    order: HomeCards
    hidden: Annotated[HomeCards, AfterValidator(_no_core)]


class NudgesIO(BaseModel):
    """The smart nudges: their tone, how many a day at most, and the quiet hours (from, to; a
    window that passes midnight when `quiet_from` is the later clock). Kept and shown only: no
    nudge is sent from them yet."""

    model_config = ConfigDict(extra="forbid")

    tone: NudgeTone
    daily_limit: Annotated[StrictInt, Field(ge=0, le=MAX_NUDGES_PER_DAY)]
    quiet_from: Clock
    quiet_to: Clock


class _Saved(BaseModel):
    model_config = ConfigDict(extra="forbid")


class QuickRailSaved(_Saved):
    key: Literal["quick_rail"]
    value: QuickRail


class FavoritesSaved(_Saved):
    key: Literal["favorites"]
    value: Favorites


class HomeLayoutSaved(_Saved):
    key: Literal["home_layout"]
    value: HomeLayoutIO


class NudgesSaved(_Saved):
    key: Literal["nudges"]
    value: NudgesIO


PrefsSavedPayload = Annotated[
    QuickRailSaved | FavoritesSaved | HomeLayoutSaved | NudgesSaved, Field(discriminator="key")
]
_PAYLOAD: TypeAdapter[QuickRailSaved | FavoritesSaved | HomeLayoutSaved | NudgesSaved] = (
    TypeAdapter(PrefsSavedPayload)
)


def merged_home_layout(stored: Any, incoming: Mapping[str, Any]) -> dict[str, Any]:
    """The home layout to keep when `incoming` replaces `stored`: `incoming` as it is, plus each card
    of `stored` that `incoming` omits (a page from before v3 does not know the v3 cards), put back
    right after the card it followed in `stored` and hidden only if it was hidden there.

    `incoming` decides the place and the visibility of every card it names, so a page can still turn
    a card on. A card in neither is not added: the page that reads the layout puts it at its default
    place. Nothing stored, or a stored value that no longer validates: `incoming` unchanged.

    It never raises for a valid `incoming` (it runs inside the ingest: an error there would refuse the batch and the
    device would send it again forever): a card already in `hidden` is not added again, and a merge that would not
    validate is `incoming` unchanged.
    """
    order = list(incoming["order"])
    hidden = list(incoming["hidden"])
    try:
        _, kept = synced_value({"key": "home_layout", "value": stored})
    except ValidationError:
        return {"order": order, "hidden": hidden}
    named = set(order)
    for index, card in enumerate(kept["order"]):
        if card in named:
            continue
        before = next((c for c in reversed(kept["order"][:index]) if c in order), None)
        order.insert(0 if before is None else order.index(before) + 1, card)
        if card in kept["hidden"] and card not in hidden:
            hidden.append(card)
    try:
        _, value = synced_value({"key": "home_layout", "value": {"order": order, "hidden": hidden}})
    except ValidationError:
        return {"order": list(incoming["order"]), "hidden": list(incoming["hidden"])}
    return value


def synced_value(payload: Mapping[str, Any]) -> tuple[str, Any]:
    """The key and the JSON value to store for a `prefs_saved` payload; a `ValidationError` when
    the key is unknown or the value has the wrong shape or size."""
    saved = _PAYLOAD.validate_python(dict(payload))
    return saved.key, saved.model_dump(mode="json")["value"]


@dataclass(frozen=True)
class PrefsSaved:
    """Upsert into `user_settings` on `(user_id, key)` when `logged_at >= updated_at`."""

    event_id: UUID
    key: str
    value: Any
    logged_at: datetime


# The stored `updated_at` of a synced key is the moment of the change that wrote it, so the
# comparison is between two changes, never with the server's clock. Same moment: the later
# arrival wins, as for `task_saved`.
UPSERT_SYNCED = """
INSERT INTO yawmi.user_settings (key, value, updated_at)
VALUES ($1, $2::jsonb, $3)
ON CONFLICT (user_id, key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_at = EXCLUDED.updated_at
WHERE EXCLUDED.updated_at >= yawmi.user_settings.updated_at
"""


def synced_args(intent: PrefsSaved) -> tuple[object, ...]:
    return (intent.key, json.dumps(intent.value), intent.logged_at)


# --- what `GET /v1/settings` returns ------------------------------------------------------------


class QuickRailOut(BaseModel):
    value: QuickRail
    updated_at: datetime


class FavoritesOut(BaseModel):
    value: Favorites
    updated_at: datetime


class HomeLayoutOut(BaseModel):
    value: HomeLayoutIO
    updated_at: datetime


class NudgesOut(BaseModel):
    value: NudgesIO
    updated_at: datetime


def synced_from_stored(
    stored: Mapping[str, Any], stamps: Mapping[str, datetime]
) -> dict[str, dict[str, Any]]:
    """`{key: {value, updated_at}}` for each synced key stored with a valid value and a stamp; a
    stored value that no longer validates is left out (read as `null`), never an error."""
    out: dict[str, dict[str, Any]] = {}
    for key in SYNCED_KEYS:
        if key not in stored or key not in stamps:
            continue
        try:
            synced_value({"key": key, "value": stored[key]})
        except ValidationError:
            continue
        out[key] = {"value": stored[key], "updated_at": stamps[key]}
    return out
