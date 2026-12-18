"""The calendar items of a range, from rows already read. Pure: no I/O, no clock.

Every kind becomes the one `CalendarItem` shape; the order is total (day, untimed before timed,
start, kind, id) so the same data always draws the same grid. A day with nothing has no item.

* The `day` of an item is the one stored with it (a session's `day` column, a task's `due_day`,
  a milestone's `due_date`, a journal entry's `day`): every other screen reads the same column.
  The clock times of a session are wall-clock in the user's own zone; a session whose local day
  in that zone is not its stored day (it was recorded in another zone) has no clock time rather
  than one that would sit on the wrong day.
* A habit gets an item on each day of the range it is scheduled, with the status of that day's
  log (`none` when there is none: whether a day was missed is judged over the period, never on
  the day), and on a day it is not scheduled when it was logged anyway.
* A task shows on its due day, done or open; an archived one is not read at all.
* The rest days of a range are the days that are the weekly rest day in force on them (each change
  from its own day on, Friday with none: `yawmi.domain.kept`). A habit's item on such a day says
  so (`rest`) when the rest applies to it, a build habit scheduled every day; an abstain habit and
  a habit of named days never rest. The status stays the log's.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from yawmi.agenda.models import KIND_RANK, CalendarItem, ItemCategory, ItemKind, ItemStatus
from yawmi.domain.calendar import UserCalendar
from yawmi.domain.days import to_local
from yawmi.domain.kept import RestChange, rest_applies, rest_weekday_on
from yawmi.domain.periods import is_scheduled, iter_days, weekday_bit
from yawmi.focus.models import BreathSessionOut, FocusSessionOut
from yawmi.goals.models import GoalTaskOut
from yawmi.habits.progress import spec_of
from yawmi.habits.store import StoredHabit
from yawmi.journal.store import JournalRow
from yawmi.today.reader import LogRow, MilestoneRow

FOCUS_TITLE = "جلسة تركيز"
BREATH_TITLE = "جلسة تنفّس"
MEDITATION_TITLE = "جلسة تأمل"
JOURNAL_TITLES = {"morning": "يومية الصباح", "evening": "يومية المساء"}


class Category(Protocol):
    id: UUID
    name_ar: str


def clock(calendar: UserCalendar, instant: datetime, day: date) -> str | None:
    """`HH:MM` of `instant` in the user's zone, or `None` when that is not on `day`."""
    local = to_local(instant, calendar.tz)
    return local.strftime("%H:%M") if local.date() == day else None


def _item(
    kind: ItemKind,
    source: str | None,
    day: date,
    title: str,
    status: ItemStatus,
    **extra: object,
) -> CalendarItem:
    ident = f"{kind}:{source}:{day.isoformat()}" if source is not None else f"{kind}:{day}"
    fields: dict[str, object] = {
        "start": None,
        "end": None,
        "part": None,
        "minutes": None,
        "category": None,
        "goal_ref": None,
        "source_ref": source,
        "rest": False,
    }
    fields.update(extra)
    if "part" in extra and extra["part"] is not None:
        ident += f":{extra['part']}"
    return CalendarItem.model_validate(
        {"kind": kind, "id": ident, "day": day, "title": title, "status": status, **fields}
    )


def rest_days(changes: Sequence[RestChange], first: date, last: date) -> list[date]:
    """The days of `[first, last]` that are the weekly rest day in force on them."""
    return [d for d in iter_days(first, last) if rest_weekday_on(changes, d) == weekday_bit(d)]


def habit_items(
    habits: Iterable[StoredHabit],
    logs: Iterable[LogRow],
    categories: Mapping[UUID, str],
    first: date,
    last: date,
    category: UUID | None,
    resting: Collection[date] = (),
) -> list[CalendarItem]:
    by_day: dict[tuple[str, date], str] = {(lg.habit_code, lg.day): lg.status or "" for lg in logs}
    items: list[CalendarItem] = []
    for habit in habits:
        if not habit.active or (category is not None and habit.category_id != category):
            continue
        spec = spec_of(habit)
        rests = rest_applies(spec)
        shown = (
            ItemCategory(id=habit.category_id, name_ar=categories[habit.category_id])
            if habit.category_id is not None and habit.category_id in categories
            else None
        )
        window_first = max(first, habit.start_day)
        window_last = last if habit.end_day is None else min(last, habit.end_day)
        for day in iter_days(window_first, window_last):
            logged = by_day.get((habit.code, day))
            if not logged and not is_scheduled(day, spec):
                continue
            status: ItemStatus = logged if logged in _HABIT_LOGGED else "none"  # type: ignore[assignment]
            items.append(
                _item(
                    "habit",
                    habit.code,
                    day,
                    habit.title_ar,
                    status,
                    category=shown,
                    goal_ref=habit.goal_ref,
                    rest=rests and day in resting,
                )
            )
    return items


_HABIT_LOGGED = frozenset({"done", "skip", "vacation", "missed"})


def task_items(tasks: Iterable[GoalTaskOut]) -> list[CalendarItem]:
    return [
        _item(
            "task",
            str(task.id),
            task.due_day,
            task.title,
            "done" if task.done_at is not None else "open",
            start=task.due_time,  # V2-P10: a timed task sits at its hour
            goal_ref=task.goal_ref,
        )
        for task in tasks
        if task.due_day is not None and not task.archived
    ]


def milestone_items(
    milestones: Iterable[MilestoneRow], first: date, last: date
) -> list[CalendarItem]:
    return [
        _item(
            "milestone",
            m.page_id,
            m.due_date,
            m.title,
            "done" if m.done else "open",
            goal_ref=m.outcome_code,
        )
        for m in milestones
        if m.due_date is not None and first <= m.due_date <= last
    ]


def focus_items(sessions: Iterable[FocusSessionOut], calendar: UserCalendar) -> list[CalendarItem]:
    items = []
    for s in sessions:
        minutes = s.actual_minutes if s.actual_minutes is not None else s.planned_minutes
        items.append(
            _item(
                "focus",
                str(s.id),
                s.day,
                FOCUS_TITLE,
                "running" if s.ended_at is None else "done",
                start=clock(calendar, s.started_at, s.day),
                end=_end(calendar, s.started_at, s.ended_at, s.day),
                minutes=None if minutes is None else round(minutes),
                goal_ref=s.goal_ref,
            )
        )
    return items


def calm_items(sessions: Iterable[BreathSessionOut], calendar: UserCalendar) -> list[CalendarItem]:
    items = []
    for s in sessions:
        meditation = s.kind == "meditation"
        items.append(
            _item(
                "meditation" if meditation else "breath",
                str(s.id),
                s.day,
                MEDITATION_TITLE if meditation else BREATH_TITLE,
                "done" if s.completed else "stopped",
                start=clock(calendar, s.started_at, s.day),
                end=_end(calendar, s.started_at, s.ended_at, s.day),
                minutes=None if s.duration_seconds is None else round(s.duration_seconds / 60),
            )
        )
    return items


def journal_items(entries: Iterable[JournalRow]) -> list[CalendarItem]:
    return [
        _item("journal", None, e.day, JOURNAL_TITLES[e.part], "written", part=e.part)
        for e in entries
    ]


def _end(
    calendar: UserCalendar, started: datetime, ended: datetime | None, day: date
) -> str | None:
    """The end of a session as a clock time, when it has one that differs from the start and falls
    on the same day."""
    if ended is None or ended == started:
        return None
    return clock(calendar, ended, day)


_PART_RANK = {None: 0, "morning": 0, "evening": 1}


def sort_key(item: CalendarItem) -> tuple[date, str, int, int, str]:
    """The total order: day, start (an untimed item has none: `""` sorts before every `HH:MM`), kind,
    part (the morning entry before the evening one), id."""
    return (
        item.day,
        item.start or "",
        KIND_RANK[item.kind],
        _PART_RANK[item.part],
        item.id,
    )


def ordered(items: Sequence[CalendarItem]) -> list[CalendarItem]:
    return sorted(items, key=sort_key)


def days_in(first: date, last: date) -> int:
    return (last - first).days + 1
