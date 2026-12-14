"""The server's evaluation of the habit history rules of `yawmi.domain.habits`.

`yawmi.domain.habits` is the reference implementation: the committed vectors are generated from
it and TypeScript and Swift mirror it. This module is the server-only evaluation of the same
rules, with the same signatures, whose cost follows the log rows that exist and not the calendar
days since `start_day`. It is proven equal to the reference, byte for byte (floats bit for bit,
the same exception type and message), by `api/tests/test_walks_equivalence.py`. It is not
mirrored by the clients: they and the vectors follow the reference. A rule changes in the
reference first, then here.

Every server caller imports these names from here, never from `yawmi.domain.habits` (the same
test scans for it).

How it stays equal. Each indicator judges a period with the reference predicates
(`_period_state`, `_effective_target`, `_period_done`, `_geq`) on the real days. It does so for
the periods that hold a logged day, the clipped first and last periods and the current one. The
periods in between are untouched, so they all have one state: it is computed once, with the same
predicate, on one real untouched period, and counted arithmetically. `strength` is the one
exception: it replays the reference multiply-add, in the same order, over every scheduled day
since `start_day` (a closed form would change the last digits of the value the API returns).

Two pieces of the reference are shared, not copied: the arithmetic of one period (`_progress_of`,
behind `period_progress_on`) and the frame of the `strength` replay (`_strength_frame`: the last
day, the window and the keep factor). They are written once in `yawmi.domain.habits` and take the
days as the reference reads them or this module's view of the same days.
Because the equivalence tests compare this module with the reference, they cannot see a drift in
these two shared pieces; the committed vectors (checked by `gen_domain_vectors.py --check` in CI)
are their independent oracle.

Two places do not call a reference predicate, and say so here. `_judge` reads a one-day period
from its one day, which is `_period_state` for `start == end` (the reference walks a list of one
day three times). The skip test in `_replay` (`agg.neutral and agg.done <= 0.0`) is `_is_skipped`
inlined, because `_replay` runs once per logged day. Both are kept for speed, and are guarded by
the equivalence tests Q1 and Q2 (random histories, every period), the fixed cases and L1, which
turn red if either copy drifts from the reference.
"""

import dataclasses
from bisect import bisect_left, bisect_right
from collections.abc import Iterable, Sequence
from datetime import date, timedelta
from typing import Any, Literal, cast

from yawmi.domain.habits import (
    ChallengeProgress,
    HabitLog,
    HabitSpec,
    PeriodProgress,
    _aggregate,
    _Day,
    _effective_target,
    _geq,
    _period_done,
    _period_state,
    _progress_of,
    _settled_today,
    _strength_frame,
)
from yawmi.domain.periods import (
    _WEEK_START_WEEKDAY,
    Period,
    WeekStart,
    check_week_start,
    is_scheduled,
    period_bounds,
)

__all__ = [
    "adherence",
    "adherence_on",
    "aggregate_once",
    "challenge_progress",
    "challenge_progress_on",
    "completion_at",
    "count_scheduled",
    "first_week_runs",
    "keys_of",
    "period_progress",
    "period_progress_on",
    "streak",
    "streak_on",
    "strength",
    "strength_on",
]

_ONE_DAY = timedelta(days=1)


# ------------------------------------------------------------------------- days and counting


def _clip(spec: HabitSpec, first: date, last: date) -> tuple[date, date]:
    """`first` and `last` clipped to the habit's window `[start_day, end_day]`."""
    return max(first, spec.start_day), last if spec.end_day is None else min(last, spec.end_day)


def count_scheduled(spec: HabitSpec, first: date, last: date) -> int:
    """How many days of `[first, last]` the habit is scheduled on (`len(_scheduled_days(...))`),
    without walking them: whole weeks by the mask's popcount, an every-n rule by division."""
    first, last = _clip(spec, first, last)
    if first > last:
        return 0
    span = (last - first).days + 1
    if spec.schedule_kind == "every_day":
        return span
    if spec.schedule_kind == "weekdays":
        assert spec.weekday_mask is not None
        weeks, rest = divmod(span, 7)
        edge = first + timedelta(days=weeks * 7)
        return weeks * spec.weekday_mask.bit_count() + sum(
            1 for i in range(rest) if is_scheduled(edge + timedelta(days=i), spec)
        )
    assert spec.every_n is not None and spec.anchor_day is not None
    head = first + timedelta(days=(spec.anchor_day - first).days % spec.every_n)
    return 0 if head > last else (last - head).days // spec.every_n + 1


def _first_scheduled(spec: HabitSpec, first: date, last: date) -> date | None:
    """The first day of `[first, last]` the habit is scheduled on, or `None`."""
    first, last = _clip(spec, first, last)
    if first > last:
        return None
    if spec.schedule_kind == "every_day":
        return first
    if spec.schedule_kind == "weekdays":
        for i in range(min(7, (last - first).days + 1)):
            day = first + timedelta(days=i)
            if is_scheduled(day, spec):
                return day
        return None
    assert spec.every_n is not None and spec.anchor_day is not None
    head = first + timedelta(days=(spec.anchor_day - first).days % spec.every_n)
    return head if head <= last else None


class _AbstainDays:
    """The days of an abstain habit, as `_abstain_days` builds them, without building them.

    A slip day (`done`) is a missed day with a log; a skip or vacation day without a slip is
    neutral; every other scheduled day up to `last` is kept (value 1). Read-only.
    """

    __slots__ = ("_last", "_logged", "_spec")

    def __init__(self, spec: HabitSpec, logged: dict[date, _Day], last: date) -> None:
        self._spec = spec
        self._logged = logged
        self._last = last

    def get(self, day: date, default: _Day | None = None) -> _Day | None:
        spec = self._spec
        if day < spec.start_day or day > self._last:
            return default
        agg = self._logged.get(day)
        if agg is not None and agg.done > 0.0:
            return _Day(done=0.0, neutral=agg.neutral)
        if agg is not None and agg.neutral:
            return _Day(done=0.0, neutral=True)
        if is_scheduled(day, spec):
            return _Day(done=1.0)
        return default

    def __contains__(self, day: object) -> bool:
        return isinstance(day, date) and self.get(day) is not None

    def __getitem__(self, day: date) -> _Day:
        found = self.get(day)
        if found is None:
            raise KeyError(day)
        return found


def aggregate_once(spec: HabitSpec, logs: Iterable[HabitLog], today: date) -> dict[date, _Day]:
    """The reference aggregation of the logs (sorted, validated, filtered), once: for an abstain
    habit what the reference holds before its abstain branch (a build copy of the spec is valid
    and aggregates identically). Every indicator below reads this one result."""
    base = dataclasses.replace(spec, polarity="build") if spec.polarity == "abstain" else spec
    return _aggregate(base, list(logs), today)


def _view(spec: HabitSpec, logged: dict[date, _Day], today: date) -> Any:
    """The days the reference functions read: the aggregate itself, or the abstain view up to
    `min(today, end_day)` with the function's own `today`."""
    if spec.polarity != "abstain":
        return logged
    last = today if spec.end_day is None else min(today, spec.end_day)
    return _AbstainDays(spec, logged, last)


def _period_start(day: date, period: Period, week_start: WeekStart) -> date:
    return period_bounds(day, period, week_start)[0]


def _period_starts(keys: Iterable[date], period: Period, week_start: WeekStart) -> set[date]:
    """The start of the period of each day (`_period_start` for all of them), by arithmetic: one
    call per period of the whole history is the cost of a request, so it must be cheap. The week
    start was checked by the caller."""
    if period == "day":
        return set(keys)
    if period == "month":
        return {key.replace(day=1) for key in keys}
    if period == "week":
        first = _WEEK_START_WEEKDAY[week_start]
        return {key - timedelta(days=(key.weekday() - first) % 7) for key in keys}
    return {_period_start(key, period, week_start) for key in keys}


def _judge(
    spec: HabitSpec, days: Any, start: date, end: date
) -> Literal["reached", "neutral", "missed"]:
    """`_period_state`, with a one-day period judged from the one day it holds (the reference
    walks a list of one day three times for it)."""
    if spec.period != "day" or start != end:
        return _period_state(spec, days, start, end)
    if not is_scheduled(start, spec):
        return "neutral"
    agg = days.get(start)
    done = 0.0 if agg is None else 0.0 + agg.done
    if _geq(done, float(spec.target_per_period)):
        return "reached"
    return "neutral" if agg is not None and agg.skipped else "missed"


def _end_of(start: date, period: Period, week_start: WeekStart) -> date:
    """The last day of the period that starts at `start` (`period_bounds(start, ...)[1]`)."""
    return start if period == "day" else period_bounds(start, period, week_start)[1]


def _n_periods(period: Period, first: date, last: date) -> int:
    """How many whole periods lie in `[first, last]`, `first` being a period start and `last` a
    period end."""
    if last < first:
        return 0
    if period == "day":
        return (last - first).days + 1
    if period == "week":
        return ((last - first).days + 1) // 7
    return (last.year * 12 + last.month) - (first.year * 12 + first.month) + 1


def _run_state(
    spec: HabitSpec, days: Any, week_start: WeekStart, first: date, last: date
) -> tuple[str, int]:
    """The state shared by every untouched period of `[first, last]` and how many there are
    (scheduled days for a daily habit: an unscheduled day is neutral and adds nothing).

    The state is the reference's, computed on one real untouched period of the run."""
    if spec.period == "day":
        count = count_scheduled(spec, first, last)
        day = _first_scheduled(spec, first, last)
        if count == 0 or day is None:
            return "neutral", 0
        return _judge(spec, days, day, day), count
    start, end = period_bounds(first, spec.period, week_start)
    return _judge(spec, days, start, end), _n_periods(spec.period, first, last)


# ------------------------------------------------------------------------- period progress


def period_progress_on(
    spec: HabitSpec, logged: dict[date, _Day], today: date, week_start: WeekStart
) -> PeriodProgress:
    return _progress_of(spec, _view(spec, logged, today), today, week_start)


def period_progress(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart
) -> PeriodProgress:
    return period_progress_on(spec, aggregate_once(spec, logs, today), today, week_start)


def keys_of(logged: dict[date, _Day]) -> list[date]:
    """The days of an aggregate, oldest first. A request sorts them once and hands the list to
    every indicator that needs it (`completion_at`, `strength_on`, `challenge_progress_on`), which
    sort it themselves only when it is not given."""
    return sorted(logged)


def completion_at(
    spec: HabitSpec,
    logged: dict[date, _Day],
    at: date,
    period_start: date,
    week_start: WeekStart,
    keys: Sequence[date] | None = None,
) -> float:
    """The completion `period_progress(spec, logs, at, week_start)` gives for the period that
    starts at `period_start`, from the aggregate of the request: only the days from the period's
    start to `at` are read, and none after `at` (an abstain day after `at` would read as kept).
    `keys` is `keys_of(logged)` when the caller has it already."""
    if keys is None:
        keys = keys_of(logged)
    window = {k: logged[k] for k in keys[bisect_left(keys, period_start) : bisect_right(keys, at)]}
    return period_progress_on(spec, window, at, week_start).completion


# ------------------------------------------------------------------------------- strength


def _explicit_days(spec: HabitSpec, keys: Sequence[date], last: date, window: int) -> list[date]:
    """The days whose step can differ from an untouched one: the logged days and, for a weekly or
    monthly habit, the days whose rolling window holds one."""
    if spec.period == "day":
        return [k for k in keys if spec.start_day <= k <= last]
    out: list[date] = []
    covered = spec.start_day - _ONE_DAY
    for key in keys:
        begin = max(key, covered + _ONE_DAY)
        stop = min(key + timedelta(days=window - 1), last)
        out.extend(map(date.fromordinal, range(begin.toordinal(), stop.toordinal() + 1)))
        covered = max(covered, key + timedelta(days=window - 1))
    return out


def _run(score: float, count: int, keep: float, term: float) -> float:
    """`count` untouched steps from `score`: the same multiply-add, stopping at its fixed point
    (a deterministic map that returns its input returns it for every later step)."""
    for _ in range(count):
        new = score * keep + term
        if new == score:
            break
        score = new
    return score


def _replay(
    spec: HabitSpec,
    days: Any,
    keys: Sequence[date],
    last: date,
    window: int,
    keep: float,
) -> float:
    """The reference loop over `[start_day, last]`: explicit days one by one, the untouched runs
    between them by `_run`. The one place whose length follows `start_day`."""
    target = spec.target_per_period
    score = 0.0
    if last < spec.start_day:
        return score
    gap_value = 1.0 if spec.polarity == "abstain" else 0.0
    rest = 1.0 - keep
    term = min(1.0, gap_value / target) * rest
    cursor = spec.start_day
    daily = spec.period == "day"
    values = [] if daily else [days[k].done for k in keys]
    back = timedelta(days=window - 1)
    for day in (*_explicit_days(spec, keys, last, window), None):
        gap_last = last if day is None else day - _ONE_DAY
        if cursor <= gap_last:
            score = _run(score, count_scheduled(spec, cursor, gap_last), keep, term)
        if day is None:
            break
        cursor = day + _ONE_DAY
        if not is_scheduled(day, spec):
            continue
        agg = days.get(day)
        if agg is not None and agg.neutral and agg.done <= 0.0:  # `_is_skipped`
            continue
        if daily:
            value = 0.0 if agg is None else agg.done
        else:
            value = sum(values[bisect_left(keys, day - back) : bisect_right(keys, day)], 0.0)
        score = score * keep + min(1.0, value / target) * rest
    return score


def strength_on(
    spec: HabitSpec,
    logged: dict[date, _Day],
    today: date,
    week_start: WeekStart,
    keys: Sequence[date] | None = None,
) -> float:
    check_week_start(week_start)
    days = _view(spec, logged, today)
    last, window, keep = _strength_frame(spec, days, today)
    score = _replay(spec, days, keys_of(logged) if keys is None else keys, last, window, keep)
    return min(1.0, max(0.0, score))


def strength(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart
) -> float:
    check_week_start(week_start)
    return strength_on(spec, aggregate_once(spec, logs, today), today, week_start)


# -------------------------------------------------------------------------------- streak


def streak_on(spec: HabitSpec, logged: dict[date, _Day], today: date, week_start: WeekStart) -> int:
    check_week_start(week_start)
    settled = _settled_today(spec, today)
    if settled < spec.start_day:
        return 0
    days = _view(spec, logged, today)
    in_progress = spec.end_day is None or settled <= spec.end_day
    reference = settled if in_progress else cast(date, spec.end_day)
    first_start = _period_start(spec.start_day, spec.period, week_start)
    reference_start = _period_start(reference, spec.period, week_start)
    starts = {
        s
        for s in _period_starts(logged, spec.period, week_start)
        if first_start <= s <= reference_start
    }
    starts |= {first_start, reference_start}
    count = 0
    above: date | None = None
    for start in sorted(starts, reverse=True):
        end = _end_of(start, spec.period, week_start)
        if above is not None and end + _ONE_DAY < above:
            state, units = _run_state(spec, days, week_start, end + _ONE_DAY, above - _ONE_DAY)
            if state == "missed":
                return count
            if state == "reached":
                count += units
        state = _judge(spec, days, start, end)
        if state == "reached":
            count += 1
        elif state == "missed" and not (in_progress and start == reference_start):
            return count
        if start <= first_start:
            return count
        above = start
    return count


def first_week_runs(
    spec: HabitSpec,
    logged: dict[date, _Day],
    stop: date,
    week_start: WeekStart,
    needs: Iterable[int],
) -> dict[int, date]:
    """For each run length in `needs`, the last day of the first week before `stop` (a week start)
    whose run of weeks reached it: the `streak_on` read at the start of each following week, in one
    forward pass. Weeks no log touches are judged as one block, so the work follows the logged
    weeks, not the weeks since the start. A missed week ends the run, a neutral one keeps it."""
    check_week_start(week_start)
    if spec.period != "week":
        raise ValueError("first_week_runs reads a weekly habit")
    wanted = sorted(set(needs))
    found: dict[int, date] = {}
    first = _period_start(spec.start_day, "week", week_start)
    if spec.end_day is not None:
        stop = min(stop, _period_start(spec.end_day, "week", week_start) + timedelta(weeks=1))
    if first >= stop or not wanted:
        return found
    closed = {day: agg for day, agg in logged.items() if day < stop}
    days = _view(spec, closed, stop)
    run = 0

    def reach(units: int, gap_first: date) -> None:
        nonlocal run
        for n in wanted:
            if n not in found and run < n <= run + units:
                found[n] = gap_first + timedelta(weeks=n - run) - _ONE_DAY
        run += units

    starts = sorted(
        {s for s in _period_starts(closed, "week", week_start) if first <= s < stop} | {first}
    )
    after = first
    for start in [*starts, stop]:
        if after < start:  # the weeks no log touches, as one block
            state, units = _run_state(spec, days, week_start, after, start - _ONE_DAY)
            if state == "missed":
                run = 0
            elif state == "reached":
                reach(units, after)
        if start >= stop or len(found) == len(wanted):
            break
        end = _end_of(start, "week", week_start)
        state = _judge(spec, days, start, end)
        if state == "missed":
            run = 0
        elif state == "reached":
            reach(1, start)
        after = end + _ONE_DAY
    return found


def streak(spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart) -> int:
    check_week_start(week_start)
    if _settled_today(spec, today) < spec.start_day:
        return 0
    return streak_on(spec, aggregate_once(spec, logs, today), today, week_start)


# ------------------------------------------------------------------------------ challenge


def challenge_progress_on(
    spec: HabitSpec,
    logged: dict[date, _Day],
    today: date,
    week_start: WeekStart,
    keys: Sequence[date] | None = None,
) -> ChallengeProgress | None:
    check_week_start(week_start)
    if spec.end_day is None:
        return None
    end_day = spec.end_day
    days = _view(spec, logged, today)
    settled = _settled_today(spec, today)
    achieved = 0
    if spec.period == "day":
        total = count_scheduled(spec, spec.start_day, end_day)
        last = min(today, end_day)
        explicit = [
            d
            for d in (keys_of(logged) if keys is None else keys)
            if spec.start_day <= d <= last and is_scheduled(d, spec)
        ]
        for d in explicit:
            agg = days.get(d)
            if agg is not None and _geq(agg.done, spec.target_per_period):
                achieved += 1
        if spec.polarity == "abstain":  # an untouched scheduled day is kept: value 1, target 1
            achieved += count_scheduled(spec, spec.start_day, last) - len(explicit)
    else:
        first_start = _period_start(spec.start_day, spec.period, week_start)
        last_start, last_end = period_bounds(end_day, spec.period, week_start)
        total = _n_periods(spec.period, first_start, last_end)
        starts = _period_starts(logged, spec.period, week_start)
        starts |= {first_start, last_start}
        previous_end: date | None = None
        for start in sorted(starts):
            end = _end_of(start, spec.period, week_start)
            if previous_end is not None and previous_end + _ONE_DAY < start:
                run_first = previous_end + _ONE_DAY
                run_start, run_end = period_bounds(run_first, spec.period, week_start)
                same = _geq(
                    _period_done(days, run_start, run_end),
                    _effective_target(spec, run_start, run_end),
                )
                achieved += _n_periods(spec.period, run_first, start - _ONE_DAY) * int(same)
            achieved += int(
                _geq(_period_done(days, start, end), _effective_target(spec, start, end))
            )
            previous_end = end
    remaining = max(0, (end_day - max(settled, spec.start_day)).days + 1)
    return ChallengeProgress(
        achieved=achieved,
        total=total,
        completion=achieved / total if total else 0.0,
        remaining_days=remaining,
    )


def challenge_progress(
    spec: HabitSpec,
    logs: Iterable[HabitLog],
    today: date,
    week_start: WeekStart = "sun",
) -> ChallengeProgress | None:
    check_week_start(week_start)
    if spec.end_day is None:
        return None
    return challenge_progress_on(spec, aggregate_once(spec, logs, today), today, week_start)


# ----------------------------------------------------------------------------- adherence


def adherence_on(
    spec: HabitSpec, logged: dict[date, _Day], today: date, week_start: WeekStart
) -> float | None:
    check_week_start(week_start)
    days = _view(spec, logged, today)
    settled = _settled_today(spec, today)
    limit = settled - _ONE_DAY  # the last day a judged period may end on
    first_start, first_end = period_bounds(spec.start_day, spec.period, week_start)
    if spec.end_day is not None and spec.end_day <= limit:
        last_end = period_bounds(spec.end_day, spec.period, week_start)[1]
    else:
        limit_start, limit_end = period_bounds(limit, spec.period, week_start)
        last_end = limit_end if limit_end <= limit else limit_start - _ONE_DAY
    if last_end < first_end:
        return None
    last_start = _period_start(last_end, spec.period, week_start)
    starts = _period_starts((key for key in logged if key <= last_end), spec.period, week_start)
    starts |= {first_start, last_start}
    reached = counted = 0
    previous_end: date | None = None
    for start in sorted(starts):
        end = _end_of(start, spec.period, week_start)
        if previous_end is not None and previous_end + _ONE_DAY < start:
            state, units = _run_state(
                spec, days, week_start, previous_end + _ONE_DAY, start - _ONE_DAY
            )
            if state == "reached":
                reached += units
            if state != "neutral":
                counted += units
        state = _judge(spec, days, start, end)
        if state == "reached":
            reached += 1
        if state != "neutral":
            counted += 1
        previous_end = end
    return reached / counted if counted else None


def adherence(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart
) -> float | None:
    check_week_start(week_start)
    return adherence_on(spec, aggregate_once(spec, logs, today), today, week_start)
