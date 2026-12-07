"""قواعد العادات النقية: تقدّم الفترة، القوة، السلسلة، تحدٍّ بنهاية، الالتزام، وتعبئة الهدف.

هذا التنفيذ المرجعي لمتجهات المهمة 11 (ويب وSwift يجتازان المتجهات نفسها). كل الدوال نقية
ومحدِّدة: تاريخ `date` وأعداد عشرية فقط، بلا ساعة ولا مناطق زمنية ولا حالة خارجية.

القواعد المشتركة في كل الدوال (تُثبَّت في المتجهات):

- السجلات خارج `[start_day, end_day]` وبعد `today` تُتجاهل كلياً. وتُرتَّب السجلات قبل التجميع
  (باليوم ثم القيمة ثم الحالة) فلا يتغير الناتج بترتيب الإدخال حتى على مستوى آخر خانة عشرية.
- قيمة اليوم = مجموع قيم سجلات `done` فيه. للمنطقية سجل `done` واحد أو أكثر يعني 1 (بسقف 1
  لليوم)، ولغيرها `done` بلا قيمة يعني 0. والخادم يحفظ سجلاً واحداً لكل عادة ويوم أياً كان الجهاز
  (الأحدث يغلب، I-10)، فالبيانات المخزّنة تعطي اليوم سجلاً واحداً؛ والجمع يُبقي القاعدة معرّفة
  لمستدعٍ يمرّر أكثر من سجل.
- اليوم «متخطّى» إن كان فيه `skip` أو `vacation` وليس فيه إنجاز موجب. اليوم المتخطّى واليوم غير
  المجدول محايدان: لا ينقصان القوة، ولا يكسران السلسلة، ولا يرفعان المطلوب.
- الفترة الأسبوعية أو الشهرية المقصوصة بـ`start_day` أو `end_day` (بداية جزئية أو نهاية جزئية)
  هدفها متناسب: `min(T, max(1, ceil(T · أيامها المجدولة / أيام الفترة الكاملة − 1e-9)))` (7 للأسبوع
  وعدد أيام الشهر للشهر، فلا يتجاوز هدف العادة نفسه)، وعليه تُحكم `reached` و`streak` و`adherence` و`challenge_progress`. الفترة
  اليومية لا تتناسب: الهدف يسري على كل يوم مجدول.
- المقارنات `done ≥ target` و`done ≥ expected` بهامش `1e-9` كي لا يُسقِط ضجيجُ الفاصلة العائمة
  (مثل 0.7 + 0.1 + 0.1 + 0.1) هدفاً تحقق فعلاً.
- عادة الامتناع (`polarity = "abstain"`، `rulesVersion` 2، التصميم §9.6): منطقية يومية هدفها 1،
  وسجل `done` فيها معناه **انزلاق**. كل يوم مجدول في النافذة حتى اليوم شاملاً يُحسب محفوظاً (قيمة 1)
  ما لم يُسجَّل فيه انزلاق، ويوم الانزلاق فوات (قيمة 0)، و`skip` و`vacation` محايدان كما هما.
  و`strength` و`streak` و`adherence` و`challenge_progress` لها عند `T` تساوي ناتج عادة بناء لها
  `done` في كل يوم محفوظ، محسوبةً عند `T + 1` (فاليوم محسوم لا معلّق). و`period_progress` يُحسب
  عند `T` نفسه: `done = 1` بلا انزلاق، و`done = 0` بانزلاق، و`expected = 1` في الحالين.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

from yawmi.domain.periods import (
    Period,
    WeekStart,
    check_week_start,
    is_scheduled,
    iter_days,
    period_bounds,
)

HabitKind = Literal["boolean", "count", "duration"]
ScheduleKind = Literal["every_day", "weekdays", "every_n_days"]
LogStatus = Literal["done", "skip", "vacation", "missed"]
Polarity = Literal["build", "abstain"]

_EPS = 1e-9
_ONE_DAY = timedelta(days=1)
# نصف عمر القوة: m = 0.5 ** (sqrt(f) / 13)؛ عند f = 1 تقترب القوة من 0.798 بعد 30 يوماً متتالياً.
_STRENGTH_SCALE = 13
_ROLLING_WINDOW_DAYS: dict[str, int] = {"week": 7, "month": 30}
_VALID_STATUSES = frozenset({"done", "skip", "vacation", "missed"})
_KINDS = frozenset({"boolean", "count", "duration"})
_PERIODS = frozenset({"day", "week", "month"})
_SCHEDULE_KINDS = frozenset({"every_day", "weekdays", "every_n_days"})
_POLARITIES = frozenset({"build", "abstain"})


@dataclass(frozen=True, slots=True)
class HabitSpec:
    """مواصفة عادة كما في جدول `yawmi.habits`، بالحقول التي تحتاجها القواعد.

    - `target_per_period` بوحدة العادة (مرة، جلسة، دقيقة، ساعة) وأكبر من الصفر.
    - `weekday_mask`: بتّ 0 = الأحد ... 6 = السبت، ومطلوب لـ`weekdays` (1..127).
    - `every_n` (2 فأكثر، كقيد قاعدة البيانات) و`anchor_day`: مطلوبان لـ`every_n_days`.
    - `end_day`: آخر يوم في تحدٍّ بنهاية، و`None` لعادة مفتوحة.
    - الفترة الأسبوعية والشهرية تقبل الجدولة `every_day` وحدها.
    - `polarity`: `build` (الافتراض) أو `abstain`. والامتناع منطقي يومي هدفه 1 وحده.
    """

    kind: HabitKind
    unit: str | None
    target_per_period: float
    period: Period
    schedule_kind: ScheduleKind
    weekday_mask: int | None
    every_n: int | None
    anchor_day: date | None
    start_day: date
    end_day: date | None
    polarity: Polarity = "build"

    def __post_init__(self) -> None:
        if self.kind not in _KINDS:
            raise ValueError(f"نوع عادة غير معروف: {self.kind!r}")
        if self.period not in _PERIODS:
            raise ValueError(f"فترة غير معروفة: {self.period!r}")
        if self.schedule_kind not in _SCHEDULE_KINDS:
            raise ValueError(f"نوع جدولة غير معروف: {self.schedule_kind!r}")
        if self.period != "day" and self.schedule_kind != "every_day":
            raise ValueError("الفترة الأسبوعية والشهرية تقبل الجدولة كل يوم فقط")
        if not self.target_per_period > 0:
            raise ValueError("الهدف لكل فترة يجب أن يكون أكبر من صفر")
        if self.schedule_kind == "weekdays" and (
            self.weekday_mask is None or not 1 <= self.weekday_mask <= 127
        ):
            raise ValueError("جدولة أيام الأسبوع تحتاج قناعاً بين 1 و127")
        if self.schedule_kind == "every_n_days" and (
            self.every_n is None or self.every_n < 2 or self.anchor_day is None
        ):
            raise ValueError("جدولة كل n يوماً تحتاج n ≥ 2 ويوم مرسى")
        if self.end_day is not None and self.end_day < self.start_day:
            raise ValueError("يوم النهاية قبل يوم البداية")
        if self.polarity not in _POLARITIES:
            raise ValueError(f"قطبية عادة غير معروفة: {self.polarity!r}")
        if self.polarity == "abstain" and (
            self.kind != "boolean" or self.period != "day" or self.target_per_period != 1
        ):
            raise ValueError("عادة الامتناع منطقية يومية هدفها 1")


@dataclass(frozen=True, slots=True)
class HabitLog:
    """سجل يوم واحد: `value` قيمة الإنجاز (يُهمل لغير `done`)، و`status` إحدى الحالات الأربع."""

    day: date
    value: float | None
    status: LogStatus


Log = HabitLog


@dataclass(frozen=True, slots=True)
class PeriodProgress:
    """تقدّم الفترة الحالية.

    - `done`: مجموع قيم `done` في الفترة (عدد عشري دائماً)، و`completion = min(1, done / target)`.
    - `target`: هدف الفترة الفعلي؛ هدف العادة نفسه، إلا في أسبوع أو شهر مقصوص بالبداية أو النهاية
      فيتناسب مع أيامه المجدولة (`min(T, max(1, ceil(T · المجدولة / الكاملة − 1e-9)))`)، والهامش
      `− 1e-9` على خارج القسمة يمنع ضجيج الفاصلة العائمة من رفع قسمة تامة درجةً (D-062).
    - `reached`: `done ≥ target`.
    - `expected = target · e / L` حيث `e` الأيام المجدولة المنقضية قبل اليوم بلا المتخطّاة، ويُضاف
      اليوم نفسه فقط إن كان له سجل (فصباحاً قبل التسجيل لا يُتوقع منه شيء)، و`L` كل الأيام المجدولة
      في الفترة. و`on_track = done ≥ expected`.
    - `need_per_day`: المتبقي من الهدف موزعاً على الأيام المجدولة الباقية شاملة اليوم دائماً.
    """

    done: float
    target: float
    completion: float
    reached: bool
    expected: float
    on_track: bool
    need_per_day: float


@dataclass(frozen=True, slots=True)
class ChallengeProgress:
    """تقدّم تحدٍّ بنهاية: `achieved` من `total` و`completion` نسبتهما، و`remaining_days` شاملة اليوم."""

    achieved: int
    total: int
    completion: float
    remaining_days: int


# ---------------------------------------------------------------- أدوات داخلية


@dataclass(slots=True)
class _Day:
    """تجميع سجلات يوم واحد."""

    done: float = 0.0
    neutral: bool = False  # فيه skip أو vacation

    @property
    def skipped(self) -> bool:
        return self.neutral and self.done <= 0.0


def _done_value(spec: HabitSpec, log: HabitLog) -> float:
    if spec.kind == "boolean":
        return 1.0
    return max(0.0, float(log.value)) if log.value is not None else 0.0


def _log_order(log: HabitLog) -> tuple[date, float, str]:
    return log.day, -1.0 if log.value is None else float(log.value), log.status


def _aggregate(spec: HabitSpec, logs: Iterable[HabitLog], today: date) -> dict[date, _Day]:
    """سجلات النافذة `[start_day, min(today, end_day)]` مجمّعة باليوم.

    تُرتَّب السجلات أولاً (اليوم ثم القيمة ثم الحالة) ليكون ترتيب الجمع، ومعه الناتج، محدِّداً.
    """
    days: dict[date, _Day] = {}
    for log in sorted(logs, key=_log_order):
        if log.status not in _VALID_STATUSES:
            raise ValueError(f"حالة سجل غير معروفة: {log.status!r}")
        if log.day < spec.start_day or log.day > today:
            continue
        if spec.end_day is not None and log.day > spec.end_day:
            continue
        agg = days.setdefault(log.day, _Day())
        if log.status == "done":
            agg.done += _done_value(spec, log)
        elif log.status in ("skip", "vacation"):
            agg.neutral = True
    if spec.kind == "boolean":
        for agg in days.values():
            agg.done = min(1.0, agg.done)
    if spec.polarity == "abstain":
        return _abstain_days(spec, days, today)
    return days


def _abstain_days(spec: HabitSpec, logged: dict[date, _Day], today: date) -> dict[date, _Day]:
    """أيام عادة امتناع بصيغة عادة البناء المكافئة (التصميم §9.6).

    في النافذة `[start_day, min(today, end_day)]`: يوم فيه انزلاق (`done`) يبقى فواتاً بقيمة 0
    وله سجل (فيدخل `expected` اليوم)، ويوم فيه `skip` أو `vacation` بلا انزلاق محايد، وكل يوم مجدول
    غيرهما محفوظ بقيمة 1. وسجل `missed` لا يغيّر شيئاً: اليوم محفوظ ما لم يُسجَّل انزلاق.
    """
    last = today if spec.end_day is None else min(today, spec.end_day)
    days: dict[date, _Day] = {}
    for day in iter_days(spec.start_day, last):
        agg = logged.get(day)
        if agg is not None and agg.done > 0.0:
            days[day] = _Day(done=0.0, neutral=agg.neutral)
        elif agg is not None and agg.neutral:
            days[day] = _Day(done=0.0, neutral=True)
        elif is_scheduled(day, spec):
            days[day] = _Day(done=1.0)
    return days


def _settled_today(spec: HabitSpec, today: date) -> date:
    """اليوم الذي تُحكم عنده الدوال التراكمية: `T + 1` للامتناع (اليوم محسوم)، و`T` للبناء."""
    return today + _ONE_DAY if spec.polarity == "abstain" else today


def _geq(value: float, bound: float) -> bool:
    return value >= bound - _EPS


def _is_skipped(agg: _Day | None) -> bool:
    return agg is not None and agg.skipped


def _period_done(days: dict[date, _Day], start: date, end: date) -> float:
    return sum((days[day].done for day in iter_days(start, end) if day in days), 0.0)


def _scheduled_days(spec: HabitSpec, start: date, end: date) -> list[date]:
    return [day for day in iter_days(start, end) if is_scheduled(day, spec)]


def _effective_target(spec: HabitSpec, start: date, end: date) -> float:
    """هدف الفترة `[start, end]` الفعلي.

    اليومية والأسبوعية/الشهرية الكاملة: `target_per_period` نفسه. والأسبوعية/الشهرية المقصوصة
    بـ`start_day` أو `end_day` (أيامها المجدولة `k` أقل من الكاملة `L`، وفيها يوم مجدول على الأقل):
    `min(T, max(1, ceil(T · k / L − 1e-9)))`، والكاملة 7 للأسبوع وعدد أيام الشهر للشهر. فالتناسب
    لا يتجاوز هدف العادة نفسه (هدف 0.5 يبقى 0.5 في الأسبوع الجزئي)، ومن كان `T ≥ 1` لا يتغير.

    حالة حدّية مقبولة: فترة بلا أي يوم مجدول (خارج نافذة العادة كلياً) لا تُقصّ ولا تتناسب،
    فتبقى على `T` كما هو.
    """
    target = float(spec.target_per_period)
    if spec.period == "day":
        return target
    full = (end - start).days + 1
    clipped = len(_scheduled_days(spec, start, end))
    if clipped == 0 or clipped >= full:
        return target
    return float(min(target, max(1, math.ceil(target * clipped / full - _EPS))))


def _period_state(
    spec: HabitSpec, days: dict[date, _Day], start: date, end: date
) -> Literal["reached", "neutral", "missed"]:
    """حالة فترة: محققة، أو محايدة (بلا أيام مجدولة أو كلها متخطّاة)، أو فائتة."""
    scheduled = _scheduled_days(spec, start, end)
    if not scheduled:
        return "neutral"
    if _geq(_period_done(days, start, end), _effective_target(spec, start, end)):
        return "reached"
    if all(_is_skipped(days.get(day)) for day in scheduled):
        return "neutral"
    return "missed"


def _next_period(end: date, period: Period, week_start: WeekStart) -> tuple[date, date]:
    return period_bounds(end + _ONE_DAY, period, week_start)


def _previous_period(start: date, period: Period, week_start: WeekStart) -> tuple[date, date]:
    return period_bounds(start - _ONE_DAY, period, week_start)


# ---------------------------------------------------------------- تقدّم الفترة


def period_progress(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart
) -> PeriodProgress:
    """تقدّم الفترة التي تحوي `today`.

    الفترة غير المجدول يومها (أو خارج نافذة العادة) لا تتوقع شيئاً: `expected = 0` ولا مطلوب.
    اليوم المتخطّى يخفض `expected` ولا يرفع `need_per_day`، فهو يبقى بين الأيام الباقية.
    واليوم الحالي يدخل في `expected` فقط إن كان له سجل، ويبقى في الأيام الباقية دائماً.
    """
    return _progress_of(spec, _aggregate(spec, logs, today), today, week_start)


def _progress_of(
    spec: HabitSpec, days: dict[date, _Day], today: date, week_start: WeekStart
) -> PeriodProgress:
    """`period_progress` over `days`, the aggregate of the logs up to `today`. The server's
    evaluation (`yawmi.domain.history`) calls it with its own view of the same days, so the
    arithmetic of a period is written once."""
    start, end = period_bounds(today, spec.period, week_start)
    target = _effective_target(spec, start, end)
    done = _period_done(days, start, end)
    scheduled = _scheduled_days(spec, start, end)
    elapsed = sum(
        1
        for day in scheduled
        if (day < today or (day == today and today in days)) and not _is_skipped(days.get(day))
    )
    remaining = sum(1 for day in scheduled if day >= today)
    expected = target * elapsed / len(scheduled) if scheduled else 0.0
    need_per_day = max(0.0, target - done) / remaining if remaining else 0.0
    return PeriodProgress(
        done=done,
        target=target,
        completion=min(1.0, done / target),
        reached=_geq(done, target),
        expected=expected,
        on_track=_geq(done, expected),
        need_per_day=need_per_day,
    )


# ---------------------------------------------------------------- القوة


def _strength_frame(
    spec: HabitSpec, days: dict[date, _Day], today: date
) -> tuple[date, int, float]:
    """ما يحدده `strength` قبل إعادة الحساب: آخر يوم يُحسب، ونافذة الجمع بالأيام، ومعامل الإبقاء
    `m` لكل يوم. يشاركه التقييم في `yawmi.domain.history` فلا يُكتب مرتين."""
    settled = _settled_today(spec, today)
    last = settled if settled in days else settled - _ONE_DAY
    if spec.end_day is not None:
        last = min(last, spec.end_day)
    window = _ROLLING_WINDOW_DAYS.get(spec.period, 1)
    if spec.period == "day" or spec.kind == "duration":
        frequency = 1.0
    else:
        frequency = min(1.0, spec.target_per_period / window)
    return last, window, 0.5 ** (math.sqrt(frequency) / _STRENGTH_SCALE)


def strength(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart
) -> float:
    """قوة العادة في [0, 1] (تُعرض ×100): متوسط متحرك أُسّي من `start_day` حتى أمس.

    اليوم يدخل فقط إن كان له سجل، وبعد `end_day` تتجمد القوة. لكل يوم مجدول غير متخطّى:
    `s ← s·m + v·(1 − m)` و`m = 0.5 ** (sqrt(f) / 13)`.

    - الفترة اليومية: `f = 1`، و`v = min(1, قيمة اليوم / الهدف)`، واليوم بلا سجل أو `missed` يعطي 0.
    - الأسبوعية والشهرية: `v = min(1, مجموع آخر L يوماً / الهدف)` حيث `L` = 7 أو 30، وسرعة التحديث
      `f = min(1, الهدف / L)` للمنطقية والعدد، و`f = 1` للمدة (الدقائق تتراكم يومياً فلا تتبع سرعةُ
      القوة وحدةَ العادة). والهدف هنا كامل دائماً (النافذة متحركة فلا تناسب للفترات الجزئية).

    `week_start` لا يؤثر في الحساب (نوافذ متحركة)، ويبقى في التوقيع لتناظر الدوال الأخرى وتُفحص قيمته.
    """
    check_week_start(week_start)
    days = _aggregate(spec, logs, today)
    last, window, keep = _strength_frame(spec, days, today)
    target = spec.target_per_period
    score = 0.0
    for day in iter_days(spec.start_day, last):
        if not is_scheduled(day, spec) or _is_skipped(days.get(day)):
            continue
        if spec.period == "day":
            value = days[day].done if day in days else 0.0
        else:
            value = _period_done(days, day - timedelta(days=window - 1), day)
        score = score * keep + min(1.0, value / target) * (1.0 - keep)
    return min(1.0, max(0.0, score))


# ---------------------------------------------------------------- السلسلة


def streak(spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart) -> int:
    """عدد الفترات المحققة المتتالية حتى الحالية.

    الفترة الفائتة غير المحققة تقطع السلسلة. والفترة المحايدة (كل أيامها المجدولة `skip`/`vacation`،
    أو لا أيام مجدولة فيها) تجسر ولا تُعد. الفترة الحالية تُعد إن تحققت، وإلا فمحايدة.
    بعد `end_day` لا فترة حالية: كل الفترات تُحكم صارمةً. قبل `start_day` السلسلة صفر.
    الفترة الأسبوعية/الشهرية المقصوصة تُحكم بهدفها المتناسب.
    """
    check_week_start(week_start)
    settled = _settled_today(spec, today)
    if settled < spec.start_day:
        return 0
    days = _aggregate(spec, logs, today)
    today = settled
    in_progress = spec.end_day is None or today <= spec.end_day
    reference = today if in_progress else spec.end_day
    assert reference is not None
    first_start, _ = period_bounds(spec.start_day, spec.period, week_start)
    start, end = period_bounds(reference, spec.period, week_start)
    count = 0
    current = in_progress
    while True:
        state = _period_state(spec, days, start, end)
        if state == "reached":
            count += 1
        elif state == "missed" and not current:
            break
        if start <= first_start:
            break
        start, end = _previous_period(start, spec.period, week_start)
        current = False
    return count


# ---------------------------------------------------------------- تحدٍّ بنهاية


def challenge_progress(
    spec: HabitSpec,
    logs: Iterable[HabitLog],
    today: date,
    week_start: WeekStart = "sun",
) -> ChallengeProgress | None:
    """تقدّم تحدٍّ لعادة لها `end_day`، و`None` لغيرها.

    - اليومية: الأيام المجدولة المحققة / الأيام المجدولة في النافذة (المتخطّاة تبقى في المقام).
    - غيرها: الفترات المحققة / الفترات المتقاطعة مع النافذة (يلزمها `week_start` للأسبوعية)،
      وتُحكم الفترة الأولى والأخيرة المقصوصتان بهدفهما المتناسب.
    - `remaining_days`: الأيام الباقية شاملة اليوم؛ كامل النافذة قبل البداية، و0 بعد النهاية.
    """
    check_week_start(week_start)
    if spec.end_day is None:
        return None
    days = _aggregate(spec, logs, today)
    today = _settled_today(spec, today)
    achieved = total = 0
    if spec.period == "day":
        for day in _scheduled_days(spec, spec.start_day, spec.end_day):
            total += 1
            if day in days and _geq(days[day].done, spec.target_per_period):
                achieved += 1
    else:
        start, end = period_bounds(spec.start_day, spec.period, week_start)
        while start <= spec.end_day:
            total += 1
            if _geq(_period_done(days, start, end), _effective_target(spec, start, end)):
                achieved += 1
            start, end = _next_period(end, spec.period, week_start)
    remaining = max(0, (spec.end_day - max(today, spec.start_day)).days + 1)
    return ChallengeProgress(
        achieved=achieved,
        total=total,
        completion=achieved / total if total else 0.0,
        remaining_days=remaining,
    )


# ---------------------------------------------------------------- الالتزام


def adherence(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, week_start: WeekStart
) -> float | None:
    """الفترات المنتهية المحققة / الفترات المنتهية غير المحايدة، و`None` إن لم تنتهِ فترة غير محايدة.

    تنتهي الفترة حين يسبق آخر يوم فيها (مقصوصاً عند `end_day`) اليومَ `today`.
    """
    check_week_start(week_start)
    days = _aggregate(spec, logs, today)
    today = _settled_today(spec, today)
    start, end = period_bounds(spec.start_day, spec.period, week_start)
    reached = counted = 0
    while True:
        if spec.end_day is not None and start > spec.end_day:
            break
        last = end if spec.end_day is None else min(end, spec.end_day)
        if last >= today:
            break
        state = _period_state(spec, days, start, end)
        if state == "reached":
            reached += 1
        if state != "neutral":
            counted += 1
        start, end = _next_period(end, spec.period, week_start)
    return reached / counted if counted else None


# ---------------------------------------------------------------- تعبئة الهدف


def goal_prefill(
    goal_target: float,
    current: float,
    today: date,
    deadline: date,
    period: Period,
    week_start: WeekStart,
) -> int:
    """هدف الفترة المقترح لعادة تخدم مؤشراً تراكمياً: `max(1, ceil((G − current) / عدد الفترات))`.

    للمؤشرات التراكمية وحدها (`kpi_prefill_kind(...) == "cumulative"`): الهدف مجموع يُبلغ بالموعد،
    فالمتبقي منه يُوزَّع على الفترات الباقية.

    عدد الفترات من الفترة الحالية حتى فترة الموعد شاملتين (فترة واحدة على الأقل، حتى لو فات الموعد).
    والتقريب لأعلى بهامش `1e-9` على خارج القسمة: `ceil(x − 1e-9)`، فـ8.0000000005 تعطي 8 لا 9،
    و8.000000002 تعطي 9.
    """
    first, _ = period_bounds(today, period, week_start)
    last, _ = period_bounds(deadline, period, week_start)
    if period == "day":
        periods = (last - first).days + 1
    elif period == "week":
        periods = (last - first).days // 7 + 1
    else:
        periods = (last.year - first.year) * 12 + last.month - first.month + 1
    periods = max(1, periods)
    return max(1, math.ceil((goal_target - current) / periods - _EPS))


# ---------------------------------------------------------------- تعبئة الهدف بحسب نوع المؤشر

KpiPrefillKind = Literal["cumulative", "per_period", "none"]

# أنواع المؤشرات تُعرف من شكلها لا من رمزها (W1، D-102): رمز المؤشر اسم اختاره صاحبه، فلا يقوم عليه حكم.
# جدول المؤشرات لا يحمل علماً للتراكم، فيُستدل عليه من وحدة المؤشر:
#
# * مجموع (total): وحدة تعدّ ما أُنجز فيُجمع حتى الموعد (كتاب، مشروع، ورشة). هدفه مجموع يُبلغ
#   بالموعد لا عدد في كل فترة، وتواتره في المرآة لا يدل عليه (قد يكون شهرياً وهدفه للمدى كله).
# * قياس (measure): مستوى أو متوسط أو نسبة أو مقدار (كجم، نقطة، 1–10، شهر مدّخر، ريال، %)، وكل رمز
#   ينتهي بـ`_pct` أو `_avg`: ليس عدد فعلٍ يتكرر في الفترة.
# * عدّ (count): ما سواهما: عدد فعلٍ يتكرر في الفترة.
TOTAL_UNITS: frozenset[str] = frozenset({"كتاب", "مشروع", "ورشة"})
MEASURE_UNITS: frozenset[str] = frozenset({"%", "كجم", "نقطة", "1–10", "شهر", "ريال"})
MEASURE_SUFFIXES: tuple[str, ...] = ("_pct", "_avg")

# تواتر المؤشر وفترة العادة التي تقابله.
KPI_FREQUENCY_PERIOD: dict[str, Period] = {"daily": "day", "weekly": "week", "monthly": "month"}


def is_total_unit(unit: str | None) -> bool:
    """هل المؤشر مجموع يُبلغ بالموعد؟ (يُعرف من وحدته: `TOTAL_UNITS`)."""
    return (unit or "").strip() in TOTAL_UNITS


def is_yearly_total(unit: str | None, frequency: str) -> bool:
    """مجموع خطه السنة الميلادية الحالية لا المدى كله: مجموع تواتره ليس تواتر الدورة.

    مؤشر تواتره الدورة (`cycle`) هدفه للدورة كلها، وغيره (شهري أو سنوي) هدفه لسنة.
    """
    return is_total_unit(unit) and frequency != "cycle"


def kpi_prefill_kind(
    code: str,
    direction: str,
    unit: str | None,
    target: float | None,
    frequency: str,
) -> KpiPrefillKind:
    """كيف يُعبَّأ هدف عادة تخدم المؤشر `code` (أعمدة جدول المؤشرات كما هي):

    1. `cumulative`: مجموع (وحدته في `TOTAL_UNITS`) اتجاهه `up` وله هدف واحد. `goal_prefill` يوزّع
       (الهدف − آخر قراءة) على الفترات حتى الموعد.
    2. `per_period`: عدد في كل فترة: اتجاه `up` وهدف واحد وتواتر يومي أو أسبوعي أو شهري، وليس نسبة
       ولا متوسطاً ولا مستوى ولا مالاً (لا وحدة من `MEASURE_UNITS`، ولا رمز ينتهي بـ`_pct`
       أو `_avg`). وشكل المسودة من وحدة المؤشر (`kpi_habit_shape`).
       `per_period_prefill` يعطي هدف المؤشر نفسه إن طابقت فترةُ العادة تواترَه، وآخر قراءة لا تدخل.
    3. `none`: كل ما سواه (اتجاه `down` أو `band`، نسبة، متوسط، مستوى، تواتر الدورة): لا هدف رقمي،
       والمسودة عادة يومية بنعم أو لا.
    """
    if target is None:
        return "none"
    if direction != "up":
        return "none"
    if is_total_unit(unit):
        return "cumulative"
    if frequency not in KPI_FREQUENCY_PERIOD:
        return "none"
    if (unit or "").strip() in MEASURE_UNITS or code.endswith(MEASURE_SUFFIXES):
        return "none"
    return "per_period"


def per_period_prefill(target: float, frequency: str, period: Period) -> float | None:
    """هدف عادة لمؤشر عدّ في الفترة: هدف المؤشر نفسه إن قابلت `period` تواترَه
    (`day`↔`daily`، `week`↔`weekly`، `month`↔`monthly`)، وإلا `None` (لا تعبئة رقمية).
    """
    return float(target) if KPI_FREQUENCY_PERIOD.get(frequency) == period else None


BOOLEAN_MAX_TARGET: dict[str, int] = {"day": 1, "week": 7, "month": 28}
_BOOLEAN_UNITS: frozenset[str] = frozenset({"يوم", "ليلة", "نعم/لا"})


def kpi_habit_shape(
    unit: str | None, target: float | None = None, period: Period | None = None
) -> tuple[HabitKind, str]:
    """نوع عادة مؤشر العدّ في الفترة ووحدتها من وحدة المؤشر (M-4):

    - «دقيقة»: مدة بـ`min` (285 دقيقة في الأسبوع تبقى 285 دقيقة).
    - «جلسة»: عدّ بـ`session`.
    - «يوم» و«ليلة» و«نعم/لا»: عادة منطقية `("boolean", "")` حين يكون الهدف عدداً صحيحاً
      ضمن `BOOLEAN_MAX_TARGET` للفترة، وإلا عدّ بلا وحدة `("count", "")`.
    - ما عدا ذلك: عدّ بلا وحدة `("count", "")`.
    """
    clean = (unit or "").strip()
    if clean == "دقيقة":
        return ("duration", "min")
    if clean == "جلسة":
        return ("count", "session")
    if clean in _BOOLEAN_UNITS:
        if (
            target is not None
            and period is not None
            and period in BOOLEAN_MAX_TARGET
            and float(target).is_integer()
            and 1 <= int(target) <= BOOLEAN_MAX_TARGET[period]
        ):
            return ("boolean", "")
        return ("count", "")
    return ("count", "")
