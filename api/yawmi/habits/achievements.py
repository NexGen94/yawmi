"""«إنجازاتي» (V2-P9): the kept streak, the grace days and the milestones of every habit.

A daily habit is read with `kept_on` (the rest day in force, two grace days a month, milestones at
7, 30 and 100 days, and one «عودة» for each break). A weekly habit has no day history to walk: its streak is the
period streak (`streak_on`), with milestones at 4, 12 and 26 closed weeks in a row, each dated the
last day of the week that reached it (`_week_milestones`).
A monthly habit has its streak and no milestone.

A milestone is never taken back. What the walk finds before today is kept (`to_keep`, insert-only:
a milestone already kept keeps its first date) by `POST /v1/achievements/keep`, which every web
surface that shows a milestone calls; a milestone dated today waits for tomorrow, so an undo of
today's log still takes it away. The earned list is the kept rows plus what the walk finds
that is not kept yet, so a lapse, a new rest day or a back-filled log can add, never remove.

A milestone reached today is not shown until tomorrow: today can still be undone, and what is shown is
kept. `celebrate` is at most one milestone reached yesterday, by the order goal, hundred, month, week,
return; the client shows at most one a day on the device.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from yawmi.domain.habits import HabitLog, HabitSpec, _Day
from yawmi.domain.history import aggregate_once, first_week_runs, streak_on
from yawmi.domain.kept import (
    GRACE_PER_MONTH,
    RETURN_GAP,
    KeptStreak,
    RestChange,
    rest_weekday_on,
)
from yawmi.domain.kept_history import kept_on
from yawmi.domain.periods import WeekStart, period_bounds
from yawmi.habits.kept_store import Earned
from yawmi.habits.progress import spec_of
from yawmi.habits.store import StoredHabit

Kind = Literal["week", "month", "hundred", "goal", "return"]
Unit = Literal["day", "week", "month"]

DAY_STEPS: tuple[tuple[Kind, int], ...] = (("week", 7), ("month", 30), ("hundred", 100))
WEEK_STEPS: tuple[tuple[Kind, int], ...] = (("week", 4), ("month", 12), ("hundred", 26))
CELEBRATION_ORDER: tuple[Kind, ...] = ("goal", "hundred", "month", "week", "return")
_ONE_DAY = timedelta(days=1)


class AchievementOut(BaseModel):
    kind: Kind
    earned_on: date


class UpcomingOut(BaseModel):
    kind: Kind
    have: int = Field(description="السلسلة الآن")
    need: int = Field(description="العتبة: 7 أو 30 أو 100 يوماً، أو 4 أو 12 أو 26 أسبوعاً")


class HabitAchievementsOut(BaseModel):
    code: str
    title_ar: str
    unit: Unit = Field(description="وحدة السلسلة: يوم أو أسبوع أو شهر")
    active: bool
    streak: int
    best: int | None = Field(description="أطول سلسلة، للعادة اليومية وحدها")
    grace_used: list[date] = Field(description="أيام السماح المستعملة هذا الشهر، الأقدم أولاً")
    grace_left: int | None = Field(description="أيام السماح الباقية هذا الشهر، للعادة اليومية")
    earned: list[AchievementOut]
    upcoming: UpcomingOut | None = Field(description="أقرب معلم لم يُكتسب، ولا شيء لعادة مؤرشفة")


class CelebrationOut(BaseModel):
    code: str
    title_ar: str
    kind: Kind
    earned_on: date


class AchievementsOut(BaseModel):
    today: date
    grace_per_month: int = GRACE_PER_MONTH
    rest_weekday: int | None = Field(description="يوم الراحة الساري اليوم: 0 = الأحد ... 6 = السبت")
    habits: list[HabitAchievementsOut]
    celebrate: CelebrationOut | None


class RestChangeOut(BaseModel):
    weekday: int | None
    effective_from: date


class RestOut(BaseModel):
    weekday: int | None = Field(description="يوم الراحة الساري اليوم، ولا شيء بلا راحة")
    changes: list[RestChangeOut]


def rest_out(changes: Sequence[RestChange], today: date) -> RestOut:
    return RestOut(
        weekday=rest_weekday_on(changes, today),
        changes=[
            RestChangeOut(weekday=c.weekday, effective_from=c.effective_from) for c in changes
        ],
    )


# A rest change within this long of the last one waits for the last one plus a week, so the rest
# day cannot be moved every day onto each day missed.
REST_CHANGE_GAP = timedelta(days=7)
# A zone changed this recently may have brought today back (a move west, up to 26 hours) ...
ZONE_SETTLE = timedelta(hours=48)
# ... so the change is floored at today in the furthest zone east, where no one's day is later.
_LATEST_OFFSET = timedelta(hours=14)


def rest_change_day(
    today: date,
    now: datetime,
    latest: date | None,
    zone_changed_at: datetime | None,
    latest_written_at: datetime | None = None,
) -> date:
    """The day a rest change made now takes effect, never re-judging a day already passed: the
    caller's today; never before the latest change (a change before a pending one takes effect
    replaces it); within a week of the latest change, that change plus a week; and after a zone
    change of less than 48 hours, never before today at UTC+14.

    A change on the day of the latest one replaces it, unless the zone changed in the last 48 hours
    after that change was written: then the day may be one already passed where the person was (a
    move west brings it back), and the floor and the week between changes hold."""
    recent_zone = zone_changed_at is not None and now - zone_changed_at < ZONE_SETTLE
    if latest == today and (
        not recent_zone
        or (
            latest_written_at is not None
            and zone_changed_at is not None
            and latest_written_at > zone_changed_at
        )
    ):
        return today
    day = today
    if recent_zone:
        day = max(day, (now.astimezone(UTC) + _LATEST_OFFSET).date())
    if latest is not None:
        if latest >= day:
            return latest
        if day - latest < REST_CHANGE_GAP:
            return latest + REST_CHANGE_GAP
    return day


def _upcoming(
    habit: StoredHabit, streak: int, got: set[str], steps: tuple[tuple[Kind, int], ...]
) -> UpcomingOut | None:
    if not habit.active:
        return None
    for kind, need in steps:
        if kind not in got:
            return UpcomingOut(kind=kind, have=streak, need=need)
    return None


def _not_kept(row: Earned, kept: list[Earned]) -> bool:
    """Whether a walked milestone is not kept yet: a kind once (the kept date wins), a «عودة» once
    for each break. A day logged later inside a break moves the walk's «عودة» of that break, so a
    walked «عودة» within `RETURN_GAP` days of a kept one is the same break, not a new one (two
    breaks put at least `RETURN_GAP` missed days between their returns, so more than that apart)."""
    if row.kind != "return":
        return all(k.kind != row.kind for k in kept)
    return all(
        k.kind != "return" or abs((k.earned_on - row.earned_on).days) > RETURN_GAP for k in kept
    )


def _merge(kept: list[Earned], walked: list[Earned]) -> list[AchievementOut]:
    """The kept rows, then what the walk found and is not kept yet (`_not_kept`)."""
    rows = [*kept, *(row for row in walked if _not_kept(row, kept))]
    rows.sort(key=lambda r: (r.earned_on, r.kind))
    return [AchievementOut(kind=r.kind, earned_on=r.earned_on) for r in rows]  # type: ignore[arg-type]


def _week_milestones(
    code: str, spec: HabitSpec, logged: dict[date, _Day], today: date, week_start: WeekStart
) -> list[Earned]:
    """The weekly milestones of the closed weeks since the habit's start: each kind dated the last
    day of the first closed week whose run reached it. All the closed weeks are read in one forward
    pass, so a run reached between two visits and broken since is still found, and the work does
    not grow with the weeks since the start. The date is the same on every later read, so it is
    earned once, and celebrated only the day after its week closes."""
    start, _ = period_bounds(today, "week", week_start)
    reached = first_week_runs(spec, logged, start, week_start, (n for _, n in WEEK_STEPS))
    return [Earned(code, kind, reached[n]) for kind, n in WEEK_STEPS if n in reached]


@dataclass(frozen=True, slots=True)
class _Streak:
    streak: int
    kept: KeptStreak | None  # a daily habit's walk: its best, its grace days and its milestones
    logged: dict[date, _Day] | None  # a weekly or monthly habit's aggregate (the weekly milestones)


def _streak_of(
    spec: HabitSpec,
    logs: Sequence[HabitLog],
    rest: Sequence[RestChange],
    today: date,
    week_start: WeekStart,
) -> _Streak:
    """The one streak of a habit (D-163): the kept streak of a daily habit (the rest day in force,
    the grace days), the period streak of a weekly or monthly one."""
    if spec.period == "day":
        result = kept_on(spec, logs, today, rest)
        return _Streak(result.streak, result, None)
    logged = aggregate_once(spec, logs, today)
    return _Streak(streak_on(spec, logged, today, week_start), None, logged)


def habit_streak(
    habit: StoredHabit,
    logs: Sequence[HabitLog],
    rest: Sequence[RestChange],
    today: date,
    week_start: WeekStart,
) -> int:
    """The habit's one streak, as «إنجازاتي» answers it: what `GET /v1/habits/{code}/progress`
    answers too, so no surface shows a second number for the same habit and day."""
    return _streak_of(spec_of(habit), logs, rest, today, week_start).streak


def habit_achievements(
    habit: StoredHabit,
    logs: Sequence[HabitLog],
    kept: list[Earned],
    rest: Sequence[RestChange],
    today: date,
    week_start: WeekStart,
) -> tuple[HabitAchievementsOut, list[Earned]]:
    """One habit's figures, and the walked milestones dated before today and not kept yet (to keep)."""
    spec = spec_of(habit)
    walked: list[Earned] = []
    best: int | None = None
    grace_used: list[date] = []
    grace_left: int | None = None
    steps: tuple[tuple[Kind, int], ...] = ()
    walk = _streak_of(spec, logs, rest, today, week_start)
    streak = walk.streak
    if walk.kept is not None:
        best = walk.kept.best
        grace_used, grace_left = list(walk.kept.grace_used), walk.kept.grace_left
        walked = [Earned(habit.code, m.kind, m.day) for m in walk.kept.milestones]
        steps = DAY_STEPS
    elif spec.period == "week":
        assert walk.logged is not None
        steps = WEEK_STEPS
        walked = _week_milestones(habit.code, spec, walk.logged, today, week_start)
    # Only a milestone dated before today is shown (and kept): today can still be undone, and a
    # milestone once shown is never taken back. Reached today, it is shown and kept tomorrow.
    settled = [row for row in walked if row.earned_on < today]
    merged = _merge(kept, settled)
    out = HabitAchievementsOut(
        code=habit.code,
        title_ar=habit.title_ar,
        unit=spec.period,  # type: ignore[arg-type]
        active=habit.active,
        streak=streak,
        best=best,
        grace_used=grace_used,
        grace_left=grace_left,
        earned=merged,
        upcoming=_upcoming(habit, streak, {m.kind for m in merged}, steps),
    )
    return out, [row for row in settled if _not_kept(row, kept)]


def _celebration(habits: list[HabitAchievementsOut], today: date) -> CelebrationOut | None:
    recent = [
        (CELEBRATION_ORDER.index(m.kind), -m.earned_on.toordinal(), h.code, h, m)
        for h in habits
        for m in h.earned
        if m.earned_on == today - _ONE_DAY
    ]
    if not recent:
        return None
    *_, habit, milestone = min(recent, key=lambda r: r[:3])
    return CelebrationOut(
        code=habit.code, title_ar=habit.title_ar, kind=milestone.kind, earned_on=milestone.earned_on
    )


def assemble(
    habits: Sequence[StoredHabit],
    logs: Mapping[str, Sequence[HabitLog]],
    kept: Sequence[Earned],
    rest: Sequence[RestChange],
    today: date,
    week_start: WeekStart,
) -> tuple[AchievementsOut, list[Earned]]:
    by_code: dict[str, list[Earned]] = {}
    for row in kept:
        by_code.setdefault(row.habit_code, []).append(row)
    outs: list[HabitAchievementsOut] = []
    to_keep: list[Earned] = []
    for habit in habits:
        out, new = habit_achievements(
            habit, logs.get(habit.code, ()), by_code.get(habit.code, []), rest, today, week_start
        )
        outs.append(out)
        to_keep += new
    return (
        AchievementsOut(
            today=today,
            rest_weekday=rest_weekday_on(rest, today),
            habits=outs,
            celebrate=_celebration(outs, today),
        ),
        to_keep,
    )
