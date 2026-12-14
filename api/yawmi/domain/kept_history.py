"""The server's evaluation of `yawmi.domain.kept.kept_streak`, at a cost that follows the log rows.

`kept_streak` is the reference (the vectors, TypeScript and Swift follow it): it judges every day
since `start_day`. This module gives the same result, proven equal by
`api/tests/test_kept_equivalence.py`, by judging only the logged days with the reference predicate
(`kept._judge`) and counting the runs of days without a log between them by arithmetic:

- for an abstain habit every scheduled day of such a run is kept, so the run adds its length to
  the streak, and a threshold crossed inside it is dated with the k-th scheduled day of the run;
- for a build habit every scheduled day of the run that is not the rest day in force is a lapse.
  The run is cut by month (grace days are per calendar month) and by rest change; each piece adds
  its lapses to its month, and the third lapse of a month restarts the streak. Once the streak is
  zero nothing before the run's last month can change the result but the gap length, so those
  months are counted at once. The grace days of the current month (two at most) are found by a scan
  of that month alone.

The days the reference neutralises without a log (today, a rest day) are left out of the runs.
"""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Iterable, Sequence
from datetime import date, timedelta

from yawmi.domain.habits import HabitLog, HabitSpec
from yawmi.domain.history import aggregate_once, count_scheduled
from yawmi.domain.kept import (
    DAY_STEPS,
    DEFAULT_REST_WEEKDAY,
    GRACE_PER_MONTH,
    KeptStreak,
    Milestone,
    RestChange,
    _judge,
    _Walk,
    check_daily,
    check_rest,
    day_view,
    rest_applies,
)
from yawmi.domain.periods import is_scheduled, weekday_bit

__all__ = ["kept_on"]

_ONE_DAY = timedelta(days=1)


class _Rest:
    """The rest weekday in force on a day, by bisection over the sorted changes."""

    def __init__(self, changes: Sequence[RestChange]) -> None:
        self.froms = [c.effective_from for c in changes]
        self.weekdays = [c.weekday for c in changes]

    def at(self, day: date) -> int | None:
        i = bisect_right(self.froms, day)
        return DEFAULT_REST_WEEKDAY if i == 0 else self.weekdays[i - 1]

    def segments(self, first: date, last: date) -> Iterable[tuple[date, date, int | None]]:
        """`[first, last]` cut where a change takes effect, each piece with its rest weekday."""
        day = first
        while day <= last:
            i = bisect_right(self.froms, day)
            end = last if i == len(self.froms) else min(last, self.froms[i] - _ONE_DAY)
            yield day, end, self.at(day)
            day = end + _ONE_DAY


def _weekday_count(first: date, last: date, weekday: int) -> int:
    head = first + timedelta(days=(weekday - weekday_bit(first)) % 7)
    return 0 if head > last else (last - head).days // 7 + 1


def _count_on_weekday(spec: HabitSpec, first: date, last: date, weekday: int) -> int:
    """How many scheduled days of `[first, last]` fall on `weekday`, by arithmetic."""
    first = max(first, spec.start_day)
    if spec.end_day is not None:
        last = min(last, spec.end_day)
    if first > last:
        return 0
    if spec.schedule_kind == "every_day":
        return _weekday_count(first, last, weekday)
    if spec.schedule_kind == "weekdays":
        assert spec.weekday_mask is not None
        return _weekday_count(first, last, weekday) if spec.weekday_mask >> weekday & 1 else 0
    assert spec.every_n is not None and spec.anchor_day is not None
    n = spec.every_n
    head = first + timedelta(days=(spec.anchor_day - first).days % n)
    if head > last:
        return 0
    terms = (last - head).days // n + 1
    step = n % 7
    offset = (weekday - weekday_bit(head)) % 7
    if step == 0:
        return terms if offset == 0 else 0
    k0 = next(k for k in range(7) if k * step % 7 == offset)
    return 0 if k0 >= terms else (terms - 1 - k0) // 7 + 1


def _kth(spec: HabitSpec, first: date, k: int) -> date:
    """The `k`-th scheduled day from `first` on (`k >= 1`; the caller knows it exists)."""
    if spec.schedule_kind == "every_day":
        return first + timedelta(days=k - 1)
    if spec.schedule_kind == "weekdays":
        assert spec.weekday_mask is not None
        per = spec.weekday_mask.bit_count()
        weeks = (k - 1) // per
        left = k - weeks * per
        day = first + timedelta(days=7 * weeks)
        while True:
            if is_scheduled(day, spec):
                left -= 1
                if left == 0:
                    return day
            day += _ONE_DAY
    assert spec.every_n is not None and spec.anchor_day is not None
    head = first + timedelta(days=(spec.anchor_day - first).days % spec.every_n)
    return head + timedelta(days=(k - 1) * spec.every_n)


def _lapses(spec: HabitSpec, rest: _Rest, first: date, last: date) -> int:
    """The scheduled days of `[first, last]` off the rest day in force: the lapses of a run."""
    total = 0
    for p, q, weekday in rest.segments(first, last):
        total += count_scheduled(spec, p, q)
        if weekday is not None:
            total -= _count_on_weekday(spec, p, q, weekday)
    return total


def _month_end(day: date) -> date:
    following = date(day.year + day.month // 12, day.month % 12 + 1, 1)
    return following - _ONE_DAY


class _Gaps:
    """The runs of days without a log, for one walk."""

    def __init__(self, spec: HabitSpec, walk: _Walk, rest: _Rest, today: date) -> None:
        self.spec = spec
        self.walk = walk
        self.rest = rest
        self.month = (today.year, today.month)
        self.weekly = spec.schedule_kind != "every_n_days"

    def run(self, first: date, last: date) -> None:
        if first > last:
            return
        if self.walk.abstain:
            self._kept(first, last)
        else:
            self._lapsed(first, last)

    def _kept(self, first: date, last: date) -> None:
        walk = self.walk
        count = count_scheduled(self.spec, first, last)
        if count == 0:
            return
        for n, kind in DAY_STEPS:
            if kind not in walk.got and walk.streak < n <= walk.streak + count:
                walk.got.add(kind)
                walk.milestones.append(Milestone(kind, _kth(self.spec, first, n - walk.streak), n))
        walk.streak += count
        walk.best = max(walk.best, walk.streak)
        walk.gap = 0

    def _lapsed(self, first: date, last: date) -> None:
        final = last.replace(day=1)
        day = first
        while day <= last:
            if self.walk.streak == 0 and day < final:
                self.walk.gap += _lapses(self.spec, self.rest, day, final - _ONE_DAY)
                day = final
                continue
            end = min(last, _month_end(day))
            count = self._piece(day, end)
            if count == 0 and self.weekly and day.day == 1 and end == _month_end(day):
                # a whole month of one rest segment without a lapse: no scheduled weekday is off
                # that rest day, so the rest of the segment has none either
                seg_end = next(iter(self.rest.segments(day, last)))[1]
                if seg_end >= end:
                    day = seg_end + _ONE_DAY
                    continue
            day = end + _ONE_DAY

    def _piece(self, first: date, last: date) -> int:
        """One month (or less) of a run: its lapses go to its month, the third restarts."""
        walk = self.walk
        count = _lapses(self.spec, self.rest, first, last)
        if count == 0:
            return 0
        walk.gap += count
        if walk.streak == 0:
            return count  # no streak to rescue: no grace day is spent, and nothing is counted
        month = (first.year, first.month)
        seen = walk.lapses.get(month, 0)
        if month == self.month and seen < GRACE_PER_MONTH:
            walk.grace.setdefault(month, []).extend(
                self._first_lapses(first, last, GRACE_PER_MONTH - seen)
            )
        # counted while the streak runs: up to the lapse past the grace days, which ends it
        counted = min(count, max(GRACE_PER_MONTH + 1 - seen, 1))
        walk.lapses[month] = seen + counted
        if seen + counted > GRACE_PER_MONTH:
            walk.streak = 0
        return count

    def _first_lapses(self, first: date, last: date, need: int) -> list[date]:
        found: list[date] = []
        day = first
        while day <= last and len(found) < need:
            if is_scheduled(day, self.spec) and self.rest.at(day) != weekday_bit(day):
                found.append(day)
            day += _ONE_DAY
        return found


def kept_on(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, rest: Sequence[RestChange]
) -> KeptStreak:
    """`kept.kept_streak`, with the work following the log rows (see the module header)."""
    check_daily(spec)
    checked = check_rest(rest)
    # no rest day for a weekdays or every-n-days schedule, nor for an abstain habit
    changes = _Rest(checked if rest_applies(spec) else [RestChange(None, spec.start_day)])
    raw = aggregate_once(spec, logs, today)
    last = today if spec.end_day is None else min(today, spec.end_day)
    settled = min(last, today - _ONE_DAY)
    walk = _Walk(spec.polarity == "abstain")
    gaps = _Gaps(spec, walk, changes, today)
    cursor = spec.start_day
    for day in sorted(raw):
        if day > last or not is_scheduled(day, spec):
            continue
        gaps.run(cursor, min(day - _ONE_DAY, settled))
        verdict = _judge(spec, day_view(spec, raw[day]), day, today, changes.at(day))
        if verdict == "count":
            walk.count(day)
        elif verdict == "lapse":
            walk.lapse(day)
        cursor = day + _ONE_DAY
    gaps.run(cursor, settled)
    return walk.result(today)
