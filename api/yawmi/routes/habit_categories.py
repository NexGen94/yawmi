"""Habit categories: `GET`/`POST /v1/habit-categories` and `PATCH /v1/habit-categories/{category_id}`."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.exceptions import RequestValidationError

from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail, cap_response
from yawmi.events import models as event_models
from yawmi.habits.categories import (
    CATEGORY_NAME_CONFLICT,
    CATEGORY_NOT_FOUND,
    EMPTY_PATCH,
    AsyncpgCategoryStore,
    CategoryIn,
    CategoryList,
    CategoryOut,
    CategoryPatch,
    CategoryStore,
    DuplicateCategoryName,
)

NOT_FOUND: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": CATEGORY_NOT_FOUND},
}
CONFLICT: dict[int | str, dict[str, Any]] = {
    409: {"model": ErrorDetail, "description": CATEGORY_NAME_CONFLICT},
}

router = APIRouter(
    prefix="/v1/habit-categories",
    tags=["habits"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def get_category_store(request: Request, tenant: TenantDep) -> CategoryStore:
    injected: CategoryStore | None = scoped(
        getattr(request.app.state, "habit_categories", None), tenant
    )
    return injected if injected is not None else AsyncpgCategoryStore(tenant_db(tenant))


CategoryStoreDep = Annotated[CategoryStore, Depends(get_category_store)]


@router.get(
    "",
    summary="فئات العادات",
    description="كل فئات المستخدم (غير المؤرشفة أولاً ثم بالموضع) مع عدد العادات النشطة في كل فئة.",
)
async def list_categories(store: CategoryStoreDep) -> CategoryList:
    return CategoryList(items=await store.list())


@router.post(
    "",
    status_code=201,
    summary="إنشاء فئة عادات",
    description="الاسم فريد بين الفئات غير المؤرشفة للمستخدم نفسه بعد التطبيع (trim + lower).",
    responses={**cap_response("habit_category", CATEGORY_NAME_CONFLICT), **INVALID},
)
async def create_category(body: CategoryIn, store: CategoryStoreDep) -> CategoryOut:
    try:
        return await store.create(body.name_ar, body.position, event_models.server_now())
    except DuplicateCategoryName:
        raise HTTPException(status_code=409, detail=CATEGORY_NAME_CONFLICT) from None


@router.patch(
    "/{category_id}",
    summary="تعديل فئة عادات أو أرشفتها",
    description="تعديل الاسم أو الموضع أو الأرشفة. لا حذف؛ الأرشفة تبقي ربط العادات بها.",
    responses={**NOT_FOUND, **CONFLICT, **INVALID},
)
async def patch_category(
    category_id: UUID, body: CategoryPatch, store: CategoryStoreDep
) -> CategoryOut:
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    try:
        cat = await store.patch(category_id, changes, event_models.server_now())
    except DuplicateCategoryName:
        raise HTTPException(status_code=409, detail=CATEGORY_NAME_CONFLICT) from None
    if cat is None:
        raise HTTPException(status_code=404, detail=CATEGORY_NOT_FOUND)
    return cat
