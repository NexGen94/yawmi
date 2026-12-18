"""C-56: a user's goal history is assembled on the `yawmi-assembly` pool, never on the loop thread.

`test_bounded_walks.py` proves the pool is bounded (F4), that the overview does not hold the loop
(O1, a heartbeat) and that both reads stay bounded at the row shapes (W2). This pins the other
caller: `build_goals`, behind `GET /v1/goals` and reached by the goal writes and the reminder
notices through the same `yawmi.goals.service.load_goals`. By thread identity, not timing, so a
slow machine cannot make it pass or fail.
"""

from __future__ import annotations

import threading
from typing import Any

import pytest
from test_bounded_walks import get, linked, world

from yawmi.goals import service


async def test_the_goal_assembly_runs_on_an_assembly_thread(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original = service.build_goals
    threads: list[str] = []

    def spy(*args: Any, **kwargs: Any) -> Any:
        threads.append(threading.current_thread().name)
        return original(*args, **kwargs)

    monkeypatch.setattr(service, "build_goals", spy)
    backend, page = await world()
    backend.today.habits.append(linked("h", page))
    response = await get(backend, "/v1/goals")
    assert response.status_code == 200, response.text
    assert len(threads) == 1 and threads[0].startswith("yawmi-assembly"), threads
