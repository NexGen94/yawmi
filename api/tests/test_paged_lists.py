"""The four paged lists: tasks, a goal's tasks, focus sessions and breath sessions (F10, F23, F24).

Every list is read by keyset on the sort values of the last row. The tests run on the memory and
the Postgres backend of the isolation walk and check that following `next_cursor` gives exactly
the rows one big page gives, in the same order, whatever the page size and the filters.
"""

import base64
import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from isolation_harness import Actor, Walk, open_walk

from yawmi import limits
from yawmi.db.tenant import Tenant, TenantPool
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore

KINDS = ("memory", "postgres")
FIRST, LAST = "2026-11-01", "2026-11-30"


async def read_all(
    walk: Walk, actor: Actor, path: str, params: dict[str, Any], limit: int | None
) -> tuple[list[dict[str, Any]], int]:
    """Follow `next_cursor`; the items and the number of requests."""
    items: list[dict[str, Any]] = []
    cursor: str | None = None
    requests = 0
    while True:
        query = {
            **params,
            **({"limit": limit} if limit else {}),
            **({"cursor": cursor} if cursor else {}),
        }
        r = await walk.client.get(path, headers=actor.headers, params=query)
        assert r.status_code == 200, r.text
        requests += 1
        body = r.json()
        if limit:
            assert len(body["items"]) <= limit
        items += body["items"]
        cursor = body.get("next_cursor")
        if cursor is None:
            return items, requests


async def make_tasks(walk: Walk, actor: Actor) -> list[str]:
    """Tasks with ties: no due day, equal due days, done and archived ones."""
    ids: list[str] = []
    days = [None, "2026-11-12", "2026-11-12", None, "2026-11-05", "2026-11-12", "2026-12-01", None]
    for i, day in enumerate(days):
        body: dict[str, Any] = {"title": f"مهمة {i}"}
        if day:
            body["due_day"] = day
        r = await walk.client.post("/v1/tasks", headers=actor.headers, json=body)
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    await walk.client.patch(f"/v1/tasks/{ids[1]}", headers=actor.headers, json={"done": True})
    await walk.client.patch(f"/v1/tasks/{ids[3]}", headers=actor.headers, json={"archived": True})
    return ids


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("limit", [1, 2, 3])
@pytest.mark.parametrize(
    "params",
    [
        {"status": "all"},
        {"status": "open"},
        {"status": "done"},
        {"status": "all", "include_archived": "true"},
        {"status": "all", "from": "2026-11-05", "to": "2026-11-12"},
        {"status": "all", "goal_ref": "none"},
    ],
)
async def test_all_pages_equal_the_one_big_page(
    kind: str, limit: int, params: dict[str, Any]
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        await make_tasks(walk, actor)
        whole, requests = await read_all(walk, actor, "/v1/tasks", params, None)
        assert requests == 1
        paged, count = await read_all(walk, actor, "/v1/tasks", params, limit)
        if len(whole) > limit:
            assert count > 1  # asserted first: the limit is honoured
        assert [t["id"] for t in paged] == [t["id"] for t in whole]
        due = [(t["due_day"] is None, t["due_day"] or "", t["position"]) for t in whole]
        assert due == sorted(due)  # the old order: due day (none last), then position
        if kind == "postgres":  # the old unpaged SQL on the same rows
            pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
            old = await AsyncpgGoalTaskStore(pool).list_filtered(
                first=date.fromisoformat(params["from"]) if "from" in params else None,
                last=date.fromisoformat(params["to"]) if "to" in params else None,
                goal_ref=params.get("goal_ref"),
                status=params["status"],
                include_archived="include_archived" in params,
            )
            assert [str(t.id) for t in old] == [t["id"] for t in paged]


async def test_a_goals_tasks_page_like_the_old_list() -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        goals = (await walk.client.get("/v1/goals", headers=actor.headers)).json()
        ref = goals["outcomes"][0]["code"]
        for i in range(5):
            r = await walk.client.post(
                f"/v1/goals/{ref}/tasks", headers=actor.headers, json={"title": f"م{i}"}
            )
            assert r.status_code == 201, r.text
        path = f"/v1/goals/{ref}/tasks"
        whole, _ = await read_all(walk, actor, path, {}, None)
        paged, count = await read_all(walk, actor, path, {}, 2)
        assert count == (len(whole) + 1) // 2 and count > 1
        assert [t["id"] for t in paged] == [t["id"] for t in whole]


@pytest.mark.parametrize("limit", [1, 2, 3])
async def test_ties_on_every_sort_key_page_like_the_old_list(limit: int) -> None:
    """P1: rows equal on `due_day`, then on `position`, then on `created_at`, linked to a goal and
    not, so the keyset's `created_at` and `id` tie-breakers decide. They are written as the owner
    (a task made through the API gets its own position and instant) and read by the old unpaged
    SQL, a page at a time, and a goal's list the same."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        admin = walk.backend.admin
        assert admin is not None
        ref = (await walk.client.get("/v1/goals", headers=actor.headers)).json()["outcomes"][0][
            "code"
        ]
        at = datetime(2026, 11, 10, 9, tzinfo=UTC)
        later = at + timedelta(seconds=1)
        ties: list[tuple[str | None, date | None, int, datetime]] = [
            (None, date(2026, 11, 12), 0, at),  # same day and position, linked or not
            (ref, date(2026, 11, 12), 0, at),  # ... and the same instant: only the id differs
            (None, date(2026, 11, 12), 0, later),
            (ref, date(2026, 11, 12), 0, later),
            (None, None, 5, at),  # no day: after every real one
            (ref, None, 5, at),
            (ref, None, 5, at),
        ]
        for goal_ref, day, position, created in ties:
            await admin.execute(
                "INSERT INTO yawmi.goal_tasks (id, user_id, goal_ref, title, due_day, position,"
                " created_at) VALUES ($1, $2, $3, 'تعادل', $4, $5, $6)",
                uuid4(),
                actor.user_id,
                goal_ref,
                day,
                position,
                created,
            )
        pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
        store = AsyncpgGoalTaskStore(pool)
        old_all = await store.list_filtered(
            first=None, last=None, goal_ref=None, status="all", include_archived=False
        )
        paged, requests = await read_all(walk, actor, "/v1/tasks", {"status": "all"}, limit)
        assert requests > 1  # asserted first: the limit is honoured
        assert [t["id"] for t in paged] == [str(t.id) for t in old_all]
        old_goal = await store.list(ref)
        assert len(old_goal) >= 4
        path = f"/v1/goals/{ref}/tasks"
        paged_goal, requests = await read_all(walk, actor, path, {}, limit)
        assert requests > 1
        assert [t["id"] for t in paged_goal] == [str(t.id) for t in old_goal]


@pytest.mark.parametrize("kind", KINDS)
async def test_the_documented_page_size_is_the_limits_module_value(kind: str) -> None:
    """The route default is read when the route is defined: the contract must say the same."""
    async with open_walk(kind) as walk:
        paths = walk.app.openapi()["paths"]
        for path in (
            "/v1/tasks",
            "/v1/goals/{ref}/tasks",
            "/v1/focus/sessions",
            "/v1/breath/sessions",
        ):
            params = {p["name"]: p for p in paths[path]["get"]["parameters"]}
            assert params["limit"]["schema"]["default"] == limits.LIST_PAGE_DEFAULT
            assert params["limit"]["schema"]["maximum"] == limits.LIST_PAGE_MAX
            assert params["limit"]["schema"]["minimum"] == 1
            assert params["cursor"]["schema"]["anyOf"][0]["maxLength"] == 512
        assert limits.LIST_PAGE_DEFAULT == limits.LIST_PAGE_MAX == 2_000
        actor = walk.actors["B"]
        await make_tasks(walk, actor)
        one = await walk.client.get("/v1/tasks?status=all", headers=actor.headers)
        assert (
            one.status_code == 200 and one.json()["next_cursor"] is None
        )  # a short list: one page


@pytest.mark.parametrize("kind", KINDS)
async def test_a_read_without_limit_is_one_default_page_and_the_rest_follows(kind: str) -> None:
    """P2: with no `limit`, a list of `LIST_PAGE_DEFAULT + 1` rows answers a full first page and a
    cursor, and the cursor leads to the one row left. The rows are done tasks (a done task is not
    capped), written by events: a hundred a batch, the most one request holds."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        seeded, _ = await read_all(walk, actor, "/v1/tasks", {"status": "all"}, None)
        wanted = limits.LIST_PAGE_DEFAULT + 1 - len(seeded)
        assert wanted > 0
        stamp = (datetime(2026, 11, 10, 11, tzinfo=UTC)).isoformat()
        for start in range(0, wanted, 100):
            batch = [
                {
                    "id": str(uuid4()),
                    "type": "task_saved",
                    "payload": {"task_id": str(uuid4()), "title": f"م{start + n}", "done": True},
                    "occurred_at": stamp,
                }
                for n in range(min(100, wanted - start))
            ]
            r = await walk.client.post("/v1/events", headers=actor.headers, json={"events": batch})
            assert r.status_code == 200, r.text
        first = await walk.client.get("/v1/tasks?status=all", headers=actor.headers)
        assert first.status_code == 200, first.text
        page = first.json()
        assert len(page["items"]) == limits.LIST_PAGE_DEFAULT  # asserted first: a full page
        assert page["next_cursor"] is not None
        second = await walk.client.get(
            "/v1/tasks",
            headers=actor.headers,
            params={"status": "all", "cursor": page["next_cursor"]},
        )
        assert second.status_code == 200, second.text
        assert len(second.json()["items"]) == 1
        assert second.json()["next_cursor"] is None
        ids = [t["id"] for t in page["items"]] + [t["id"] for t in second.json()["items"]]
        assert len(set(ids)) == limits.LIST_PAGE_DEFAULT + 1


@pytest.mark.parametrize("kind", KINDS)
async def test_a_limit_above_the_max_is_a_422(kind: str) -> None:
    async with open_walk(kind) as walk:
        h = walk.actors["B"].headers
        for path in (
            "/v1/tasks",
            f"/v1/focus/sessions?from={FIRST}&to={LAST}",
            f"/v1/breath/sessions?from={FIRST}&to={LAST}",
        ):
            sep = "&" if "?" in path else "?"
            r = await walk.client.get(f"{path}{sep}limit={limits.LIST_PAGE_MAX + 1}", headers=h)
            assert r.status_code == 422, (path, r.text)


def b64(value: Any) -> str:
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("cursor", ["!!", b64([1]), b64(["a", "b", "c", "d"]), b64({"a": 1})])
async def test_a_malformed_cursor_is_a_422_invalid_cursor(kind: str, cursor: str) -> None:
    async with open_walk(kind) as walk:
        h = walk.actors["B"].headers
        for path in (
            "/v1/tasks?status=all",
            f"/v1/focus/sessions?from={FIRST}&to={LAST}",
            f"/v1/breath/sessions?from={FIRST}&to={LAST}",
        ):
            r = await walk.client.get(f"{path}&cursor={cursor}", headers=h)
            assert r.status_code == 422, (path, r.text)
            assert r.json()["errors"][0]["type"] == "invalid_cursor"
            assert r.json()["errors"][0]["loc"] == ["query", "cursor"]


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("position", 2**31),  # one past int4: the driver would raise while encoding it
        ("position", -(2**31) - 1),
        ("instant", "9999-12-31T23:59:59+00:00"),  # outside the stored range 2000..2099
        ("instant", "1999-12-31T23:59:59+00:00"),
        ("day", "2026-W01-1"),  # Python reads an ISO week date, Postgres does not
        ("day", "2026W011"),
        ("day", "20261112"),  # the basic form: Postgres reads it, the cursor never writes it
    ],
)
async def test_a_cursor_value_out_of_range_is_a_422_not_a_500(
    kind: str, field: str, bad: Any
) -> None:
    """The driver cannot encode a position past int4, an instant far outside the stored range
    overflows the UTC conversion, and a day in a form Python reads but Postgres does not (an ISO
    week date) would be a 500 on the cast: all are the same 422 as a malformed cursor."""
    async with open_walk(kind) as walk:
        h = walk.actors["B"].headers
        outcomes = (await walk.client.get("/v1/goals", headers=h)).json()["outcomes"]
        ok_instant, ok_position, ok_day = "2026-11-01T00:00:00+00:00", 1, "2026-11-12"
        row = str(uuid4())
        instant = bad if field == "instant" else ok_instant
        position = bad if field == "position" else ok_position
        day = bad if field == "day" else ok_day
        cursors = {
            "/v1/tasks?status=all": [day, position, instant, row],
            f"/v1/focus/sessions?from={FIRST}&to={LAST}": [instant, row],
            f"/v1/breath/sessions?from={FIRST}&to={LAST}": [instant, row],
        }
        if outcomes:  # the memory world has no goal; the Postgres one is seeded with some
            cursors[f"/v1/goals/{outcomes[0]['code']}/tasks?"] = [position, instant, row]
        for path, values in cursors.items():
            if field == "position" and "sessions" in path:
                continue  # session cursors carry no position
            if field == "day" and "/v1/tasks" not in path:
                continue  # only the filtered task list carries a day
            sep = "" if path.endswith("?") else "&"
            r = await walk.client.get(f"{path}{sep}cursor={b64(values)}", headers=h)
            assert r.status_code == 422, (path, field, r.status_code, r.text)
            assert r.json()["errors"][0]["type"] == "invalid_cursor"


@pytest.mark.parametrize("kind", KINDS)
async def test_another_users_cursor_shows_only_ones_own_rows(kind: str) -> None:
    async with open_walk(kind) as walk:
        a, b = walk.actors["B"], walk.actors["C"]
        await make_tasks(walk, a)
        await walk.client.post("/v1/tasks", headers=b.headers, json={"title": "مهمة ب"})
        first = await walk.client.get("/v1/tasks?status=all&limit=2", headers=a.headers)
        cursor = first.json()["next_cursor"]
        theirs = await walk.client.get(
            f"/v1/tasks?status=all&limit=50&cursor={cursor}", headers=b.headers
        )
        assert theirs.status_code == 200, theirs.text
        mine = {
            t["id"]
            for t in (await walk.client.get("/v1/tasks?status=all", headers=b.headers)).json()[
                "items"
            ]
        }
        got = {t["id"] for t in theirs.json()["items"]}
        assert got <= mine  # none of A's rows
        a_ids = {t["id"] for t in first.json()["items"]}
        assert not a_ids & got


@pytest.mark.parametrize("kind", KINDS)
async def test_moving_the_cursor_task_skips_and_repeats_no_other_task(kind: str) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        await make_tasks(walk, actor)
        whole, _ = await read_all(walk, actor, "/v1/tasks", {"status": "all"}, None)
        first = await walk.client.get("/v1/tasks?status=all&limit=2", headers=actor.headers)
        last_on_page = first.json()["items"][-1]["id"]
        moved = await walk.client.patch(
            f"/v1/tasks/{last_on_page}", headers=actor.headers, json={"due_day": "2026-12-20"}
        )
        assert moved.status_code == 200, moved.text
        rest, _ = await read_all_from(walk, actor, first.json()["next_cursor"])
        seen = [t["id"] for t in first.json()["items"]] + [t["id"] for t in rest]
        others = [t["id"] for t in whole if t["id"] != last_on_page]
        assert all(seen.count(i) == 1 for i in others)  # nobody skipped, nobody twice


async def read_all_from(walk: Walk, actor: Actor, cursor: str) -> tuple[list[dict[str, Any]], int]:
    items: list[dict[str, Any]] = []
    n = 0
    while cursor:
        r = await walk.client.get(
            f"/v1/tasks?status=all&limit=2&cursor={cursor}", headers=actor.headers
        )
        assert r.status_code == 200, r.text
        items += r.json()["items"]
        cursor = r.json().get("next_cursor")
        n += 1
    return items, n


def calm_event(kind: str, started: datetime, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    body = {
        "pattern": "calm",
        "started_at": started.isoformat(),
        "ended_at": (started + timedelta(minutes=5)).isoformat(),
        "duration_seconds": 300,
    }
    if kind == "focus_ended":
        body = {
            "started_at": started.isoformat(),
            "ended_at": (started + timedelta(minutes=25)).isoformat(),
            "planned_minutes": 25,
            "actual_minutes": 25,
        }
    return {
        "id": str(uuid4()),
        "type": kind,
        "payload": {**body, **(extra or {})},
        "occurred_at": (started + timedelta(minutes=30)).isoformat(),
    }


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize(
    ("event", "path", "extra"),
    [
        ("focus_ended", "/v1/focus/sessions", {}),
        ("breath_ended", "/v1/breath/sessions", {}),
        ("breath_ended", "/v1/breath/sessions", {"kind": "all"}),
    ],
)
@pytest.mark.parametrize("limit", [1, 2, 3])
async def test_session_pages_equal_the_one_big_page_with_equal_start_times(
    kind: str, event: str, path: str, extra: dict[str, str], limit: int
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        base = datetime(2026, 11, 9, 8, 0, tzinfo=UTC)
        starts = [base, base, base + timedelta(hours=1), base, base + timedelta(hours=2)]
        events = [calm_event(event, s) for s in starts]
        posted = await walk.client.post(
            "/v1/events", headers=actor.headers, json={"events": events}
        )
        assert posted.status_code == 200, posted.text
        params = {"from": FIRST, "to": LAST, **extra}
        whole, requests = await read_all(walk, actor, path, params, None)
        assert requests == 1 and len(whole) >= 5
        paged, count = await read_all(walk, actor, path, params, limit)
        assert count > 1
        assert [s["id"] for s in paged] == [s["id"] for s in whole]
        started = [s["started_at"] for s in whole]
        assert started == sorted(started)


@pytest.mark.parametrize("kind", KINDS)
async def test_a_breath_page_keeps_the_kind_filter(kind: str) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        base = datetime(2026, 11, 9, 8, 0, tzinfo=UTC)
        meditation = {
            "id": str(uuid4()),
            "type": "meditation_ended",
            "payload": {
                "practice": "silent",
                "started_at": base.isoformat(),
                "ended_at": (base + timedelta(minutes=10)).isoformat(),
                "duration_seconds": 600,
            },
            "occurred_at": (base + timedelta(minutes=11)).isoformat(),
        }
        events = [calm_event("breath_ended", base + timedelta(hours=i)) for i in range(3)]
        posted = await walk.client.post(
            "/v1/events", headers=actor.headers, json={"events": [*events, meditation]}
        )
        assert posted.status_code == 200, posted.text
        for filt in ("all", "breath", "meditation"):
            params = {"from": FIRST, "to": LAST, "kind": filt}
            whole, _ = await read_all(walk, actor, "/v1/breath/sessions", params, None)
            paged, _ = await read_all(walk, actor, "/v1/breath/sessions", params, 1)
            assert [s["id"] for s in paged] == [s["id"] for s in whole]
            assert {s["kind"] for s in whole} <= (
                {"breath", "meditation"} if filt == "all" else {filt}
            )


def test_helpers_are_importable() -> None:
    assert UUID(str(uuid4())) and httpx.Response
