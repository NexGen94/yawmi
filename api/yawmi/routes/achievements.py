"""`/v1/achievements` and `/v1/rest-days` (V2-P9): «إنجازاتي» and the weekly rest day.

`GET /v1/achievements` reads every habit with its logs, the rest-day changes and the milestones
kept, and answers the figures of `yawmi.habits.achievements`; it writes nothing (a read is safe:
the isolation walk proves a user's reads are the same before and after another user's writes).
`POST /v1/achievements/keep` answers the same after keeping the milestones the walk found before
today (insert-only, idempotent: a second call keeps nothing twice and changes no date). The
«إنجازاتي» page calls it when it opens.

`PUT /v1/rest-days` records a rest-day change in force from the caller's own today, or from the
latest change when that is later (a time zone moved west); the day is never taken from the client,
so no request can rewrite a past day. A second change on the same day replaces that day's weekday,
and a replayed id changes nothing.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field

from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED
from yawmi.events import models as event_models
from yawmi.habits.achievements import AchievementsOut, RestOut, assemble, rest_out
from yawmi.habits.kept_store import Earned, KeptStoreDep
from yawmi.habits.models import domain_logs
from yawmi.habits.store import AsyncpgHabitStore, HabitStore
from yawmi.prefs.deps import CalendarDep

router = APIRouter(
    prefix="/v1",
    tags=["habits"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def get_habits(request: Request, tenant: TenantDep) -> HabitStore:
    """The habits as `/v1/habits` reads them (a route module never imports another)."""
    injected: HabitStore | None = scoped(getattr(request.app.state, "habits", None), tenant)
    return injected if injected is not None else AsyncpgHabitStore(tenant_db(tenant))


HabitStoreDep = Annotated[HabitStore, Depends(get_habits)]


class RestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID = Field(description="معرّف UUIDv7 من العميل")
    weekday: Annotated[int, Field(ge=0, le=6)] | None = Field(
        description="يوم الراحة من اليوم فصاعداً: 0 = الأحد ... 6 = السبت، وnull بلا راحة"
    )


@router.get(
    "/rest-days",
    summary="يوم الراحة الأسبوعي",
    description="الساري اليوم، وسجل التغييرات بتواريخ سريانها. بلا تغيير: الجمعة منذ البداية.",
)
async def get_rest_days(store: KeptStoreDep, calendar: CalendarDep) -> RestOut:
    today = calendar.day(event_models.server_now())
    return rest_out(await store.rest_changes(), today)


@router.put(
    "/rest-days",
    summary="تغيير يوم الراحة الأسبوعي",
    description=(
        "يسري التغيير من اليوم بتوقيت المستخدم (أو من تاريخ آخر تغيير إن كان بعده)، فلا يتبدّل حكم "
        "يوم مضى. وتغيير ثانٍ في اليوم نفسه يحل محل الأول، وتكرار المعرّف نفسه لا يغيّر شيئاً."
    ),
    responses={**INVALID},
)
async def put_rest_days(body: RestIn, store: KeptStoreDep, calendar: CalendarDep) -> RestOut:
    today = calendar.day(event_models.server_now())
    # never before the latest change: a zone moved west must not re-judge a day already passed
    day = max([today, *(c.effective_from for c in await store.rest_changes())])
    await store.set_rest(body.id, body.weekday, day)
    return rest_out(await store.rest_changes(), today)


async def _read(
    habits: HabitStoreDep, store: KeptStoreDep, calendar: CalendarDep
) -> tuple[AchievementsOut, list[Earned]]:
    today = calendar.day(event_models.server_now())
    rows = await habits.list_habits()
    logs = {h.code: domain_logs(await habits.logs(h.code, h.start_day, today)) for h in rows}
    return assemble(
        rows, logs, await store.earned(), await store.rest_changes(), today, calendar.week_start
    )


_ACHIEVEMENTS = (
    "لكل عادة: السلسلة المحفوظة، وأيام السماح هذا الشهر، والمعالم المكتسبة والقادم. و`celebrate` "
    "معلم واحد على الأكثر بلغته عادة أمس. والمعلم لا يظهر قبل أن يمضي يومه، فلا يظهر ما قد يُسحب."
)


@router.get(
    "/achievements",
    summary="إنجازاتي",
    description=f"{_ACHIEVEMENTS} قراءة فقط: لا تحفظ شيئاً.",
)
async def get_achievements(
    habits: HabitStoreDep, store: KeptStoreDep, calendar: CalendarDep
) -> AchievementsOut:
    out, _ = await _read(habits, store, calendar)
    return out


@router.post(
    "/achievements/keep",
    summary="حفظ المعالم المستحقة ثم قراءة «إنجازاتي»",
    description=(
        f"{_ACHIEVEMENTS} ويُحفظ قبل الجواب كل معلم بلغه المشي قبل اليوم، فلا يُسحب بعدها أبداً. "
        "تكرار الطلب لا يحفظ شيئاً مرتين ولا يغيّر تاريخاً."
    ),
)
async def keep_achievements(
    habits: HabitStoreDep, store: KeptStoreDep, calendar: CalendarDep
) -> AchievementsOut:
    out, to_keep = await _read(habits, store, calendar)
    await store.keep(to_keep)
    return out
