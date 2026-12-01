"""Outcome codes since migration 0010: `G-` and eight lowercase hex digits, nothing else.

The Python patterns (`habits/models.py`, `today/assemble.py`) and the references of a task
(`yawmi.goals.deps.require_goal_ref`) accept the one form, as the database check of
`yawmi.habits.outcome` and `yawmi.outcomes.code` does. A code has to exist to be a task's
reference.
"""

from datetime import date

import pytest
from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError

from yawmi.goals.deps import require_goal_ref
from yawmi.goals.rows import OutcomeRow
from yawmi.habits.models import OutcomeCode
from yawmi.today.assemble import is_outcome_code, outcome_order

CODES = TypeAdapter(OutcomeCode)
GOOD = ["G-00000001", "G-0000000c", "G-0a1b2c3d", "G-ffffffff", "G-00000000"]
BAD = ["O1", "O12", "G-123", "G-0A1B2C3D", "G-0a1b2c3d9", "g-0a1b2c3d", "X1", ""]


@pytest.mark.parametrize("code", GOOD)
def test_the_habit_outcome_accepts_the_codes_of_the_users_own_goals(code: str) -> None:
    assert CODES.validate_python(code) == code
    assert is_outcome_code(code)


@pytest.mark.parametrize("code", BAD)
def test_the_habit_outcome_refuses_anything_else_the_old_mirror_codes_included(code: str) -> None:
    with pytest.raises(ValidationError):
        CODES.validate_python(code)
    assert not is_outcome_code(code)


def test_the_overview_order_is_by_code() -> None:
    codes = ["G-bbbbbbbb", "G-0000000a", "G-aaaaaaaa", "G-00000002"]
    assert sorted(codes, key=outcome_order) == [
        "G-00000002",
        "G-0000000a",
        "G-aaaaaaaa",
        "G-bbbbbbbb",
    ]


class _Goals:
    def __init__(self, codes: list[str]) -> None:
        self._codes = codes

    async def outcomes(self) -> list[OutcomeRow]:
        return [OutcomeRow(c, "t", "tr", date(2035, 12, 31), "a", "active") for c in self._codes]

    async def cards(self) -> list[object]:
        return []

    async def milestones(self) -> list[object]:
        return []


async def test_a_task_may_name_an_outcome_that_exists() -> None:
    await require_goal_ref(_Goals(["G-0a1b2c3d"]), "G-0a1b2c3d")  # type: ignore[arg-type]


async def test_a_task_naming_an_outcome_that_does_not_exist_is_404() -> None:
    goals = _Goals(["G-0a1b2c3d"])
    with pytest.raises(HTTPException) as caught:
        await require_goal_ref(goals, "G-ffffffff")  # type: ignore[arg-type]
    assert caught.value.status_code == 404


async def test_an_old_mirror_code_is_no_reference_any_more() -> None:
    with pytest.raises(HTTPException) as caught:
        await require_goal_ref(_Goals([]), "O7")  # type: ignore[arg-type]
    assert caught.value.status_code == 404
