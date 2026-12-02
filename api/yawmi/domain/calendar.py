"""The calendar of one user: a time zone and the day the week starts on.

`UserCalendar` is the single place the server asks "which day is it for this user" and "which
week is this day in". It is built from the user's preferences (`yawmi.prefs.models.calendar_of`);
`Asia/Riyadh` and Sunday are only the defaults of a user who has not set them. Pure: no I/O and
no clock, the instant is always passed in.
"""

from dataclasses import dataclass
from datetime import date, datetime

from yawmi.domain.days import DEFAULT_TZ, day_key, is_valid_tz
from yawmi.domain.periods import WeekStart, check_week_start, period_bounds

DEFAULT_WEEK_START: WeekStart = "sun"


@dataclass(frozen=True, slots=True)
class UserCalendar:
    tz: str = DEFAULT_TZ
    week_start: WeekStart = DEFAULT_WEEK_START

    def __post_init__(self) -> None:
        if not is_valid_tz(self.tz):
            raise ValueError(f"unknown tz: {self.tz!r}")
        check_week_start(self.week_start)

    def day(self, instant: datetime) -> date:
        """The user's local day of `instant` (timezone-aware)."""
        return day_key(instant, self.tz)

    def week(self, instant: datetime) -> tuple[date, date]:
        """The first and last day of the user's week that holds `instant`."""
        return period_bounds(self.day(instant), "week", self.week_start)
