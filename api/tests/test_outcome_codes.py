"""Outcome codes since migration 0005: O1..O12, and G-<8 hex> for an outcome created in the app.

The three Python patterns (`habits/models.py`, `routes/goal_tasks.py`, `today/assemble.py`) accept
both, as the database check of `yawmi.habits.outcome` does now. A G- code has to exist to be a
task's reference: unlike the twelve fixed codes it is not known in advance.
"""

from datetime import date

import pytest
from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError

from yawmi.goals.reader import OutcomeRow
from yawmi.habits.models import OutcomeCode
from yawmi.routes.goal_tasks import _require_ref
from yawmi.today.assemble import is_outcome_code, outcome_number, outcome_order

CODES = TypeAdapter(OutcomeCode)
GOOD = ["O1", "O12", "G-0a1b2c3d", "G-ffffffff"]
BAD = ["O0", "O13", "G-0A1B2C3D", "G-123", "G-0a1b2c3d9", "g-0a1b2c3d", "X1", ""]


@pytest.mark.parametrize("code", GOOD)
def test_the_habit_outcome_accepts_the_twelve_and_the_app_codes(code: str) -> None:
    assert CODES.validate_python(code) == code
    assert is_outcome_code(code)


@pytest.mark.parametrize("code", BAD)
def test_the_habit_outcome_refuses_anything_else(code: str) -> None:
    with pytest.raises(ValidationError):
        CODES.validate_python(code)
    assert not is_outcome_code(code)


def test_the_overview_order_is_o1_to_o12_then_the_app_codes() -> None:
    codes = ["G-bbbbbbbb", "O10", "G-aaaaaaaa", "O2"]
    assert sorted(codes, key=outcome_order) == ["O2", "O10", "G-aaaaaaaa", "G-bbbbbbbb"]
    assert outcome_number("G-aaaaaaaa") is None


class _Goals:
    def __init__(self, codes: list[str]) -> None:
        self._codes = codes

    async def outcomes(self) -> list[OutcomeRow]:
        return [OutcomeRow(c, "t", "tr", date(2035, 12, 31), "a", "active") for c in self._codes]

    async def cards(self) -> list[object]:
        return []

    async def milestones(self) -> list[object]:
        return []


async def test_a_task_may_name_one_of_the_twelve_without_a_lookup() -> None:
    await _require_ref(_Goals([]), "O7")  # type: ignore[arg-type]


async def test_a_task_may_name_an_app_outcome_that_exists() -> None:
    await _require_ref(_Goals(["G-0a1b2c3d"]), "G-0a1b2c3d")  # type: ignore[arg-type]


async def test_a_task_naming_an_app_outcome_that_does_not_exist_is_404() -> None:
    goals = _Goals(["G-0a1b2c3d"])
    with pytest.raises(HTTPException) as caught:
        await _require_ref(goals, "G-ffffffff")  # type: ignore[arg-type]
    assert caught.value.status_code == 404
