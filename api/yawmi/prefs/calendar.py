"""The two preferences that decide a user's day and week (W4): `time_zone` and `week_start`.

`TimeZoneName` is an IANA name the server can load (exact, case-sensitive), `WeekStartChoice` the
existing `sat`/`sun`/`mon` enum of the habit rules. `calendar_of` turns a user's settings into the
`UserCalendar` every route, store and the reminder scheduler ask for the day. Defaults (Asia/Riyadh,
Sunday) apply to a user who has not set them, which is also every row that existed before W4.
"""

import json
from collections.abc import Mapping
from typing import Annotated, Any, Protocol, get_args

from pydantic import AfterValidator, StringConstraints
from pydantic_core import PydanticCustomError

from yawmi.domain.calendar import DEFAULT_WEEK_START, UserCalendar
from yawmi.domain.days import DEFAULT_TZ, is_valid_tz
from yawmi.domain.periods import WeekStart

DEFAULT_TIME_ZONE = DEFAULT_TZ
MAX_ZONE_LENGTH = 64  # the longest IANA name is 30; the database constraint (0012) allows 64


def _known_zone(name: str) -> str:
    if len(name) > MAX_ZONE_LENGTH or not is_valid_tz(name):
        raise PydanticCustomError("time_zone_unknown", "منطقة زمنية غير معروفة")
    return name


# the length bounds are in the contract (OpenAPI `minLength`/`maxLength`) as well as in the check
TimeZoneName = Annotated[
    str, StringConstraints(min_length=1, max_length=MAX_ZONE_LENGTH), AfterValidator(_known_zone)
]
WeekStartChoice = WeekStart


class HasCalendar(Protocol):
    time_zone: str
    week_start: WeekStart


def calendar_of(prefs: HasCalendar) -> UserCalendar:
    """The calendar of a user's settings: the one place settings become a day and a week."""
    return UserCalendar(prefs.time_zone, prefs.week_start)


SELECT_CALENDAR = (
    "SELECT key, value FROM yawmi.user_settings WHERE key IN ('time_zone', 'week_start')"
)


def calendar_from_stored(stored: Mapping[str, Any]) -> UserCalendar:
    """The calendar of the stored `key -> value` rows; a missing or invalid value is the default."""
    tz, week_start = stored.get("time_zone"), stored.get("week_start")
    if not isinstance(tz, str) or len(tz) > MAX_ZONE_LENGTH or not is_valid_tz(tz):
        tz = DEFAULT_TIME_ZONE
    if week_start not in get_args(WeekStart):
        week_start = DEFAULT_WEEK_START
    return UserCalendar(tz, week_start)


async def read_calendar(db: Any) -> UserCalendar:
    """The calendar of the user `db` is bound to (a tenant pool or a connection inside one).

    For a store that needs the user's day deep inside a write and has no request to ask: one
    small read, never an error (the default calendar answers a missing or bad value).
    """
    rows = await db.fetch(SELECT_CALENDAR)
    stored = {
        row["key"]: json.loads(row["value"]) if isinstance(row["value"], str) else row["value"]
        for row in rows
    }
    return calendar_from_stored(stored)
