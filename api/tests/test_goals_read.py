"""`GET /v1/goals` on the memory and the Postgres backend (design §7.4, §8.4 and §9.3).

The server's day is 2026-11-10 (the pinned clock of `conftest.py`).
"""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

import httpx
import pytest
from api_harness import auth_header as bearer
from api_harness import build_app, http_client
from fastapi import FastAPI
from goals_harness import PREFIX, GoalsBackend

TODAY = date(2026, 11, 10)
TODAY_NOW = datetime(2026, 11, 10, 12, tzinfo=UTC)
DEVICE = "00000000-0000-7000-8000-000000000413"


@pytest.fixture
def app(goals_backend: GoalsBackend) -> FastAPI:
    return build_app(goals_backend.install)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(app) as c:
        yield c


def headers(kind: str = "web") -> dict[str, str]:
    return bearer(UUID(DEVICE), kind)


async def get_goals(client: httpx.AsyncClient) -> dict[str, Any]:
    resp = await client.get("/v1/goals", headers=headers())
    assert resp.status_code == 200, resp.text
    return resp.json()  # type: ignore[no-any-return]


def outcome_of(body: dict[str, Any], code: str) -> dict[str, Any]:
    return next(o for o in body["outcomes"] if o["code"] == code)


async def test_a_user_with_no_goals_gets_an_empty_state_not_an_error(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    await goals_backend.pause_other_habits()
    body = await get_goals(client)
    assert body == {
        "outcomes": [],
        "cycles": [],
        "milestones": [],
        "cards": [],
    }


async def test_the_goals_need_a_user_device(client: httpx.AsyncClient) -> None:
    assert (await client.get("/v1/goals")).status_code == 401
    assert (await client.get("/v1/goals", headers=headers("service"))).status_code == 403


async def test_completion_and_due_milestones_of_an_outcome(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    b = goals_backend
    for n in range(1, 13):
        await b.outcome(f"G-{n:08x}")
    # the first outcome: 12 milestones, 3 done, 4 due by the 10th (two of the due ones are done, plus one more)
    due = [date(2026, 11, 1), date(2026, 11, 5), date(2026, 11, 8), date(2026, 11, 10)]
    for i in range(12):
        await b.milestone(
            f"m{i}",
            "G-00000001",
            due=due[i] if i < 4 else date(2027, 1, 1 + i),
            done=i in (0, 1, 5),
        )
    body = await get_goals(client)
    assert [o["code"] for o in body["outcomes"]] == [f"G-{n:08x}" for n in range(1, 13)]
    o1 = outcome_of(body, "G-00000001")
    assert (o1["milestones_total"], o1["milestones_done"]) == (12, 3)
    assert o1["completion"] == 0.25
    assert o1["milestones_due"] == 4
    assert outcome_of(body, "G-00000002")["completion"] is None


async def test_an_open_milestone_past_its_due_day_counts_the_days_overdue(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    b = goals_backend
    await b.outcome("G-00000001")
    await b.milestone("late", "G-00000001", due=date(2026, 11, 8))
    await b.milestone("done", "G-00000001", due=date(2026, 11, 8), done=True)
    await b.milestone("today", "G-00000001", due=TODAY)
    await b.milestone("later", "G-00000001", due=date(2026, 11, 20))
    await b.milestone("none", "G-00000001")
    by_id = {m["page_id"]: m for m in (await get_goals(client))["milestones"]}
    assert by_id[PREFIX + "late"]["overdue_days"] == 2
    for key in ("done", "today", "later", "none"):
        assert by_id[PREFIX + key]["overdue_days"] is None, key


async def test_track_acceptance_and_the_milestone_texts_come_from_the_goal_rows(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    b = goals_backend
    await b.outcome(
        "G-00000003", track="المسار الصحي", acceptance="معيار القبول", title="مخرج ثلاثة"
    )
    await b.milestone("c", "G-00000003", criterion="معيار المحطة", evidence="رابط الدليل", cycle=2)
    body = await get_goals(client)
    o3 = outcome_of(body, "G-00000003")
    assert (o3["track"], o3["acceptance"], o3["title"]) == (
        "المسار الصحي",
        "معيار القبول",
        "مخرج ثلاثة",
    )
    assert o3["target_date"] == "2035-12-31" and o3["status"] == "active"
    m = body["milestones"][0]
    assert (m["criterion"], m["evidence"], m["cycle_no"]) == ("معيار المحطة", "رابط الدليل", 2)
    assert m["outcome_code"] == "G-00000003" and m["card_page_ids"] == []


async def test_the_next_milestone_is_the_nearest_open_one(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    b = goals_backend
    await b.outcome("G-00000001")
    await b.milestone("far", "G-00000001", due=date(2027, 3, 1))
    await b.milestone("near", "G-00000001", due=date(2026, 12, 1))
    await b.milestone("done", "G-00000001", due=date(2026, 10, 1), done=True)
    nxt = outcome_of(await get_goals(client), "G-00000001")["next_milestone"]
    assert nxt["page_id"] == PREFIX + "near"
