"""The appointments of the calendar and the alerts they share with tasks (V2-P10).

An appointment has a title, a start and an end (instants with an offset), or covers whole days
(`all_day`: the instants of the first local midnight and the one after the last day), a note and
up to two alerts. An alert is a number of minutes before the start (Apple's «Alert» and «2nd
Alert»; 0 is at the time, a custom duration is any whole number of minutes up to four weeks). The
id is the client's (a UUIDv7): a resent create returns the stored row. The appointment is never
removed by its user: `DELETE` sets `deleted_at` and hides it.
"""

from datetime import datetime, time, timedelta
from typing import Annotated, Any, Self
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    model_validator,
)
from pydantic_core import PydanticCustomError

from yawmi.appointments.alerts import AlertMinutes
from yawmi.events.project import EARLIEST, LATEST
from yawmi.paging import PagedList
from yawmi.text import NoteText, StorableText

TITLE_MAX = 120

_TITLE_BLANK = "العنوان فارغ"
_SPAN_INVALID = "النهاية قبل البداية أو عندها"


def _title(text: str) -> str:
    text = text.strip()
    if not text:
        raise PydanticCustomError("title_blank", _TITLE_BLANK)
    return text


AppointmentTitle = Annotated[StorableText, Field(max_length=TITLE_MAX), AfterValidator(_title)]

# A first, zone-free bound: the years 2000..2099 in any zone lie between 00:00 on 2000-01-01 in
# UTC+14 and the midnight that ends 2099-12-31 in UTC-12. The route then checks the local years in
# the user's zone (`in_local_years`).
_EAST = timedelta(hours=14)
_WEST = timedelta(hours=12)
_OUT_OF_RANGE = "الوقت خارج النطاق المعقول"


def out_of_range() -> PydanticCustomError:
    return PydanticCustomError("datetime_out_of_range", _OUT_OF_RANGE)


def _in_years(value: datetime) -> datetime:
    if not EARLIEST - _EAST <= value <= LATEST + _WEST:
        raise out_of_range()
    return value


def in_local_years(starts: datetime, ends: datetime, tz: str) -> bool:
    """The span lies in the local days 2000-01-01..2099-12-31 of `tz`: it starts on or after the
    first instant of 2000 there and ends at or before the first instant of 2100 there."""
    zone = ZoneInfo(tz)
    first = datetime.combine(EARLIEST.date(), time(0), zone)
    after = datetime.combine(LATEST.date(), time(0), zone)
    return first <= starts and ends <= after


def _iso_text(value: object) -> object:
    """As `Instant`: a number is not ISO-8601 (pydantic would read a Unix timestamp)."""
    if isinstance(value, bool | int | float):
        raise PydanticCustomError("datetime_not_iso", "الوقت يجب أن يكون نصاً بصيغة ISO 8601")
    return value


AppointmentInstant = Annotated[AwareDatetime, BeforeValidator(_iso_text), AfterValidator(_in_years)]


def span_error() -> PydanticCustomError:
    return PydanticCustomError("invalid_span", _SPAN_INVALID)


class AppointmentIn(BaseModel):
    """The body of `POST /v1/appointments`."""

    model_config = ConfigDict(extra="forbid")

    id: UUID = Field(description="معرّف UUIDv7 من العميل؛ إعادة الإرسال لا تكرّر الموعد")
    title: AppointmentTitle
    starts_at: AppointmentInstant
    ends_at: AppointmentInstant
    all_day: StrictBool = False
    note: NoteText | None = None
    alert_minutes: AlertMinutes = Field(default_factory=list)

    @model_validator(mode="after")
    def _ends_after_it_starts(self) -> Self:
        if self.ends_at <= self.starts_at:
            raise span_error()
        return self


class AppointmentPatch(BaseModel):
    """Any field of `AppointmentIn` but the id; only the sent ones change. `note` may be `null`;
    the span and the all-day bounds are checked once merged with the stored row."""

    model_config = ConfigDict(extra="forbid")

    # as `TaskPatch`: left out keeps the value, and only `note` takes null (which clears it)
    title: AppointmentTitle = None  # type: ignore[assignment]
    starts_at: AppointmentInstant = None  # type: ignore[assignment]
    ends_at: AppointmentInstant = None  # type: ignore[assignment]
    all_day: StrictBool = None  # type: ignore[assignment]
    note: NoteText | None = None
    alert_minutes: AlertMinutes = None  # type: ignore[assignment]

    def changes(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in self.model_fields_set}


class AppointmentOut(BaseModel):
    id: UUID
    title: str
    starts_at: datetime
    ends_at: datetime
    all_day: bool
    tz: str = Field(description="المنطقة الزمنية التي أُنشئ فيها الموعد؛ تُقرأ بها أيام اليوم الكامل")
    note: str | None
    alert_minutes: list[int]
    created_at: datetime
    updated_at: datetime


class AppointmentList(PagedList):
    items: list[AppointmentOut]
