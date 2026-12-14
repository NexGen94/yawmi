"""السلسلة المحفوظة لعادة يومية (V2-P9): يوم الراحة الأسبوعي، ويوما السماح في الشهر، والمعالم.

هذا هو التنفيذ المرجعي: منه تُولَّد المتجهات `contracts/domain-vectors/v1/kept_streak.json`،
ويعكسه TypeScript (`web/src/domain/kept.ts`) وSwift (`YawmiKit/Sources/Domain/KeptStreak.swift`).
والخادم يستعمل نسخته المحدودة الكلفة `yawmi.domain.kept_history.kept_on`، وتثبت مساواتها له
`api/tests/test_kept_equivalence.py`.

مشي واحد إلى الأمام على الأيام المجدولة من `start_day` إلى `min(today, end_day)`:
- يوم محسوب: لعادة البناء بلوغ الهدف، ولعادة الامتناع يوم بلا انزلاق قبل اليوم (يُحسم في الغد).
  يزيد السلسلة، ويسجّل المعلم أول مرة تبلغ فيها السلسلة 7 أو 30 أو 100، و«عودة» كلما حُسب
  يوم بعد 7 أيام فائتة متتالية أو أكثر (للبناء وحده)، فلكل انقطاع عودته.
- يوم محايد لا يزيد ولا يكسر: تخطٍّ أو إجازة بلا إنجاز، ويوم الراحة الساري في ذلك اليوم (للبناء
  بجدول «كل يوم» وحده)، واليوم الحالي ما لم يُسجَّل فيه انزلاق.
- يوم فائت: أول فواتين في الشهر التقويمي يغطيهما يوما السماح، والثالث يبدأ سلسلة جديدة بهدوء.
  ويوم السماح لإنقاذ سلسلة جارية وحدها: بلا سلسلة الفوات فوات ولا يُصرف له يوم.

يوم الراحة سجلّ تغييرات `RestChange(weekday, effective_from)`: يسري كل تغيير من يومه، فلا يتبدّل
حكم يوم مضى. وقبل أول تغيير، أو بلا تغييرات، الراحة يوم الجمعة. و`weekday` بترقيم قناع الأيام
(0 = الأحد ... 6 = السبت)، و`None` يعني لا راحة.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from itertools import pairwise

from yawmi.domain.habits import HabitLog, HabitSpec, _Day, _geq
from yawmi.domain.history import aggregate_once
from yawmi.domain.periods import is_scheduled, iter_days, weekday_bit

GRACE_PER_MONTH = 2
DEFAULT_REST_WEEKDAY = 5  # الجمعة
RETURN_GAP = 7
DAY_STEPS: tuple[tuple[int, str], ...] = ((7, "week"), (30, "month"), (100, "hundred"))
MILESTONE_KINDS: tuple[str, ...] = ("week", "month", "hundred", "goal", "return")


@dataclass(frozen=True, slots=True)
class RestChange:
    """يوم الراحة الأسبوعي من `effective_from` فصاعداً، و`weekday = None` بلا راحة."""

    weekday: int | None
    effective_from: date


@dataclass(frozen=True, slots=True)
class Milestone:
    """معلم بيومه: `n` العتبة (7 أو 30 أو 100)، ولـ«عودة» عدد الأيام الفائتة قبلها."""

    kind: str
    day: date
    n: int


@dataclass(frozen=True, slots=True)
class KeptStreak:
    streak: int
    best: int
    grace_used: tuple[date, ...]  # أيام السماح المستعملة في شهر `today`، الأقدم أولاً
    grace_left: int
    milestones: tuple[Milestone, ...]


def check_rest(changes: Iterable[RestChange]) -> list[RestChange]:
    """التغييرات مرتبة بتاريخ السريان، بعد رفض يوم خارج الأسبوع وتاريخين متطابقين."""
    ordered = sorted(changes, key=lambda c: c.effective_from)
    for change in ordered:
        if change.weekday is not None and not 0 <= change.weekday <= 6:
            raise ValueError(f"يوم راحة خارج الأسبوع: {change.weekday!r}")
    for before, after in pairwise(ordered):
        if before.effective_from == after.effective_from:
            raise ValueError(f"تغييران ليوم الراحة في يوم واحد: {after.effective_from}")
    return ordered


def rest_weekday_on(changes: Iterable[RestChange], day: date) -> int | None:
    """يوم الراحة الساري في `day`: آخر تغيير سرى فيه أو قبله، وإلا الجمعة."""
    weekday: int | None = DEFAULT_REST_WEEKDAY
    for change in check_rest(changes):
        if change.effective_from > day:
            break
        weekday = change.weekday
    return weekday


class _Walk:
    """حالة المشي: السلسلة وأطولها والفجوة، وفوات كل شهر وأيام سماحه، والمعالم."""

    def __init__(self, abstain: bool) -> None:
        self.abstain = abstain
        self.streak = 0
        self.best = 0
        self.gap = 0
        self.lapses: dict[tuple[int, int], int] = {}
        self.grace: dict[tuple[int, int], list[date]] = {}
        self.milestones: list[Milestone] = []
        self.got: set[str] = set()

    def count(self, day: date) -> None:
        # «عودة بعد انقطاع»: مع كل عودة بعد انقطاع، بعد يوم محسوب سبقها، لا عند أول بداية
        if not self.abstain and self.best > 0 and self.gap >= RETURN_GAP:
            self.milestones.append(Milestone("return", day, self.gap))
        self.gap = 0
        self.streak += 1
        self.best = max(self.best, self.streak)
        for n, kind in DAY_STEPS:
            if self.streak == n and kind not in self.got:
                self.got.add(kind)
                self.milestones.append(Milestone(kind, day, n))

    def lapse(self, day: date) -> None:
        self.gap += 1
        if self.streak == 0:
            return  # لا سلسلة تُنقذ: الفوات فوات، ولا يُصرف يوم سماح
        month = (day.year, day.month)
        seen = self.lapses.get(month, 0) + 1
        self.lapses[month] = seen
        if seen <= GRACE_PER_MONTH:
            self.grace.setdefault(month, []).append(day)
        else:
            self.streak = 0

    def result(self, today: date) -> KeptStreak:
        month = (today.year, today.month)
        return KeptStreak(
            streak=self.streak,
            best=self.best,
            grace_used=tuple(self.grace.get(month, ())),
            grace_left=max(0, GRACE_PER_MONTH - self.lapses.get(month, 0)),
            milestones=tuple(self.milestones),
        )


def rest_applies(spec: HabitSpec) -> bool:
    """يوم الراحة لعادة بناء جدولها «كل يوم» وحدها: جدول الأيام يسمّي أيامه، وعادة الامتناع بلا راحة."""
    return spec.polarity != "abstain" and spec.schedule_kind == "every_day"


def _judge(spec: HabitSpec, agg: _Day | None, day: date, today: date, rest: int | None) -> str:
    """حكم يوم مجدول: `count` أو `neutral` أو `lapse`."""
    if spec.polarity == "abstain":
        # الأيام المجدولة كلها في التجميع: محفوظ بقيمة 1، أو انزلاق، أو محايد
        assert agg is not None
        if agg.skipped:
            return "neutral"
        if agg.done > 0.0:
            return "count" if day < today else "neutral"
        return "lapse"
    if agg is not None and _geq(agg.done, float(spec.target_per_period)):
        return "count"
    if (agg is not None and agg.skipped) or day == today:
        return "neutral"
    if rest_applies(spec) and rest == weekday_bit(day):
        return "neutral"
    return "lapse"


def day_view(spec: HabitSpec, raw: _Day | None) -> _Day | None:
    """يوم كما تقرؤه المراجع (`habits._abstain_days` لعادة امتناع): اليوم بلا سجل محفوظ، والانزلاق
    فوات، والتخطي محايد. ولعادة البناء التجميع كما هو."""
    if spec.polarity != "abstain":
        return raw
    if raw is None:
        return _Day(done=1.0)
    if raw.done > 0.0:
        return _Day(done=0.0, neutral=raw.neutral)
    if raw.neutral:
        return _Day(done=0.0, neutral=True)
    return _Day(done=1.0)


def check_daily(spec: HabitSpec) -> None:
    """يرفع `ValueError` لعادة غير يومية: السلسلة المحفوظة تُحسب بالأيام."""
    if spec.period != "day":
        raise ValueError("السلسلة المحفوظة للعادة اليومية وحدها")


def kept_streak(
    spec: HabitSpec, logs: Iterable[HabitLog], today: date, rest: Sequence[RestChange]
) -> KeptStreak:
    """السلسلة المحفوظة لعادة يومية في `today`، بيوم الراحة ويومي السماح (انظر رأس الوحدة)."""
    check_daily(spec)
    changes = check_rest(rest)
    days = aggregate_once(spec, logs, today)
    last = today if spec.end_day is None else min(today, spec.end_day)
    walk = _Walk(spec.polarity == "abstain")
    for day in iter_days(spec.start_day, last):
        if not is_scheduled(day, spec):
            continue
        verdict = _judge(
            spec, day_view(spec, days.get(day)), day, today, rest_weekday_on(changes, day)
        )
        if verdict == "count":
            walk.count(day)
        elif verdict == "lapse":
            walk.lapse(day)
    return walk.result(today)
