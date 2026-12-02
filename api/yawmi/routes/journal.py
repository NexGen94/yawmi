"""`GET /v1/journal`, `GET /v1/mood` and `GET /v1/journal/stats`: journal entries and mood logs in
a bounded range, and the writing days of a month with the streak."""

import re
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel

from yawmi.auth.deps import require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED
from yawmi.events import models as event_models
from yawmi.events.project import EARLIEST, LATEST
from yawmi.journal import check_date_range
from yawmi.journal.stats import STREAK_WINDOW_DAYS, month_bounds, writing_stats
from yawmi.journal.store import AsyncpgJournalReader, JournalReader
from yawmi.prefs.deps import CalendarDep

READER_KINDS = ("iphone", "watch", "web")

router = APIRouter(
    prefix="/v1",
    tags=["journal"],
    dependencies=[Depends(require_kind(*READER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def get_journal_reader(request: Request, tenant: TenantDep) -> JournalReader:
    """The reader injected into the app (tests), else Postgres over the lifespan's pool."""
    injected: JournalReader | None = scoped(getattr(request.app.state, "journal", None), tenant)
    return injected if injected is not None else AsyncpgJournalReader(tenant_db(tenant))


JournalReaderDep = Annotated[JournalReader, Depends(get_journal_reader)]


class JournalEntryOut(BaseModel):
    day: date
    part: Literal["morning", "evening"]
    answers: dict[str, Any]
    logged_at: datetime


class JournalList(BaseModel):
    entries: list[JournalEntryOut]


class MoodLogOut(BaseModel):
    day: date
    score: int
    feelings: list[str]
    activities: list[str]


class MoodList(BaseModel):
    logs: list[MoodLogOut]


@router.get(
    "/journal",
    summary="يوميات الصباح والمساء في مدى زمني",
    description="الصفوف المسقطة من أحداث `journal_saved` بين `from` و`to` (400 يوم على الأكثر).",
    responses={**INVALID},
)
async def list_journal(
    reader: JournalReaderDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى")],
) -> JournalList:
    check_date_range(first, last)
    rows = await reader.entries(first, last)
    return JournalList(
        entries=[
            JournalEntryOut(
                day=r.day,
                part=r.part,
                answers=r.answers,
                logged_at=r.logged_at,
            )
            for r in rows
        ]
    )


@router.get(
    "/mood",
    summary="سجلات المزاج في مدى زمني",
    description="الصفوف المسقطة من أحداث `mood_logged` بين `from` و`to` (400 يوم على الأكثر).",
    responses={**INVALID},
)
async def list_mood(
    reader: JournalReaderDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى")],
) -> MoodList:
    check_date_range(first, last)
    rows = await reader.moods(first, last)
    return MoodList(
        logs=[
            MoodLogOut(
                day=r.day,
                score=r.score,
                feelings=r.feelings,
                activities=r.activities,
            )
            for r in rows
        ]
    )


class WritingStatsOut(BaseModel):
    month: str
    month_days: int
    days_elapsed: int
    days_written: int
    streak_current: int
    written_days: list[date]


_MONTH = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
_BAD_MONTH = "الشهر بصيغة YYYY-MM ضمن النطاق المعقول"


def parse_month(text: str) -> date:
    """The first day of `YYYY-MM`, within the years the server accepts (2000 to 2099)."""
    found = _MONTH.fullmatch(text)
    first = date(int(found[1]), int(found[2]), 1) if found else None
    if first is None or not EARLIEST.date() <= first < LATEST.date():
        raise RequestValidationError(
            [{"loc": ("query", "month"), "type": "invalid_month", "msg": _BAD_MONTH}]
        )
    return first


@router.get(
    "/journal/stats",
    summary="أيام الكتابة في شهر وسلسلتها",
    description=(
        "يوم الكتابة يوم فيه قيد يومية واحد على الأقل، صباحاً أو مساءً؛ والمزاج وحده لا يُعدّ كتابة. "
        "`month` بصيغة `YYYY-MM` (الافتراضي الشهر الجاري بمنطقة المستخدم الزمنية). "
        "السلسلة تُقاس من اليوم: يوم واحد غير مكتوب بين يومين لا يقطعها، ويومان متتاليان يقطعانها، "
        "واليوم الجاري المفتوح لا يُحسب فجوة. تُحسب على آخر 400 يوم على الأكثر، وتعبر حدود الشهر."
    ),
    responses={**INVALID},
)
async def journal_stats(
    reader: JournalReaderDep,
    calendar: CalendarDep,
    month: Annotated[
        str | None, Query(description="الشهر بصيغة YYYY-MM؛ الافتراضي الشهر الجاري")
    ] = None,
) -> WritingStatsOut:
    today = calendar.day(event_models.server_now())
    first = parse_month(month) if month is not None else today.replace(day=1)
    first, last = month_bounds(first)
    in_month = await reader.written_days(first, last)
    window_first = today - timedelta(days=STREAK_WINDOW_DAYS - 1)
    recent = await reader.written_days(window_first, today)
    stats = writing_stats([*in_month, *recent], today, first)
    return WritingStatsOut(
        month=f"{first.year:04d}-{first.month:02d}",
        month_days=stats.month_days,
        days_elapsed=stats.days_elapsed,
        days_written=stats.days_written,
        streak_current=stats.streak_current,
        written_days=stats.written_days,
    )
