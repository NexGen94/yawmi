"""`meditation_ended` and the `kind` of `GET /v1/breath/sessions` (W5, H-13 section 4: T18-T20).

A meditation is a row of `breath_sessions` with `kind = 'meditation'`; both backends (memory and
Postgres) run the same tests through `focus_harness`.
"""

from typing import Any

import httpx
import pytest
from focus_harness import auth, event, post_events

BREATH = "/v1/breath/sessions"
DAY = {"from": "2026-11-10", "to": "2026-11-10"}


def kind_of(rows: list[dict[str, Any]]) -> list[str]:
    return [r["kind"] for r in rows]


async def rows(client: httpx.AsyncClient, **extra: Any) -> list[dict[str, Any]]:
    resp = await client.get(BREATH, params={**DAY, **extra}, headers=auth())
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


async def test_meditation_event_projects_kind(focus_client: httpx.AsyncClient) -> None:
    ev = event(
        "meditation_ended",
        {"practice": "silent", "duration_seconds": 300, "feeling": "calmer"},
    )
    await post_events(focus_client, ev)
    [row] = await rows(focus_client, kind="meditation")
    assert row["id"] == ev["id"] and row["day"] == "2026-11-10"
    assert row["kind"] == "meditation" and row["pattern"] == "silent"
    assert row["duration_seconds"] == 300 and row["feeling"] == "calmer"
    assert row["completed"] is True and row["breaths_per_min"] is None
    assert row["started_at"] and row["ended_at"]


async def test_a_meditation_event_is_idempotent(focus_client: httpx.AsyncClient) -> None:
    ev = event("meditation_ended", {"practice": "silent", "duration_seconds": 300})
    await post_events(focus_client, ev)
    await post_events(focus_client, ev)
    assert len(await rows(focus_client)) == 1


async def test_breath_kind_filter(focus_client: httpx.AsyncClient) -> None:
    breath = event(
        "breath_ended", {"pattern": "box", "duration_seconds": 240}, at="2026-11-10T05:00:00Z"
    )
    calm = event(
        "meditation_ended",
        {"practice": "silent", "duration_seconds": 600},
        at="2026-11-10T06:00:00Z",
    )
    await post_events(focus_client, breath, calm)
    assert [r["id"] for r in await rows(focus_client, kind="breath")] == [breath["id"]]
    assert [r["id"] for r in await rows(focus_client, kind="meditation")] == [calm["id"]]
    both = await rows(focus_client)
    assert [r["id"] for r in both] == [breath["id"], calm["id"]]
    assert kind_of(both) == ["breath", "meditation"]
    assert kind_of(await rows(focus_client, kind="all")) == ["breath", "meditation"]


async def test_a_breath_session_reads_kind_breath(focus_client: httpx.AsyncClient) -> None:
    await post_events(focus_client, event("breath_ended", {"pattern": "calm"}))
    assert kind_of(await rows(focus_client)) == ["breath"]


@pytest.mark.parametrize("kind", ["yoga", "", "Breath", "ALL"])
async def test_an_unknown_kind_is_422(focus_client: httpx.AsyncClient, kind: str) -> None:
    resp = await focus_client.get(BREATH, params={**DAY, "kind": kind}, headers=auth())
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"] == "طلب غير صالح"


@pytest.mark.parametrize("seconds", [-1, 4000, 3601])
async def test_meditation_bad_duration_rejected(
    focus_client: httpx.AsyncClient, seconds: int
) -> None:
    ev = event("meditation_ended", {"practice": "silent", "duration_seconds": seconds})
    resp = await focus_client.post("/v1/events", json={"events": [ev]}, headers=auth())
    assert resp.status_code == 422, resp.text
    assert await rows(focus_client) == []


async def test_a_batch_with_a_bad_meditation_stores_nothing(
    focus_client: httpx.AsyncClient,
) -> None:
    good = event("breath_ended", {"pattern": "box"})
    bad = event("meditation_ended", {"practice": "silent", "duration_seconds": 4000})
    resp = await focus_client.post("/v1/events", json={"events": [good, bad]}, headers=auth())
    assert resp.status_code == 422
    assert await rows(focus_client) == []


async def test_a_stopped_meditation_reads_not_completed(focus_client: httpx.AsyncClient) -> None:
    ev = event(
        "meditation_ended", {"practice": "silent", "duration_seconds": 120, "completed": False}
    )
    await post_events(focus_client, ev)
    [row] = await rows(focus_client, kind="meditation")
    assert row["completed"] is False


async def test_a_meditation_in_the_future_is_refused(focus_client: httpx.AsyncClient) -> None:
    ev = event(
        "meditation_ended",
        {
            "practice": "silent",
            "duration_seconds": 60,
            "started_at": "2099-01-01T00:00:00Z",
            "ended_at": "2099-01-01T00:01:00Z",
        },
    )
    resp = await focus_client.post("/v1/events", json={"events": [ev]}, headers=auth())
    assert resp.status_code == 422
