"""Goal tasks: `GET`/`POST /v1/goals/{ref}/tasks` and `PATCH /v1/goal-tasks/{task_id}` (design §7.1).

A task is a line the user writes under a goal (design §13.1, ruling 2). `ref` is an outcome
code (`G-` and eight hex digits) or the id of a card or milestone of the user's own; anything else
is a 404.
There is no deletion: `archived` closes a task. A direct `done` edit writes `done_at` and the
instant that decides against queued `goal_task_set` events (see `yawmi.goals.tasks_store`).
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from fastapi.exceptions import RequestValidationError

from yawmi import limits
from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, cap_response
from yawmi.events import models as event_models
from yawmi.goals.deps import (
    EMPTY_PATCH,
    NOT_FOUND_REF,
    NOT_FOUND_TASK,
    TASK_NOT_FOUND,
    GoalsReaderDep,
    TaskStoreDep,
    require_goal_ref,
)
from yawmi.goals.models import GoalTaskIn, GoalTaskList, GoalTaskOut, GoalTaskPatch
from yawmi.paging import encode_cursor

router = APIRouter(
    prefix="/v1",
    tags=["goals"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)

Ref = Annotated[str, Path(max_length=128, description="رمز مخرج أو معرّف بطاقة أو محطة")]
_require_ref = require_goal_ref


@router.get(
    "/goals/{ref}/tasks",
    summary="مهام هدف",
    description=(
        "غير المؤرشفة بترتيب الموضع. `ref` رمز مخرج أو معرّف بطاقة أو محطة، وإلا 404. تُقرأ "
        "بصفحات حتى 2000 مهمة (`limit`، والافتراضي 2000)؛ إن وُجدت صفحة تالية فـ`next_cursor` "
        "يُمرَّر في الطلب التالي باسم `cursor`."
    ),
    responses={**NOT_FOUND_REF, **INVALID},
)
async def list_tasks(
    ref: Ref,
    goals: GoalsReaderDep,
    tasks: TaskStoreDep,
    limit: Annotated[
        int, Query(ge=1, le=limits.LIST_PAGE_MAX, description="أكبر عدد في الصفحة")
    ] = limits.LIST_PAGE_DEFAULT,
    cursor: Annotated[
        str | None, Query(max_length=512, description="`next_cursor` من الصفحة السابقة")
    ] = None,
) -> GoalTaskList:
    await require_goal_ref(goals, ref)
    page = await tasks.list_page(ref, limit, cursor)
    return GoalTaskList(
        items=page.items,
        next_cursor=None if page.next_key is None else encode_cursor(page.next_key),
    )


@router.post(
    "/goals/{ref}/tasks",
    status_code=201,
    summary="إضافة مهمة إلى هدف",
    description="مهمة مفتوحة بعد آخر مهام الهدف.",
    responses={**NOT_FOUND_REF, **cap_response("task"), **INVALID},
)
async def create_task(
    ref: Ref, body: GoalTaskIn, goals: GoalsReaderDep, tasks: TaskStoreDep
) -> GoalTaskOut:
    await require_goal_ref(goals, ref)
    return await tasks.create(ref, body.title, body.due_day, event_models.server_now())


@router.patch(
    "/goal-tasks/{task_id}",
    summary="تعديل مهمة أو إنجازها أو أرشفتها",
    description=(
        "حقل واحد على الأقل. `done` يكتب `done_at` ويحسم أمام أحداث `goal_task_set` الأقدم منه. "
        "`due_day: null` يمسح الموعد. لا حذف: الإغلاق بـ`archived`، ويخرج بها من المجاميع."
    ),
    responses={**NOT_FOUND_TASK, **cap_response("task"), **INVALID},
)
async def patch_task(task_id: UUID, body: GoalTaskPatch, tasks: TaskStoreDep) -> GoalTaskOut:
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    task = await tasks.patch(task_id, changes, event_models.server_now())
    if task is None:
        raise HTTPException(status_code=404, detail=TASK_NOT_FOUND)
    return task
