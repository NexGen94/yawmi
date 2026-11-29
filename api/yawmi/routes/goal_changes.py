"""Direct local goal writes and their log (Task 3): `PATCH /v1/outcomes/{code}`,
`POST /v1/cards`, `POST /v1/milestones`, `GET /v1/goal-changes` and
`POST /v1/goal-changes/{change_id}/undo`.

They exist for `goals_source = local`: the goals are the local tables of migration 0004, written
in place. Each changed field is one row of `yawmi.goal_changes` with the old and the new value, a
dated Arabic note and the device, in the same transaction as the write. Nothing is deleted: a
card closes by its status, a milestone with `done`, an outcome by its status, and undoing a
change marks it undone. While the goals come from the mirror the write routes are a 409 (the
mirror is written only through the goal edits); the log stays readable.

The edits of an existing card or milestone stay on `PATCH /v1/cards/{page_id}` and
`PATCH /v1/milestones/{page_id}` (`routes/goal_edits.py`), which write here too on the local
source.
"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from fastapi.exceptions import RequestValidationError

from yawmi.auth.deps import USER_KINDS, CurrentDevice, SettingsDep, require_kind
from yawmi.domain.days import DEFAULT_TZ, day_key
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.events import models as event_models
from yawmi.goals.changes_store import (
    GoalChangeConflictError,
    GoalChangeList,
    GoalChangeOut,
    TargetKind,
)
from yawmi.goals.deps import (
    LOCAL_ONLY,
    ChangeStoreDep,
    LocalWriterDep,
    SourcesDep,
    require_local,
)
from yawmi.goals.local_store import CustomOutcomeLimitExceeded, LocalWriteInvalid
from yawmi.goals.models import (
    CardFull,
    CardIn,
    LocalOutcomeOut,
    MilestoneFull,
    MilestoneIn,
    OutcomeIn,
    OutcomePatch,
)
from yawmi.goals.service import load_goals
from yawmi.paging import DEFAULT_PAGE, MAX_PAGE, split_page
from yawmi.text import StorableText, is_storable

OUTCOME_NOT_FOUND = "لا مخرج بهذا الرمز في الأهداف المحلية"
CHANGE_NOT_FOUND = "التغيير غير موجود"
NOT_UNDOABLE = "لا يُتراجع إلا عن آخر تغيير قائم في الحقل نفسه، ولا عن تغيير تُرُوجع عنه، ولا عن إنشاء"
EMPTY_PATCH = "لا حقل للتعديل"

LOCAL_ONLY_RESPONSE: dict[int | str, dict[str, Any]] = {
    409: {"model": ErrorDetail, "description": LOCAL_ONLY},
}
UNDO_RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": CHANGE_NOT_FOUND},
    409: {"model": ErrorDetail, "description": f"{LOCAL_ONLY}، أو {NOT_UNDOABLE}"},
}

router = APIRouter(
    prefix="/v1",
    tags=["goals"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def _invalid(exc: LocalWriteInvalid) -> RequestValidationError:
    return RequestValidationError(exc.errors)


@router.post(
    "/outcomes",
    status_code=201,
    summary="إنشاء هدف كبير مخصص",
    description=(
        "ينشئ هدفاً جديداً للمستخدم برمز `G-` وثمانية أحرف ست عشرية عشوائية، والمسار `مخصص`، "
        "والحالة `active`. الحد الأقصى 50 هدفاً مخصصاً للمستخدم (422 عند التجاوز). على المرآة 409."
    ),
    dependencies=[Depends(require_local)],
    responses={**LOCAL_ONLY_RESPONSE, **INVALID},
)
async def create_outcome(
    body: OutcomeIn,
    claims: CurrentDevice,
    writer: LocalWriterDep,
) -> LocalOutcomeOut:
    now = event_models.server_now()
    try:
        code = await writer.create_outcome(body.model_dump(), claims.sub, now)
    except CustomOutcomeLimitExceeded as exc:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "custom_outcome_limit", "msg": str(exc)}]
        ) from None
    row = await writer.outcome(code)
    assert row is not None
    return LocalOutcomeOut(**row)


@router.patch(
    "/outcomes/{code}",
    summary="تعديل مخرج محلي",
    description=(
        "حقل واحد على الأقل: `title` و`track` و`target_date` (من 2026-10-31 إلى 2031-12-31) "
        "و`acceptance` و`description` (بحد أقصى 2000 حرف، و`null` يمحوه) و`status` و`domain` "
        "(`career` أو `health` أو `mind` أو `science`، و`null` يمحوه) و`position`. يُكتب مباشرةً "
        "ويُسجَّل كل حقل تغيّر في سجل التغييرات بملاحظة مؤرخة بالقيمة السابقة. لا حذف ولا تغيير "
        "للرمز. على المرآة 409."
    ),
    dependencies=[Depends(require_local)],
    responses={
        404: {"model": ErrorDetail, "description": OUTCOME_NOT_FOUND},
        **LOCAL_ONLY_RESPONSE,
        **INVALID,
    },
)
async def patch_outcome(
    code: Annotated[str, Path(min_length=1, max_length=64, description="رمز المخرج")],
    body: OutcomePatch,
    claims: CurrentDevice,
    writer: LocalWriterDep,
) -> LocalOutcomeOut:
    if not is_storable(code):
        raise HTTPException(status_code=404, detail=OUTCOME_NOT_FOUND)
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    try:
        await writer.patch_outcome(code, changes, claims.sub, event_models.server_now())
    except LookupError:
        raise HTTPException(status_code=404, detail=OUTCOME_NOT_FOUND) from None
    except LocalWriteInvalid as exc:
        raise _invalid(exc) from None
    row = await writer.outcome(code)
    assert row is not None
    return LocalOutcomeOut(**row)


@router.post(
    "/cards",
    status_code=201,
    summary="إنشاء بطاقة محلية",
    description=(
        "`title` مطلوب، و`status` و`target_date` و`next_step` و`why` و`outcome_codes` (رموز مخرجات "
        "محلية، وإلا 422 `relation_unknown`) اختيارية. معرّف الصفحة معرّف البطاقة الجديد. يُسجَّل "
        "كل حقل أُعطي قيمةً في سجل التغييرات. على المرآة 409."
    ),
    dependencies=[Depends(require_local)],
    responses={**LOCAL_ONLY_RESPONSE, **INVALID},
)
async def create_card(
    body: CardIn,
    claims: CurrentDevice,
    writer: LocalWriterDep,
    sources: SourcesDep,
    settings: SettingsDep,
) -> CardFull:
    now = event_models.server_now()
    try:
        page_id = await writer.create_card(body.model_dump(), claims.sub, now)
    except LocalWriteInvalid as exc:
        raise _invalid(exc) from None
    goals = await load_goals(sources, day_key(now, DEFAULT_TZ), settings.week_start)
    return next(c for c in goals.cards if c.page_id == page_id)


@router.post(
    "/milestones",
    status_code=201,
    summary="إنشاء محطة محلية",
    description=(
        "`title` مطلوب، و`outcome_code` و`cycle_no` و`due_date` (من 2026-10-31 إلى 2031-12-31) "
        "و`done` و`criterion` و`evidence` و`card_page_ids` اختيارية؛ المراجع غير الموجودة محلياً "
        "422 `relation_unknown`. يُسجَّل كل حقل أُعطي قيمةً في سجل التغييرات. على المرآة 409."
    ),
    dependencies=[Depends(require_local)],
    responses={**LOCAL_ONLY_RESPONSE, **INVALID},
)
async def create_milestone(
    body: MilestoneIn,
    claims: CurrentDevice,
    writer: LocalWriterDep,
    sources: SourcesDep,
    settings: SettingsDep,
) -> MilestoneFull:
    now = event_models.server_now()
    try:
        page_id = await writer.create_milestone(body.model_dump(), claims.sub, now)
    except LocalWriteInvalid as exc:
        raise _invalid(exc) from None
    goals = await load_goals(sources, day_key(now, DEFAULT_TZ), settings.week_start)
    return next(m for m in goals.milestones if m.page_id == page_id)


@router.get(
    "/goal-changes",
    summary="سجل التغييرات المباشرة للأهداف",
    description=(
        "الأحدث أولاً، صفحةً صفحة: `limit` عناصر (50 افتراضياً، 200 على الأكثر)، و`next_before` "
        "معرّف آخرها حين بعدها صفحة أخرى، فيُمرَّر `before` في الطلب التالي. "
        "`target_kind` يقصره على نوع (`outcome` أو `card` أو `milestone`)، و`target_id` "
        "على هدف واحد. يُقرأ على المصدرين."
    ),
    responses={**INVALID},
)
async def list_changes(
    changes: ChangeStoreDep,
    target_kind: Annotated[TargetKind | None, Query(description="نوع الهدف")] = None,
    target_id: Annotated[
        StorableText | None, Query(max_length=128, description="رمز المخرج أو معرّف الصفحة")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE, description="عدد العناصر")] = DEFAULT_PAGE,
    before: Annotated[UUID | None, Query(description="`next_before` من الصفحة السابقة")] = None,
) -> GoalChangeList:
    # one row more than the page: it tells whether there is a next page (R-handover M-14)
    rows = await changes.list(target_kind, target_id, limit=limit + 1, before=before)
    items, next_before = split_page(rows, limit)
    return GoalChangeList(items=items, next_before=next_before)


@router.post(
    "/goal-changes/{change_id}/undo",
    summary="التراجع عن تغيير",
    description=(
        "تعود القيمة السابقة إلى الحقل ويُملأ `undone_at` وتُضاف إلى الملاحظة سطر مؤرخ، ولا يُحذف "
        "شيء. لا يُتراجع إلا عن آخر تغيير لم يُتراجع عنه في الحقل نفسه من الهدف نفسه، وإلا 409، "
        "ومثله تغيير تُرُوجع عنه من قبل وحقل أُعطي قيمته عند الإنشاء. على المرآة 409."
    ),
    dependencies=[Depends(require_local)],
    responses={**UNDO_RESPONSES, **INVALID},
)
async def undo_change(change_id: UUID, changes: ChangeStoreDep) -> GoalChangeOut:
    try:
        return await changes.undo(change_id, event_models.server_now())
    except LookupError:
        raise HTTPException(status_code=404, detail=CHANGE_NOT_FOUND) from None
    except GoalChangeConflictError:
        raise HTTPException(status_code=409, detail=NOT_UNDOABLE) from None
