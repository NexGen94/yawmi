"""Projection decisions: which row an event becomes. Pure: no I/O, no clock, no SQL.

`project_event` validates an event's payload and returns an *intent*: a plain value saying
which table gets which row (or `None` when the event is only stored in `events`). The store
executes intents; it makes no decisions of its own, so everything that can be wrong about a
projection is testable here without a database.

Payload shapes (unknown extra fields are ignored on legacy mobile payloads so that newer clients
keep working; the original payload is stored in `events` untouched):

* `habit_logged`  `{habit_code, status: done|skip|vacation, day?, value?}` (`value` is kept
  only for `done`)
* `habit_skipped` / `habit_vacation`  `{habit_code, day?}`  (the type decides the status)
* `focus_ended`   `{habit_code?, goal_ref?, started_at?, ended_at?, planned_minutes?,
  actual_minutes?, focus_rating?, next_step?}`
* `breath_ended`  `{pattern, started_at?, ended_at?, breaths_per_min?, duration_seconds?,
  completed?, feeling?: calmer|same|tense}`
* `meditation_ended` `{practice, started_at?, ended_at?, duration_seconds: 0..3600, completed?,
  feeling?: calmer|same|tense}`: a row of `breath_sessions` with `kind = 'meditation'`
* `journal_saved` `{day?, part: morning|evening, answers: MorningAnswers|EveningAnswers}`
* `mood_logged`   `{day?, score: 1..5, feelings?: str[<=6], activities?: str[<=12]}`
* `goal_task_set` `{task_id: UUID, done: bool}`
* `prefs_saved`   `{key, value}`: a synced preference, the newest change wins (prefs/synced.py)
* every other type is stored in `events` only and may carry any JSON object.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING, Annotated, Any, Literal, get_args
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StringConstraints,
    ValidationError,
    WithJsonSchema,
    model_validator,
)
from pydantic_core import PydanticCustomError

from yawmi.appointments.alerts import AlertMinutes, DueTime, as_time, time_without_day
from yawmi.domain.days import day_key
from yawmi.prefs.synced import PrefsSaved, synced_value
from yawmi.text import NoteText, StorableText

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from yawmi.events.models import EventIn

EventType = Literal[
    "habit_logged",
    "habit_skipped",
    "habit_vacation",
    "day_closed",
    "focus_started",
    "focus_ended",
    "breath_ended",
    "mood_logged",
    "confounder_tagged",
    "app_opened",
    "journal_saved",
    "goal_task_set",
    "task_saved",
    "meditation_ended",
    "prefs_saved",  # last: the clients compare the order with the OpenAPI list
]
EVENT_TYPES: tuple[str, ...] = get_args(EventType)

# A habit log may be back-dated by at most this many days, counted from the local day of the
# event itself (not from the server clock), so a queue replayed late still lands where it should.
MAX_BACKDATE_DAYS = 7

INVALID_PAYLOAD = "حمولة الحدث غير صالحة"
DAY_OUT_OF_WINDOW = "لا يمكن تعديل يوم يسبق يوم الحدث بأكثر من 7 أيام"
DAY_IN_FUTURE = "لا يمكن تسجيل يوم يلي يوم الحدث"
BREATH_LIMIT = "قيمة التنفّس خارج الحد الآمن"
SESSION_BOUNDS = "نهاية الجلسة تسبق بدايتها"


class ProjectionError(ValueError):
    """The event cannot be projected; `code` is machine-readable, `message` is Arabic."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


# --- value types shared by the envelope and the payloads --------------------------------------

EARLIEST = datetime(2000, 1, 1, tzinfo=UTC)
LATEST = datetime(2100, 1, 1, tzinfo=UTC)


def _iso_text_only(value: object) -> object:
    """Numbers are not ISO-8601: pydantic would read them as Unix timestamps."""
    if isinstance(value, bool | int | float):
        raise PydanticCustomError("datetime_not_iso", "الوقت يجب أن يكون نصاً بصيغة ISO 8601")
    return value


def _plausible(value: datetime) -> datetime:
    """Refuse years outside 2000..2099: they overflow UTC conversion or poison ordering."""
    if not EARLIEST <= value < LATEST:
        raise PydanticCustomError("datetime_out_of_range", "الوقت خارج النطاق المعقول")
    return value


Instant = Annotated[AwareDatetime, BeforeValidator(_iso_text_only), AfterValidator(_plausible)]

Code = Annotated[str, StringConstraints(min_length=1, max_length=64)]
Quantity = Annotated[
    Decimal,
    Field(ge=0, le=1_000_000, max_digits=12, decimal_places=4),
    WithJsonSchema({"type": "number", "minimum": 0, "maximum": 1_000_000}),
]
Minutes = Annotated[
    Decimal,
    Field(ge=0, le=100_000, max_digits=12, decimal_places=4),
    WithJsonSchema({"type": "number", "minimum": 0, "maximum": 100_000}),
]
PositiveRate = Annotated[
    Decimal,
    Field(gt=0, le=1000, max_digits=8, decimal_places=3),
    WithJsonSchema({"type": "number", "exclusiveMinimum": 0, "maximum": 1000}),
]
PositiveInt4 = Annotated[StrictInt, Field(gt=0, le=2_147_483_647)]
Rating = Annotated[StrictInt, Field(ge=1, le=5)]
Scale10 = Annotated[StrictInt, Field(ge=1, le=10)]
OutcomeCode = Annotated[str, StringConstraints(pattern=r"^G-[0-9a-f]{8}$")]


# --- payload schemas ---------------------------------------------------------------------------


class HabitLoggedPayload(BaseModel):
    habit_code: Code
    day: date | None = None
    value: Quantity | None = None
    # `missed` exists in the table but is written by the server, never sent by a client
    status: Literal["done", "skip", "vacation"]
    note: NoteText | None = None


class HabitMarkPayload(BaseModel):
    habit_code: Code
    day: date | None = None


class FocusStartedPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    planned_minutes: PositiveInt4
    goal_ref: Annotated[str, StringConstraints(min_length=1, max_length=64)] | None = None
    habit_code: Code | None = None
    plan_id: UUID | None = None


class FocusEndedPayload(BaseModel):
    habit_code: Code | None = None
    goal_ref: Annotated[str, StringConstraints(max_length=64)] | None = None
    started_at: Instant | None = None
    ended_at: Instant | None = None
    planned_minutes: PositiveInt4 | None = None
    actual_minutes: Minutes | None = None
    focus_rating: Rating | None = None
    next_step: Annotated[str, StringConstraints(max_length=500)] | None = None


# Breath safety limits, enforced on the server as defence in depth (design §7.5, §9.5 and
# controller ruling م5; the client enforces them first). `pattern` itself stays free text (R-5):
# only these codes are limited, `box`, `4-7-8` and any other code are not.
HOLD_TEST_MAX_SECONDS = 30  # §9.5: the optional breath-hold test stops by itself at 30 s
EXHALE_TEST_MAX_SECONDS = 60  # §9.5: the exhale-length test stops by itself at 60 s
NAMED_PATTERNS = frozenset({"calm", "focus", "sleep", "energize", "unwind", "prepare"})
NAMED_RATE_MIN = Decimal(5)  # §9.5: the six named patterns breathe 5 to 6.5 a minute
NAMED_RATE_MAX = Decimal("6.5")


def check_breath_limits(breath: "BreathEndedPayload") -> None:
    """Raise `ProjectionError("breath_limit")` for a value past a limit above."""
    seconds, rate = breath.duration_seconds, breath.breaths_per_min
    over = (
        (breath.pattern == "hold_test" and seconds is not None and seconds > HOLD_TEST_MAX_SECONDS)
        or (
            breath.pattern == "exhale_test"
            and seconds is not None
            and seconds > EXHALE_TEST_MAX_SECONDS
        )
        or (
            breath.pattern in NAMED_PATTERNS
            and rate is not None
            and not NAMED_RATE_MIN <= rate <= NAMED_RATE_MAX
        )
    )
    if over:
        raise ProjectionError("breath_limit", BREATH_LIMIT)


class BreathEndedPayload(BaseModel):
    # NOT NULL in the schema, so it cannot fall back to NULL like the other columns
    pattern: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    started_at: Instant | None = None
    ended_at: Instant | None = None
    breaths_per_min: PositiveRate | None = None
    duration_seconds: Annotated[StrictInt, Field(ge=0, le=10_000_000)] | None = None
    completed: StrictBool = True  # the column default
    # how the session felt, asked once after it; a closed set (the column's CHECK)
    feeling: Literal["calmer", "same", "tense"] | None = None


MEDITATION_MAX_SECONDS = 3600  # H-13 section 4: no calm session is longer than an hour


class MeditationEndedPayload(BaseModel):
    """A silent or guided calm session. `practice` is free text like a breath `pattern` (the closed
    set is the client's); the length is required, a session always has one."""

    practice: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    started_at: Instant | None = None
    ended_at: Instant | None = None
    duration_seconds: Annotated[StrictInt, Field(ge=0, le=MEDITATION_MAX_SECONDS)]
    completed: StrictBool = True
    feeling: Literal["calmer", "same", "tense"] | None = None


class MorningPriority(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    source_id: Annotated[str, StringConstraints(min_length=1, max_length=120)] | None = None
    goal_ref: Annotated[str, StringConstraints(min_length=1, max_length=64)] | None = None


class MorningAnswers(BaseModel):
    model_config = ConfigDict(extra="forbid")

    priorities: Annotated[list[MorningPriority], Field(max_length=3)] = Field(default_factory=list)
    planned_minutes: Annotated[StrictInt, Field(ge=0, le=1440)] | None = None
    enthusiasm: Annotated[str, StringConstraints(max_length=200)] | None = None
    gratitude: Annotated[
        list[Annotated[str, StringConstraints(min_length=1, max_length=200)]],
        Field(max_length=3),
    ] = Field(default_factory=list)
    note: Annotated[str, StringConstraints(max_length=2000)] | None = None


class EveningPriority(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    state: Literal["done", "open", "moved"]


class EveningAnswers(BaseModel):
    model_config = ConfigDict(extra="forbid")

    one_minute: StrictBool = False
    priorities: Annotated[list[EveningPriority], Field(max_length=3)] = Field(default_factory=list)
    calm: Scale10 | None = None
    distraction: Scale10 | None = None
    presence: Scale10 | None = None
    win: Annotated[str, StringConstraints(max_length=300)] | None = None
    win_outcome: OutcomeCode | None = None
    learned: Annotated[str, StringConstraints(max_length=300)] | None = None
    gratitude: Annotated[
        list[Annotated[str, StringConstraints(min_length=1, max_length=200)]],
        Field(max_length=3),
    ] = Field(default_factory=list)
    note: Annotated[str, StringConstraints(max_length=2000)] | None = None


class JournalSavedPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    day: date | None = None
    part: Literal["morning", "evening"]
    answers: MorningAnswers | EveningAnswers

    @model_validator(mode="before")
    @classmethod
    def _validate_answers_for_part(cls, data: object) -> object:
        if not isinstance(data, dict):
            return data
        part = data.get("part")
        answers = data.get("answers")
        if part == "morning" and not isinstance(answers, MorningAnswers):
            return {**data, "answers": MorningAnswers.model_validate(answers)}
        if part == "evening" and not isinstance(answers, EveningAnswers):
            return {**data, "answers": EveningAnswers.model_validate(answers)}
        return data


class MoodLoggedPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    day: date | None = None
    score: Rating
    feelings: Annotated[
        list[Annotated[str, StringConstraints(min_length=1, max_length=24)]],
        Field(max_length=6),
    ] = Field(default_factory=list)
    activities: Annotated[
        list[Annotated[str, StringConstraints(min_length=1, max_length=64)]],
        Field(max_length=12),
    ] = Field(default_factory=list)


def _task_title(text: str) -> str:
    text = text.strip()
    if not text:
        raise PydanticCustomError("title_blank", "العنوان مطلوب")
    return text


def _task_ref(text: str) -> str:
    if not text.strip():
        raise PydanticCustomError("ref_blank", "المعرّف لا يكون فراغاً")
    return text


def _task_day(value: date) -> date:
    if not EARLIEST.date() <= value < LATEST.date():
        raise PydanticCustomError("day_out_of_range", "اليوم خارج النطاق المعقول")
    return value


TaskTitle = Annotated[StorableText, Field(max_length=200), AfterValidator(_task_title)]
TaskRef = Annotated[StorableText, Field(min_length=1, max_length=128), AfterValidator(_task_ref)]
TaskDay = Annotated[date, AfterValidator(_task_day)]


class GoalTaskSetPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: UUID
    done: StrictBool


class TaskSavedPayload(BaseModel):
    """The whole task as the client holds it. `due_time` and `alert_minutes` (V2-P10) are the
    exception: a payload without the key keeps the stored value, since an older client knows
    nothing of them; `null` and `[]` clear them. Both need `due_day`."""

    task_id: UUID
    title: TaskTitle
    goal_ref: TaskRef | None = None
    due_day: TaskDay | None = None
    note: NoteText | None = None
    done: StrictBool
    archived: StrictBool = False
    due_time: DueTime | None = None
    alert_minutes: AlertMinutes | None = None

    @model_validator(mode="after")
    def _time_needs_a_day(self) -> "TaskSavedPayload":
        if self.due_day is None and (self.due_time is not None or self.alert_minutes):
            raise time_without_day()
        return self


# --- intents -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class HabitLog:
    """Upsert into `habit_logs` on `(habit_code, day)`: the newest `logged_at` wins, whatever
    the device kind, and `source` becomes the kind of that last writer (I-10)."""

    event_id: UUID
    habit_code: str
    day: date
    status: Literal["done", "skip", "vacation"]
    value: Decimal | None
    source: str
    logged_at: datetime
    note: str | None = None


@dataclass(frozen=True)
class FocusSession:
    """Insert into `focus_sessions` (id = the event id)."""

    event_id: UUID
    habit_code: str | None
    goal_ref: str | None
    day: date
    started_at: datetime
    ended_at: datetime
    planned_minutes: int | None
    actual_minutes: Decimal | None
    focus_rating: int | None
    next_step: str | None


@dataclass(frozen=True)
class BreathSession:
    """Insert into `breath_sessions` (id = the event id); `kind` says which practice it was."""

    event_id: UUID
    day: date
    started_at: datetime
    ended_at: datetime
    pattern: str
    breaths_per_min: Decimal | None
    duration_seconds: int | None
    completed: bool
    feeling: str | None = None
    kind: Literal["breath", "meditation"] = "breath"


@dataclass(frozen=True)
class JournalEntry:
    """Upsert into `journal_entries` on `(day, part)`: newest `logged_at` wins."""

    event_id: UUID
    day: date
    part: Literal["morning", "evening"]
    answers: dict[str, Any]
    logged_at: datetime


@dataclass(frozen=True)
class MoodLog:
    """Upsert into `mood_logs` on `(day)`: newest `logged_at` wins."""

    event_id: UUID
    day: date
    score: int
    feelings: list[str]
    activities: list[str]
    logged_at: datetime


@dataclass(frozen=True)
class GoalTaskMark:
    """Update `goal_tasks` on `id` when `logged_at >= done_logged_at`."""

    event_id: UUID
    task_id: UUID
    done: bool
    logged_at: datetime


@dataclass(frozen=True)
class TaskSaved:
    """Upsert into `goal_tasks` on `(user_id, id)` when `logged_at >= saved_logged_at`."""

    event_id: UUID
    task_id: UUID
    title: str
    goal_ref: str | None
    due_day: date | None
    note: str | None
    done: bool
    archived: bool
    logged_at: datetime
    due_time: time | None = None
    alert_minutes: tuple[int, ...] | None = None
    time_sent: bool = False  # the payload carried `due_time`; else the stored one stays
    alerts_sent: bool = False  # the payload carried `alert_minutes`


Intent = (
    HabitLog
    | FocusSession
    | BreathSession
    | JournalEntry
    | MoodLog
    | GoalTaskMark
    | TaskSaved
    | PrefsSaved
)


@dataclass(frozen=True)
class Planned:
    """One event of a batch with its position and its projection (`None`: events table only)."""

    index: int
    event: "EventIn"
    intent: Intent | None


# --- decisions ---------------------------------------------------------------------------------


def _parse[M: BaseModel](
    model: type[M], payload: dict[str, object], *, too_long_fields: tuple[str, ...] = ()
) -> M:
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        for err in exc.errors():
            if err["type"] == "string_too_long" and err["loc"] and err["loc"][0] in too_long_fields:
                raise ProjectionError("string_too_long", "النص أطول من الحد المسموح") from None
        raise ProjectionError("invalid_payload", INVALID_PAYLOAD) from None


def _habit_day(payload_day: date | None, event: "EventIn") -> date:
    """`payload.day` when given (within the back-date window), else the event's local day."""
    event_day = day_key(event.occurred_at, event.tz)
    if payload_day is None:
        return event_day
    if payload_day > event_day:
        raise ProjectionError("day_in_future", DAY_IN_FUTURE)
    if (event_day - payload_day).days > MAX_BACKDATE_DAYS:
        raise ProjectionError("day_out_of_window", DAY_OUT_OF_WINDOW)
    return payload_day


def _bounds(
    event: "EventIn", started_at: datetime | None, ended_at: datetime | None, span: timedelta | None
) -> tuple[datetime, datetime]:
    """Start and end of a session: the payload's, else derived from the event time and length."""
    end = ended_at if ended_at is not None else event.occurred_at
    if started_at is not None:
        start = started_at
    else:
        start = end - span if span is not None else end
    if start > end:
        raise ProjectionError("session_bounds", SESSION_BOUNDS)
    return start, end


# A synced preference is kept by its moment (the newest wins), so a device whose clock runs ahead
# would hold its key against every other device until that moment passed. Its moment is kept as
# the server's now plus this at most; the 24 h window of the other event types is unchanged.
PREFS_MAX_AHEAD = timedelta(minutes=5)


def _prefs_saved(event: "EventIn") -> PrefsSaved:
    try:
        key, value = synced_value(event.payload)
    except ValidationError:
        raise ProjectionError("invalid_payload", INVALID_PAYLOAD) from None
    # read through the module: the tests pin `models.server_now`
    from yawmi.events import models

    logged_at = min(event.occurred_at, models.server_now() + PREFS_MAX_AHEAD)
    return PrefsSaved(event_id=event.id, key=key, value=value, logged_at=logged_at)


def project_event(event: "EventIn", source: str) -> Intent | None:
    """Validate `event.payload` for its type and say which row it becomes, if any.

    `source` is the kind of the device that sent it (`iphone`, `watch` or `web`).
    """
    match event.type:
        case "habit_logged":
            logged = _parse(HabitLoggedPayload, event.payload, too_long_fields=("note",))
            return HabitLog(
                event_id=event.id,
                habit_code=logged.habit_code,
                day=_habit_day(logged.day, event),
                status=logged.status,
                # a skipped or vacation day has no amount, however the client filled the field
                value=logged.value if logged.status == "done" else None,
                source=source,
                logged_at=event.occurred_at,
                note=logged.note,
            )
        case "habit_skipped" | "habit_vacation":
            mark = _parse(HabitMarkPayload, event.payload)
            return HabitLog(
                event_id=event.id,
                habit_code=mark.habit_code,
                day=_habit_day(mark.day, event),
                status="skip" if event.type == "habit_skipped" else "vacation",
                value=None,
                source=source,
                logged_at=event.occurred_at,
            )
        case "focus_started":
            # no row of its own (the session is the `focus_ended` one), but the payload is the
            # published `FocusStartedPayload`: a malformed one is refused, not stored (M-13)
            _parse(FocusStartedPayload, event.payload)
            return None
        case "focus_ended":
            focus = _parse(FocusEndedPayload, event.payload)
            focus_span = (
                timedelta(minutes=float(focus.actual_minutes))
                if focus.actual_minutes is not None
                else None
            )
            start, end = _bounds(event, focus.started_at, focus.ended_at, focus_span)
            return FocusSession(
                event_id=event.id,
                habit_code=focus.habit_code,
                goal_ref=focus.goal_ref,
                day=day_key(start, event.tz),
                started_at=start,
                ended_at=end,
                planned_minutes=focus.planned_minutes,
                actual_minutes=focus.actual_minutes,
                focus_rating=focus.focus_rating,
                next_step=focus.next_step,
            )
        case "breath_ended":
            breath = _parse(BreathEndedPayload, event.payload)
            check_breath_limits(breath)
            breath_span = (
                timedelta(seconds=breath.duration_seconds)
                if breath.duration_seconds is not None
                else None
            )
            start, end = _bounds(event, breath.started_at, breath.ended_at, breath_span)
            return BreathSession(
                event_id=event.id,
                day=day_key(start, event.tz),
                started_at=start,
                ended_at=end,
                pattern=breath.pattern,
                breaths_per_min=breath.breaths_per_min,
                duration_seconds=breath.duration_seconds,
                completed=breath.completed,
                feeling=breath.feeling,
            )
        case "meditation_ended":
            meditation = _parse(MeditationEndedPayload, event.payload)
            m_start, m_end = _bounds(
                event,
                meditation.started_at,
                meditation.ended_at,
                timedelta(seconds=meditation.duration_seconds),
            )
            return BreathSession(
                event_id=event.id,
                day=day_key(m_start, event.tz),
                started_at=m_start,
                ended_at=m_end,
                pattern=meditation.practice,
                breaths_per_min=None,
                duration_seconds=meditation.duration_seconds,
                completed=meditation.completed,
                feeling=meditation.feeling,
                kind="meditation",
            )
        case "journal_saved":
            journal = _parse(JournalSavedPayload, event.payload)
            return JournalEntry(
                event_id=event.id,
                day=_habit_day(journal.day, event),
                part=journal.part,
                answers=journal.answers.model_dump(mode="json", exclude_none=True),
                logged_at=event.occurred_at,
            )
        case "mood_logged":
            mood = _parse(MoodLoggedPayload, event.payload)
            return MoodLog(
                event_id=event.id,
                day=_habit_day(mood.day, event),
                score=mood.score,
                feelings=list(mood.feelings),
                activities=list(mood.activities),
                logged_at=event.occurred_at,
            )
        case "goal_task_set":
            task_mark = _parse(GoalTaskSetPayload, event.payload)
            return GoalTaskMark(
                event_id=event.id,
                task_id=task_mark.task_id,
                done=task_mark.done,
                logged_at=event.occurred_at,
            )
        case "task_saved":
            saved = _parse(TaskSavedPayload, event.payload, too_long_fields=("note",))
            return TaskSaved(
                event_id=event.id,
                task_id=saved.task_id,
                title=saved.title,
                goal_ref=saved.goal_ref,
                due_day=saved.due_day,
                note=saved.note,
                done=saved.done,
                archived=saved.archived,
                logged_at=event.occurred_at,
                due_time=as_time(saved.due_time),
                alert_minutes=None if saved.alert_minutes is None else tuple(saved.alert_minutes),
                time_sent="due_time" in saved.model_fields_set,
                alerts_sent="alert_minutes" in saved.model_fields_set,
            )
        case "prefs_saved":
            return _prefs_saved(event)
        case _:
            return None


def plan(events: "Sequence[EventIn]", source: str) -> list[Planned]:
    """Project a whole batch, keeping each event's position (the store reports errors by it)."""
    return [Planned(i, event, project_event(event, source)) for i, event in enumerate(events)]


def habit_codes(planned: "Iterable[Planned]") -> set[str]:
    """Every habit code the intents refer to (they must exist in `habits`)."""
    codes: set[str] = set()
    for item in planned:
        if isinstance(item.intent, HabitLog | FocusSession) and item.intent.habit_code is not None:
            codes.add(item.intent.habit_code)
    return codes
