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


def payload_number_stats(payload: Any) -> tuple[int, int]:
    """One walk over `payload`: how the stored text differs in size, and its longest number.

    Returns `(growth, longest)`. `growth` is the number of bytes the text Postgres prints
    (`payload::text`) is longer than the text `dump_payload` writes, negative when shorter;
    `longest` is the length in characters of the longest number as Postgres prints it.

    This runs on the event loop that every user shares, before any per-user check, so it does
    the least work that is still exact:
    - `json.dumps` writes a finite float with `float.__repr__`, so `repr` is read once per float
      and not dumped again;
    - a float whose `repr` has no exponent is already in plain decimal and prints the same, but
      for `-0.0` (written with a sign, printed as `0.0`, one byte less);
    - only a float written with an exponent is turned into a `Decimal` (`1e+16` is 17 characters
      when printed, `1.2345678901234568e+16` is 22 written and 17 printed);
    - an integer prints as it is written.
    """
    growth = 0
    longest = 0
    stack = [payload]
    while stack:
        item = stack.pop()
        if isinstance(item, float):
            written = float.__repr__(item)
            if "e" in written:
                printed = len(format(Decimal(written), "f"))
                growth += printed - len(written)
            elif written == "-0.0":
                printed = 3
                growth -= 1
            else:
                printed = len(written)
            longest = max(longest, printed)
        elif isinstance(item, dict):
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
        elif isinstance(item, int) and not isinstance(item, bool):
            longest = max(longest, len(str(item)))
    return growth, longest


def jsonb_text_bytes(payload: dict[str, Any]) -> int:
    """The bytes of the text Postgres prints for the stored payload (`payload::text`).

    That is `dump_payload` with every float written as Postgres prints it (see
    `payload_number_stats`); the page bound of `GET /v1/events` and the 16 KiB payload limit use
    this measure.
    """
    written = len(dump_payload(payload).encode("utf-8"))
    return written + payload_number_stats(payload)[0]


# A payload written at more than twice the limit is refused without measuring its numbers: the
# stored text is never much shorter than the written one (the most a float gives back is 5 of
# its 22 characters, `-0.0` 1 of 4), so over twice the limit as written is over it as stored.
_REFUSE_WRITTEN_BYTES = 2 * MAX_PAYLOAD_BYTES
_TOO_LARGE = "حمولة الحدث أكبر من الحد المسموح"


def _check_storable(payload: dict[str, Any]) -> None:
    """Refuse what Postgres cannot store: NUL characters, lone surrogates, NaN/Infinity, size.

    All of them would otherwise surface as a driver error (a 500) at insert time. The order is
    the cheapest refusal first: text, then the size as written, then one walk over the numbers.
    """
    check_text(payload, "payload_text_invalid", PAYLOAD_TEXT_INVALID)
    try:
        written = len(dump_payload(payload).encode("utf-8"))
    except PayloadNotJson:
        raise PydanticCustomError("payload_not_finite", _NOT_FINITE) from None
    if written > _REFUSE_WRITTEN_BYTES:
        raise PydanticCustomError("payload_too_large", _TOO_LARGE)
    growth, longest = payload_number_stats(payload)
    if longest > limits.MAX_PAYLOAD_NUMBER_CHARS:
        raise PydanticCustomError("payload_number_too_long", "الحمولة تحوي رقماً أطول من المسموح")
    if written + growth > MAX_PAYLOAD_BYTES:
        raise PydanticCustomError("payload_too_large", _TOO_LARGE)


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
