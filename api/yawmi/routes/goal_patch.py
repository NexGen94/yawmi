"""Edits of an existing card or milestone: `PATCH /v1/milestones/{page_id}` and
`PATCH /v1/cards/{page_id}` (design §7.1).

The goals are the user's own tables: the routes write them in place through `LocalGoalsWriter`,
with every field of §4 (a milestone's `title`, `done`, `due_date`, `criterion`, `evidence`,
`outcome_code`, `cycle_no` and `card_page_ids`; a card's `title`, `status`, `target_date`,
`next_step`, `why` and `outcome_codes`) and one row of `yawmi.goal_changes` per changed field,
in the same transaction. No delete route: a milestone closes with `done`, a card with a status.
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel

from yawmi.auth.deps import USER_KINDS, CurrentDevice, require_kind
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail, cap_response
from yawmi.events import models as event_models
from yawmi.goals.deps import LocalWriterDep, SourcesDep
from yawmi.goals.local_store import LocalWriteInvalid
from yawmi.goals.models import CardFull, CardPatch, MilestoneFull, MilestonePatch
from yawmi.goals.service import load_goals
from yawmi.prefs.deps import CalendarDep
from yawmi.text import is_storable

EMPTY_PATCH = "لا حقل للتعديل"
PAGE_NOT_FOUND = "لا بطاقة ولا محطة بهذا المعرّف"

NOT_FOUND_PAGE: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": PAGE_NOT_FOUND},
}

router = APIRouter(
    prefix="/v1",
    tags=["goals"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def _changes(patch: BaseModel) -> dict[str, Any]:
    """The fields sent (an explicit `null` is a change to no value; an absent field is none); a
    422 for an empty body."""
    changes = patch.model_dump(include=patch.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    return changes


@router.patch(
    "/milestones/{page_id}",
    summary="تعديل محطة",
    description=(
        "حقل واحد على الأقل من: `title` و`done` و`due_date` (من 2000-01-01 إلى 2099-12-31) "
        "و`criterion` و`evidence` و`outcome_code` و`cycle_no` و`card_page_ids`. `null` يمسح "
        "الحقول الاختيارية، وغياب الحقل لا يغيّره. يُكتب التعديل مباشرةً ويُسجَّل كل حقل تغيّر "
        "في سجل التغييرات. لا حذف: تُغلق المحطة بـ`done`. ربط المحطة ببطاقة ممتلئة 409."
    ),
    responses={**NOT_FOUND_PAGE, **cap_response("milestone"), **INVALID},
)
async def edit_milestone(
    page_id: str,
    body: MilestonePatch,
    claims: CurrentDevice,
    writer: LocalWriterDep,
    sources: SourcesDep,
    calendar: CalendarDep,
) -> MilestoneFull:
    changes = _changes(body)
    if not is_storable(page_id):
        raise HTTPException(status_code=404, detail=PAGE_NOT_FOUND)
    now = event_models.server_now()
    try:
        await writer.patch_milestone(page_id, changes, claims.sub, now)
    except LookupError:
        raise HTTPException(status_code=404, detail=PAGE_NOT_FOUND) from None
    except LocalWriteInvalid as exc:
        raise RequestValidationError(exc.errors) from None
    goals = await load_goals(sources, calendar.day(now), calendar.week_start)
    return next(m for m in goals.milestones if m.page_id == page_id)


@router.patch(
    "/cards/{page_id}",
    summary="تعديل بطاقة",
    description=(
        "حقل واحد على الأقل من: `title` و`status` (أي حالة نصية) و`target_date` و`next_step` "
        "و`why` و`outcome_codes`. `null` يمسح الحقول الاختيارية، وغياب الحقل لا يغيّره. يُكتب "
        "التعديل مباشرةً ويُسجَّل كل حقل تغيّر في سجل التغييرات. لا حذف: تُغلق البطاقة بحالتها."
    ),
    responses={**NOT_FOUND_PAGE, **INVALID},
)
async def edit_card(
    page_id: str,
    body: CardPatch,
    claims: CurrentDevice,
    writer: LocalWriterDep,
    sources: SourcesDep,
    calendar: CalendarDep,
) -> CardFull:
    changes = _changes(body)
    if not is_storable(page_id):
        raise HTTPException(status_code=404, detail=PAGE_NOT_FOUND)
    now = event_models.server_now()
    try:
        await writer.patch_card(page_id, changes, claims.sub, now)
    except LookupError:
        raise HTTPException(status_code=404, detail=PAGE_NOT_FOUND) from None
    except LocalWriteInvalid as exc:
        raise RequestValidationError(exc.errors) from None
    goals = await load_goals(sources, calendar.day(now), calendar.week_start)
    return next(c for c in goals.cards if c.page_id == page_id)
