"""The shapes of an import: the normalized bundle, the preview, the run, and the 409 error.

A bundle names every record by the key it is matched on: an outcome by its external id, else
its code; a card or a milestone by its external id; a cycle by its number; a KPI by its code; a
reading by `(kpi_code, reading_date, source)`. A milestone names its cards by their external ids
and a card its outcomes by code. The preview shows one item per record of the bundle; its
`record_id` is the local key the record has (or will have, for an insert): an outcome's or a
KPI's code, a cycle's number, the uuid of a card, a milestone or a reading.

A conflict is resolved field by field with the key `"{table_name}:{record_id}:{field}"`.
"""

from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from yawmi.goals.changes_store import ChangeValue, TargetKind

ImportSource = Literal["mirror"]
PreviewAction = Literal["insert", "update", "skip", "conflict"]
ConflictResolution = Literal["keep_local", "take_import"]
ImportTable = Literal["outcomes", "cycles", "cards", "milestones", "kpis", "kpi_readings"]
ImportWarningCode = Literal[
    "unmatched_goal_ref",
    "missing_card_ref",
    "missing_outcome_ref",
    "missing_cycle_ref",
    "missing_kpi_ref",
]
OutcomeDomain = Literal["career", "health", "mind", "science"]

PREVIEW_ACTIONS: tuple[PreviewAction, ...] = ("insert", "update", "skip", "conflict")


class ImportConflictError(Exception):
    """The run cannot be applied or undone as asked (409): already applied or undone, not the
    latest applied run, a stale preview, or local edits since it was applied."""

    status_code: int = 409

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


# ---------------------------------------------------------------------------
# The bundle
# ---------------------------------------------------------------------------


class ImportOutcome(BaseModel):
    code: str
    title: str
    track: str
    target_date: date
    acceptance: str
    status: str = "active"
    domain: OutcomeDomain | None = None
    position: int = 0
    external_id: str | None = None


class ImportCycle(BaseModel):
    cycle_no: int
    stage_no: int
    start_date: date
    end_date: date
    review_start: date
    review_end: date
    theme: str
    gate: str


class ImportCard(BaseModel):
    external_id: str
    title: str
    status: str | None = None
    target_date: date | None = None
    next_step: str | None = None
    why: str | None = None
    position: int = 0
    outcome_codes: list[str] = Field(default_factory=list)


class ImportMilestone(BaseModel):
    external_id: str
    title: str
    outcome_code: str | None = None
    cycle_no: int | None = None
    due_date: date | None = None
    done: bool = False
    criterion: str | None = None
    evidence: str | None = None
    card_external_ids: list[str] = Field(default_factory=list)


class ImportKpi(BaseModel):
    code: str
    name: str
    unit: str
    direction: str
    target: Decimal | None = None
    target_low: Decimal | None = None
    target_high: Decimal | None = None
    frequency: str
    goal_code: str | None = None


class ImportKpiReading(BaseModel):
    kpi_code: str
    reading_date: date
    value: Decimal
    source: str = "manual"


class ImportGoalEdit(BaseModel):
    """A goal edit made in the source's mode, carried over as one `yawmi.goal_changes` row when
    the run is applied (its value is already in the bundle's record)."""

    target_kind: TargetKind
    target_ref: str = Field(description="رمز المخرج أو المعرّف الخارجي للبطاقة أو المحطة")
    field: str
    old_value: ChangeValue
    new_value: ChangeValue
    note: str


def _duplicates(keys: list[object]) -> list[object]:
    return [key for key, n in Counter(keys).items() if n > 1]


class ImportBundle(BaseModel):
    outcomes: list[ImportOutcome] = Field(default_factory=list)
    cycles: list[ImportCycle] = Field(default_factory=list)
    cards: list[ImportCard] = Field(default_factory=list)
    milestones: list[ImportMilestone] = Field(default_factory=list)
    kpis: list[ImportKpi] = Field(default_factory=list)
    kpi_readings: list[ImportKpiReading] = Field(default_factory=list)
    goal_edits: list[ImportGoalEdit] = Field(default_factory=list)

    @model_validator(mode="after")
    def _one_record_per_key(self) -> Self:
        keys: dict[str, list[object]] = {
            "outcomes": [o.code for o in self.outcomes],
            "outcomes.external_id": [o.external_id for o in self.outcomes if o.external_id],
            "cycles": [c.cycle_no for c in self.cycles],
            "cards": [c.external_id for c in self.cards],
            "milestones": [m.external_id for m in self.milestones],
            "kpis": [k.code for k in self.kpis],
            "kpi_readings": [(r.kpi_code, r.reading_date, r.source) for r in self.kpi_readings],
        }
        for name, values in keys.items():
            if dup := _duplicates(values):
                raise ValueError(f"duplicate {name} in the bundle: {dup}")
        return self


# ---------------------------------------------------------------------------
# Preview and run
# ---------------------------------------------------------------------------


class ImportWarning(BaseModel):
    code: ImportWarningCode
    table_name: str = Field(description="الجدول الذي فيه المرجع")
    record: str | None = Field(description="السجل الذي يحمل المرجع، إن وُجد")
    ref: str = Field(description="المرجع الذي لم يُعثر على مقابله")
    message: str


class ImportPreviewItem(BaseModel):
    table_name: ImportTable
    record_id: str
    external_id: str | None
    action: PreviewAction
    changed_fields: list[str] = Field(description="الحقول التي يغيّرها الاستيراد")
    conflict_fields: list[str] = Field(description="الحقول المعدَّلة محلياً والمتغيّرة في المصدر")


class ImportPreviewOut(BaseModel):
    run_id: UUID
    source: ImportSource
    started_at: datetime
    items: list[ImportPreviewItem]
    counts: dict[str, int]
    warnings: list[ImportWarning]

    def record_id(self, table_name: ImportTable, external_id: str) -> str:
        """The local key of the record with this external id (or code) in the preview."""
        for item in self.items:
            if item.table_name == table_name and item.external_id == external_id:
                return item.record_id
        raise KeyError((table_name, external_id))

    def milestone_record_id(self, external_id: str) -> str:
        return self.record_id("milestones", external_id)


class ImportApplyIn(BaseModel):
    resolutions: dict[str, ConflictResolution] = Field(
        default_factory=dict,
        description="حل كل تعارض بالمفتاح table_name:record_id:field؛ الغائب يبقي القيمة المحلية",
    )


class ImportRunOut(BaseModel):
    """A run and how many records it inserts, updates, skips or leaves in conflict (once
    applied: what it did; a conflict whose every field was taken from the import counts as an
    update)."""

    id: UUID
    source: ImportSource
    started_at: datetime
    applied_at: datetime | None
    undone_at: datetime | None
    counts: dict[str, int]


def count_actions(actions: list[str]) -> dict[str, int]:
    found = Counter(actions)
    return {action: found.get(action, 0) for action in PREVIEW_ACTIONS}
