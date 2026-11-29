"""`GET /v1/today` (the morning view) and `GET /v1/overview` (the full picture).

Both are read-only. The local day is the server's day in Asia/Riyadh. The pieces are built by
`yawmi.today.assemble` from rows read through a `TodayReader`; this module only wires them. The
cycles, milestones, outcomes and cards come from the goals source of the request (the mirror or
the local tables, by the `goals_source` switch: `yawmi.goals.deps`). The milestones and cards are
the shown ones: over the mirror, the goal edits laid over it, as in `GET /v1/goals`; over the
local tables, as they are.
`insight` is the stored morning insight of the day (with its cards and days), or `null`: this
route never calls a provider. Habit indicators (each due
habit's `period_progress`, each card's linked habits with their adherence) come from the pure
rules in `yawmi.domain.habits`, with the week starting on the `week_start` setting.
"""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Request

from yawmi.ai.cards import InsightOut
from yawmi.ai.store import AsyncpgInsightStore, InsightStore, insight_out
from yawmi.auth.deps import SettingsDep, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.domain.days import DEFAULT_TZ, day_key
from yawmi.errors import FORBIDDEN, UNAUTHORIZED
from yawmi.events import models as event_models
from yawmi.goals.assemble import overlay
from yawmi.goals.deps import active_source, legacy, source_today_reader
from yawmi.goals.edits_store import AsyncpgEditStore, EditStore
from yawmi.goals.service import current_edits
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


async def get_today_edits(request: Request, tenant: TenantDep) -> EditStore | None:
    """The goal edits laid over the mirror: the store injected into the app, else Postgres. A
    test that injects only a mirror reader (no edit store) reads the mirror as it is. Over the
    local goals source nothing is laid."""
    injected: EditStore | None = scoped(getattr(request.app.state, "goal_edits", None), tenant)
    if legacy(request, "today", tenant) is not None:
        return injected
    if (await active_source(request, tenant)).source_name == "local":
        return None
    return injected if injected is not None else AsyncpgEditStore(tenant_db(tenant))


TodayEditsDep = Annotated[EditStore | None, Depends(get_today_edits)]

MORNING_KIND = "morning"


def get_today_insights(request: Request, tenant: TenantDep) -> InsightStore | None:
    """The stored insights: the store injected into the app, else Postgres. A test that injects
    only a mirror reader (no insight store) has no morning insight."""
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
        "اليوم المحلي بتوقيت الرياض. `habits_due` العادات المجدولة اليوم؛ و`health` درجات اليوم "
        "واتجاه سبعة أيام (يوم بلا ساعة «ناقص» لا صفر)؛ و`plan` الدورة الحالية من مرآة Notion."
    ),
)
async def get_today(
    reader: TodayReaderDep,
    edits: TodayEditsDep,
    insights: TodayInsightsDep,
    settings: SettingsDep,
) -> TodayOut:
    day = day_key(event_models.server_now(), DEFAULT_TZ)
    milestones, _ = overlay(await reader.milestones(), await current_edits(edits))
    first, last = trend_window(day)
    logs_first, logs_last = logs_window(day, settings.week_start)
    return TodayOut(
        day=day,
        habits_due=build_habits_due(
            day,
            await reader.active_habits(day),
            await reader.habit_logs(logs_first, logs_last),
            settings.week_start,
        ),
        insight=await morning_insight(insights, day),
        health=build_health(day, await reader.daily_metrics(first, last)),
        plan=build_plan(day, await reader.cycles(), milestones, goals=await reader.goals()),
    )


@router.get(
    "/overview",
    summary="الصورة الكاملة: المخرجات والبطاقات",
    description=(
        "المخرجات O1–O12 بنسبة إنجاز محطاتها (كما في Notion، والعادات لا تغيّرها) وأقرب محطة "
        "مفتوحة، والبطاقات بمخرجاتها."
    ),
)
async def get_overview(
    reader: TodayReaderDep, edits: TodayEditsDep, settings: SettingsDep
) -> OverviewOut:
    day = day_key(event_models.server_now(), DEFAULT_TZ)
    shown = await current_edits(edits)
    milestones, _ = overlay(await reader.milestones(), shown)
    cards, _ = overlay(await reader.cards(), shown)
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
            week_start=settings.week_start,
        ),
        cards=build_cards(cards, linked, logs, day, settings.week_start, milestones),
    )
