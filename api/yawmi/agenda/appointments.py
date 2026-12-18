"""The appointments of `GET /v1/calendar` (V2-P10): one item per local day an appointment covers.

A timed appointment is drawn in the user's zone: its first day starts at its local start, a
following day at 00:00, and `end` is its local end on the day it ends (else `null`). One that ends
at a local midnight does not reach the next day. An all-day appointment covers the dates it was
made for, read in its own zone (`tz`), so a later change of the user's zone does not move it.
"""

from collections.abc import Iterable
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from yawmi.agenda.assemble import _item
from yawmi.agenda.models import CalendarItem
from yawmi.appointments.models import AppointmentOut
from yawmi.domain.calendar import UserCalendar
from yawmi.domain.days import to_local

_TICK = timedelta(microseconds=1)


def day_start(day: date, tz: str) -> datetime:
    """The instant `day` begins in `tz`."""
    return datetime.combine(day, time(0), tzinfo=ZoneInfo(tz))


def range_bounds(first: date, last: date, tz: str) -> tuple[datetime, datetime]:
    """`[lo, hi)`: from the start of `first` to the start of the day after `last`, in `tz`."""
    return day_start(first, tz), day_start(last + timedelta(days=1), tz)


def _days(lo: date, hi: date, first: date, last: date) -> list[date]:
    start, stop = max(lo, first), min(hi, last)
    return [start + timedelta(days=n) for n in range((stop - start).days + 1)]


def _all_day(a: AppointmentOut, first: date, last: date) -> list[CalendarItem]:
    lo = to_local(a.starts_at, a.tz).date()
    hi = to_local(a.ends_at - _TICK, a.tz).date()
    return [_item("appointment", str(a.id), d, a.title, "open") for d in _days(lo, hi, first, last)]


def _timed(
    a: AppointmentOut, calendar: UserCalendar, first: date, last: date
) -> list[CalendarItem]:
    start = to_local(a.starts_at, calendar.tz)
    end = to_local(a.ends_at, calendar.tz)
    last_day = to_local(a.ends_at - _TICK, calendar.tz).date()
    return [
        _item(
            "appointment",
            str(a.id),
            d,
            a.title,
            "open",
            start=start.strftime("%H:%M") if d == start.date() else "00:00",
            end=end.strftime("%H:%M") if d == end.date() else None,
        )
        for d in _days(start.date(), last_day, first, last)
    ]


def appointment_items(
    appointments: Iterable[AppointmentOut], calendar: UserCalendar, first: date, last: date
) -> list[CalendarItem]:
    items: list[CalendarItem] = []
    for a in appointments:
        items += _all_day(a, first, last) if a.all_day else _timed(a, calendar, first, last)
    return items
