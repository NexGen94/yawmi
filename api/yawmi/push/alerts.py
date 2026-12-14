"""When an alert of an appointment or a task is due, and what it says (V2-P10).

Pure functions: `notices.alert_notices` reads the stores and claims the notices. An anchor is the
moment an alert counts back from: a timed appointment's start, 09:00 local on an all-day
appointment's first day (Apple's default for all-day events), a task's due time on its due day,
or 09:00 on that day when it has no time.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from yawmi.appointments.alerts import as_time
from yawmi.appointments.models import AppointmentOut
from yawmi.goals.models import GoalTaskOut

DAY_ANCHOR = time(9, 0)
_HOUR = 60
_DAY = 24 * _HOUR
_WEEK = 7 * _DAY


@dataclass(frozen=True, slots=True)
class Alertable:
    kind: str  # the notice kind: `appointment_alert` or `task_alert`
    ref: str  # the appointment or task id
    title: str
    anchor: datetime
    timed: bool  # False for an all-day appointment or a task without a time
    alerts: tuple[int, ...]
    navigate: str


def _navigate(anchor: datetime, tz: str) -> str:
    return f"/calendar?day={anchor.astimezone(ZoneInfo(tz)).date().isoformat()}"


def from_appointment(a: AppointmentOut) -> Alertable:
    if a.all_day:
        first_day = a.starts_at.astimezone(ZoneInfo(a.tz)).date()
        anchor = datetime.combine(first_day, DAY_ANCHOR, ZoneInfo(a.tz))
    else:
        anchor = a.starts_at
    return Alertable(
        "appointment_alert",
        str(a.id),
        a.title,
        anchor,
        not a.all_day,
        tuple(a.alert_minutes),
        _navigate(anchor, a.tz),
    )


def from_task(t: GoalTaskOut, tz: str) -> Alertable:
    assert t.due_day is not None
    at = as_time(t.due_time)
    anchor = datetime.combine(t.due_day, at or DAY_ANCHOR, ZoneInfo(tz))
    return Alertable(
        "task_alert",
        str(t.id),
        t.title,
        anchor,
        at is not None,
        tuple(t.alert_minutes),
        _navigate(anchor, tz),
    )


def due_alerts(item: Alertable, now: datetime, window: timedelta) -> Iterable[tuple[int, datetime]]:
    """The `(minutes, moment)` of each alert of `item` whose moment lies in `[now - window, now]`,
    compared as instants. The minutes are real time before the anchor (subtracted in UTC), so
    «بعد ساعتين» holds on a daylight-saving day too."""
    for minutes in item.alerts:
        moment = item.anchor.astimezone(UTC) - timedelta(minutes=minutes)
        if moment <= now <= moment + window:
            yield minutes, moment


def _count(n: int, one: str, two: str, few: str, many: str) -> str:
    """An Arabic count with Western digits: «ساعة» · «ساعتين» · «3 ساعات» حتى 10 · «11 ساعة»."""
    if n == 1:
        return one
    if n == 2:
        return two
    return f"{n} {few if n <= 10 else many}"


def duration_ar(minutes: int) -> str:
    """The time left before the anchor, in its largest whole unit."""
    if minutes % _WEEK == 0:
        return _count(minutes // _WEEK, "أسبوع", "أسبوعين", "أسابيع", "أسبوعاً")
    if minutes % _DAY == 0:
        return _count(minutes // _DAY, "يوم", "يومين", "أيام", "يوماً")
    if minutes % _HOUR == 0:
        return _count(minutes // _HOUR, "ساعة", "ساعتين", "ساعات", "ساعة")
    return _count(minutes, "دقيقة", "دقيقتين", "دقائق", "دقيقة")


def alert_body(item: Alertable, minutes: int) -> str:
    """«موعد الآن: …» · «مهمة اليوم: …» · «موعد بعد 30 دقيقة: …»."""
    noun = "موعد" if item.kind == "appointment_alert" else "مهمة"
    if minutes == 0:
        when = "الآن" if item.timed else "اليوم"
    else:
        when = f"بعد {duration_ar(minutes)}"
    return f"{noun} {when}: {item.title}"
