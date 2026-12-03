"""The server's evaluation of the habit history rules of `yawmi.domain.habits`.

`yawmi.domain.habits` is the reference implementation: the committed vectors are generated from
it and TypeScript and Swift mirror it. This module is the server-only evaluation of the same
rules, with the same signatures. It is proven equal to the reference, byte for byte (floats bit
for bit, the same exception type and message), by `api/tests/test_walks_equivalence.py`. It is not
mirrored by the clients: they and the vectors follow the reference. A rule changes in the
reference first, then here.

Every server caller imports these names from here, never from `yawmi.domain.habits`
(`api/tests/test_walks_equivalence.py` scans for it).
"""

from datetime import date

from yawmi.domain.habits import (
    HabitSpec,
    _scheduled_days,
    adherence,
    challenge_progress,
    period_progress,
    streak,
    strength,
)

__all__ = [
    "adherence",
    "challenge_progress",
    "count_scheduled",
    "period_progress",
    "streak",
    "strength",
]


def count_scheduled(spec: HabitSpec, first: date, last: date) -> int:
    """How many days of `[first, last]` the habit is scheduled on."""
    return len(_scheduled_days(spec, first, last))
