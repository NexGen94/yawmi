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


_UNITS = (_WEEK, _DAY, _HOUR, 1)


def time_left_ar(minutes: int) -> str:
    """Minutes left that are not one whole unit, in the two largest units, the second rounded
    down: «ساعة و53 دقيقة» · «23 ساعة و56 دقيقة» · «يوم و23 ساعة»."""
    big = next(u for u in _UNITS if minutes >= u)
    small = _UNITS[_UNITS.index(big) + 1] if big > 1 else 1
    head, rest = divmod(minutes, big)
    tail = rest // small
    if tail == 0:
        return duration_ar(head * big)
    return f"{duration_ar(head * big)} و{duration_ar(tail * small)}"


# A tick that comes within two minutes of the alert's moment is on time (the loop runs every minute).
_ON_TIME = 120


def minutes_left(item: Alertable, now: datetime, alert: int) -> int:
    """The minutes from `now` to the anchor, never below 0, as precise as the alert itself. Within two
    minutes of the alert's moment it is the alert's own duration. Later: to the minute for an alert
    under an hour and to five minutes under a day, both rounded down (58 left is «55», never «ساعة»);
    to the nearest hour from a day on (an alert of a week said a few minutes late is still «أسبوع»)."""
    seconds = (item.anchor.astimezone(UTC) - now).total_seconds()
    if alert * 60 - seconds < _ON_TIME:
        return alert
    if alert >= _DAY:
        left = max(0, -int(-seconds // 60))
        return (left + _HOUR // 2) // _HOUR * _HOUR
    step = 1 if alert < _HOUR else 5
    return max(0, int(seconds // 60)) // step * step


def alert_body(item: Alertable, minutes: int, now: datetime | None = None) -> str:
    """«موعد الآن: …» · «مهمة اليوم: …» · «موعد بعد 30 دقيقة: …».

    With `now`, a late alert (a tick that catches up) says the time really left, not the alert's
    own duration (`minutes_left`): «بعد 22 دقيقة» for the alert of 30 said 8 minutes late, and
    «الآن» (or «اليوم» without a time) once the anchor has passed while it waited."""
    noun = "موعد" if item.kind == "appointment_alert" else "مهمة"
    left = minutes if now is None else min(minutes, minutes_left(item, now, minutes))
    if left == 0:
        when = "الآن" if item.timed else "اليوم"
    elif left == minutes:
        when = f"بعد {duration_ar(minutes)}"
    else:
        when = f"بعد {time_left_ar(left)}"
    return f"{noun} {when}: {item.title}"
