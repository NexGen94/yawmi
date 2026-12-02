"""The user's calendar (W4): a time zone and a week start decide the day and the week.

Pure: no I/O. The day and week bounds are checked at 23:59:59 and 00:00:00 local, for both a
Sunday and a Monday week start, across the daylight-saving changes of two zones.
"""

from datetime import UTC, date, datetime

import pytest

from yawmi.domain.calendar import DEFAULT_WEEK_START, UserCalendar
from yawmi.domain.days import DEFAULT_TZ, is_valid_tz

LA = "America/Los_Angeles"
LONDON = "Europe/London"


def utc(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def test_the_defaults_are_riyadh_and_sunday() -> None:
    cal = UserCalendar()
    assert (cal.tz, cal.week_start) == (DEFAULT_TZ, DEFAULT_WEEK_START) == ("Asia/Riyadh", "sun")


def test_two_zones_see_a_different_today_at_the_same_instant() -> None:
    now = utc("2026-11-09T22:00:00")
    assert UserCalendar("Asia/Riyadh").day(now) == date(2026, 11, 10)
    assert UserCalendar(LA).day(now) == date(2026, 11, 9)
    assert UserCalendar("Pacific/Kiritimati").day(now) == date(2026, 11, 10)


@pytest.mark.parametrize("name", ["Mars/Base", "", "asia/riyadh", "localtime", "../etc/passwd"])
def test_an_unknown_zone_is_refused(name: str) -> None:
    assert not is_valid_tz(name)
    with pytest.raises(ValueError):
        UserCalendar(name)


def test_an_unknown_week_start_is_refused() -> None:
    with pytest.raises(ValueError):
        UserCalendar(LA, "fri")  # type: ignore[arg-type]


# (zone, instant, local day, sunday-week, monday-week): the instants straddle local midnight
# and the clock change of the zone.
SPRING_LA = [
    # 2026-03-08 (Sunday) 02:00 PST becomes 03:00 PDT
    (LA, "2026-03-08T07:59:59", date(2026, 3, 7), (3, 1, 3, 7), (3, 2, 3, 8)),
    (LA, "2026-03-08T08:00:00", date(2026, 3, 8), (3, 8, 3, 14), (3, 2, 3, 8)),
    (LA, "2026-03-09T06:59:59", date(2026, 3, 8), (3, 8, 3, 14), (3, 2, 3, 8)),
    (LA, "2026-03-09T07:00:00", date(2026, 3, 9), (3, 8, 3, 14), (3, 9, 3, 15)),
]
FALL_LA = [
    # 2026-11-01 (Sunday) 02:00 PDT becomes 01:00 PST: that day is 25 hours long
    (LA, "2026-11-01T06:59:59", date(2026, 10, 31), (10, 25, 10, 31), (10, 26, 11, 1)),
    (LA, "2026-11-01T07:00:00", date(2026, 11, 1), (11, 1, 11, 7), (10, 26, 11, 1)),
    (LA, "2026-11-02T07:59:59", date(2026, 11, 1), (11, 1, 11, 7), (10, 26, 11, 1)),
    (LA, "2026-11-02T08:00:00", date(2026, 11, 2), (11, 1, 11, 7), (11, 2, 11, 8)),
]
SPRING_LONDON = [
    # 2026-03-29 (Sunday) 01:00 GMT becomes 02:00 BST: that day is 23 hours long
    (LONDON, "2026-03-28T23:59:59", date(2026, 3, 28), (3, 22, 3, 28), (3, 23, 3, 29)),
    (LONDON, "2026-03-29T00:00:00", date(2026, 3, 29), (3, 29, 4, 4), (3, 23, 3, 29)),
    (LONDON, "2026-03-29T22:59:59", date(2026, 3, 29), (3, 29, 4, 4), (3, 23, 3, 29)),
    (LONDON, "2026-03-29T23:00:00", date(2026, 3, 30), (3, 29, 4, 4), (3, 30, 4, 5)),
]


def span(bounds: tuple[int, int, int, int]) -> tuple[date, date]:
    a, b, c, d = bounds
    return date(2026, a, b), date(2026, c, d)


@pytest.mark.parametrize(
    ("zone", "instant", "day", "sunday", "monday"), SPRING_LA + FALL_LA + SPRING_LONDON
)
def test_day_and_week_bounds_across_a_clock_change(
    zone: str,
    instant: str,
    day: date,
    sunday: tuple[int, int, int, int],
    monday: tuple[int, int, int, int],
) -> None:
    now = utc(instant)
    assert UserCalendar(zone, "sun").day(now) == day
    assert UserCalendar(zone, "sun").week(now) == span(sunday)
    assert UserCalendar(zone, "mon").week(now) == span(monday)


def test_a_naive_instant_is_refused() -> None:
    with pytest.raises(ValueError):
        UserCalendar().day(datetime(2026, 11, 9, 12, 0))


def test_no_zone_is_ahead_of_the_latest_local_day() -> None:
    from yawmi.domain.days import latest_local_day

    for instant in ("2026-11-09T09:59:59", "2026-11-09T10:00:00", "2026-11-09T21:00:00"):
        now = utc(instant)
        assert latest_local_day(now) == UserCalendar("Pacific/Kiritimati").day(now)
        assert latest_local_day(now) >= UserCalendar("Pacific/Auckland").day(now)
    with pytest.raises(ValueError):
        latest_local_day(datetime(2026, 11, 9, 12, 0))
