"""`writing_stats`: the writing days of a month and the flexible streak (W5, H-13 section 2).

Pure: the days written, today and the month come in; no clock, no database. Case names T1..T8
trace back to the H-13 table of cases.
"""

from datetime import date, timedelta

import pytest

from yawmi.journal.stats import STREAK_WINDOW_DAYS, month_bounds, writing_stats


def nov(*days: int) -> list[date]:
    return [date(2026, 11, d) for d in days]


def stats(days: list[date], today: date, month: date = date(2026, 11, 1)):
    return writing_stats(days, today, month)


def test_writing_days_counts_distinct_days() -> None:  # T1
    got = stats(nov(3, 5, 5, 7), date(2026, 11, 10))
    assert got.days_written == 3
    assert got.written_days == nov(3, 5, 7)


def test_a_day_is_counted_once_however_many_parts() -> None:  # T2
    got = stats(nov(10, 10), date(2026, 11, 10))
    assert got.days_written == 1 and got.written_days == nov(10)


def test_streak_bridges_one_gap() -> None:  # T3
    assert stats(nov(20, 21, 22, 24, 25), date(2026, 11, 25)).streak_current == 5


def test_streak_breaks_on_two_gaps() -> None:  # T4
    assert stats(nov(20, 21, 24, 25), date(2026, 11, 25)).streak_current == 2


def test_an_open_today_keeps_yesterdays_streak() -> None:  # T5
    assert stats(nov(22, 23, 24), date(2026, 11, 25)).streak_current == 3
    assert stats(nov(24), date(2026, 11, 25)).streak_current == 1


def test_the_streak_is_zero_after_two_open_days() -> None:  # T6
    assert stats(nov(21, 22, 23), date(2026, 11, 25)).streak_current == 0


def test_no_writing_at_all_is_zero() -> None:
    got = stats([], date(2026, 11, 25))
    assert (got.days_written, got.streak_current, got.written_days) == (0, 0, [])


def test_today_written_starts_the_streak_at_today() -> None:
    assert stats(nov(24, 25), date(2026, 11, 25)).streak_current == 2


def test_the_streak_crosses_the_month_boundary() -> None:
    days = [date(2026, 10, 30), date(2026, 10, 31), date(2026, 11, 1), date(2026, 11, 3)]
    got = stats(days, date(2026, 11, 3))
    assert got.streak_current == 4  # 11-02 is the one bridged gap
    assert got.days_written == 2 and got.written_days == [date(2026, 11, 1), date(2026, 11, 3)]


def test_a_streak_of_every_other_day_never_breaks() -> None:
    days = [date(2026, 11, 1) + timedelta(days=2 * i) for i in range(5)]  # 1, 3, 5, 7, 9
    assert stats(days, date(2026, 11, 9)).streak_current == 5


def test_days_after_today_do_not_count_toward_the_streak() -> None:
    assert stats(nov(8, 9, 12), date(2026, 11, 9)).streak_current == 2


def test_the_month_counts_only_its_own_days() -> None:
    days = [date(2026, 10, 31), *nov(1, 2), date(2026, 12, 1)]
    got = stats(days, date(2026, 11, 20))
    assert got.days_written == 2 and got.written_days == nov(1, 2)


@pytest.mark.parametrize(
    ("today", "elapsed"),
    [
        (date(2026, 11, 1), 1),  # the first day of the month is elapsed, counted with today
        (date(2026, 11, 25), 25),
        (date(2026, 11, 30), 30),
        (date(2026, 12, 1), 30),  # a month that has passed is whole
        (date(2027, 5, 9), 30),
        (date(2026, 10, 31), 0),  # a month that has not begun
        (date(2026, 1, 1), 0),
    ],
)
def test_days_elapsed(today: date, elapsed: int) -> None:
    got = stats([], today)
    assert (got.month_days, got.days_elapsed) == (30, elapsed)


def test_a_future_month_has_nothing_elapsed_or_written() -> None:  # T8
    got = writing_stats(nov(3), date(2026, 11, 25), date(2027, 1, 1))
    assert (got.days_elapsed, got.days_written, got.month_days) == (0, 0, 31)


@pytest.mark.parametrize(
    ("month", "length"),
    [
        (date(2028, 2, 1), 29),
        (date(2026, 2, 1), 28),
        (date(2100, 2, 1), 28),
        (date(2026, 12, 1), 31),
        (date(2026, 4, 1), 30),
    ],
)
def test_month_length(month: date, length: int) -> None:
    assert writing_stats([], date(2030, 1, 1), month).month_days == length
    first, last = month_bounds(month)
    assert (first, (last - first).days + 1) == (month, length)


def test_the_streak_window_is_stated() -> None:
    assert STREAK_WINDOW_DAYS == 400
