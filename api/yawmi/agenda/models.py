"""The shapes of `GET /v1/calendar`: one item shape for every kind, and the range it covers."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

ItemKind = Literal[
    "task", "habit", "milestone", "focus", "breath", "meditation", "journal", "appointment"
]
ItemStatus = Literal[
    "open", "done", "skip", "vacation", "missed", "none", "running", "stopped", "written"
]

# the order of the kinds inside one moment (and the order `kinds` is validated against)
KINDS: tuple[ItemKind, ...] = (
    "habit",
    "task",
    "milestone",
    "journal",
    "focus",
    "breath",
    "meditation",
    "appointment",  # V2-P10
)
KIND_RANK: dict[str, int] = {kind: rank for rank, kind in enumerate(KINDS)}


class ItemCategory(BaseModel):
    id: UUID
    name_ar: str


class CalendarItem(BaseModel):
    kind: ItemKind
    id: str = Field(description="ثابت داخل الرد وأصلي عبر الأيام: `kind:source_ref:day`")
    day: date
    start: str | None = Field(description="ساعة الحائط المحلية HH:MM أو null لغير الموقوت")
    end: str | None = Field(description="ساعة الحائط المحلية HH:MM أو null")
    title: str
    status: ItemStatus = Field(
        description=(
            "مهمة ومحطة: open أو done؛ عادة: done أو skip أو vacation أو none (يوم بلا سجل) "
            "أو missed (سجل فائت مخزَّن، لا يُحسب)؛ تركيز: done أو running؛ "
            "تنفّس وتأمل: done أو stopped؛ يومية: written؛ موعد: open"
        )
    )
    part: Literal["morning", "evening"] | None
    minutes: int | None = Field(description="دقائق جلسة التركيز أو التنفّس أو التأمل")
    category: ItemCategory | None
    goal_ref: str | None
    source_ref: str | None = Field(
        description="رمز العادة أو معرّف المهمة أو الجلسة أو المحطة أو الموعد"
    )
    rest: bool = Field(
        default=False,
        description=(
            "عادة في يوم الراحة الأسبوعي الساري في يومها، وهي عادة بناء جدولها «كل يوم» "
            "(عادة الامتناع والعادة بأيام مسمّاة بلا راحة)؛ false لغير العادات. لا يغيّر `status`"
        ),
    )


class CalendarOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_: date = Field(alias="from")
    to: date
    tz: str = Field(description="المنطقة الزمنية للمستخدم التي رُسمت بها ساعات الحائط")
    week_start: Literal["sat", "sun", "mon"]
    days: int = Field(description="عدد أيام المدى، لرسم الشبكة قبل العناصر")
    rest_days: list[date] = Field(
        default_factory=list,
        description=(
            "أيام المدى التي هي يوم الراحة الأسبوعي الساري فيها: كل تغيير يسري من يومه فلا يتبدّل "
            "يوم مضى، وبلا تغيير الجمعة"
        ),
    )
    items: list[CalendarItem]
