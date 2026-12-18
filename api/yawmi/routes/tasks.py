"""Standalone and goal-linked tasks: `GET`/`POST /v1/tasks` and `PATCH /v1/tasks/{task_id}`."""

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError

from yawmi import limits
from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, cap_response
from yawmi.events import models as event_models
from yawmi.goals.deps import (
    EMPTY_PATCH,
    NOT_FOUND_REF,
    NOT_FOUND_TASK,
    TASK_NOT_FOUND,
    TaskStoreDep,
    get_goals_reader,
    require_goal_ref,
)
from yawmi.goals.models import GoalTaskList, GoalTaskOut, TaskIn, TaskPatch
from yawmi.goals.tasks_store import TaskStatusFilter, TimeWithoutDay
from yawmi.journal import check_optional_date_range
from yawmi.paging import encode_cursor
from yawmi.text import is_storable

_INVALID_REF = "مرجع الهدف غير صالح"
TIME_WITHOUT_DAY = "الوقت والتنبيه يحتاجان يوم الاستحقاق"

router = APIRouter(
    prefix="/v1",
    tags=["tasks"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


@router.get(
    "/tasks",
    summary="المهام (المستقلة والمرتبطة)",
    description=(
        "تصفية حسب مدى الاستحقاق (`from`..`to`) و`goal_ref` (`none` للمستقلة) والحالة والأرشفة،"
        " مرتبة بتاريخ الاستحقاق (بلا موعد أخيراً) ثم الموضع ثم الإنشاء. تُقرأ بصفحات حتى 2000 "
        "مهمة (`limit`، والافتراضي 2000)؛ إن وُجدت صفحة تالية فـ`next_cursor` يُمرَّر في الطلب "
        "التالي باسم `cursor` مع المرشِّحات نفسها."
    ),
    responses={**INVALID},
)
async def list_all_tasks(
    tasks: TaskStoreDep,
    first: Annotated[date | None, Query(alias="from", description="أول يوم استحقاق")] = None,
    last: Annotated[date | None, Query(alias="to", description="آخر يوم استحقاق")] = None,
    goal_ref: Annotated[
        str | None, Query(min_length=1, max_length=128, description="مرجع الهدف أو none")
    ] = None,
    status: TaskStatusFilter = "open",
    include_archived: bool = False,
    limit: Annotated[
        int, Query(ge=1, le=limits.LIST_PAGE_MAX, description="أكبر عدد في الصفحة")
    ] = limits.LIST_PAGE_DEFAULT,
    cursor: Annotated[
        str | None, Query(max_length=512, description="`next_cursor` من الصفحة السابقة")
    ] = None,
) -> GoalTaskList:
    check_optional_date_range(first, last)
    if goal_ref is not None and goal_ref != "none" and not is_storable(goal_ref):
        raise RequestValidationError(
            [{"loc": ("query", "goal_ref"), "type": "invalid_ref", "msg": _INVALID_REF}]
        )
    page = await tasks.list_filtered_page(
        first=first,
        last=last,
        goal_ref=goal_ref,
        status=status,
        include_archived=include_archived,
        limit=limit,
        after=cursor,
    )
    return GoalTaskList(
        items=page.items,
        next_cursor=None if page.next_key is None else encode_cursor(page.next_key),
    )


@router.post(
    "/tasks",
    status_code=201,
    summary="إضافة مهمة",
    description=(
        "مهمة مستقلة أو مرتبطة بهدف (`goal_ref` اختياري) مع موعد وملاحظة اختياريين، ووقت"
        " (`due_time` HH:mm) وتنبيهين (`alert_minutes`) لا يكونان إلا مع `due_day`."
    ),
    responses={**NOT_FOUND_REF, **cap_response("task"), **INVALID},
)
async def create_standalone_or_goal_task(
    request: Request, tenant: TenantDep, body: TaskIn, tasks: TaskStoreDep
) -> GoalTaskOut:
    if body.goal_ref is not None:
        await require_goal_ref(await get_goals_reader(request, tenant), body.goal_ref)
    return await tasks.create(
        body.goal_ref,
        body.title,
        body.due_day,
        event_models.server_now(),
        note=body.note,
        due_time=body.due_time,
        alert_minutes=body.alert_minutes,
    )


@router.patch(
    "/tasks/{task_id}",
    summary="تعديل مهمة أو إنجازها أو أرشفتها",
    description=(
        "حقل واحد على الأقل. يقبل `note` و`goal_ref` و`due_time`، والقيمة `null` تمسح الاختياري"
        " منها، و`alert_minutes: []` تمسح التنبيهين. مسح `due_day` يمسح الوقت والتنبيهين."
        " لا حذف: الإغلاق بـ`archived`."
    ),
    responses={**NOT_FOUND_TASK, **cap_response("task"), **INVALID},
)
async def patch_any_task(
    request: Request,
    tenant: TenantDep,
    task_id: UUID,
    body: TaskPatch,
    tasks: TaskStoreDep,
) -> GoalTaskOut:
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    if changes.get("goal_ref") is not None:
        if not await tasks.exists(task_id):
            raise HTTPException(status_code=404, detail=TASK_NOT_FOUND)
        await require_goal_ref(await get_goals_reader(request, tenant), changes["goal_ref"])
    try:
        task = await tasks.patch(task_id, changes, event_models.server_now())
    except TimeWithoutDay:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "time_without_day", "msg": TIME_WITHOUT_DAY}]
        ) from None
    if task is None:
        raise HTTPException(status_code=404, detail=TASK_NOT_FOUND)
    return task
