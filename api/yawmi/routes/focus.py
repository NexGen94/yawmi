"""`/v1/focus/plans` and `GET /v1/focus/sessions`: focus blocks the user plans, and the sessions
the `focus_ended` events became (design §7.1, §7.5).

A plan is never deleted: `PATCH active = false` hides it from the default list, and `?all=true`
shows it again. The schedule (a weekday mask and a start time) is both or neither, after a patch
as well as on creation. The sessions are read-only, in a range of 400 days at most.
"""

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.exceptions import RequestValidationError

from yawmi import limits
from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail, cap_response
from yawmi.focus.deps import FocusStoreDep
from yawmi.focus.models import (
    FocusPlanIO,
    FocusPlanList,
    FocusPlanOut,
    FocusPlanPatch,
    FocusSessionList,
)
from yawmi.focus.store import ScheduleIncomplete, UnknownHabit
from yawmi.journal import check_date_range
from yawmi.paging import encode_cursor

PLAN_NOT_FOUND = "الخطة غير موجودة"
EMPTY_PATCH = "لا حقل للتعديل"
HABIT_UNKNOWN = "العادة غير موجودة"
SCHEDULE_INCOMPLETE = "القناع والوقت معاً أو لا شيء"

router = APIRouter(
    prefix="/v1/focus",
    tags=["focus"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def _unknown_habit() -> RequestValidationError:
    return RequestValidationError(
        [{"loc": ("body", "habit_code"), "type": "unknown_habit", "msg": HABIT_UNKNOWN}]
    )


@router.get(
    "/plans",
    summary="خطط التركيز، المفضلة أولاً",
    description="الفعّالة وحدها افتراضياً، و`all=true` تضيف المعطّلة.",
    response_model=FocusPlanList,
    responses={**INVALID},
)
async def list_plans(
    store: FocusStoreDep,
    all_: Annotated[bool, Query(alias="all", description="تشمل الخطط المعطّلة")] = False,
) -> FocusPlanList:
    return FocusPlanList(items=await store.plans(all_))


@router.post(
    "/plans",
    summary="إنشاء خطة تركيز",
    description=(
        "`minutes` من 5 إلى 240. `weekday_mask` و`start_time` معاً أو لا شيء. `habit_code` "
        "عادة قائمة، وإلا 422 `unknown_habit`."
    ),
    response_model=FocusPlanOut,
    status_code=status.HTTP_201_CREATED,
    responses={**cap_response("focus_plan"), **INVALID},
)
async def create_plan(body: FocusPlanIO, store: FocusStoreDep) -> FocusPlanOut:
    try:
        return await store.add_plan(body)
    except UnknownHabit:
        raise _unknown_habit() from None


@router.patch(
    "/plans/{plan_id}",
    summary="تعديل خطة تركيز أو تعطيلها",
    description="تتغيّر الحقول المرسَلة وحدها. لا حذف: `active = false` يخفيها.",
    response_model=FocusPlanOut,
    responses={404: {"model": ErrorDetail, "description": PLAN_NOT_FOUND}, **INVALID},
)
async def patch_plan(plan_id: UUID, body: FocusPlanPatch, store: FocusStoreDep) -> FocusPlanOut:
    changes = body.changes()
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    try:
        # the store merges and checks the schedule under the row lock (R-handover M-12)
        saved = await store.patch_plan(plan_id, changes)
    except UnknownHabit:
        raise _unknown_habit() from None
    except ScheduleIncomplete:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "schedule_incomplete", "msg": SCHEDULE_INCOMPLETE}]
        ) from None
    if saved is None:
        raise HTTPException(status_code=404, detail=PLAN_NOT_FOUND)
    return saved


@router.get(
    "/sessions",
    summary="جلسات التركيز في مدى زمني",
    description=(
        "الصفوف المسقطة من أحداث `focus_ended` بين `from` و`to` (400 يوم على الأكثر)، مرتبة بوقت "
        "البدء، بصفحات حتى 2000 (`limit`، والافتراضي 2000)؛ إن وُجدت صفحة تالية فـ`next_cursor` "
        "يُمرَّر في الطلب التالي باسم `cursor`."
    ),
    response_model=FocusSessionList,
    responses={**INVALID},
)
async def list_sessions(
    store: FocusStoreDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى")],
    limit: Annotated[
        int, Query(ge=1, le=limits.LIST_PAGE_MAX, description="أكبر عدد في الصفحة")
    ] = limits.LIST_PAGE_DEFAULT,
    cursor: Annotated[
        str | None, Query(max_length=512, description="`next_cursor` من الصفحة السابقة")
    ] = None,
) -> FocusSessionList:
    check_date_range(first, last)
    page = await store.sessions_page(first, last, limit, cursor)
    return FocusSessionList(
        items=page.items,
        next_cursor=None if page.next_key is None else encode_cursor(page.next_key),
    )
