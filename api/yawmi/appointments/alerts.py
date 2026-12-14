"""The alerts an appointment or a task carries, and a task's due time (V2-P10).

Apple style: a first and a second alert, each a number of minutes before the start (0 is at the
time); a custom duration is any whole number of minutes up to four weeks. This module imports no
other part of the app, so the event payloads can use it.
"""

from datetime import time
from typing import Annotated

from pydantic import AfterValidator, Field, StrictInt
from pydantic_core import PydanticCustomError

MAX_ALERTS = 2
MAX_ALERT_MINUTES = 40_320  # four weeks, the longest custom alert (migration 0025)

_ALERTS_REPEATED = "التنبيهان متطابقان"
_TIME_WITHOUT_DAY = "الوقت والتنبيه يحتاجان يوم الاستحقاق"


def _distinct(alerts: list[int]) -> list[int]:
    if len(set(alerts)) != len(alerts):
        raise PydanticCustomError("alerts_repeated", _ALERTS_REPEATED)
    return alerts


AlertMinute = Annotated[
    StrictInt, Field(ge=0, le=MAX_ALERT_MINUTES, description="دقائق قبل الموعد؛ 0 في وقته")
]
AlertMinutes = Annotated[
    list[AlertMinute],
    Field(max_length=MAX_ALERTS, description="تنبيهان على الأكثر، مختلفان"),
    AfterValidator(_distinct),
]
"""Up to two distinct alerts, each 0..40320 minutes before."""

DueTime = Annotated[
    str,
    Field(
        pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$",
        max_length=5,
        description="HH:mm محلياً في يوم الاستحقاق",
    ),
]


def time_without_day() -> PydanticCustomError:
    return PydanticCustomError("time_without_day", _TIME_WITHOUT_DAY)


def as_time(text: str | None) -> time | None:
    """`HH:MM` as a `time` for the database, or `None`."""
    return None if text is None else time.fromisoformat(text)


def as_clock(value: time | None) -> str | None:
    """A stored `time` as `HH:MM`, or `None`."""
    return None if value is None else value.strftime("%H:%M")
