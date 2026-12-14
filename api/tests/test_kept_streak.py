"""السلسلة المحفوظة (V2-P9): يوم الراحة بتاريخ سريان، ويوما السماح في الشهر، والمعالم.

`yawmi.domain.kept.kept_streak` هو التنفيذ المرجعي: منه تُولَّد المتجهات، ويعكسه TypeScript وSwift.
الأيام هنا بتقويم 2026-11: الأحد 11-01، والجمعة 11-06 و11-13 و11-20 و11-27.
"""

from datetime import date, timedelta

import pytest

from yawmi.domain.habits import HabitLog, HabitSpec
from yawmi.domain.kept import (
    DEFAULT_REST_WEEKDAY,
    GRACE_PER_MONTH,
    Milestone,
    RestChange,
    kept_streak,
    rest_weekday_on,
)

SUN, MON, TUE, WED, THU, FRI, SAT = range(7)


def spec(**kw: object) -> HabitSpec:
    base: dict[str, object] = {
        "kind": "boolean",
        "unit": None,
        "target_per_period": 1.0,
        "period": "day",
        "schedule_kind": "every_day",
        "weekday_mask": None,
        "every_n": None,
        "anchor_day": None,
        "start_day": date(2026, 11, 1),
        "end_day": None,
    }
    base.update(kw)
    return HabitSpec(**base)  # type: ignore[arg-type]


def d(day: int, month: int = 11) -> date:
    return date(2026, month, day)


def done(*days: date) -> list[HabitLog]:
    return [HabitLog(day, 1.0, "done") for day in days]


def span(first: date, last: date, *, skip_fridays: bool = False) -> list[date]:
    out = []
    day = first
    while day <= last:
        if not (skip_fridays and day.weekday() == 4):
            out.append(day)
        day += timedelta(days=1)
    return out


NO_REST = [RestChange(None, date(2000, 1, 1))]


def test_friday_is_the_rest_day_before_any_change() -> None:
    assert DEFAULT_REST_WEEKDAY == FRI
    assert rest_weekday_on([], d(6)) == FRI


def test_the_latest_change_in_force_on_a_day_wins() -> None:
    changes = [RestChange(SAT, d(10)), RestChange(None, d(20))]
    assert rest_weekday_on(changes, d(9)) == FRI
    assert rest_weekday_on(changes, d(10)) == SAT
    assert rest_weekday_on(changes, d(19)) == SAT
    assert rest_weekday_on(changes, d(20)) is None


def test_two_changes_on_one_day_are_refused() -> None:
    with pytest.raises(ValueError):
        rest_weekday_on([RestChange(SAT, d(10)), RestChange(SUN, d(10))], d(11))


def test_a_weekday_outside_the_week_is_refused() -> None:
    with pytest.raises(ValueError):
        kept_streak(spec(), [], d(3), [RestChange(7, d(1))])


def test_the_rest_day_neither_breaks_nor_counts() -> None:
    # done every day but Friday 11-06, from Sunday 11-01 to Saturday 11-07
    logs = done(*span(d(1), d(7), skip_fridays=True))
    result = kept_streak(spec(), logs, d(8), [])
    assert result.streak == 6
    assert result.grace_used == ()
    assert result.grace_left == GRACE_PER_MONTH


def test_a_done_rest_day_still_counts() -> None:
    result = kept_streak(spec(), done(*span(d(1), d(7))), d(8), [])
    assert result.streak == 7


def test_changing_the_rest_day_never_recomputes_the_past() -> None:
    """The Friday of 11-06 stays a rest day after the rest day moves to Saturday on 11-10."""
    logs = done(*span(d(1), d(9), skip_fridays=True))
    before = kept_streak(spec(), logs, d(10), [])
    after = kept_streak(spec(), logs, d(10), [RestChange(SAT, d(10))])
    assert before == after
    assert after.streak == 8 and after.grace_used == ()


def test_after_the_change_the_old_rest_day_is_a_lapse_and_the_new_one_is_not() -> None:
    changes = [RestChange(SAT, d(10))]
    # done 11-01..11-12, Friday 11-13 left, Saturday 11-14 left, done 11-15
    logs = done(*span(d(1), d(12), skip_fridays=True), d(15))
    result = kept_streak(spec(), logs, d(16), changes)
    assert result.grace_used == (d(13),)
    assert result.grace_left == GRACE_PER_MONTH - 1
    assert result.streak == 12  # 11 days before (Friday 11-06 rested) and 11-15


def test_no_rest_day_makes_a_friday_a_lapse() -> None:
    logs = done(*span(d(1), d(7), skip_fridays=True))
    result = kept_streak(spec(), logs, d(8), NO_REST)
    assert result.grace_used == (d(6),)
    assert result.streak == 6


def test_two_grace_days_a_month_oldest_first_and_the_third_restarts() -> None:
    lapses = {d(2), d(4), d(9)}
    logs = done(*[x for x in span(d(1), d(11)) if x not in lapses])
    result = kept_streak(spec(), logs, d(12), NO_REST)
    assert result.grace_used == (d(2), d(4))
    assert result.grace_left == 0
    assert result.streak == 2  # 11-10 and 11-11 after the third lapse on 11-09
    assert result.best == 6  # 11-01, 11-03, 11-05..11-08


def test_the_grace_days_renew_with_the_month() -> None:
    lapses = {d(25), d(27)}
    logs = done(*[x for x in span(d(20), d(3, 12)) if x not in lapses and x != d(2, 12)])
    result = kept_streak(spec(start_day=d(20)), logs, d(4, 12), NO_REST)
    assert result.grace_used == (d(2, 12),)  # December's own first grace day
    assert result.grace_left == 1
    assert result.streak == 11  # no restart: November used two, December one


def test_today_is_open_until_it_is_logged() -> None:
    result = kept_streak(spec(), done(d(1), d(2)), d(3), NO_REST)
    assert result.streak == 2 and result.grace_used == ()


def test_milestones_are_dated_and_never_repeat() -> None:
    lapses = {d(9), d(10), d(11)}
    logs = done(*[x for x in span(d(1), d(30)) if x not in lapses])
    result = kept_streak(spec(), logs, d(1, 12), NO_REST)
    week = [m for m in result.milestones if m.kind == "week"]
    assert week == [Milestone("week", d(7), 7)]  # the second run of 7 days earns nothing new
    assert result.best == 19


def test_a_return_after_each_break_of_seven_scheduled_days_without_a_done_day() -> None:
    # two breaks (11-02..11-08 and 11-10..11-19): two returns, each dated its first counted day
    logs = done(d(1), d(9), d(20))
    result = kept_streak(spec(), logs, d(21), NO_REST)
    returns = [m for m in result.milestones if m.kind == "return"]
    assert returns == [Milestone("return", d(9), 7), Milestone("return", d(20), 10)]


def test_one_break_gives_one_return() -> None:
    logs = done(d(1), *span(d(9), d(12)))
    result = kept_streak(spec(), logs, d(13), NO_REST)
    returns = [m for m in result.milestones if m.kind == "return"]
    assert returns == [Milestone("return", d(9), 7)]


def test_a_short_gap_is_no_break() -> None:
    logs = done(d(1), d(8))  # six days without a done day: no return
    result = kept_streak(spec(), logs, d(9), NO_REST)
    assert [m for m in result.milestones if m.kind == "return"] == []


def test_an_abstain_habit_ignores_the_rest_day_and_settles_the_next_day() -> None:
    abstain = spec(polarity="abstain")
    slip = [HabitLog(d(6), None, "done")]
    result = kept_streak(abstain, slip, d(8), [])
    assert result.grace_used == (d(6),)  # Friday is no rest for an abstain habit
    assert result.streak == 6  # 11-01..11-07; today 11-08 is not settled yet


def test_a_weekly_habit_is_refused() -> None:
    with pytest.raises(ValueError):
        kept_streak(spec(period="week", target_per_period=3.0), [], d(3), [])


def test_a_friday_only_habit_breaks_when_it_misses_fridays() -> None:
    # The rest day is for an every-day schedule only: a weekdays schedule already names its days,
    # so the default Friday rest never turns a missed Friday into a neutral day.
    friday_only = spec(schedule_kind="weekdays", weekday_mask=1 << FRI)
    result = kept_streak(friday_only, done(d(6)), d(28), [])
    assert result.grace_used == (d(13), d(20))
    assert result.streak == 0


def test_an_every_n_days_habit_has_no_rest_day() -> None:
    every_other = spec(schedule_kind="every_n_days", every_n=2, anchor_day=d(1))
    # 11-01, 11-03, 11-05 done; 11-07 is a Saturday, 11-13 a Friday: both missed, both grace days
    logs = done(d(1), d(3), d(5), d(9), d(11), d(15))
    result = kept_streak(every_other, logs, d(16), [RestChange(SAT, d(1))])
    assert result.grace_used == (d(7), d(13))


def test_no_grace_day_is_spent_without_a_streak_to_rescue() -> None:
    # Nothing done from the start: the missed days are only missed, and both grace days remain.
    result = kept_streak(spec(), [], d(4), NO_REST)
    assert (result.streak, result.grace_used, result.grace_left) == (0, (), 2)


def test_a_grace_day_rescues_a_running_streak_only() -> None:
    # done 11-01, missed 11-02 (grace), 11-03 (grace), 11-04 (the third: the streak ends), then
    # 11-05 and 11-06 missed with no streak left: no grace is spent on them.
    result = kept_streak(spec(), done(d(1)), d(7), NO_REST)
    assert (result.streak, result.grace_used, result.grace_left) == (0, (d(2), d(3)), 0)
