"""`GET /v1/export` (W15, S2): everything the caller owns, as one JSON file.

It runs as the tenant role, so row-level security binds it: one user's export never holds another's
row. `user` comes from the authenticated request (the tenant role has no access to `users`). The
file name carries the date in the caller's own time zone. See `yawmi.export` for what is left out.
"""

import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from yawmi import export
from yawmi.auth.deps import ERROR_HEADER, USER_KINDS, require_kind, unauthorized
from yawmi.auth.tenant import TenantDep
from yawmi.auth.users import UsersDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, UNAUTHORIZED, ErrorDetail
from yawmi.prefs.deps import CalendarDep

router = APIRouter(prefix="/v1", tags=["account"])

BUSY = "يجري تصدير بيانات هذا الحساب الآن؛ يُرجى المحاولة بعد لحظات"


class ExportUser(BaseModel):
    id: str
    email: str | None


class ExportFile(BaseModel):
    format: Literal["yawmi-export"]
    version: Literal[1]
    exported_at: str
    user: ExportUser
    tables: dict[str, list[dict[str, Any]]]


def get_export_store(request: Request, tenant: TenantDep) -> export.ExportStore:
    """The store injected into the app (tests), else Postgres as the caller, else an empty one."""
    injected = scoped(getattr(request.app.state, "export", None), tenant)
    if injected is not None:
        return injected
    if not request.app.state.use_db:
        return export.EmptyExportStore()
    return export.AsyncpgExportStore(tenant_db(tenant))


ExportStoreDep = Annotated[export.ExportStore, Depends(get_export_store)]


@router.get(
    "/export",
    summary="تصدير بيانات المستخدم كلها ملفاً واحداً",
    description=(
        "يبني Postgres الملف كله في استعلام واحد من لقطة واحدة، ويُرسَل نصه كما هو. تصدير واحد في "
        "الوقت لكل حساب: الطلب الثاني أثناء الأول يُرفض بـ 429 مع Retry-After. للأجهزة الشخصية فقط "
        "(الرمز الخدمي يُرفض بـ 403)."
    ),
    response_model=None,
    responses={
        200: {"model": ExportFile, "description": "ملف التصدير (ينزل مرفقاً)"},
        **UNAUTHORIZED,
        **FORBIDDEN,
        429: {"model": ErrorDetail, "description": BUSY},
    },
    dependencies=[Depends(require_kind(*USER_KINDS))],
)
async def export_data(
    tenant: TenantDep,
    users: UsersDep,
    store: ExportStoreDep,
    calendar: CalendarDep,
) -> Response:
    user = await users.get(tenant.user_id)
    if user is None:
        raise unauthorized()
    if not export.GATE.enter(tenant.user_id):
        raise HTTPException(
            status_code=429,
            detail=BUSY,
            headers={"Retry-After": str(export.RETRY_AFTER_SECONDS), ERROR_HEADER: "export_busy"},
        )
    try:
        now = export.utc_now()
        tables = await store.tables_json()
    finally:
        export.GATE.leave(tenant.user_id)
    day = calendar.day(now)  # the date in the user's own zone, never a Riyadh constant
    head = json.dumps(
        {
            "format": export.FORMAT,
            "version": export.VERSION,
            "exported_at": now.isoformat(),
            "user": {"id": str(user.id), "email": user.email},
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return Response(
        content=f'{head[:-1]},"tables":{tables}}}',
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="yawmi-export-{day}.json"'},
    )
