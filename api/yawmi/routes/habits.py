"""`/v1/habits`: list, create, edit (archive included) and the progress indicators of a habit.

Every user device (`iphone`, `watch`, `web`) may read and write; a service token may not. A
habit is never deleted: `PATCH {"active": false}` archives it and the list keeps showing it. A
system habit (`system = true`, a row written before the app stopped seeding any) changes only its `anchor` and
`reminders`; any other field sent with a different value is a 409.

The day is the user's own (their time zone setting), and the week starts on their `week_start`.
"""

import secrets
from datetime import date, timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic_core import PydanticCustomError

from yawmi.auth.deps import require_kind
from yawmi.auth.tenant import Tenant, TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail, cap_response
from yawmi.events import models as event_models
from yawmi.events.project import EARLIEST
from yawmi.habits.achievements import habit_streak
from yawmi.habits.categories import (
    CATEGORY_INACTIVE,
    AsyncpgCategoryStore,
    CategoryStore,
    InMemoryCategoryStore,
)
from yawmi.habits.kept_store import get_rest_changes
from yawmi.habits.models import (
    HabitIn,
    HabitOut,
    HabitPatch,
    domain_logs,
    from_api,
    habit_errors,
    habit_out,
    locked_changes,
    normalize,
    to_api,
)
from yawmi.habits.progress import ProgressOut, progress
from yawmi.habits.store import AsyncpgHabitStore, HabitStore, StoredHabit
from yawmi.prefs.deps import CalendarDep
from yawmi.text import is_storable

USER_KINDS = ("iphone", "watch", "web")
CODE_ATTEMPTS = 5

NOT_FOUND_MESSAGE = "العادة غير موجودة"
SYSTEM_LOCKED_MESSAGE = "عادة نظامية: يُعدَّل المرسى والتذكيرات فقط"
POLARITY_LOCKED_MESSAGE = "لا يمكن تغيير نوع العادة بعد تسجيلها"
_DAY_AHEAD = "اليوم يلي اليوم الحالي بأكثر من يوم"
_DAY_TOO_OLD = "اليوم خارج النطاق المعقول"

NOT_FOUND: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": NOT_FOUND_MESSAGE},
}
CONFLICT: dict[int | str, dict[str, Any]] = {
    409: {"model": ErrorDetail, "description": SYSTEM_LOCKED_MESSAGE},
}

router = APIRouter(
    prefix="/v1/habits",
    tags=["habits"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def get_habit_store(request: Request, tenant: TenantDep) -> HabitStore:
    """The store injected into the app (tests), else Postgres over the lifespan's pool."""
    injected: HabitStore | None = scoped(getattr(request.app.state, "habits", None), tenant)
    return injected if injected is not None else AsyncpgHabitStore(tenant_db(tenant))


HabitStoreDep = Annotated[HabitStore, Depends(get_habit_store)]
Code = Annotated[str, Path(max_length=64, description="رمز العادة")]


async def _load(store: HabitStore, code: str) -> StoredHabit:
    habit = await store.get(code) if is_storable(code) else None
    if habit is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND_MESSAGE)
    return habit


def _refuse_if_invalid(values: dict[str, Any]) -> None:
    errors = habit_errors(values)
    if errors:
        raise RequestValidationError(errors)


def _category_store(request: Request, tenant: Tenant) -> CategoryStore:
    injected: CategoryStore | None = scoped(
        getattr(request.app.state, "habit_categories", None), tenant
    )
    if injected is not None:
        return injected
    if (
        getattr(request.app.state, "habits", None) is not None
        and getattr(request.app.state, "pool", None) is None
    ):
        return InMemoryCategoryStore()
    return AsyncpgCategoryStore(tenant_db(tenant))


def _category_inactive_response() -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "detail": CATEGORY_INACTIVE,
            "errors": [{"loc": ["body", "category_id"], "type": "invalid_category"}],
        },
    )


@router.get(
    "",
    summary="كل العادات، والمؤرشفة معها",
    description="مرتبة بالرمز، ومع كل عادة تذكيراتها النشطة. المؤرشفة `active = false`.",
)
async def list_habits(store: HabitStoreDep) -> list[HabitOut]:
    return [habit_out(h) for h in await store.list_habits()]


@router.post(
    "",
    status_code=201,
    response_model=HabitOut,
    summary="إنشاء عادة",
    description=(
        "يولّد الخادم الرمز `u_` ثم 12 محرفاً ستّعشرياً، و`created_by = user`. `start_day` "
        "الافتراضي اليوم بتوقيت المستخدم. القواعد بين الحقول في وصف `HabitIn`."
    ),
    responses={**cap_response("habit"), **INVALID},
)
async def create_habit(
    request: Request,
    tenant: TenantDep,
    body: HabitIn,
    store: HabitStoreDep,
    calendar: CalendarDep,
) -> HabitOut | JSONResponse:
    if body.category_id is not None and not await _category_store(request, tenant).is_active(
        body.category_id
    ):
        return _category_inactive_response()
    values = normalize(
        {
            **body.model_dump(),
            "start_day": body.start_day or calendar.day(event_models.server_now()),
            "system": False,
            "created_by": "user",
            "active": True,
        }
    )
    _refuse_if_invalid(values)
    for _ in range(CODE_ATTEMPTS):
        habit = from_api({**values, "code": "u_" + secrets.token_hex(6)})
        if await store.insert(habit):
            return habit_out(habit)
    raise RuntimeError("could not pick a free habit code")  # 48 random bits: not expected


class PolarityLocked(Exception):
    """A new `polarity` for a habit that already has a log of any status."""


class CategoryInactive(Exception):
    """A missing or archived `category_id` sent on a habit edit."""


@router.patch(
    "/{code}",
    response_model=HabitOut,
    summary="تعديل عادة أو أرشفتها",
    description=(
        "تعديل جزئي: تتغير الحقول المرسلة وحدها، و`null` يفرغ الحقل الذي يقبل الفراغ. "
        "`reminders` يستبدل التذكيرات كلها. الأرشفة `active = false`، ولا حذف. العادة النظامية "
        "يُعدَّل فيها `anchor` و`reminders` فقط (409 لغيرهما إن اختلفت قيمته). التذكير الباقي "
        "بوقته وقناعه يحتفظ بصفّه، والمحذوف يُعطَّل، والجديد يُضاف. و`polarity` لا يتغيّر بعد "
        "أول سجل للعادة، أياً كانت حالته: 422 بالرسالة «لا يمكن تغيير نوع العادة بعد تسجيلها»."
    ),
    responses={**NOT_FOUND, **CONFLICT, **INVALID},
)
async def patch_habit(
    request: Request, tenant: TenantDep, code: Code, body: HabitPatch, store: HabitStoreDep
) -> HabitOut | JSONResponse:
    sent = body.model_dump(include=body.model_fields_set)
    cat_id: UUID | None = sent.get("category_id")
    cat_active = (
        True if cat_id is None else await _category_store(request, tenant).is_active(cat_id)
    )

    def change(stored: StoredHabit) -> StoredHabit:
        """Merge the patch into the locked habit; a 409 or 422 here aborts with nothing written."""
        current = to_api(stored)
        merged = normalize({**current, **sent})
        if stored.system and locked_changes(current, merged):
            raise HTTPException(status_code=409, detail=SYSTEM_LOCKED_MESSAGE)
        if cat_id is not None and not cat_active:
            raise CategoryInactive
        _refuse_if_invalid(merged)
        return from_api(merged)

    def guard(stored: StoredHabit, has_logs: bool) -> None:
        """Runs after the habit row is locked: no log can be written between check and edit."""
        if "polarity" in sent and sent["polarity"] != stored.polarity and has_logs:
            raise PolarityLocked

    try:
        habit = await store.modify(code, change, guard) if is_storable(code) else None
    except PolarityLocked:
        return JSONResponse(
            status_code=422,
            content={
                "detail": POLARITY_LOCKED_MESSAGE,
                "errors": [{"loc": ["body", "polarity"], "type": "polarity_locked"}],
            },
        )
    except CategoryInactive:
        return _category_inactive_response()
    if habit is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND_MESSAGE)
    return habit_out(habit)


def _today_param(
    calendar: CalendarDep,
    today: Annotated[
        date | None,
        Query(description="اليوم المرجعي (الافتراضي اليوم بتوقيت المستخدم)، ولا يتجاوز الغد"),
    ] = None,
) -> date:
    current = calendar.day(event_models.server_now())
    if today is None:
        return current
    problem = None
    if today > current + timedelta(days=1):
        problem = PydanticCustomError("day_in_future", _DAY_AHEAD)
    elif today < EARLIEST.date():
        problem = PydanticCustomError("day_out_of_range", _DAY_TOO_OLD)
    if problem is not None:
        raise RequestValidationError(
            [{"loc": ("query", "today"), "type": problem.type, "msg": problem.message()}]
        )
    return today


@router.get(
    "/{code}/progress",
    summary="مؤشرات العادة",
    description=(
        "تقدّم الفترة الحالية، والقوة، والسلسلة، والتحدّي (لعادة لها نهاية)، والالتزام، ونسب آخر "
        "8 فترات. القواعد في `yawmi.domain.habits`، والهدف المتناسب للفترة المقصوصة منها. والسلسلة "
        "هي سلسلة «إنجازاتي» نفسها: المحفوظة لعادة يومية (يوم الراحة الساري ويوما السماح)، وسلسلة "
        "الفترات لعادة أسبوعية أو شهرية."
    ),
    responses={**NOT_FOUND, **INVALID},
)
async def habit_progress(
    code: Code,
    store: HabitStoreDep,
    calendar: CalendarDep,
    request: Request,
    tenant: TenantDep,
    today: Annotated[date, Depends(_today_param)],
) -> ProgressOut:
    habit = await _load(store, code)
    logs = domain_logs(await store.logs(code, habit.start_day, today))
    out = progress(habit, logs, today, calendar.week_start)
    # D-163: the kept streak is the habit's one streak, the number «إنجازاتي» answers; only a
    # daily habit's streak reads the rest days, so they are read for it alone
    rest = await get_rest_changes(request, tenant) if habit.period == "day" else []
    return out.model_copy(
        update={"streak": habit_streak(habit, logs, rest, today, calendar.week_start)}
    )
