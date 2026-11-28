"""`GET /v1/habit-logs`: habit logs in a bounded date range (at most 400 days)."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel

from yawmi.auth.deps import require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED
from yawmi.journal import check_date_range
from yawmi.text import is_storable
from yawmi.today.reader import AsyncpgTodayReader, TodayReader

READER_KINDS = ("iphone", "watch", "web")
_INVALID_CODE = "رمز العادة غير صالح"

router = APIRouter(
    prefix="/v1",
    tags=["habits"],
    dependencies=[Depends(require_kind(*READER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


class HabitLogOut(BaseModel):
    habit_code: str
    day: date
    value: float | None
    status: str
    note: str | None = None


class HabitLogList(BaseModel):
    logs: list[HabitLogOut]


def get_today_reader(request: Request, tenant: TenantDep) -> TodayReader:
    injected: TodayReader | None = scoped(getattr(request.app.state, "today", None), tenant)
    return injected if injected is not None else AsyncpgTodayReader(tenant_db(tenant))


TodayReaderDep = Annotated[TodayReader, Depends(get_today_reader)]


@router.get(
    "/habit-logs",
    summary="سجلات العادات في مدى زمني",
    description="سجلات العادات بين `from` و`to` (400 يوم على الأكثر)، مع حصر اختياري برمز العادة `code`.",
    responses={**INVALID},
)
async def list_habit_logs(
    reader: TodayReaderDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى")],
    code: Annotated[
        str | None, Query(min_length=1, max_length=64, description="رمز العادة")
    ] = None,
) -> HabitLogList:
    check_date_range(first, last)
    if code is not None and not is_storable(code):
        raise RequestValidationError(
            [{"loc": ("query", "code"), "type": "invalid_code", "msg": _INVALID_CODE}]
        )
    rows = await reader.habit_logs_range(first, last, code)
    return HabitLogList(
        logs=[
            HabitLogOut(
                habit_code=r.habit_code,
                day=r.day,
                value=float(r.value) if r.value is not None else None,
                status=r.status,
                note=r.note,
            )
            for r in rows
            if r.status is not None
        ]
    )
