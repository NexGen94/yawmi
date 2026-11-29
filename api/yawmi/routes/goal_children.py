"""Optional child weights: `PUT` and `DELETE /v1/goals/{parent_ref}/children/{child_ref}`."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status

from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.events import models as event_models
from yawmi.goals.deps import LOCAL_ONLY, GoalsReaderDep, WeightStoreDep
from yawmi.goals.models import ChildWeightIn, ChildWeightOut
from yawmi.goals.reader import GoalsReader
from yawmi.text import is_storable

CHILD_NOT_FOUND = "لا هدف صغير بهذا الربط"
NOT_FOUND_CHILD: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": CHILD_NOT_FOUND},
}

# PUT only: the weight table references local rows, and the mirror source has none (the mirror
# is removed in W3), so a weight cannot be saved while the goals come from it.
CONFLICT_MIRROR: dict[int | str, dict[str, Any]] = {
    409: {
        "model": ErrorDetail,
        "description": "مصدر الأهداف هو المرآة ولا صفوف محلية فيها لحفظ وزن عليها",
    },
}

router = APIRouter(
    prefix="/v1/goals",
    tags=["goals"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)

ParentRef = Annotated[str, Path(max_length=64, description="رمز الهدف الكبير")]
ChildRef = Annotated[str, Path(max_length=128, description="معرّف البطاقة")]


async def _require_child_link(goals: GoalsReader, parent_ref: str, child_ref: str) -> None:
    if not is_storable(parent_ref) or not is_storable(child_ref):
        raise HTTPException(status_code=404, detail=CHILD_NOT_FOUND)
    if not any(o.code == parent_ref for o in await goals.outcomes()):
        raise HTTPException(status_code=404, detail=CHILD_NOT_FOUND)
    card = next((c for c in await goals.cards() if c.page_id == child_ref), None)
    if card is None or parent_ref not in card.outcome_codes:
        raise HTTPException(status_code=404, detail=CHILD_NOT_FOUND)


@router.put(
    "/{parent_ref}/children/{child_ref}",
    summary="تحديد وزن هدف صغير داخل هدف كبير",
    description=(
        "يحدّد وزناً في `(0, 100]` لبطاقة مرتبطة بالهدف الكبير؛ إن لم يوجد المخرج أو البطاقة أو "
        "الرابط فـ404."
    ),
    responses={**NOT_FOUND_CHILD, **CONFLICT_MIRROR, **INVALID},
)
async def put_child_weight(
    parent_ref: ParentRef,
    child_ref: ChildRef,
    body: ChildWeightIn,
    goals: GoalsReaderDep,
    weights: WeightStoreDep,
) -> ChildWeightOut:
    await _require_child_link(goals, parent_ref, child_ref)
    saved = await weights.put(parent_ref, child_ref, body.weight, event_models.server_now())
    if not saved:
        raise HTTPException(status_code=409, detail=LOCAL_ONLY)
    return ChildWeightOut(parent_ref=parent_ref, child_ref=child_ref, weight=body.weight)


@router.delete(
    "/{parent_ref}/children/{child_ref}",
    summary="حذف وزن الهدف الصغير والعودة إلى 1",
    description="يحذف صف الوزن المخصّص فيعود وزن البطاقة إلى الافتراضي (1). إن غاب الربط فـ404.",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**NOT_FOUND_CHILD, **INVALID},
)
async def delete_child_weight(
    parent_ref: ParentRef,
    child_ref: ChildRef,
    goals: GoalsReaderDep,
    weights: WeightStoreDep,
) -> Response:
    await _require_child_link(goals, parent_ref, child_ref)
    await weights.delete(parent_ref, child_ref)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
