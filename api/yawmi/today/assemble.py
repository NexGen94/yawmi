"""Response models of `/v1/today` and `/v1/overview`, and the pure functions that build them.

No I/O and no clock: the route reads rows through a `TodayReader` and hands them here.

Habit indicators (task 10b) come from the pure rules of `yawmi.domain.habits`:
* `HabitDue.period_progress`: how far the current period has come (`build_habits_due` receives
  the logs of `logs_window`: from the start of the current month or week to the day).
* `CardOut.habits`: the active habits whose `goal_ref` is the card (or a milestone whose
  `card_page_ids` includes the card), each with its adherence and `total_done`, and
  `CardOut.habits_adherence_avg`, the mean of the adherences that are not null.
"""

import re
from collections import defaultdict
from collections.abc import Iterable, Sequence
from datetime import date, timedelta
from typing import Literal, cast

from pydantic import BaseModel, Field

from yawmi.ai.cards import InsightOut
from yawmi.domain.habits import HabitKind, HabitLog, HabitSpec
from yawmi.domain.history import adherence, period_progress
from yawmi.domain.periods import Period, WeekStart, is_scheduled, period_bounds
from yawmi.domain.scores import DataQuality
from yawmi.habits.models import Anchor, HabitUnit, domain_logs
from yawmi.habits.progress import PeriodProgressOut, total_done_of
from yawmi.today.reader import (
    CardRow,
    CycleRow,
    GoalRow,
    HabitRow,
    LogRow,
    MetricsRow,
    MilestoneRow,
)

TREND_DAYS = 7
_LOCAL_OUTCOME_CODE = re.compile(r"G-[0-9a-f]{8}")  # a goal of the user (migrations 0005, 0010)

TodayStatus = Literal["done", "skip", "vacation"]


# --- /v1/today ---------------------------------------------------------------------------------


class HabitDue(BaseModel):
    code: str
    title_ar: str
    kind: HabitKind
    unit: HabitUnit = Field(description="`''` للعادة بلا وحدة، كما في `/v1/habits`")
    target_per_period: float
    period: Period
    anchor: Anchor = Field(description="مرسى العادة في اليوم")
    outcome: str | None = Field(description="رمز المخرج المرتبط إن وُجد")
    goal_ref: str | None = Field(description="رمز الهدف المرتبط إن وُجد")
    done_today: bool = Field(description="سجل اليوم (آخر ما كُتب له من أي جهاز) إنجاز (`done`)")
    status_today: TodayStatus | None = Field(
        description="حالة سجل اليوم (`done` أو `skip` أو `vacation` أو `null`)"
    )
    value_today: float | None = Field(description="قيمة سجل اليوم إن كان `done` وله قيمة")
    period_progress: PeriodProgressOut = Field(
        description="تقدّم الفترة الحالية (يوم أو أسبوع أو شهر)"
    )
    polarity: Literal["build", "abstain"] = Field(description="نوع العادة: بناء أو امتناع")


class TrendPoint(BaseModel):
    day: date
    recovery_score: int | None


class TodayHealth(BaseModel):
    """The day's scores and a 7-day recovery trend; a day without data is `missing`, not zero."""

    data_quality: DataQuality
    recovery_score: int | None
    strain_score: float | None
    sleep_minutes: int | None
    recovery_7d: list[TrendPoint] = Field(description="سبعة أيام تنتهي باليوم، والأقدم أولاً")


class TodayPlan(BaseModel):
    cycle: int | None = Field(description="رقم الدورة الحالية، وأسبوع مراجعتها منها")
    day_in_cycle: int | None = Field(description="1 في أول يوم من الدورة")
    focus_outcomes: list[str] = Field(description="مخرجات لها محطات مفتوحة في هذه الدورة")


class TodayOut(BaseModel):
    day: date
    habits_due: list[HabitDue]
    insight: InsightOut | None = Field(
        description=(
            "رؤية الصباح المخزّنة لليوم: سطران وحتى ثلاث أولويات بمصادرها، مع بطاقاتها وأيامها. "
            "`null` بلا صف `morning` لليوم. لا يُستدعى المزوّد هنا أبداً"
        )
    )
    health: TodayHealth
    plan: TodayPlan


def habit_spec(row: HabitRow) -> HabitSpec:
    return HabitSpec(
        kind=row.kind,  # type: ignore[arg-type]
        unit=row.unit,
        target_per_period=float(row.target_per_period),
        period=row.period,  # type: ignore[arg-type]
        schedule_kind=row.schedule_kind,  # type: ignore[arg-type]
        weekday_mask=row.weekday_mask,
        every_n=row.every_n,
        anchor_day=row.anchor_day,
        start_day=row.start_day,
        end_day=row.end_day,
        polarity=row.polarity,  # type: ignore[arg-type]
    )


def logs_window(day: date, week_start: WeekStart) -> tuple[date, date]:
    """The days whose logs `build_habits_due` needs: from the start of the current month or
    week, whichever is earlier, to `day`."""
    week_first, _ = period_bounds(day, "week", week_start)
    return min(week_first, day.replace(day=1)), day


def logs_by_habit(logs: Iterable[LogRow]) -> dict[str, list[HabitLog]]:
    rows: dict[str, list[LogRow]] = defaultdict(list)
    for log in logs:
        rows[log.habit_code].append(log)
    return {code: domain_logs(group) for code, group in rows.items()}


def _period_progress(
    spec: HabitSpec, logs: list[HabitLog], day: date, week_start: WeekStart
) -> PeriodProgressOut:
    return PeriodProgressOut.of(period_progress(spec, logs, day, week_start), spec)


def build_habits_due(
    day: date, habits: Iterable[HabitRow], logs: Iterable[LogRow], week_start: WeekStart
) -> list[HabitDue]:
    """Habits scheduled on `day`, in code order.

    A weekly or monthly habit is scheduled every day of its window (its target is spread over
    the period), so it is listed every day. `done_today` is true when the day's log (one per
    habit and day, whichever device wrote it last) is `done`; `period_progress` is the domain's
    progress of the period holding `day` (it needs the logs of `logs_window`).
    """
    logs = list(logs)
    today_log = {log.habit_code: log for log in logs if log.day == day}
    by_habit = logs_by_habit(logs)
    due: list[HabitDue] = []
    for row in sorted(habits, key=lambda h: h.code):
        spec = habit_spec(row)
        if not is_scheduled(day, spec):
            continue
        log_today = today_log.get(row.code)
        raw_status = log_today.status if log_today is not None else None
        status_today: TodayStatus | None = (
            cast(TodayStatus, raw_status) if raw_status in ("done", "skip", "vacation") else None
        )
        value_today = (
            float(log_today.value)
            if log_today is not None and status_today == "done" and log_today.value is not None
            else None
        )
        due.append(
            HabitDue(
                code=row.code,
                title_ar=row.title_ar,
                kind=cast(HabitKind, row.kind),
                unit=cast(HabitUnit, row.unit or ""),
                target_per_period=float(row.target_per_period),
                period=cast(Period, row.period),
                anchor=cast(Anchor, row.anchor or "free"),
                outcome=row.outcome,
                goal_ref=row.goal_ref,
                done_today=status_today == "done",
                status_today=status_today,
                value_today=value_today,
                period_progress=_period_progress(spec, by_habit.get(row.code, []), day, week_start),
                polarity=cast(Literal["build", "abstain"], row.polarity),
            )
        )
    return due


def trend_window(day: date) -> tuple[date, date]:
    return day - timedelta(days=TREND_DAYS - 1), day


def build_health(day: date, metrics: Iterable[MetricsRow]) -> TodayHealth:
    by_day = {m.day: m for m in metrics}
    first, _ = trend_window(day)
    today = by_day.get(day)
    return TodayHealth(
        data_quality=today.data_quality if today else "missing",
        recovery_score=today.recovery_score if today else None,
        strain_score=(
            float(today.strain_score) if today and today.strain_score is not None else None
        ),
        sleep_minutes=today.sleep_minutes if today else None,
        recovery_7d=[
            TrendPoint(day=d, recovery_score=by_day[d].recovery_score if d in by_day else None)
            for d in (first + timedelta(days=i) for i in range(TREND_DAYS))
        ],
    )


def is_outcome_code(code: str) -> bool:
    """`G-` and eight hex digits: an outcome of the user's own."""
    return bool(_LOCAL_OUTCOME_CODE.fullmatch(code))


def outcome_order(code: str) -> tuple[int, int, str]:
    """The G- codes by code."""
    return (1, 0, code)


def current_cycle(day: date, cycles: Iterable[CycleRow]) -> CycleRow | None:
    """The cycle whose span, review week included, holds `day` (the lowest number on overlap)."""
    for cycle in sorted(cycles, key=lambda c: c.cycle_no):
        if cycle.start_date <= day <= cycle.review_end:
            return cycle
    return None


def build_plan(
    day: date,
    cycles: Iterable[CycleRow],
    milestones: Iterable[MilestoneRow],
    goals: Iterable[GoalRow] = (),
) -> TodayPlan:
    cycle = current_cycle(day, cycles)
    if cycle is None:
        return TodayPlan(cycle=None, day_in_cycle=None, focus_outcomes=[])
    archived = {g.code for g in goals if g.status == "archived"}
    focus = {
        m.outcome_code
        for m in milestones
        if m.cycle_no == cycle.cycle_no
        and not m.done
        and m.outcome_code
        and is_outcome_code(m.outcome_code)
        and m.outcome_code not in archived
    }
    return TodayPlan(
        cycle=cycle.cycle_no,
        day_in_cycle=(day - cycle.start_date).days + 1,
        focus_outcomes=sorted(focus, key=outcome_order),
    )


# --- /v1/overview ------------------------------------------------------------------------------


class MilestoneOut(BaseModel):
    page_id: str
    title: str
    due_date: date | None
    cycle_no: int | None


class CardHabit(BaseModel):
    code: str
    title_ar: str
    adherence: float | None
    total_done: float


class OutcomeOut(BaseModel):
    code: str
    title: str
    track: str
    target_date: date
    status: str
    milestones_total: int
    milestones_done: int
    completion: float | None = Field(description="المحطات المنجزة ÷ كل المحطات، أو null بلا محطات")
    next_milestone: MilestoneOut | None = Field(
        description="أقرب محطة مفتوحة بموعدها (ثم بالدورة)، المتأخرة منها أولاً"
    )
    habits: list[CardHabit] = Field(
        description="العادات النشطة المرتبطة بالمخرج (`outcome`)، بالرمز، مع التزامها وإجمالي إنجازها",
    )


class CardOut(BaseModel):
    page_id: str
    title: str
    status: str | None
    outcome_codes: list[str]
    habits: list[CardHabit] = Field(
        description="العادات النشطة التي `goal_ref` فيها هذه البطاقة أو إحدى محطاتها، بالرمز، مع التزام كل منها"
    )
    habits_adherence_avg: float | None = Field(
        description="متوسط الالتزام غير الفارغ لعادات البطاقة، أو null إن لم يوجد"
    )


class OverviewOut(BaseModel):
    outcomes: list[OutcomeOut]
    cards: list[CardOut]


def _next_key(m: MilestoneRow) -> tuple[bool, date, int, str]:
    return (m.due_date is None, m.due_date or date.max, m.cycle_no or 0, m.title)


def _memo_habit(
    memo: dict[str, CardHabit],
    row: HabitRow,
    by_habit: dict[str, list[HabitLog]],
    today: date,
    week_start: WeekStart,
) -> CardHabit:
    """The indicators of `row`, evaluated once per request (`memo` is that request's own dict)."""
    found = memo.get(row.code)
    if found is None:
        found = memo[row.code] = _card_habit(row, by_habit.get(row.code, []), today, week_start)
    return found


def _card_habit(
    row: HabitRow, logs: list[HabitLog], today: date, week_start: WeekStart
) -> CardHabit:
    spec = habit_spec(row)
    return CardHabit(
        code=row.code,
        title_ar=row.title_ar,
        adherence=adherence(spec, logs, today, week_start),
        total_done=total_done_of(spec, logs, today),
    )


def _outcome_out(
    goal: GoalRow, milestones: Sequence[MilestoneRow], habits: list[CardHabit]
) -> OutcomeOut:
    """One outcome with the completion of its milestones and the next open one (the `habits` are
    given: they never change the completion)."""
    mine = [m for m in milestones if m.outcome_code == goal.code]
    done = sum(1 for m in mine if m.done)
    open_ = sorted((m for m in mine if not m.done), key=_next_key)
    nxt = open_[0] if open_ else None
    return OutcomeOut(
        code=goal.code,
        title=goal.title,
        track=goal.track,
        target_date=goal.target_date,
        status=goal.status,
        milestones_total=len(mine),
        milestones_done=done,
        completion=done / len(mine) if mine else None,
        next_milestone=(
            MilestoneOut(
                page_id=nxt.page_id,
                title=nxt.title,
                due_date=nxt.due_date,
                cycle_no=nxt.cycle_no,
            )
            if nxt
            else None
        ),
        habits=habits,
    )


def _card_out(card: CardRow, habits: list[CardHabit]) -> CardOut:
    """One card with its linked `habits`; the average leaves out an adherence that is null."""
    values = [h.adherence for h in habits if h.adherence is not None]
    return CardOut(
        page_id=card.page_id,
        title=card.title,
        status=card.status,
        outcome_codes=list(card.outcome_codes),
        habits=habits,
        habits_adherence_avg=sum(values) / len(values) if values else None,
    )


def build_outcomes(
    goals: Iterable[GoalRow],
    milestones: Sequence[MilestoneRow],
    today: date,
    habits: Iterable[HabitRow] = (),
    logs: Iterable[LogRow] = (),
    week_start: WeekStart = "sun",
    *,
    include_archived: bool = False,
    memo: dict[str, CardHabit] | None = None,
) -> list[OutcomeOut]:
    """The outcomes, each with its milestones' completion, next open one, and habits.

    Completion counts milestones as done ÷ all; the habits never change it.
    """
    by_habit = logs_by_habit(logs)
    ref_day = today
    memo = {} if memo is None else memo
    rows = sorted(habits, key=lambda h: h.code)
    for row in rows:  # a row the rules refuse still fails the request, in code order, as before
        if row.outcome is not None:
            habit_spec(row)
    shown = [
        g
        for g in sorted(goals, key=lambda g: outcome_order(g.code))
        if is_outcome_code(g.code) and (include_archived or g.status != "archived")
    ]
    emitted = {g.code for g in shown}
    by_outcome: dict[str, list[CardHabit]] = defaultdict(list)
    for row in rows:
        if row.outcome is not None and row.outcome in emitted:
            by_outcome[row.outcome].append(_memo_habit(memo, row, by_habit, ref_day, week_start))

    return [_outcome_out(goal, milestones, by_outcome.get(goal.code, [])) for goal in shown]


def build_cards(
    cards: Iterable[CardRow],
    habits: Iterable[HabitRow],
    logs: Iterable[LogRow],
    today: date,
    week_start: WeekStart,
    milestones: Iterable[MilestoneRow] = (),
    *,
    memo: dict[str, CardHabit] | None = None,
) -> list[CardOut]:
    """Cards with the habits linked to them (`goal_ref` = card page_id or a milestone of the card).

    `habits` are the linked habits to consider (the route passes the active ones) and `logs`
    their logs up to `today`. The average leaves out habits without a finished period yet.
    """
    by_habit = logs_by_habit(logs)
    memo = {} if memo is None else memo
    cards = sorted(cards, key=lambda c: (c.title, c.page_id))
    page_ids = {c.page_id for c in cards}
    milestone_cards: dict[str, tuple[str, ...]] = {
        m.page_id: m.card_page_ids for m in milestones if m.card_page_ids
    }
    rows = sorted(habits, key=lambda h: h.code)
    for row in rows:  # a row the rules refuse still fails the request, in code order, as before
        if row.goal_ref is not None:
            habit_spec(row)
    linked: dict[str, list[CardHabit]] = defaultdict(list)
    for row in rows:
        if row.goal_ref is None:
            continue
        targets = {row.goal_ref, *milestone_cards.get(row.goal_ref, ())}
        if not targets & page_ids:  # no card of this request shows it
            continue
        ch = _memo_habit(memo, row, by_habit, today, week_start)
        for target in targets:
            linked[target].append(ch)
    return [_card_out(c, linked.get(c.page_id, [])) for c in cards]


def build_overview(
    *,
    goals: Iterable[GoalRow],
    milestones: Sequence[MilestoneRow],
    cards: Iterable[CardRow],
    linked: Sequence[HabitRow],
    logs: Sequence[LogRow],
    today: date,
    week_start: WeekStart,
) -> OverviewOut:
    """The whole of `GET /v1/overview`: the outcomes and the cards, from rows already read.

    A habit linked by both a card and an outcome is evaluated once: one memo per call."""
    memo: dict[str, CardHabit] = {}
    return OverviewOut(
        outcomes=build_outcomes(
            goals=goals,
            milestones=milestones,
            today=today,
            habits=linked,
            logs=logs,
            week_start=week_start,
            memo=memo,
        ),
        cards=build_cards(cards, linked, logs, today, week_start, milestones, memo=memo),
    )
