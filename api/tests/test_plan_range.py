"""No plan range is built in (W1, D-102): a goal date is any real ISO day from 2000 to 2099.

(A habit whose `end_day` precedes its `start_day` is refused with `end_before_start`: see
`test_habits_api.py`.)

The old rule accepted only one fixed span, the plan of one person. A public
product takes the dates of whoever signs up: past (2025), near and far (2035) alike, refusing only
what is not a date and what is beyond a sane absolute bound (the same one habits already use).
"""

from datetime import date

import pytest
from pydantic import ValidationError

from yawmi.goals.models import MilestoneIn, MilestonePatch, OutcomeIn, OutcomePatch
from yawmi.habits.models import FIRST_DAY, LAST_DAY
from yawmi.routes.goal_edits import MirrorMilestoneEdit

INSIDE = ["2000-01-01", "2025-06-15", "2026-10-30", "2032-01-01", "2035-03-04", "2099-12-31"]
OUTSIDE = ["1999-12-31", "2100-01-01", "1850-05-05", "3000-01-01"]
NOT_A_DATE = ["2026-02-30", "2026-13-01", "yesterday", "2026-1-1x", "", "31-12-2026"]


def _error_types(exc: ValidationError) -> set[str]:
    return {e["type"] for e in exc.errors()}


@pytest.mark.parametrize("day", INSIDE)
def test_a_big_goal_target_is_any_day_in_the_absolute_bound(day: str) -> None:
    assert OutcomeIn.model_validate({"title": "هدف", "target_date": day}).target_date == (
        date.fromisoformat(day)
    )
    assert OutcomePatch.model_validate({"target_date": day}).target_date == date.fromisoformat(day)


@pytest.mark.parametrize("day", OUTSIDE)
def test_a_big_goal_target_beyond_the_absolute_bound_is_refused(day: str) -> None:
    with pytest.raises(ValidationError) as caught:
        OutcomeIn.model_validate({"title": "هدف", "target_date": day})
    assert _error_types(caught.value) == {"target_date_out_of_range"}
    with pytest.raises(ValidationError) as patched:
        OutcomePatch.model_validate({"target_date": day})
    assert _error_types(patched.value) == {"target_date_out_of_range"}


@pytest.mark.parametrize("day", INSIDE)
def test_a_milestone_due_day_is_any_day_in_the_absolute_bound(day: str) -> None:
    assert MilestoneIn.model_validate({"title": "م", "due_date": day}).due_date == (
        date.fromisoformat(day)
    )
    assert MilestonePatch.model_validate({"due_date": day}).due_date == date.fromisoformat(day)
    assert MirrorMilestoneEdit.model_validate({"due_date": day}).due_date == (
        date.fromisoformat(day)
    )


@pytest.mark.parametrize("day", OUTSIDE)
def test_a_milestone_due_day_beyond_the_absolute_bound_is_refused(day: str) -> None:
    for model in (MilestoneIn, MilestonePatch, MirrorMilestoneEdit):
        payload = {"title": "م", "due_date": day} if model is MilestoneIn else {"due_date": day}
        with pytest.raises(ValidationError) as caught:
            model.model_validate(payload)
        assert _error_types(caught.value) == {"due_date_out_of_range"}, model.__name__


@pytest.mark.parametrize("day", NOT_A_DATE)
def test_a_value_that_is_not_a_real_iso_day_is_refused(day: str) -> None:
    for model, field in ((OutcomePatch, "target_date"), (MilestonePatch, "due_date")):
        with pytest.raises(ValidationError):
            model.model_validate({field: day})


def test_the_error_message_names_the_bound_not_one_persons_plan() -> None:
    with pytest.raises(ValidationError) as caught:
        MilestonePatch.model_validate({"due_date": "2100-01-01"})
    message = caught.value.errors()[0]["msg"]
    assert "2000-01-01" in message and "2099-12-31" in message
    assert "2026" not in message and "203" not in message


def test_the_absolute_bound_is_the_habits_bound() -> None:
    assert (FIRST_DAY, LAST_DAY) == (date(2000, 1, 1), date(2099, 12, 31))
