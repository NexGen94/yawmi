"""`GET`, `PUT`, `DELETE /v1/indicators`: manage habit and goal indicators."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request, Response, status
from fastapi.exceptions import RequestValidationError

from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, cap_response
from yawmi.habits.models import Ref
from yawmi.indicators.models import IndicatorIO, IndicatorList, SubjectKind
from yawmi.indicators.store import AsyncpgIndicatorStore, IndicatorStore

router = APIRouter(
    prefix="/v1",
    tags=["indicators"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)

_SUBJECT_MISMATCH = "موضوع المؤشر في الجسم يخالف موضوعه في المسار"


def get_indicator_store(request: Request, tenant: TenantDep) -> IndicatorStore:
    """The store injected into the app (tests), else Postgres over the lifespan's pool."""
    injected: IndicatorStore | None = scoped(getattr(request.app.state, "indicators", None), tenant)
    return injected if injected is not None else AsyncpgIndicatorStore(tenant_db(tenant))


IndicatorDep = Annotated[IndicatorStore, Depends(get_indicator_store)]
KindPath = Annotated[SubjectKind, Path()]
RefPath = Annotated[Ref, Path()]


@router.get(
    "/indicators",
    summary="قائمة المؤشرات",
    response_model=IndicatorList,
)
async def list_indicators(store: IndicatorDep) -> IndicatorList:
    return IndicatorList(items=await store.list())


@router.put(
    "/indicators/{subject_kind}/{subject_ref}",
    summary="إنشاء أو تحديث مؤشر",
    description="الموضوع من المسار، ويكرّره الجسم: إن خالفه فـ422. و`id` و`updated_at` يضعهما الخادم.",
    response_model=IndicatorIO,
    responses={**cap_response("indicator"), **INVALID},
)
async def put_indicator(
    subject_kind: KindPath, subject_ref: RefPath, item: IndicatorIO, store: IndicatorDep
) -> IndicatorIO:
    for field, url_value in (("subject_kind", subject_kind), ("subject_ref", subject_ref)):
        if getattr(item, field) != url_value:
            raise RequestValidationError(
                [{"loc": ("body", field), "type": "subject_mismatch", "msg": _SUBJECT_MISMATCH}]
            )
    return await store.put(item)


@router.delete(
    "/indicators/{subject_kind}/{subject_ref}",
    summary="حذف مؤشر",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**INVALID},
)
async def delete_indicator(
    subject_kind: KindPath, subject_ref: RefPath, store: IndicatorDep
) -> Response:
    await store.delete(subject_kind, subject_ref)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
