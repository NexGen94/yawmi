"""`GET /v1/goals` (the whole plan) and `GET /v1/goals/{ref}/pace` (design §7.4, §9.4).

Read-only. The day is the user's own (`DEFAULT_TZ` until the time zone is a preference). The goals
come from the user's own tables (`yawmi.goals.deps`): a user with no goals gets 200 with empty
lists, never an error.
"""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Query

from yawmi.auth.deps import USER_KINDS, SettingsDep, require_kind
from yawmi.domain.days import DEFAULT_TZ, day_key
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.events import models as event_models
from yawmi.goals.deps import GoalsReaderDep, SourcesDep
from yawmi.goals.models import GoalsOut, PaceOut
from yawmi.goals.service import load_goals, load_pace
from yawmi.text import is_storable

NOT_FOUND_MESSAGE = "لا مخرج بهذا الرمز"
NOT_FOUND: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": NOT_FOUND_MESSAGE},
}

router = APIRouter(
    prefix="/v1/goals",
    tags=["goals"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


@router.get(
    "",
    summary="الأهداف كاملة: المخرجات والدورات والمحطات والبطاقات",
    description=(
        "قراءة كاملة من أهداف المستخدم مع العادات والمهام والمؤشرات. من لا أهداف له يحصل على "
        "قوائم فارغة. `completion` المخرج المحطات المنجزة ÷ كلها، ولا تغيّرها العادات."
    ),
)
async def get_goals(sources: SourcesDep, settings: SettingsDep) -> GoalsOut:
    today = day_key(event_models.server_now(), DEFAULT_TZ)
    return await load_goals(sources, today, settings.week_start)


@router.get(
    "/{ref}/pace",
    summary="خط وتيرة مخرج",
    description=(
        "الأساس `kpi` لمخرج له مؤشر تراكمي (مجموع يُبلغ بالموعد) بهدف واحد، و`kpi` يختار واحداً "
        "منها، والمتوقع اليوم على خط مستقيم؛ والمؤشر السنوي (مجموع ما أُنجز وتواتره ليس الدورة) يُقاس على السنة "
        "الميلادية الحالية، ويُحدّ `projected_end` بالهدف. العدّ الأسبوعي والمتوسط والمستوى لا تكون أساساً. "
        "وغير ذلك `milestones` (المنجزة من كلها)، والمتوقع اليوم عدد المحطات التي حلّ موعدها "
        "حتى اليوم، و`projected_end` بـ`null`؛ ولا محطات: `current_value` و`on_pace` بـ`null`. "
        "`days_left` سالب بعد الموعد."
    ),
    responses={**NOT_FOUND, **INVALID},
)
async def get_pace(
    ref: Annotated[str, Path(max_length=64, description="رمز المخرج")],
    goals: GoalsReaderDep,
    kpi: Annotated[str | None, Query(max_length=64, description="رمز مؤشر المخرج")] = None,
) -> PaceOut:
    today = day_key(event_models.server_now(), DEFAULT_TZ)
    pace = await load_pace(goals, ref, kpi, today) if is_storable(ref) else None
    if pace is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND_MESSAGE)
    return pace
