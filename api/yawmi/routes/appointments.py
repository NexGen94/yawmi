"""`/v1/appointments`: the appointments the user adds to the calendar (V2-P10).

A create carries the client's id (a UUIDv7) and is idempotent: a resent `POST` returns the stored
appointment, and an id that was deleted is a 409, never brought back. The list selects the
appointments that overlap a range of the user's local days, in pages by start. A `PATCH` changes
the sent fields and checks the merged span. A `DELETE` hides the appointment (`deleted_at`); a
second one changes nothing. Another user's id is a 404 everywhere: row-level security hides it.
"""

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.exceptions import RequestValidationError

from yawmi import limits
from yawmi.agenda.appointments import range_bounds
from yawmi.appointments.deps import AppointmentStoreDep
from yawmi.appointments.models import (
    AppointmentIn,
    AppointmentList,
    AppointmentOut,
    AppointmentPatch,
    in_local_years,
    out_of_range,
)
from yawmi.appointments.store import WHEN, AllDayInvalid, OutOfYears, SpanInvalid, whole_days
from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail, cap_response
from yawmi.events import models as event_models
from yawmi.journal import check_date_range
from yawmi.paging import encode_cursor
from yawmi.prefs.deps import CalendarDep

NOT_FOUND = "الموعد غير موجود"
DELETED = "الموعد محذوف؛ لا يُعاد بالمعرّف نفسه"
EMPTY_PATCH = "لا حقل للتعديل"
SPAN_INVALID = "النهاية قبل البداية أو عندها"
ALL_DAY_INVALID = (
    "اليوم الكامل يبدأ عند أول لحظة من يومه المحلي وينتهي عند أول لحظة من اليوم التالي لآخر أيامه"
)

router = APIRouter(
    prefix="/v1/appointments",
    tags=["appointments"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)

_NOT_FOUND = {404: {"model": ErrorDetail, "description": NOT_FOUND}}


def _out_of_years() -> RequestValidationError:
    error = out_of_range()
    return RequestValidationError([{"loc": ("body",), "type": error.type, "msg": error.message()}])


def _all_day_invalid() -> RequestValidationError:
    return RequestValidationError(
        [{"loc": ("body",), "type": "all_day_bounds", "msg": ALL_DAY_INVALID}]
    )


@router.get(
    "",
    summary="المواعيد التي تتقاطع مع مدى من الأيام",
    description=(
        "`from` و`to` يومان محليان شاملان (400 يوم على الأكثر) بالمنطقة الزمنية للمستخدم. "
        "المحذوفة لا تظهر. الترتيب بوقت البدء، بصفحات حتى 2000 (`limit`)؛ و`next_cursor` يُمرَّر "
        "باسم `cursor` للصفحة التالية."
    ),
    response_model=AppointmentList,
    responses={**INVALID},
)
async def list_appointments(
    store: AppointmentStoreDep,
    calendar: CalendarDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى (شامل)")],
    limit: Annotated[
        int, Query(ge=1, le=limits.LIST_PAGE_MAX, description="أكبر عدد في الصفحة")
    ] = limits.LIST_PAGE_DEFAULT,
    cursor: Annotated[
        str | None, Query(max_length=512, description="`next_cursor` من الصفحة السابقة")
    ] = None,
) -> AppointmentList:
    check_date_range(first, last)
    lo, hi = range_bounds(first, last, calendar.tz)
    page = await store.page(lo, hi, limit, cursor)
    return AppointmentList(
        items=page.items,
        next_cursor=None if page.next_key is None else encode_cursor(page.next_key),
    )


@router.post(
    "",
    summary="إضافة موعد",
    description=(
        "`id` من العميل؛ إعادة إرسال المعرّف نفسه ترد الموعد المحفوظ دون تغيير، والمعرّف "
        "المحذوف 409. `title` حتى 120 حرفاً، و`ends_at` بعد `starts_at`، و`alert_minutes` "
        "تنبيهان على الأكثر، مختلفان، من 0 إلى 40320 دقيقة قبل البدء. اليوم الكامل: `starts_at` "
        "أول لحظة من أول يوم و`ends_at` أول لحظة من اليوم التالي لآخر يوم، بالمنطقة المحلية "
        "(منتصف الليل، أو اللحظة التي تقفز إليها الساعة حين لا يكون فيه منتصف ليل)، "
        "وإلا فـ422 بالنوع `all_day_bounds`. المواعيد التي لم تنتهِ 50 على الأكثر."
    ),
    response_model=AppointmentOut,
    status_code=status.HTTP_201_CREATED,
    responses={**cap_response("appointment", DELETED), **INVALID},
)
async def create_appointment(
    body: AppointmentIn, store: AppointmentStoreDep, calendar: CalendarDep
) -> AppointmentOut:
    if not in_local_years(body.starts_at, body.ends_at, calendar.tz):
        raise _out_of_years()
    if body.all_day and not whole_days(body.starts_at, body.ends_at, calendar.tz):
        raise _all_day_invalid()
    saved = await store.create(body, calendar.tz, event_models.server_now())
    if saved is None:
        raise HTTPException(status_code=409, detail=DELETED)
    return saved


@router.patch(
    "/{appointment_id}",
    summary="تعديل موعد",
    description=(
        "تتغيّر الحقول المرسَلة وحدها، و`note` تقبل null. المدى وحدّا اليوم الكامل بعد الدمج "
        "يُفحصان. نقل الموعد "
        "(البداية أو النهاية أو اليوم الكامل) يحفظ منطقة المستخدم الحالية في `tz`."
    ),
    response_model=AppointmentOut,
    responses={**_NOT_FOUND, **cap_response("appointment"), **INVALID},
)
async def patch_appointment(
    appointment_id: UUID, body: AppointmentPatch, store: AppointmentStoreDep, calendar: CalendarDep
) -> AppointmentOut:
    changes = body.changes()
    if not changes:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "empty_patch", "msg": EMPTY_PATCH}]
        )
    if changes.keys() & WHEN:
        # a moved appointment's days are read in the zone it was moved in (an all-day one's above all)
        changes["tz"] = calendar.tz
    try:
        saved = await store.patch(appointment_id, changes, event_models.server_now())
    except SpanInvalid:
        raise RequestValidationError(
            [{"loc": ("body",), "type": "invalid_span", "msg": SPAN_INVALID}]
        ) from None
    except AllDayInvalid:
        raise _all_day_invalid() from None
    except OutOfYears:
        raise _out_of_years() from None
    if saved is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return saved


@router.delete(
    "/{appointment_id}",
    summary="حذف موعد",
    description="يخفيه (`deleted_at`) ولا يمحوه؛ حذفه مرة ثانية لا يغيّر شيئاً.",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses={**_NOT_FOUND, **INVALID},
)
async def delete_appointment(appointment_id: UUID, store: AppointmentStoreDep) -> Response:
    if not await store.delete(appointment_id, event_models.server_now()):
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
