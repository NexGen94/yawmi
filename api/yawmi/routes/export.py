"""`GET /v1/export` (W15, S2): everything the caller owns, as one JSON file.

It runs as the tenant role, so row-level security binds it: one user's export never holds another's
row. `user` comes from the authenticated request (the tenant role has no access to `users`). The
file name carries the date in the caller's own time zone. See `yawmi.export` for what is left out.
"""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel

from yawmi import export
from yawmi.auth.deps import unauthorized
from yawmi.auth.tenant import TenantDep
from yawmi.auth.users import UsersDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import UNAUTHORIZED
from yawmi.prefs.deps import CalendarDep

router = APIRouter(prefix="/v1", tags=["account"])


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
    responses={**UNAUTHORIZED},
)
async def export_data(
    response: Response,
    tenant: TenantDep,
    users: UsersDep,
    store: ExportStoreDep,
    calendar: CalendarDep,
) -> ExportFile:
    user = await users.get(tenant.user_id)
    if user is None:
        raise unauthorized()
    now = export.utc_now()
    tables = await store.tables()
    day = calendar.day(now)  # the date in the user's own zone, never a Riyadh constant
    response.headers["Content-Disposition"] = f'attachment; filename="yawmi-export-{day}.json"'
    return ExportFile(
        format=export.FORMAT,
        version=export.VERSION,
        exported_at=now.isoformat(),
        user=ExportUser(id=str(user.id), email=user.email),
        tables=tables,
    )
