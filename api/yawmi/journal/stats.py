"""The writing days of a month and the flexible streak (H-13 section 2). Pure: no I/O, no clock.

A *writing day* is a local day with at least one journal entry, morning or evening; a mood alone
is a tap on a scale, not writing, and is not counted. The streak is measured back from today:

* it starts at the latest writing day, which must be today or yesterday (today still open is no
  gap, two open days end it);
* one unwritten day between two writing days is bridged and not counted; two in a row end it;
* it counts writing days, not calendar days, and never goes back further than
  `STREAK_WINDOW_DAYS` (the days the caller reads), so the read behind it is bounded.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from itertools import pairwise

STREAK_WINDOW_DAYS = 400  # the streak is counted over the last 400 days at most

# two writing days this far apart (one day unwritten between them) are one streak
_BRIDGEABLE_GAP = 2


@dataclass(frozen=True)
class WritingStats:
    month_days: int
    days_elapsed: int
    days_written: int
    streak_current: int
    written_days: list[date]


def month_bounds(month: date) -> tuple[date, date]:
    """The first and last day of the month that holds `month`."""
    first = month.replace(day=1)
    following = (first + timedelta(days=31)).replace(day=1)
    return first, following - timedelta(days=1)


def _streak(days: set[date], today: date) -> int:
    seen = sorted((d for d in days if d <= today), reverse=True)
    if not seen or (today - seen[0]).days > 1:
        return 0
    count = 1
    for newer, older in pairwise(seen):
        if (newer - older).days > _BRIDGEABLE_GAP:
            break
        count += 1
    return count


def writing_stats(days: Iterable[date], today: date, month: date) -> WritingStats:
    """The month of `month` and the streak as of `today`, from the days written (repeats are fine:
    a morning and an evening entry of one day are one day)."""
    written = set(days)
    first, last = month_bounds(month)
    month_days = (last - first).days + 1
    if today < first:
        elapsed = 0
    elif today > last:
        elapsed = month_days
    else:
        elapsed = (today - first).days + 1
    in_month = sorted(d for d in written if first <= d <= last)
    return WritingStats(
        month_days=month_days,
        days_elapsed=elapsed,
        days_written=len(in_month),
        streak_current=_streak(written, today),
        written_days=in_month,
    )
