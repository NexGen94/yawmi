"""System habits for the tests: rows with `system = true` and `created_by = 'seed'`.

The app seeds none (W1, D-102): a fresh account starts empty. Rows of that kind still exist in
accounts that were seeded earlier, and the rules that protect them (only the anchor, the reminders
and the identity text change) stay, so the tests lay such rows down themselves, from this module.
The three habits are synthetic and generic: one yes/no, one duration, one count.
"""

from datetime import date
from typing import Any, Protocol
from uuid import UUID

from yawmi.db.tenant import OWNER_ID

SYSTEM_START = date(2026, 11, 1)

SYSTEM_HABITS: tuple[dict[str, Any], ...] = (
    {
        "code": "calm_session",
        "title_ar": "جلسة هدوء",
        "kind": "boolean",
        "unit": None,
        "target_per_period": 5,
        "period": "week",
    },
    {
        "code": "study_minutes",
        "title_ar": "دقائق الدراسة",
        "kind": "duration",
        "unit": "min",
        "target_per_period": 285,
        "period": "week",
    },
    {
        "code": "slow_breathing",
        "title_ar": "تنفّس بطيء",
        "kind": "count",
        "unit": "session",
        "target_per_period": 1,
        "period": "day",
    },
)

_COLUMNS = (
    "user_id",
    "code",
    "title_ar",
    "goal_ref",
    "outcome",
    "ac_ref",
    "kind",
    "unit",
    "target_per_period",
    "period",
    "schedule_kind",
    "weekday_mask",
    "every_n",
    "anchor_day",
    "anchor",
    "start_day",
    "end_day",
    "system",
    "created_by",
    "active",
)


def system_habit_row(habit: dict[str, Any]) -> dict[str, Any]:
    """Every column of `yawmi.habits` for one of `SYSTEM_HABITS`."""
    return {
        "goal_ref": None,
        "outcome": None,
        "ac_ref": None,
        "schedule_kind": "every_day",
        "weekday_mask": None,
        "every_n": None,
        "anchor_day": None,
        "anchor": "free",
        "start_day": SYSTEM_START,
        "end_day": None,
        "system": True,
        "created_by": "seed",
        "active": True,
        **habit,
    }


class _Executes(Protocol):
    async def execute(self, query: str, /, *args: Any) -> str: ...


async def insert_system_habits(
    conn: _Executes, codes: tuple[str, ...] | None = None, user_id: UUID = OWNER_ID
) -> int:
    """Write the system habits (all, or the named `codes`) for `user_id`, as the table owner.

    Idempotent: a habit that already exists is left as it is. Returns how many were asked for.
    """
    chosen = [h for h in SYSTEM_HABITS if codes is None or h["code"] in codes]
    marks = ", ".join(f"${i}" for i in range(1, len(_COLUMNS) + 1))
    sql = (
        f"INSERT INTO yawmi.habits ({', '.join(_COLUMNS)}) VALUES ({marks})"
        " ON CONFLICT (user_id, code) DO NOTHING"
    )
    for habit in chosen:
        row = {"user_id": user_id, **system_habit_row(habit)}
        await conn.execute(sql, *(row[c] for c in _COLUMNS))
    return len(chosen)
