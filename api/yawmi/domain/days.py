"""The local calendar day of an instant.

A day is the calendar day in the user's own time zone (W4); `Asia/Riyadh` is only the default
for a user who has not chosen one. `day_key` is the single place that turns an instant into a
day, so the server and the clients agree on day boundaries; the shared test vectors for it are
generated from this function.
"""

import importlib.resources
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

DEFAULT_TZ = "Asia/Riyadh"

# Files that load as a zone but are not IANA zone names: `localtime` (a Linux symlink to the
# machine's own zone), `posixrules` (a symlink-only rule file) and `Factory` (a placeholder with
# no rules, listed even by the tzdata package). The browser refuses all three, so the server must.
_NOT_ZONES = frozenset({"localtime", "posixrules", "Factory"})


@lru_cache(maxsize=1)
def _known_zones() -> frozenset[str]:
    """The IANA zone names, the same on every OS.

    They come from the pinned `tzdata` package's own list, not from `zoneinfo.available_timezones()`,
    which also scans the machine's zoneinfo directory: on Linux that adds `localtime` and `Factory`,
    on Windows it does not, so a name could be valid in CI and refused on a developer's machine.
    """
    try:
        listing = importlib.resources.files("tzdata").joinpath("zones").read_text("utf-8")
        names = {line.strip() for line in listing.splitlines()}
    except (ImportError, FileNotFoundError, OSError):  # tzdata is a dependency; this is a safety net
        names = set(available_timezones())
    return frozenset(name for name in names if name and name not in _NOT_ZONES)


@lru_cache(maxsize=64)
def _zone(tz: str) -> ZoneInfo:
    # exact membership: a case-insensitive file system (or `localtime`) must not make a name valid
    # on one machine and unknown on another
    if tz not in _known_zones():
        raise ValueError(f"unknown tz: {tz!r}")
    try:
        return ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        # ValueError: malformed key (absolute or `..` path); OSError: a directory, not a zone
        raise ValueError(f"unknown tz: {tz!r}") from None


def is_valid_tz(tz: str) -> bool:
    """Whether `tz` names an IANA zone this process can load."""
    try:
        _zone(tz)
    except ValueError:
        return False
    return True


def to_local(instant: datetime, tz: str) -> datetime:
    """`instant` as a wall-clock time in `tz` (timezone-aware, so no naive datetime is refused)."""
    if instant.tzinfo is None or instant.utcoffset() is None:
        raise ValueError("instant must be timezone-aware")
    return instant.astimezone(_zone(tz))


def day_key(instant: datetime, tz: str) -> date:
    """The calendar day `instant` falls on in `tz`.

    The instant must be timezone-aware: a naive datetime would silently take the server's zone,
    so it is refused. The day follows the instant, not the offset it was written with.
    """
    if instant.tzinfo is None or instant.utcoffset() is None:
        raise ValueError("instant must be timezone-aware")
    return to_local(instant, tz).date()


MAX_UTC_OFFSET = timedelta(hours=14)  # UTC+14 (Pacific/Kiritimati) is the furthest zone ahead


def latest_local_day(instant: datetime) -> date:
    """The local day of `instant` in the zone furthest ahead: no user's day is later than this.

    For a check that has no user at hand (a field validator): a day after this one is in the
    future in every time zone.
    """
    if instant.tzinfo is None or instant.utcoffset() is None:
        raise ValueError("instant must be timezone-aware")
    return (instant.astimezone(UTC) + MAX_UTC_OFFSET).date()
