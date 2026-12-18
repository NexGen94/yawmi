"""`GET /v1/calendar`: the dated things of a range of days, in one list (W5, H-12).

Habits (a day each, with that day's log), tasks on their due day, milestones on their due date,
focus, breath and meditation sessions, and the days a journal entry was written. It reads only the
caller's rows, through the stores the other routes use, and only for the kinds asked for. The days
and the clock times are the user's own (their time zone and week start, W4). The range is at most
62 days, checked before anything is read.
"""

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.exceptions import RequestValidationError

from yawmi.agenda import assemble
from yawmi.agenda.appointments import appointment_items, range_bounds
from yawmi.agenda.models import KINDS, CalendarItem, CalendarOut, ItemKind
from yawmi.appointments.deps import AppointmentStoreDep
from yawmi.auth.deps import require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.domain.kept import RestChange
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED
from yawmi.focus.deps import FocusStoreDep
from yawmi.goals.deps import TaskStoreDep, get_goals_today_reader
from yawmi.habits.categories import AsyncpgCategoryStore, CategoryStore
from yawmi.habits.kept_store import get_rest_changes
from yawmi.habits.store import AsyncpgHabitStore, HabitStore
from yawmi.journal import check_date_bound
from yawmi.journal.store import AsyncpgJournalReader, JournalReader
from yawmi.prefs.deps import CalendarDep
from yawmi.today.reader import TodayReader

READER_KINDS = ("iphone", "watch", "web")
MAX_RANGE_DAYS = 61  # `to - from`: 62 days inclusive, because every habit expands to every day

router = APIRouter(
    prefix="/v1",
    tags=["calendar"],
    dependencies=[Depends(require_kind(*READER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)

_INVALID_RANGE = "نهاية المدى تسبق بدايته"
_RANGE_TOO_LARGE = "المدى يتجاوز 62 يوماً"
_UNKNOWN_KIND = "نوع عنصر غير معروف"


# The stores of the other routes, built the same way (route modules never import one another).


def get_habits(request: Request, tenant: TenantDep) -> HabitStore:
    injected: HabitStore | None = scoped(getattr(request.app.state, "habits", None), tenant)
    return injected if injected is not None else AsyncpgHabitStore(tenant_db(tenant))


def get_categories(request: Request, tenant: TenantDep) -> CategoryStore:
    injected: CategoryStore | None = scoped(
        getattr(request.app.state, "habit_categories", None), tenant
    )
    return injected if injected is not None else AsyncpgCategoryStore(tenant_db(tenant))


def get_journal(request: Request, tenant: TenantDep) -> JournalReader:
    injected: JournalReader | None = scoped(getattr(request.app.state, "journal", None), tenant)
    return injected if injected is not None else AsyncpgJournalReader(tenant_db(tenant))


HabitsDep = Annotated[HabitStore, Depends(get_habits)]
CategoriesDep = Annotated[CategoryStore, Depends(get_categories)]
JournalDep = Annotated[JournalReader, Depends(get_journal)]
DayReaderDep = Annotated[TodayReader, Depends(get_goals_today_reader)]
RestDep = Annotated[list[RestChange], Depends(get_rest_changes)]


def check_calendar_range(first: date, last: date) -> int:
    """Validate `[first, last]` and return its number of days: both days within the accepted
    years, `to` not before `from`, and at most 62 days."""
    check_date_bound("from", first)
    check_date_bound("to", last)
    if last < first:
        raise RequestValidationError(
            [{"loc": ("query", "to"), "type": "invalid_range", "msg": _INVALID_RANGE}]
        )
    if (last - first).days > MAX_RANGE_DAYS:
        raise RequestValidationError(
            [{"loc": ("query", "to"), "type": "range_too_large", "msg": _RANGE_TOO_LARGE}]
        )
    return assemble.days_in(first, last)


def parse_kinds(text: str | None) -> tuple[ItemKind, ...]:
    """The kinds asked for, in the order of `KINDS`; no `kinds` means all of them. An unknown one
    is a 422 naming its place in the list (the value itself is never echoed back)."""
    if text is None:
        return KINDS
    asked = [part.strip() for part in text.split(",")]
    for index, kind in enumerate(asked):
        if kind not in KINDS:
            raise RequestValidationError(
                [{"loc": ("query", "kinds", index), "type": "unknown_kind", "msg": _UNKNOWN_KIND}]
            )
    return tuple(kind for kind in KINDS if kind in asked)


@router.get(
    "/calendar",
    summary="التقويم: عناصر مدى من الأيام في قائمة واحدة",
    description=(
        "عادات (عنصر لكل يوم مجدول بحالة سجل ذلك اليوم، و`none` بلا سجل)، ومهام في يوم "
        "استحقاقها (وفي ساعتها إن كان لها وقت)، ومواعيد في كل يوم تغطيه، ومحطات في موعدها، وجلسات التركيز والتنفّس والتأمل، وأيام كُتبت فيها يومية. "
        "`from` و`to` يومان شاملان والمدى 62 يوماً على الأكثر. `kinds` أنواع مفصولة بفواصل "
        "(الغياب: كلها)، و`category` يحصر العادات بفئة. الأيام والساعات بالمنطقة الزمنية "
        "للمستخدم. ترتيب العناصر: اليوم، ثم بلا وقت قبل الموقوت، ثم الوقت، ثم النوع، ثم المعرّف. "
        "الأيام الفارغة بلا عناصر و`days` يعدّها. `rest_days` أيام الراحة الأسبوعية السارية في المدى "
        "(كل تغيير من يومه، وبلا تغيير الجمعة)، و`rest` على عنصر العادة في يوم راحة يسري عليها."
    ),
    responses={**INVALID},
)
async def get_calendar_items(
    calendar: CalendarDep,
    habits: HabitsDep,
    categories: CategoriesDep,
    day_reader: DayReaderDep,
    tasks: TaskStoreDep,
    focus: FocusStoreDep,
    journal: JournalDep,
    appointments: AppointmentStoreDep,
    rest: RestDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى (شامل)")],
    kinds: Annotated[
        str | None,
        Query(description="أنواع مفصولة بفواصل من: " + ",".join(KINDS) + "؛ الغياب كلها"),
    ] = None,
    category: Annotated[UUID | None, Query(description="حصر العادات بفئة")] = None,
) -> CalendarOut:
    days = check_calendar_range(first, last)
    wanted = parse_kinds(kinds)
    resting = assemble.rest_days(rest, first, last)
    items: list[CalendarItem] = []
    if "habit" in wanted:
        names = {c.id: c.name_ar for c in await categories.list()}
        logs = await day_reader.habit_logs_range(first, last)
        items += assemble.habit_items(
            await habits.list_habits(), logs, names, first, last, category, frozenset(resting)
        )
    if "task" in wanted:
        items += assemble.task_items(
            await tasks.list_filtered(first=first, last=last, status="all")
        )
    if "milestone" in wanted:
        items += assemble.milestone_items(await day_reader.milestones(), first, last)
    if "journal" in wanted:
        items += assemble.journal_items(await journal.entries(first, last))
    if "focus" in wanted:
        items += assemble.focus_items(await focus.sessions(first, last), calendar)
    if "appointment" in wanted:
        lo, hi = range_bounds(first, last, calendar.tz)
        items += appointment_items(await appointments.overlapping(lo, hi), calendar, first, last)
    if "breath" in wanted or "meditation" in wanted:
        calm = await focus.breath_sessions(first, last, "all")
        items += [
            item
            for item in assemble.calm_items(calm, calendar)
            if item.kind in wanted  # one read, the two kinds told apart afterwards
        ]
    return CalendarOut(
        from_=first,
        to=last,
        tz=calendar.tz,
        week_start=calendar.week_start,
        days=days,
        rest_days=resting,
        items=assemble.ordered(items),
    )
