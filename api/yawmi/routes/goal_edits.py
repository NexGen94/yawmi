"""Goal edits: `PATCH /v1/milestones/{page_id}`, `PATCH /v1/cards/{page_id}`, `GET /v1/goal-edits`
and `POST /v1/goal-edits/{edit_id}/cancel` (design §7.1 and §11).

An edit is a row in `yawmi.goal_edits` over the Notion mirror; the mirror is never written. The
rules of the constitution («Notion») hold in code: only the four fields of `EDITABLE` (anything
else, the relations first, is a 422 `field_not_editable` decided by `check_editable`), no delete
route (a milestone closes with `done`, a card with a status), no new status (a card's status must
be one the mirror already has, else 422 `status_unknown`), and a dated note quoting the previous
value on every edit.

The previous value (`old_value`) is the base value the owner saw (R-3): the latest applied value
while the mirror has not caught up with it, else the mirror's. A new edit supersedes the pending
one of the same field; a value equal to what is shown writes nothing, and a value equal to the
base value drops the pending edit. Cancelling closes a pending or conflicting edit as `cancelled`
with a dated line added to its note; nothing is deleted.

All of the above is the mirror's (`goals_source = mirror`). With `goals_source = local` (Task 3)
the two `PATCH` routes write the local tables in place instead, through `LocalGoalsWriter`, with
every field of §4 (a milestone's `title`, `done`, `due_date`, `criterion`, `evidence`,
`outcome_code`, `cycle_no` and `card_page_ids`; a card's `title`, `status`, `target_date`,
`next_step`, `why` and `outcome_codes`) and one row of `yawmi.goal_changes` per changed field,
nothing pending; and the edit log and its cancel are gone (410).
"""

import inspect
from collections.abc import Callable
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, ValidationError
from pydantic_core import PydanticCustomError

from yawmi.auth.deps import USER_KINDS, CurrentDevice, SettingsDep, require_kind
from yawmi.domain.days import DEFAULT_TZ, day_key
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.events import models as event_models
from yawmi.goals.deps import (
    GONE,
    EditStoreDep,
    OptionalLocalWriterDep,
    SourcesDep,
    body_errors,
    require_mirror,
)
from yawmi.goals.edits_store import EditStore
from yawmi.goals.local_store import LocalGoalsWriter, LocalWriteInvalid
from yawmi.goals.models import CardFull, CardPatch, MilestoneFull, MilestonePatch
from yawmi.goals.reader import CardFullRow, MilestoneFullRow
from yawmi.goals.service import GoalSources, load_goals
from yawmi.notion.changes import (
    EditStatus,
    FieldNotEditable,
    GoalEdit,
    GoalEditList,
    GoalEditOut,
    base_value,
    build_edit,
    cancel_note,
    check_editable,
    shown_value,
    to_json,
)
from yawmi.paging import DEFAULT_PAGE, MAX_PAGE, split_page
from yawmi.text import StorableText, is_storable

FIRST_DUE = date(2026, 10, 31)
LAST_DUE = date(2031, 12, 31)
MAX_EVIDENCE = 500

PAGE_NOT_FOUND = "لا صفحة بهذا المعرّف في المرآة"
EDIT_NOT_FOUND = "التعديل غير موجود"
NOT_CANCELLABLE = "لا يُلغى إلا تعديل معلّق أو متعارض"
EMPTY_PATCH = "لا حقل للتعديل"
NOT_EDITABLE = "الحقل لا يُعدَّل من يومي"
STATUS_UNKNOWN = "حالة ليست بين حالات البطاقات في المرآة"
DUE_OUT_OF_RANGE = "الموعد خارج مدى الخطة (2026-10-31 إلى 2031-12-31)"
LOCAL_PAGE_NOT_FOUND = "لا صفحة بهذا المعرّف في الأهداف المحلية"

NOT_FOUND_PAGE: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": PAGE_NOT_FOUND},
}
EDIT_RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": EDIT_NOT_FOUND},
    409: {"model": ErrorDetail, "description": NOT_CANCELLABLE},
}
GONE_RESPONSE: dict[int | str, dict[str, Any]] = {
    410: {"model": ErrorDetail, "description": GONE},
}


def _due(day: date) -> date:
    if not FIRST_DUE <= day <= LAST_DUE:
        raise PydanticCustomError("due_date_out_of_range", DUE_OUT_OF_RANGE)
    return day


DueDate = Annotated[date, AfterValidator(_due)]
# trimmed: blank evidence is no evidence, so «  » never becomes an edit
Evidence = Annotated[StorableText, AfterValidator(str.strip), Field(max_length=MAX_EVIDENCE)]

# Unknown keys are let through the model and refused by the rules (`check_editable`), so a 422
# names the field (`field_not_editable`, not the generic `extra_forbidden`); the schema still
# says `additionalProperties: false`.
_EDIT_CONFIG = ConfigDict(extra="allow", json_schema_extra={"additionalProperties": False})


class MirrorMilestoneEdit(BaseModel):
    """The mirror's rules for a milestone edit. At least one field. `done` closes or reopens a milestone (no deletion); `due_date` lies in
    the plan (2026-10-31 to 2031-12-31); `evidence` is text up to 500 characters."""

    model_config = _EDIT_CONFIG

    done: StrictBool = None  # type: ignore[assignment]
    due_date: DueDate = None  # type: ignore[assignment]
    evidence: Evidence = None  # type: ignore[assignment]


class MirrorCardEdit(BaseModel):
    """The mirror's rules for a card edit. `status`: one of the statuses the cards of the
    mirror already have."""

    model_config = _EDIT_CONFIG

    status: StorableText = Field(default=None, max_length=100)  # type: ignore[assignment]


def _documented_as(model: type[BaseModel]) -> Callable[[dict[str, Any], type[Any]], None]:
    """A `json_schema_extra` that publishes `model`'s schema (every field of both sources)
    under the request body's own name."""

    def extra(schema: dict[str, Any], cls: type[Any]) -> None:
        documented = model.model_json_schema()
        assert "$defs" not in documented  # flat: nothing to re-point
        schema.clear()
        schema.update(documented)
        schema["title"] = cls.__name__
        schema["description"] = inspect.cleandoc(cls.__doc__ or "")

    return extra


# The request bodies of the two PATCH routes. They take any JSON object as it is (no field is
# parsed here): the source decides the rules. On the mirror the object is checked by
# `MirrorMilestoneEdit` / `MirrorCardEdit` and `check_editable`, exactly as before; on the local
# source by `MilestonePatch` / `CardPatch`, where an explicit `null` clears a nullable field and
# an absent field is unchanged. The OpenAPI schema is the superset, the local model's.


class MilestoneEdit(BaseModel):
    """Every field optional, at least one. On the mirror only `done`, `due_date` (2026-10-31 to
    2031-12-31) and `evidence` (up to 500 characters), none of them `null`; any other field is
    a 422 `field_not_editable`. On the local source every field here; `null` clears `due_date`,
    `criterion`, `evidence`, `outcome_code` and `cycle_no`."""

    model_config = ConfigDict(extra="allow", json_schema_extra=_documented_as(MilestonePatch))


class CardEdit(BaseModel):
    """Every field optional, at least one. On the mirror only `status`, one of the statuses the
    cards of the mirror already have, not `null`; any other field is a 422
    `field_not_editable`. On the local source every field here; `null` clears `status`,
    `target_date`, `next_step` and `why`."""

    model_config = ConfigDict(extra="allow", json_schema_extra=_documented_as(CardPatch))


def _fields(body: BaseModel) -> dict[str, Any]:
    """The JSON object of a request body, as sent."""
    return dict(body.model_extra or {})


def _mirror_body(model: type[BaseModel], raw: dict[str, Any]) -> BaseModel:
    """The body under the mirror's rules: the same 422 as when it was the route's own model."""
    try:
        return model.model_validate(raw)
    except ValidationError as exc:
        raise RequestValidationError(body_errors(exc)) from None


router = APIRouter(
    prefix="/v1",
    tags=["goals"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def _changes(kind: str, body: BaseModel) -> dict[str, Any]:
    """The fields to edit; 422 for any field the rules refuse, and for an empty body."""
    errors = []
    for field in body.model_extra or {}:
        try:
            check_editable(kind, field)
        except FieldNotEditable:
            errors.append(
                {"loc": ("body", field), "type": "field_not_editable", "msg": NOT_EDITABLE}
            )
    if errors:
        raise RequestValidationError(errors)
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    return changes


def _same(a: object, b: object) -> bool:
    """Equal values, an empty text being the same as no value."""
    return (a in (None, "") and b in (None, "")) or (type(a) is type(b) and a == b)


async def _record(
    edits: EditStore,
    kind: str,
    row: MilestoneFullRow | CardFullRow,
    changes: dict[str, Any],
    claims: CurrentDevice,
) -> date:
    """Write one row per changed field; the Riyadh day of the edit.

    The page's edits are read and every field is written in one transaction, under the fields'
    locks: a concurrent PATCH of the same field waits, and a failure keeps none (R-handover m-12).
    """
    now = event_models.server_now()
    today = day_key(now, DEFAULT_TZ)

    def plan(history: list[GoalEditOut]) -> list[tuple[str, GoalEdit | None]]:
        out: list[tuple[str, GoalEdit | None]] = []
        for field in sorted(changes):
            new = to_json(changes[field])
            mine = [e for e in history if e.target_kind == kind and e.field == field]
            mirror = getattr(row, field)
            shown, _ = shown_value(mirror, row.notion_edited_at, mine)
            if _same(new, shown):
                continue
            base = base_value(mirror, row.notion_edited_at, mine)
            same_as_base = _same(new, base)
            edit = None if same_as_base else build_edit(kind, row.page_id, field, base, new, today)
            out.append((field, edit))
        return out

    await edits.record_page(row.page_id, sorted(changes), plan, claims.sub, now)
    return today


async def _write_local(
    kind: str,
    page_id: str,
    raw: dict[str, Any],
    claims: CurrentDevice,
    writer: LocalGoalsWriter,
    sources: GoalSources,
    week_start: int,
) -> MilestoneFull | CardFull:
    """The local source: validate every field of §4, write in place and log each change. An
    explicit `null` is a change to no value; an absent field is no change."""
    model = MilestonePatch if kind == "milestone" else CardPatch
    try:
        patch = model.model_validate(raw)
    except ValidationError as exc:
        raise RequestValidationError(body_errors(exc)) from None
    changes = patch.model_dump(include=patch.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    if not is_storable(page_id):
        raise HTTPException(status_code=404, detail=LOCAL_PAGE_NOT_FOUND)
    now = event_models.server_now()
    write = writer.patch_milestone if kind == "milestone" else writer.patch_card
    try:
        await write(page_id, changes, claims.sub, now)
    except LookupError:
        raise HTTPException(status_code=404, detail=LOCAL_PAGE_NOT_FOUND) from None
    except LocalWriteInvalid as exc:
        raise RequestValidationError(exc.errors) from None
    goals = await load_goals(sources, day_key(now, DEFAULT_TZ), week_start)
    pages: list[MilestoneFull] | list[CardFull] = (
        goals.milestones if kind == "milestone" else goals.cards
    )
    return next(p for p in pages if p.page_id == page_id)


@router.patch(
    "/milestones/{page_id}",
    summary="تعديل محطة: إنجازها أو موعدها أو دليلها",
    description=(
        "حقل واحد على الأقل من ثلاثة: `done` و`due_date` (من 2026-10-31 إلى 2031-12-31، وإلا "
        "`due_date_out_of_range`) و`evidence` (حتى 500 حرف). أي حقل آخر 422 `field_not_editable`، "
        "وأولها العلاقات. يُكتب تعديلاً معلّقاً في سجل يومي بملاحظة مؤرخة بالقيمة السابقة، ولا "
        "تُكتب المرآة ولا Notion. قيمة تساوي المعروض لا تكتب شيئاً. لا حذف. وحين يكون مصدر "
        "الأهداف محلياً تُقبل أيضاً `title` و`criterion` و`outcome_code` و`cycle_no` و`card_page_ids`، "
        "ويُكتب التعديل مباشرةً في الأهداف المحلية ويُسجَّل كل حقل تغيّر في سجل التغييرات بلا "
        "تعديل معلّق."
    ),
    responses={**NOT_FOUND_PAGE, **INVALID},
)
async def edit_milestone(
    page_id: str,
    body: MilestoneEdit,
    claims: CurrentDevice,
    edits: EditStoreDep,
    sources: SourcesDep,
    settings: SettingsDep,
    local: OptionalLocalWriterDep,
) -> MilestoneFull:
    if local is not None:
        out = await _write_local(
            "milestone", page_id, _fields(body), claims, local, sources, settings.week_start
        )
        assert isinstance(out, MilestoneFull)
        return out
    changes = _changes("milestone", _mirror_body(MirrorMilestoneEdit, _fields(body)))
    found = is_storable(page_id) and next(
        (m for m in await sources.goals.milestones() if m.page_id == page_id), None
    )
    if not found:
        raise HTTPException(status_code=404, detail=PAGE_NOT_FOUND)
    today = await _record(edits, "milestone", found, changes, claims)
    goals = await load_goals(sources, today, settings.week_start)
    return next(m for m in goals.milestones if m.page_id == page_id)


@router.patch(
    "/cards/{page_id}",
    summary="تعديل حالة بطاقة",
    description=(
        "`status` إحدى الحالات الموجودة في بطاقات المرآة، وإلا 422 `status_unknown`: لا حالة "
        "جديدة ولا تغيير في المخطط. أي حقل آخر 422 `field_not_editable`. يُكتب تعديلاً معلّقاً "
        "بملاحظة مؤرخة. الإغلاق بالحالة، لا حذف. وحين يكون مصدر الأهداف محلياً تُقبل أيضاً "
        "`title` و`target_date` و`next_step` و`why` و`outcome_codes`، وأي حالة نصية، ويُكتب التعديل "
        "مباشرةً في الأهداف المحلية ويُسجَّل كل حقل تغيّر في سجل التغييرات بلا تعديل معلّق."
    ),
    responses={**NOT_FOUND_PAGE, **INVALID},
)
async def edit_card(
    page_id: str,
    body: CardEdit,
    claims: CurrentDevice,
    edits: EditStoreDep,
    sources: SourcesDep,
    settings: SettingsDep,
    local: OptionalLocalWriterDep,
) -> CardFull:
    if local is not None:
        out = await _write_local(
            "card", page_id, _fields(body), claims, local, sources, settings.week_start
        )
        assert isinstance(out, CardFull)
        return out
    changes = _changes("card", _mirror_body(MirrorCardEdit, _fields(body)))
    cards = await sources.goals.cards()
    found = is_storable(page_id) and next((c for c in cards if c.page_id == page_id), None)
    if not found:
        raise HTTPException(status_code=404, detail=PAGE_NOT_FOUND)
    if changes["status"] not in {c.status for c in cards if c.status}:
        raise RequestValidationError(
            [{"loc": ("body", "status"), "type": "status_unknown", "msg": STATUS_UNKNOWN}]
        )
    today = await _record(edits, "card", found, changes, claims)
    goals = await load_goals(sources, today, settings.week_start)
    return next(c for c in goals.cards if c.page_id == page_id)


@router.get(
    "/goal-edits",
    summary="سجل تعديلات الأهداف",
    description=(
        "الأحدث أولاً، صفحةً صفحة: `limit` عناصر (50 افتراضياً، 200 على الأكثر)، و`next_before` "
        "معرّف آخرها حين بعدها صفحة أخرى، فيُمرَّر `before` في الطلب التالي. "
        "`status` يقصره على حالة واحدة، و`page_id` على صفحة واحدة. حين يكون مصدر الأهداف محلياً 410: "
        "سجل التغييرات في `/v1/goal-changes`."
    ),
    dependencies=[Depends(require_mirror)],
    responses={**GONE_RESPONSE, **INVALID},
)
async def list_edits(
    edits: EditStoreDep,
    status: Annotated[EditStatus | None, Query(description="حالة التعديل")] = None,
    page_id: Annotated[
        StorableText | None, Query(max_length=128, description="معرّف صفحة البطاقة أو المحطة")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE, description="عدد العناصر")] = DEFAULT_PAGE,
    before: Annotated[UUID | None, Query(description="`next_before` من الصفحة السابقة")] = None,
) -> GoalEditList:
    # one row more than the page: it tells whether there is a next page (R-handover M-14)
    rows = await edits.list(status, page_id=page_id, limit=limit + 1, before=before)
    items, next_before = split_page(rows, limit)
    return GoalEditList(items=items, next_before=next_before)


@router.post(
    "/goal-edits/{edit_id}/cancel",
    summary="إلغاء تعديل معلّق أو متعارض",
    description=(
        "يصير `cancelled` وتُضاف إلى ملاحظته سطر مؤرخ، ولا يُحذف شيء. تعود القيمة المعروضة إلى "
        "القيمة الأساس. المطبَّق والفاشل والمُزاح والملغى 409. حين يكون مصدر الأهداف محلياً 410."
    ),
    dependencies=[Depends(require_mirror)],
    responses={**EDIT_RESPONSES, **GONE_RESPONSE, **INVALID},
)
async def cancel_edit(edit_id: UUID, edits: EditStoreDep) -> GoalEditOut:
    today = day_key(event_models.server_now(), DEFAULT_TZ)
    done = await edits.cancel(edit_id, cancel_note(today))
    if done is not None:
        return done
    if await edits.get(edit_id) is None:
        raise HTTPException(status_code=404, detail=EDIT_NOT_FOUND)
    raise HTTPException(status_code=409, detail=NOT_CANCELLABLE)
