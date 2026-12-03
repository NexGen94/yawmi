"""Wire models for `/v1/events`: the event envelope, the batch, and the pull page."""

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator
from pydantic_core import PydanticCustomError

from yawmi import limits
from yawmi.domain.days import DEFAULT_TZ, is_valid_tz
from yawmi.events.project import (
    EARLIEST,
    LATEST,
    BreathSession,
    EventType,
    FocusSession,
    Instant,
    ProjectionError,
    project_event,
)
from yawmi.limits import MAX_BATCH, MAX_PAYLOAD_BYTES
from yawmi.text import PAYLOAD_TEXT_INVALID, check_text

# an event may be dated at most this far ahead of the server clock (device clocks drift)
MAX_FUTURE = timedelta(hours=24)

_NOT_FINITE = "الحمولة تحوي رقماً غير منتهٍ"
_FUTURE = "وقت الحدث يسبق الوقت الحالي بأكثر من 24 ساعة"
_SESSION_FUTURE = "وقت الجلسة يسبق الوقت الحالي بأكثر من 24 ساعة"


class PayloadNotJson(ValueError):
    """The payload holds a number JSON cannot represent (NaN or an infinity)."""


def dump_payload(payload: dict[str, Any]) -> str:
    """The text stored in `jsonb`, refusing NaN and the infinities.

    Python's JSON parser accepts the bare tokens `NaN`, `Infinity` and `-Infinity`, and reads
    `1e999` as an infinity; `json.dumps` would write them back out as tokens that `jsonb`
    rejects. Both validation and the store serialise through here, so neither can disagree.
    """
    try:
        return json.dumps(payload, ensure_ascii=False, allow_nan=False)
    except ValueError:
        raise PayloadNotJson("payload holds NaN or an infinity") from None


def plain_number(n: float) -> str:
    """How Postgres prints the number `json.dumps` wrote, once `jsonb` has stored it as `numeric`.

    `numeric` has no exponent form, so `5e-324` comes back as 326 characters and `1e308` as 309
    digits; a float keeps its scale (`1500.0`) and has no negative zero.
    """
    if isinstance(n, int):
        return str(n)
    if n == 0:
        return "0.0"
    return format(Decimal(repr(n)), "f")


def _floats(value: Any) -> "list[float]":
    found: list[float] = []
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, float):
            found.append(item)
        elif isinstance(item, dict):
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return found


def _numbers(value: Any) -> "list[int | float]":
    found: list[int | float] = []
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, bool):
            continue
        if isinstance(item, int | float):
            found.append(item)
        elif isinstance(item, dict):
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return found


def jsonb_text_bytes(payload: dict[str, Any]) -> int:
    """The bytes of the text Postgres prints for the stored payload (`payload::text`).

    That is `dump_payload` with every float written as `plain_number` instead of as `json.dumps`
    writes it; the page bound of `GET /v1/events` and the 16 KiB payload limit use this measure.
    """
    base = len(dump_payload(payload).encode("utf-8"))
    return base + sum(len(plain_number(f)) - len(json.dumps(f)) for f in _floats(payload))


def _check_storable(payload: dict[str, Any]) -> None:
    """Refuse what Postgres cannot store: NUL characters, lone surrogates, NaN/Infinity, size.

    All of them would otherwise surface as a driver error (a 500) at insert time.
    """
    check_text(payload, "payload_text_invalid", PAYLOAD_TEXT_INVALID)
    try:
        dump_payload(payload)
    except PayloadNotJson:
        raise PydanticCustomError("payload_not_finite", _NOT_FINITE) from None
    if any(len(plain_number(n)) > limits.MAX_PAYLOAD_NUMBER_CHARS for n in _numbers(payload)):
        raise PydanticCustomError("payload_number_too_long", "الحمولة تحوي رقماً أطول من المسموح")
    if jsonb_text_bytes(payload) > MAX_PAYLOAD_BYTES:
        raise PydanticCustomError("payload_too_large", "حمولة الحدث أكبر من الحد المسموح")


def server_now() -> datetime:
    """The server clock, as a function so tests can pin it (the 24 h future limit)."""
    return datetime.now(UTC)


def clamp_instant(value: datetime) -> datetime:
    """`value` limited to 2000..2099, the range every stored instant lies in."""
    return min(max(value, EARLIEST), LATEST)


class EventIn(BaseModel):
    """One event as a client queues it.

    `device_id` is never read from the body (the token's `sub` is used) and unknown fields are
    ignored.
    """

    id: UUID  # UUIDv7 minted by the client: the idempotency key
    type: EventType
    payload: dict[str, Any]
    occurred_at: Instant  # timezone-aware ISO-8601 text
    tz: str = DEFAULT_TZ  # IANA zone naming the local day of the event

    @field_validator("occurred_at")
    @classmethod
    def _not_far_in_the_future(cls, value: datetime) -> datetime:
        """At most 24 h ahead of the server: a far-future time would win last-writer-wins for
        its habit and day, and would sort after every real edit. The past is never limited (a
        queue replayed after weeks offline is old). The 7-day back-date window is unrelated:
        it counts from the event's own day, see `project._habit_day`."""
        if value > server_now() + MAX_FUTURE:
            raise PydanticCustomError("occurred_at_in_future", _FUTURE)
        return value

    @field_validator("tz")
    @classmethod
    def _known_zone(cls, tz: str) -> str:
        if not is_valid_tz(tz):
            raise PydanticCustomError("unknown_tz", "المنطقة الزمنية غير معروفة")
        return tz

    @field_validator("payload")
    @classmethod
    def _storable(cls, payload: dict[str, Any]) -> dict[str, Any]:
        _check_storable(payload)
        return payload

    @model_validator(mode="after")
    def _projectable(self) -> "EventIn":
        """Reject at the door what could not be projected; `source` does not change validity."""
        try:
            intent = project_event(self, "web")
        except ProjectionError as exc:
            raise PydanticCustomError(exc.code, exc.message) from None
        if isinstance(intent, FocusSession | BreathSession):
            # the same 24 h cap as `occurred_at`: a far-future session time would poison the
            # day it is filed under and every ordering by time
            # (a start derived from the end is reported as the end's fault)
            limit = server_now() + MAX_FUTURE
            if self.payload.get("started_at") is not None and intent.started_at > limit:
                raise PydanticCustomError("started_at_in_future", _SESSION_FUTURE)
            if intent.ended_at > limit:
                raise PydanticCustomError("ended_at_in_future", _SESSION_FUTURE)
        return self


class EventBatch(BaseModel):
    """`POST /v1/events` body: at most 100 events (more is a 422, like any other bad body)."""

    events: Annotated[list[EventIn], Field(max_length=MAX_BATCH)]


class BatchResult(BaseModel):
    accepted: int  # new events stored
    duplicates: int  # events whose id was already stored: nothing changed for them


class StoredEvent(BaseModel):
    """An event as stored, with the server-side `received_at` that `GET /v1/events` pages by."""

    id: UUID
    device_id: UUID | None
    type: str
    payload: dict[str, Any]
    occurred_at: datetime
    tz: str
    received_at: datetime


class PullResult(BaseModel):
    events: list[StoredEvent]
    # the last event's `received_at`, or the `since` that was asked for when there is nothing new
    next_since: datetime | None
