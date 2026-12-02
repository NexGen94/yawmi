"""`GET /v1/today` (the morning view) and `GET /v1/overview` (the full picture).

Both are read-only. The local day is the user's own (their time zone setting; Asia/Riyadh until they set one). The pieces are built by
`yawmi.today.assemble` from rows read through a `TodayReader`; this module only wires them. The
cycles, milestones, outcomes and cards come from the goals source of the request (the user's own
tables: `yawmi.goals.deps`).
`insight` is the stored morning insight of the day (with its cards and days), or `null`: this
route never calls a provider. Habit indicators (each due
habit's `period_progress`, each card's linked habits with their adherence) come from the pure
rules in `yawmi.domain.habits`, with the week starting on the user's `week_start` setting.
"""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Request

from yawmi.ai.cards import InsightOut
from yawmi.ai.store import AsyncpgInsightStore, InsightStore, insight_out
from yawmi.auth.deps import require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, UNAUTHORIZED
from yawmi.events import models as event_models
from yawmi.goals.deps import source_today_reader
from yawmi.prefs.deps import CalendarDep
from yawmi.today.assemble import (
    OverviewOut,
    TodayOut,
    build_cards,
    build_habits_due,
    build_health,
    build_outcomes,
    build_plan,
    logs_window,
    trend_window,
)
from yawmi.today.reader import TodayReader

READER_KINDS = ("iphone", "watch", "web")

router = APIRouter(
    prefix="/v1",
    tags=["today"],
    dependencies=[Depends(require_kind(*READER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


async def get_today_reader(request: Request, tenant: TenantDep) -> TodayReader:
    """The reader injected into the app (tests), else Postgres over the lifespan's pool, with
    the goal reads from the goals source of the request."""
    return await source_today_reader(request, tenant)


TodayReaderDep = Annotated[TodayReader, Depends(get_today_reader)]


MORNING_KIND = "morning"


def get_today_insights(request: Request, tenant: TenantDep) -> InsightStore | None:
    """The stored insights: the store injected into the app, else Postgres. A test that injects
    only a goals reader (no insight store) has no morning insight."""
    injected: InsightStore | None = scoped(
        getattr(request.app.state, "insights_store", None), tenant
    )
    if injected is not None:
        return injected
    if getattr(request.app.state, "today", None) is not None:
        return None
    return AsyncpgInsightStore(tenant_db(tenant))


TodayInsightsDep = Annotated[InsightStore | None, Depends(get_today_insights)]


async def morning_insight(store: InsightStore | None, day: date) -> InsightOut | None:
    row = None if store is None else await store.get_for_day(MORNING_KIND, day)
    return None if row is None else insight_out(row)


@router.get(
    "/today",
    summary="اليوم: العادات المستحقة والصحة والخطة",
    description=(
        "اليوم المحلي بالمنطقة الزمنية المضبوطة في الإعدادات (الرياض ما لم تُضبط). `habits_due` العادات المجدولة اليوم؛ و`health` درجات اليوم "
        "واتجاه سبعة أيام (يوم بلا ساعة «ناقص» لا صفر)؛ و`plan` الدورة الحالية."
    ),
)
async def get_today(
    reader: TodayReaderDep,
    insights: TodayInsightsDep,
    calendar: CalendarDep,
) -> TodayOut:
    day = calendar.day(event_models.server_now())
    milestones = await reader.milestones()
    first, last = trend_window(day)
    logs_first, logs_last = logs_window(day, calendar.week_start)
    return TodayOut(
        day=day,
        habits_due=build_habits_due(
            day,
            await reader.active_habits(day),
            await reader.habit_logs(logs_first, logs_last),
            calendar.week_start,
        ),
        insight=await morning_insight(insights, day),
        health=build_health(day, await reader.daily_metrics(first, last)),
        plan=build_plan(day, await reader.cycles(), milestones, goals=await reader.goals()),
    )


@router.get(
    "/overview",
    summary="الصورة الكاملة: المخرجات والبطاقات",
    description=(
        "المخرجات بنسبة إنجاز محطاتها (والعادات لا تغيّرها) وأقرب محطة مفتوحة، والبطاقات بمخرجاتها."
    ),
)
async def get_overview(reader: TodayReaderDep, calendar: CalendarDep) -> OverviewOut:
    day = calendar.day(event_models.server_now())
    milestones = await reader.milestones()
    cards = await reader.cards()
    linked = await reader.linked_habits()
    first = min((h.start_day for h in linked), default=day)
    logs = await reader.habit_logs_of([h.code for h in linked], first, day) if linked else []
    return OverviewOut(
        outcomes=build_outcomes(
            goals=await reader.goals(),
            milestones=milestones,
            today=day,
            habits=linked,
            logs=logs,
            week_start=calendar.week_start,
        ),
        cards=build_cards(cards, linked, logs, day, calendar.week_start, milestones),
    )
