"""API shapes of the goals read model (design §7.4 and §7.6).

`GoalsOut` is the whole picture of the plan: outcomes, cycles, milestones and cards, read from
the user's own tables with the habits, tasks and indicators laid over them. A user with no goals
gets empty lists.
"""

import math
from datetime import date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    model_validator,
)
from pydantic_core import PydanticCustomError

from yawmi.appointments.alerts import AlertMinutes, DueTime, time_without_day
from yawmi.habits.models import FIRST_DAY, LAST_DAY, Day, Ref, Title
from yawmi.paging import PagedList
from yawmi.text import NoteText, StorableText
from yawmi.today.assemble import CardHabit, MilestoneOut

IndicatorSource = Literal["milestones", "linked_habits", "tasks"]
IndicatorDisplay = Literal["ring", "bar", "number", "sparkline"]


class GoalIndicatorValue(BaseModel):
    """The indicator of an outcome or a card, computed (design §9.3).

    `value` and `target` are the numbers the display shows («2 من 5»): done and total for
    milestones and tasks (a stored target replaces the total), a percentage of 100 for linked
    habits. `completion` is 0 to 1. Both are `null` when there is nothing to measure yet.
    """

    source: IndicatorSource
    value: float | None
    target: float | None
    completion: float | None
    display: IndicatorDisplay = "ring"
    custom: bool = Field(default=False, description="مخزَّن بتخصيص من المستخدم لا افتراضي")


class KpiLatest(BaseModel):
    day: date
    value: float


class KpiOut(BaseModel):
    code: str
    name: str
    unit: str
    direction: str
    target: float | None
    frequency: str
    latest: KpiLatest | None


class CycleOut(BaseModel):
    cycle_no: int
    stage_no: int
    start_date: date
    end_date: date
    review_start: date
    review_end: date
    theme: str
    gate: str


class MilestoneFull(BaseModel):
    page_id: str
    title: str
    outcome_code: str | None
    card_page_ids: list[str]
    cycle_no: int | None
    due_date: date | None
    done: bool
    criterion: str | None
    evidence: str | None
    updated_at: datetime | None
    overdue_days: int | None = Field(description="أيام التأخر عن الموعد لمحطة مفتوحة فات موعدها")


class CardFull(BaseModel):
    page_id: str
    title: str
    status: str | None
    outcome_codes: list[str]
    target_date: date | None = Field(description="التاريخ المستهدف للبطاقة")
    next_step: str | None = Field(description="الخطوة التالية")
    why: str | None = Field(default=None, description="سبب البطاقة")
    updated_at: datetime | None
    habits: list[CardHabit]
    habits_adherence_avg: float | None
    milestones_total: int
    milestones_done: int
    tasks_total: int
    tasks_done: int
    indicator: GoalIndicatorValue


class GoalAggregateChild(BaseModel):
    """A small goal (card) inside a big goal's roll-up (H-11)."""

    child_ref: str
    weight: float
    completion: float | None


class GoalAggregate(BaseModel):
    """Weighted roll-up of a big goal's small goals (H-11, L-10 Q2/Q3/Q4)."""

    completion: float | None = Field(
        description="المتوسط المرجّح لإنجاز الأهداف الصغيرة المقيسة، أو null بلا مقياس"
    )
    weighted: bool = Field(description="صحيح متى حُمِّل أحد الأبناء وزناً مخصّصاً غير 1")
    children_counted: int = Field(description="عدد الأبناء المقيسين الداخلين في المتوسط")
    children_total: int = Field(description="إجمالي الأبناء المرتبطين بالهدف الكبير")
    measured: int = Field(description="عدد الأبناء المقيسين (يساوي children_counted)")
    unmeasured: int = Field(description="عدد الأبناء بلا مقياس أو بعادات مرتبطة وحدها")
    children: list[GoalAggregateChild] = Field(
        description="الأبناء بترتيب البطاقات (العنوان ثم المعرّف)، لكلّ وزنُه وإنجازه"
    )


class GoalOutcome(BaseModel):
    code: str
    title: str
    track: str
    target_date: date
    acceptance: str
    status: str
    description: str | None = None
    domain: str | None = None
    milestones_total: int
    milestones_done: int
    milestones_due: int = Field(description="محطاتها التي حان موعدها حتى اليوم")
    completion: float | None = Field(description="المحطات المنجزة ÷ كلها، أو null بلا محطات")
    aggregate: GoalAggregate = Field(
        description="التقدّم المجمَّع من الأهداف الصغيرة (البطاقات)، مع إبقاء completion كما هو"
    )
    next_milestone: MilestoneOut | None
    habits: list[CardHabit]
    indicator: GoalIndicatorValue
    kpis: list[KpiOut]


class LocalOutcomeOut(BaseModel):
    """A local outcome as stored, after a direct write (`POST /v1/outcomes`, `PATCH /v1/outcomes/{code}`)."""

    code: str
    title: str
    track: str
    target_date: date
    acceptance: str
    status: str
    description: str | None = None
    domain: str | None
    position: int


class GoalsOut(BaseModel):
    outcomes: list[GoalOutcome]
    cycles: list[CycleOut]
    milestones: list[MilestoneFull]
    cards: list[CardFull]


class PaceReading(BaseModel):
    day: date
    value: float


class PaceOut(BaseModel):
    """The pace line of an outcome (design §9.4); `days_left` is negative after the due day."""

    basis: Literal["kpi", "milestones"]
    kpi_code: str | None
    unit: str | None
    start_day: date
    start_value: float
    due_day: date
    target_value: float
    today: date
    current_value: float | None
    expected_today: float
    projected_end: float | None
    on_pace: bool | None
    days_left: int
    readings: list[PaceReading]


class GoalTaskIn(BaseModel):
    """A task of a goal: the user's own small list, (design §13.1, ruling 2)."""

    model_config = ConfigDict(extra="forbid")

    title: Title
    due_day: Day | None = None


class GoalTaskPatch(BaseModel):
    """The fields to change, at least one. `due_day: null` clears the due day. No deletion:
    `archived` closes a task, and an archived task leaves the totals."""

    model_config = ConfigDict(extra="forbid")

    title: Title = None  # type: ignore[assignment]
    due_day: Day | None = None
    done: StrictBool = None  # type: ignore[assignment]
    archived: StrictBool = None  # type: ignore[assignment]
    position: StrictInt = Field(default=None, ge=0, le=100_000)  # type: ignore[assignment]


class GoalTaskOut(BaseModel):
    id: UUID
    goal_ref: str | None
    title: str
    due_day: date | None
    done_at: datetime | None
    position: int
    archived: bool
    note: str | None = None
    overdue_days: int | None = None
    due_time: str | None = Field(default=None, description="HH:mm محلياً في يوم الاستحقاق")
    alert_minutes: list[int] = Field(
        default_factory=list, description="تنبيهان على الأكثر، بالدقائق قبل الوقت (V2-P10)"
    )


class GoalTaskList(PagedList):
    items: list[GoalTaskOut]


class TaskIn(BaseModel):
    """A task (standalone or attached to a goal) created on `POST /v1/tasks`."""

    model_config = ConfigDict(extra="forbid")

    title: Title
    due_day: Day | None = None
    goal_ref: Ref | None = None
    note: NoteText | None = None
    due_time: DueTime | None = None
    alert_minutes: AlertMinutes = Field(default_factory=list)

    @model_validator(mode="after")
    def _time_needs_a_day(self) -> Self:
        if self.due_day is None and (self.due_time is not None or self.alert_minutes):
            raise time_without_day()
        return self


class TaskPatch(BaseModel):
    """Fields to edit on `PATCH /v1/tasks/{task_id}`; `null` clears optional fields."""

    model_config = ConfigDict(extra="forbid")

    title: Title = None  # type: ignore[assignment]
    due_day: Day | None = None
    goal_ref: Ref | None = None
    note: NoteText | None = None
    done: StrictBool = None  # type: ignore[assignment]
    archived: StrictBool = None  # type: ignore[assignment]
    position: StrictInt = Field(default=None, ge=0, le=100_000)  # type: ignore[assignment]
    due_time: DueTime | None = None
    alert_minutes: AlertMinutes = None  # type: ignore[assignment]


# ---------------------------------------------------------------------------
# Direct writes to the goal tables
# ---------------------------------------------------------------------------

# A goal date is any real ISO day inside the same absolute bound habits use (2000-01-01 to
# 2099-12-31): no plan range is built in, because every user has their own plan.
DUE_OUT_OF_RANGE = "الموعد خارج النطاق المقبول (2000-01-01 إلى 2099-12-31)"
TARGET_OUT_OF_RANGE = "التاريخ المستهدف خارج النطاق المقبول (2000-01-01 إلى 2099-12-31)"
TEXT_BLANK = "النص مطلوب"
DOMAINS = ("career", "health", "mind", "science")


def _due(day: date) -> date:
    if not FIRST_DAY <= day <= LAST_DAY:
        raise PydanticCustomError("due_date_out_of_range", DUE_OUT_OF_RANGE)
    return day


def _target(day: date) -> date:
    if not FIRST_DAY <= day <= LAST_DAY:
        raise PydanticCustomError("target_date_out_of_range", TARGET_OUT_OF_RANGE)
    return day


def _required(text: str) -> str:
    text = text.strip()
    if not text:
        raise PydanticCustomError("text_blank", TEXT_BLANK)
    return text


def _blank_is_none(text: str) -> str | None:
    return text.strip() or None


PlanDue = Annotated[date, AfterValidator(_due)]
PlanTarget = Annotated[date, AfterValidator(_target)]
RequiredText = Annotated[StorableText, Field(max_length=200), AfterValidator(_required)]
LongText = Annotated[StorableText, Field(max_length=2000), AfterValidator(_required)]
StatusText = Annotated[StorableText, Field(max_length=100), AfterValidator(_required)]
# blank text is no text: «  » is stored as null
FreeText = Annotated[StorableText, Field(max_length=2000), AfterValidator(_blank_is_none)]
EvidenceText = Annotated[StorableText, Field(max_length=500), AfterValidator(_blank_is_none)]
GoalCode = Annotated[StorableText, Field(min_length=1, max_length=64)]
PageRef = Annotated[StorableText, Field(min_length=1, max_length=128)]
Domain = Literal["career", "health", "mind", "science"]
CycleNo = Annotated[StrictInt, Field(ge=1, le=32767)]
Position = Annotated[StrictInt, Field(ge=0, le=100_000)]
OutcomeCodes = Annotated[list[GoalCode], Field(max_length=12)]
CardRefs = Annotated[list[PageRef], Field(max_length=50)]

_LOCAL_WRITE = ConfigDict(extra="forbid")


class OutcomeIn(BaseModel):
    """Body of `POST /v1/outcomes` (user-created custom big goal, `G-<8 hex>`)."""

    model_config = _LOCAL_WRITE

    title: Title
    description: FreeText | None = None
    target_date: PlanTarget
    domain: Domain | None = None


class OutcomePatch(BaseModel):
    """At least one field. Nothing else of an outcome changes here: no code, no deletion
    (closing is by `status`); `domain: null` and `description: null` clear those fields."""

    model_config = _LOCAL_WRITE

    title: Title = None  # type: ignore[assignment]
    track: RequiredText = None  # type: ignore[assignment]
    target_date: PlanTarget = None  # type: ignore[assignment]
    acceptance: LongText = None  # type: ignore[assignment]
    description: FreeText | None = None
    status: StatusText = None  # type: ignore[assignment]
    domain: Domain | None = None
    position: Position = None  # type: ignore[assignment]


class CardIn(BaseModel):
    """A new local card. `outcome_codes` are codes of local outcomes; `why` is kept as written."""

    model_config = _LOCAL_WRITE

    title: Title
    status: StatusText | None = None
    target_date: PlanTarget | None = None
    next_step: FreeText | None = None
    why: FreeText | None = None
    outcome_codes: OutcomeCodes = Field(default_factory=list)


class CardPatch(BaseModel):
    """The fields of a local card (§4); `null` clears an optional one. No deletion: a card
    closes by its `status`."""

    model_config = _LOCAL_WRITE

    title: Title = None  # type: ignore[assignment]
    status: StatusText | None = None
    target_date: PlanTarget | None = None
    next_step: FreeText | None = None
    why: FreeText | None = None
    outcome_codes: OutcomeCodes = None  # type: ignore[assignment]


class MilestoneIn(BaseModel):
    """A new local milestone. `card_page_ids` are page ids of local cards, `cycle_no` a local
    cycle, `due_date` any day from 2000-01-01 to 2099-12-31."""

    model_config = _LOCAL_WRITE

    title: Title
    outcome_code: GoalCode | None = None
    cycle_no: CycleNo | None = None
    due_date: PlanDue | None = None
    done: StrictBool = False
    criterion: FreeText | None = None
    evidence: EvidenceText | None = None
    card_page_ids: CardRefs = Field(default_factory=list)


class MilestonePatch(BaseModel):
    """The fields of a local milestone (§4); `null` clears an optional one. No deletion: a
    milestone closes with `done`."""

    model_config = _LOCAL_WRITE

    title: Title = None  # type: ignore[assignment]
    done: StrictBool = None  # type: ignore[assignment]
    due_date: PlanDue | None = None
    criterion: FreeText | None = None
    evidence: EvidenceText | None = None
    outcome_code: GoalCode | None = None
    cycle_no: CycleNo | None = None
    card_page_ids: CardRefs = None  # type: ignore[assignment]


def _number_only(value: object) -> object:
    if isinstance(value, bool | str):
        raise PydanticCustomError("weight_type", "الوزن يجب أن يكون رقماً")
    return value


def _finite_weight(value: float) -> float:
    if not math.isfinite(value):
        raise PydanticCustomError("weight_not_finite", "الوزن يجب أن يكون رقماً منتهياً")
    return value


ChildWeight = Annotated[
    float,
    BeforeValidator(_number_only),
    Field(gt=0, le=100, allow_inf_nan=False, description="وزن الهدف الصغير في (0, 100]"),
    AfterValidator(_finite_weight),
]


class ChildWeightIn(BaseModel):
    """Body of `PUT /v1/goals/{parent_ref}/children/{child_ref}`."""

    model_config = ConfigDict(extra="forbid")

    weight: ChildWeight


class ChildWeightOut(BaseModel):
    """Stored weight of a child card under a big goal."""

    parent_ref: str
    child_ref: str
    weight: float
