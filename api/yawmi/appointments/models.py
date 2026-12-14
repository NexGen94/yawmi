"""The appointments of the calendar and the alerts they share with tasks (V2-P10).

An appointment has a title, a start and an end (instants with an offset), or covers whole days
(`all_day`: the instants of the first local midnight and the one after the last day), a note and
up to two alerts. An alert is a number of minutes before the start (Apple's «Alert» and «2nd
Alert»; 0 is at the time, a custom duration is any whole number of minutes up to four weeks). The
id is the client's (a UUIDv7): a resent create returns the stored row. The appointment is never
removed by its user: `DELETE` sets `deleted_at` and hides it.
"""

from datetime import datetime
from typing import Annotated, Any, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, model_validator
from pydantic_core import PydanticCustomError

from yawmi.appointments.alerts import AlertMinutes
from yawmi.events.project import Instant
from yawmi.paging import PagedList
from yawmi.text import NoteText, StorableText

TITLE_MAX = 120

_TITLE_BLANK = "العنوان فارغ"
_SPAN_INVALID = "النهاية قبل البداية أو عندها"
NULL_NOT_ALLOWED = "الحقل لا يقبل null"


def _title(text: str) -> str:
    text = text.strip()
    if not text:
        raise PydanticCustomError("title_blank", _TITLE_BLANK)
    return text


AppointmentTitle = Annotated[StorableText, Field(max_length=TITLE_MAX), AfterValidator(_title)]


def span_error() -> PydanticCustomError:
    return PydanticCustomError("invalid_span", _SPAN_INVALID)


class AppointmentIn(BaseModel):
    """The body of `POST /v1/appointments`."""

    model_config = ConfigDict(extra="forbid")

    id: UUID = Field(description="معرّف UUIDv7 من العميل؛ إعادة الإرسال لا تكرّر الموعد")
    title: AppointmentTitle
    starts_at: Instant
    ends_at: Instant
    all_day: StrictBool = False
    note: NoteText | None = None
    alert_minutes: AlertMinutes = Field(default_factory=list)

    @model_validator(mode="after")
    def _ends_after_it_starts(self) -> Self:
        if self.ends_at <= self.starts_at:
            raise span_error()
        return self


_REQUIRED = ("title", "starts_at", "ends_at", "all_day", "alert_minutes")


class AppointmentPatch(BaseModel):
    """Any field of `AppointmentIn` but the id; only the sent ones change. `note` may be `null`;
    the span is checked once merged with the stored row."""

    model_config = ConfigDict(extra="forbid")

    title: AppointmentTitle | None = None
    starts_at: Instant | None = None
    ends_at: Instant | None = None
    all_day: StrictBool | None = None
    note: NoteText | None = None
    alert_minutes: AlertMinutes | None = None

    @model_validator(mode="after")
    def _required_fields_are_not_null(self) -> Self:
        for name in _REQUIRED:
            if name in self.model_fields_set and getattr(self, name) is None:
                raise PydanticCustomError("null_not_allowed", NULL_NOT_ALLOWED)
        return self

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
