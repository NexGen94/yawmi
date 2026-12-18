"""A task's due time and its two alerts (V2-P10), on the REST routes and through `task_saved`.

Both backends run the same tests; every test is a user of its own (`world_harness`). A key the
`task_saved` payload does not carry keeps the stored value (an older client knows nothing of it);
an explicit `null` or `[]` clears it. A task without a due day has no time and no alert.
"""

from typing import Any
from uuid import uuid4

import pytest
from world_harness import Me, event

pytestmark = pytest.mark.asyncio(loop_scope="module")


async def new_task(me: Me, **fields: Any) -> dict[str, Any]:
    resp = await me.send("POST", "/v1/tasks", title="مهمة", **fields)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def stored(me: Me, task_id: str) -> dict[str, Any]:
    resp = await me.get("/v1/tasks", status="all", include_archived=True)
    assert resp.status_code == 200, resp.text
    return next(t for t in resp.json()["items"] if t["id"] == task_id)


def saved(task_id: str, at: str, **fields: Any) -> dict[str, Any]:
    payload = {"task_id": task_id, "title": "محفوظة", "done": False, **fields}
    return event("task_saved", payload, at)


async def test_a_task_carries_a_time_and_two_alerts(me: Me) -> None:
    made = await new_task(me, due_day="2026-11-12", due_time="09:30", alert_minutes=[0, 15])
    assert (made["due_time"], made["alert_minutes"]) == ("09:30", [0, 15])
    got = await stored(me, made["id"])
    assert (got["due_time"], got["alert_minutes"]) == ("09:30", [0, 15])
    plain = await new_task(me)
    assert (plain["due_time"], plain["alert_minutes"]) == (None, [])


@pytest.mark.parametrize(
    "bad",
    [
        {"due_time": "09:30"},  # a time without a day
        {"alert_minutes": [0]},  # an alert without a day
        {"due_day": "2026-11-12", "alert_minutes": [0, 5, 10]},
        {"due_day": "2026-11-12", "alert_minutes": [5, 5]},
        {"due_day": "2026-11-12", "alert_minutes": [-1]},
        {"due_day": "2026-11-12", "alert_minutes": [40321]},
        {"due_day": "2026-11-12", "due_time": "24:00"},
        {"due_day": "2026-11-12", "due_time": "9:30"},
    ],
)
async def test_invalid_times_and_alerts_are_422(me: Me, bad: dict[str, Any]) -> None:
    resp = await me.send("POST", "/v1/tasks", title="مهمة", **bad)
    assert resp.status_code == 422, resp.text


async def test_patch_sets_and_clears_the_time_and_the_alerts(me: Me) -> None:
    made = await new_task(me, due_day="2026-11-12")
    url = f"/v1/tasks/{made['id']}"
    resp = await me.send("PATCH", url, due_time="18:00", alert_minutes=[60])
    assert resp.status_code == 200, resp.text
    assert (resp.json()["due_time"], resp.json()["alert_minutes"]) == ("18:00", [60])
    # a title change keeps them
    kept = await me.send("PATCH", url, title="جديدة")
    assert (kept.json()["due_time"], kept.json()["alert_minutes"]) == ("18:00", [60])
    cleared = await me.send("PATCH", url, due_time=None, alert_minutes=[])
    assert (cleared.json()["due_time"], cleared.json()["alert_minutes"]) == (None, [])


async def test_clearing_the_due_day_clears_the_time_and_the_alerts(me: Me) -> None:
    made = await new_task(me, due_day="2026-11-12", due_time="07:00", alert_minutes=[0])
    resp = await me.send("PATCH", f"/v1/tasks/{made['id']}", due_day=None)
    assert resp.status_code == 200, resp.text
    assert (resp.json()["due_day"], resp.json()["due_time"], resp.json()["alert_minutes"]) == (
        None,
        None,
        [],
    )


async def test_patch_refuses_a_time_on_a_task_without_a_day(me: Me) -> None:
    made = await new_task(me)
    resp = await me.send("PATCH", f"/v1/tasks/{made['id']}", due_time="07:00")
    assert resp.status_code == 422, resp.text
    resp = await me.send("PATCH", f"/v1/tasks/{made['id']}", alert_minutes=[0])
    assert resp.status_code == 422, resp.text
    assert (await stored(me, made["id"]))["due_time"] is None


async def test_task_saved_sets_keeps_and_clears_the_time_and_the_alerts(me: Me) -> None:
    task_id = str(uuid4())
    await me.post_events(
        saved(task_id, "2026-11-10T06:00:00Z", due_day="2026-11-12", due_time="08:15",
              alert_minutes=[0, 1440])
    )  # fmt: skip
    got = await stored(me, task_id)
    assert (got["due_time"], got["alert_minutes"]) == ("08:15", [0, 1440])
    # an older client sends no such keys: the stored values stay
    await me.post_events(saved(task_id, "2026-11-10T06:01:00Z", due_day="2026-11-12"))
    got = await stored(me, task_id)
    assert (got["title"], got["due_time"], got["alert_minutes"]) == ("محفوظة", "08:15", [0, 1440])
    # explicit null and [] clear them
    await me.post_events(
        saved(task_id, "2026-11-10T06:02:00Z", due_day="2026-11-12", due_time=None,
              alert_minutes=[])
    )  # fmt: skip
    got = await stored(me, task_id)
    assert (got["due_time"], got["alert_minutes"]) == (None, [])


async def test_task_saved_without_a_day_drops_the_time_and_the_alerts(me: Me) -> None:
    task_id = str(uuid4())
    await me.post_events(
        saved(task_id, "2026-11-10T06:00:00Z", due_day="2026-11-12", due_time="08:15",
              alert_minutes=[5])
    )  # fmt: skip
    await me.post_events(saved(task_id, "2026-11-10T06:01:00Z"))  # no due day any more
    got = await stored(me, task_id)
    assert (got["due_day"], got["due_time"], got["alert_minutes"]) == (None, None, [])


async def test_a_task_saved_with_a_time_but_no_day_is_refused(me: Me) -> None:
    task_id = str(uuid4())
    resp = await me.world.client.post(
        "/v1/events",
        json={"events": [saved(task_id, "2026-11-10T06:00:00Z", due_time="08:15")]},
        headers=me.headers,
    )
    assert resp.status_code == 422, resp.text
    assert resp.json()["errors"][0]["type"] == "invalid_payload"
    listed = await me.get("/v1/tasks", status="all", include_archived=True)
    assert task_id not in {t["id"] for t in listed.json()["items"]}


async def test_the_calendar_draws_a_timed_task_at_its_hour(me: Me) -> None:
    timed = await new_task(me, due_day="2026-11-12", due_time="09:30")
    untimed = await new_task(me, due_day="2026-11-12")
    resp = await me.get(
        "/v1/calendar", **{"from": "2026-11-12", "to": "2026-11-12", "kinds": "task"}
    )
    assert resp.status_code == 200, resp.text
    starts = {i["source_ref"]: i["start"] for i in resp.json()["items"]}
    assert starts == {timed["id"]: "09:30", untimed["id"]: None}
