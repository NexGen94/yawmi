"""`GET /v1/breath/sessions`: the calm sessions the `breath_ended` and `meditation_ended`
events became, each with how the user felt afterwards when they said (design §7.1, §7.5, §7.6).

Read-only, in a range of 400 days at most. The `pattern` is free text of 1 to 64 characters as the
event carries it; the closed set of patterns is the client's and the `breath_prefs` setting's.
"""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from yawmi import limits
from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED
from yawmi.focus.deps import FocusStoreDep
from yawmi.focus.models import BreathSessionList, CalmKindFilter
from yawmi.journal import check_date_range
from yawmi.paging import encode_cursor

router = APIRouter(
    prefix="/v1/breath",
    tags=["breath"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


@router.get(
    "/sessions",
    summary="جلسات الهدوء (تنفّس وتأمل) في مدى زمني",
    description=(
        "الصفوف المسقطة من أحداث `breath_ended` و`meditation_ended` بين `from` و`to` "
        "(400 يوم على الأكثر). `kind` يحصر النوع، والافتراضي `all`. مرتبة بوقت البدء، بصفحات "
        "حتى 2000 (`limit`، والافتراضي 2000)؛ إن وُجدت صفحة تالية فـ`next_cursor` يُمرَّر في الطلب "
        "التالي باسم `cursor`."
    ),
    response_model=BreathSessionList,
    responses={**INVALID},
)
async def list_breath_sessions(
    store: FocusStoreDep,
    first: Annotated[date, Query(alias="from", description="أول يوم في المدى")],
    last: Annotated[date, Query(alias="to", description="آخر يوم في المدى")],
    kind: Annotated[
        CalmKindFilter,
        Query(description="نوع الجلسة: الكل (الافتراضي) أو تنفّس أو تأمل"),
    ] = "all",
    limit: Annotated[
        int, Query(ge=1, le=limits.LIST_PAGE_MAX, description="أكبر عدد في الصفحة")
    ] = limits.LIST_PAGE_DEFAULT,
    cursor: Annotated[
        str | None, Query(max_length=512, description="`next_cursor` من الصفحة السابقة")
    ] = None,
) -> BreathSessionList:
    check_date_range(first, last)
    page = await store.breath_sessions_page(first, last, limit, cursor, kind)
    return BreathSessionList(
        items=page.items,
        next_cursor=None if page.next_key is None else encode_cursor(page.next_key),
    )
