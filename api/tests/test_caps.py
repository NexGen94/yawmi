"""Per-user caps on what a user creates (D-115, D-118): one 409 answer, per user, never on updates.

Every test runs on the memory and the Postgres backend of the isolation walk (three users, each
seeded with a row of every collection). A cap is shrunk with `monkeypatch.setattr(limits, ...)`
to the user's current count plus two, so the seeded rows do not matter.
"""

import ast
import asyncio
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import pytest
from isolation_harness import Actor, Walk, habit_body, open_walk

from yawmi import limits
from yawmi.caps import CapReached, cap_message

KINDS = ("memory", "postgres")
ROOT = Path(__file__).resolve().parents[1] / "yawmi"

Make = Callable[[Walk, Actor, int], Awaitable[httpx.Response]]
Count = Callable[[Walk, Actor], Awaitable[int]]


def _items(body: Any) -> list[Any]:
    if isinstance(body, list):
        return body
    for key in ("items", "habits", "plans", "indicators", "categories", "tasks", "cards"):
        if key in body:
            return list(body[key])
    raise AssertionError(f"no list in {list(body)}")


async def _count(walk: Walk, actor: Actor, path: str) -> int:
    response = await walk.client.get(path, headers=actor.headers)
    assert response.status_code == 200, response.text
    return len(_items(response.json()))


def _post(path: str, body: Callable[[int], dict[str, Any]]) -> Make:
    async def make(walk: Walk, actor: Actor, i: int) -> httpx.Response:
        return await walk.client.post(path, headers=actor.headers, json=body(i))

    return make


async def _put_indicator(walk: Walk, actor: Actor, i: int) -> httpx.Response:
    ref = f"cap{i}x{actor.marker}"[:40]
    body = {
        "subject_kind": "habit",
        "subject_ref": ref,
        "title_ar": f"مؤشر {i}",
        "source": "habit_logs",
        "measure": "completion",
        "period": "week",
        "display": "ring",
    }
    return await walk.client.put(f"/v1/indicators/habit/{ref}", headers=actor.headers, json=body)


async def _card_count(walk: Walk, actor: Actor) -> int:
    response = await walk.client.get("/v1/goals", headers=actor.headers)
    assert response.status_code == 200, response.text
    return len(response.json().get("cards", []))


RESOURCES: dict[str, tuple[str, Make, Count]] = {
    "habit": (
        "MAX_HABITS",
        _post("/v1/habits", lambda i: habit_body(f"cap{i}{uuid4().hex[:6]}")),
        lambda w, a: _count(w, a, "/v1/habits"),
    ),
    "task": (
        "MAX_OPEN_TASKS",
        _post("/v1/tasks", lambda i: {"title": f"مهمة {i}"}),
        lambda w, a: _count(w, a, "/v1/tasks?status=open"),
    ),
    "indicator": (
        "MAX_INDICATORS",
        _put_indicator,
        lambda w, a: _count(w, a, "/v1/indicators"),
    ),
    "focus_plan": (
        "MAX_FOCUS_PLANS",
        _post("/v1/focus/plans", lambda i: {"title_ar": f"خطة {i}", "minutes": 25}),
        lambda w, a: _count(w, a, "/v1/focus/plans?all=true"),
    ),
    "habit_category": (
        "MAX_HABIT_CATEGORIES",
        _post("/v1/habit-categories", lambda i: {"name_ar": f"فئة {i}{uuid4().hex[:6]}"}),
        lambda w, a: _count(w, a, "/v1/habit-categories"),
    ),
    "card": (
        "MAX_GOAL_CARDS",
        _post("/v1/cards", lambda i: {"title": f"بطاقة {i}"}),
        _card_count,
    ),
}
POSTGRES_ONLY = {"card"}


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("resource", list(RESOURCES))
async def test_create_past_the_cap_is_refused_and_writes_nothing(
    kind: str, resource: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    if kind == "memory" and resource in POSTGRES_ONLY:
        pytest.skip("cards and milestones are written by the Postgres writer only")
    async with open_walk(kind) as walk:
        name, make, count = RESOURCES[resource]
        actor = walk.actors["B"]
        start = await count(walk, actor)
        monkeypatch.setattr(limits, name, start + 2)
        for i in range(2):
            made = await make(walk, actor, i)
            assert made.status_code in (200, 201), made.text
        refused = await make(walk, actor, 9)
        assert refused.status_code == 409, refused.text  # asserted first
        assert refused.json() == {"detail": cap_message(resource, start + 2)}
        assert refused.headers["X-Yawmi-Error"] == f"{resource}_limit"
        assert await count(walk, actor) == start + 2


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("resource", ["habit", "task", "indicator", "focus_plan", "habit_category"])
async def test_one_users_cap_does_not_limit_another(
    kind: str, resource: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        name, make, count = RESOURCES[resource]
        a, b = walk.actors["B"], walk.actors["C"]
        start = max(await count(walk, a), await count(walk, b))
        monkeypatch.setattr(limits, name, start + 2)
        for i in range(2):
            assert (await make(walk, a, i)).status_code in (200, 201)
        assert (await make(walk, a, 8)).status_code == 409  # A is at the cap (asserted first)
        assert (await make(walk, b, 0)).status_code in (200, 201)  # B is not


@pytest.mark.parametrize("kind", KINDS)
async def test_updates_at_the_cap_are_never_refused(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        h = actor.headers
        habit = await walk.client.post("/v1/habits", headers=h, json=habit_body("upd"))
        code = habit.json()["code"]
        indicator = await _put_indicator(walk, actor, 1)
        assert indicator.status_code == 200
        ref = indicator.json()["subject_ref"]
        task = await walk.client.post("/v1/tasks", headers=h, json={"title": "تحرير"})
        for name in (
            "MAX_HABITS",
            "MAX_OPEN_TASKS",
            "MAX_INDICATORS",
            "MAX_FOCUS_PLANS",
            "MAX_HABIT_CATEGORIES",
        ):
            monkeypatch.setattr(limits, name, 0)  # every collection is over its cap
        again = await walk.client.put(
            f"/v1/indicators/habit/{ref}", headers=h, json=indicator.json()
        )
        assert again.status_code == 200, again.text
        patched = await walk.client.patch(
            f"/v1/habits/{code}", headers=h, json={"title_ar": "عنوان جديد"}
        )
        assert patched.status_code == 200, patched.text
        edited = await walk.client.patch(
            f"/v1/tasks/{task.json()['id']}", headers=h, json={"title": "عنوان آخر"}
        )
        assert edited.status_code == 200, edited.text


@pytest.mark.parametrize("kind", KINDS)
async def test_a_user_with_done_tasks_can_still_add_an_open_task(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """D-118: the task cap counts open tasks; done ones pile up and do not count."""
    async with open_walk(kind) as walk:
        h = walk.actors["B"].headers
        open_now = await _count(walk, walk.actors["B"], "/v1/tasks?status=open")
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", open_now + 2)
        made = [
            await walk.client.post("/v1/tasks", headers=h, json={"title": f"م{i}"}) for i in (0, 1)
        ]
        assert [m.status_code for m in made] == [201, 201]
        full = await walk.client.post("/v1/tasks", headers=h, json={"title": "ز"})
        assert full.status_code == 409, full.text
        task_id = made[0].json()["id"]
        done = await walk.client.patch(f"/v1/tasks/{task_id}", headers=h, json={"done": True})
        assert done.status_code == 200, done.text
        freed = await walk.client.post("/v1/tasks", headers=h, json={"title": "ح"})
        assert freed.status_code == 201, freed.text
        # reopening the done one is a new open task: refused at the cap
        reopen = await walk.client.patch(f"/v1/tasks/{task_id}", headers=h, json={"done": False})
        assert reopen.status_code == 409, reopen.text
        assert reopen.headers["X-Yawmi-Error"] == "task_limit"


async def test_milestones_are_capped_per_card_not_per_account(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_walk("postgres") as walk:
        h = walk.actors["B"].headers
        cards = []
        for i in range(2):
            made = await walk.client.post("/v1/cards", headers=h, json={"title": f"هدف {i}"})
            assert made.status_code == 201, made.text
            cards.append(made.json()["page_id"])
        monkeypatch.setattr(limits, "MAX_GOAL_MILESTONES_PER_CARD", 2)

        async def add(card: str, n: int) -> httpx.Response:
            return await walk.client.post(
                "/v1/milestones", headers=h, json={"title": f"محطة {n}", "card_page_ids": [card]}
            )

        assert [(await add(cards[0], n)).status_code for n in range(2)] == [201, 201]
        third = await add(cards[0], 2)
        assert third.status_code == 409, third.text  # the first card is full
        assert third.headers["X-Yawmi-Error"] == "milestone_limit"
        assert (await add(cards[1], 0)).status_code == 201  # the second card is not


async def test_a_milestone_on_several_cards_counts_on_the_fullest_and_a_relink_is_an_update(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Ruling: a create is refused when ANY of its cards is full; moving an existing milestone
    onto a full card is an update and is never refused (the account's milestone count does not
    grow by it, so the account stays bounded by cards x the per-card cap)."""
    async with open_walk("postgres") as walk:
        h = walk.actors["B"].headers
        full, other = [], []
        for i in range(2):
            made = await walk.client.post("/v1/cards", headers=h, json={"title": f"هدف {i}"})
            assert made.status_code == 201, made.text
            (full if i == 0 else other).append(made.json()["page_id"])
        monkeypatch.setattr(limits, "MAX_GOAL_MILESTONES_PER_CARD", 1)

        async def add(cards: list[str], n: int) -> httpx.Response:
            return await walk.client.post(
                "/v1/milestones", headers=h, json={"title": f"محطة {n}", "card_page_ids": cards}
            )

        assert (await add(full, 0)).status_code == 201  # the first card is now full
        both = await add(full + other, 1)
        assert both.status_code == 409, both.text  # one full card is enough to refuse
        assert both.headers["X-Yawmi-Error"] == "milestone_limit"
        moved = await add(other, 2)
        assert moved.status_code == 201, moved.text
        relinked = await walk.client.patch(
            f"/v1/milestones/{moved.json()['page_id']}", headers=h, json={"card_page_ids": full}
        )
        assert relinked.status_code == 200, relinked.text  # an update: never refused


async def test_a_plan_shaped_like_the_owners_fits_every_cap() -> None:
    """About 40 goals with 122 milestones (up to 3 per goal) pass the default caps."""
    async with open_walk("postgres") as walk:
        h = walk.actors["B"].headers
        card_ids = []
        for i in range(40):
            made = await walk.client.post("/v1/cards", headers=h, json={"title": f"هدف {i}"})
            assert made.status_code == 201, made.text
            card_ids.append(made.json()["page_id"])
        for n in range(122):
            made = await walk.client.post(
                "/v1/milestones",
                headers=h,
                json={"title": f"محطة {n}", "card_page_ids": [card_ids[n % 40]]},
            )
            assert made.status_code == 201, (n, made.text)


@pytest.mark.parametrize("kind", KINDS)
async def test_concurrent_creates_at_cap_minus_one_admit_exactly_one(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        _, make, count = RESOURCES["habit"]
        start = await count(walk, actor)
        monkeypatch.setattr(limits, "MAX_HABITS", start + 1)
        answers = await asyncio.gather(*(make(walk, actor, i) for i in range(6)))
        assert sorted(a.status_code for a in answers) == [201, 409, 409, 409, 409, 409]
        assert await count(walk, actor) == start + 1


@pytest.mark.parametrize("resource", list(RESOURCES))
async def test_the_cap_check_waits_for_the_users_cap_lock(resource: str) -> None:
    """C4: the count and the insert of one user are serialised on the user's caps lock."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        _, make, count = RESOURCES[resource]
        before = await count(walk, actor)
        ready, free = asyncio.Event(), asyncio.Event()

        async def hold() -> None:
            assert walk.backend.admin is not None
            async with walk.backend.admin.acquire() as conn, conn.transaction():
                await conn.execute(
                    "SELECT pg_advisory_xact_lock(hashtext($1::text))", str(actor.user_id)
                )
                ready.set()
                await free.wait()

        holder = asyncio.create_task(hold())
        try:
            await ready.wait()
            creating = asyncio.create_task(make(walk, actor, 1))
            await asyncio.sleep(0.5)
            assert not creating.done()  # asserted first: the create waits on the caps lock
            free.set()
            await holder
            reply = await asyncio.wait_for(creating, 15)
            assert reply.status_code in (200, 201)  # a PUT answers 200
            assert await count(walk, actor) == before + 1
        finally:  # a red test must release the lock, or closing the pools would wait for it
            free.set()
            await holder


def test_cap_reached_carries_its_resource_and_limit() -> None:
    err = CapReached("habit", 3)
    assert (err.resource, err.limit) == ("habit", 3)
    assert "3" in cap_message("habit", 3) and "العادات" in cap_message("habit", 3)


CAP_NAMES = (
    "MAX_HABITS",
    "MAX_OPEN_TASKS",
    "MAX_INDICATORS",
    "MAX_FOCUS_PLANS",
    "MAX_HABIT_CATEGORIES",
    "MAX_GOAL_CARDS",
    "MAX_GOAL_MILESTONES_PER_CARD",
    "LIST_PAGE_MAX",
    "PULL_MAX_BYTES",
    "MAX_EVENTS_PER_WINDOW",
)
MOVED = {"MAX_CUSTOM_OUTCOMES": "goals/local_store.py", "PULL_LIMIT": "routes/events.py"}


def test_caps_live_in_limits_and_are_read_at_call_time() -> None:
    """Every cap is assigned only in `limits.py`, and no module imports one by name."""
    assigned: dict[str, list[str]] = {}
    imported: list[tuple[str, str]] = []
    for path in sorted(ROOT.rglob("*.py")):
        rel = path.relative_to(ROOT).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            targets: list[ast.expr] = []
            if isinstance(node, ast.Assign):
                targets = list(node.targets)
            elif isinstance(node, ast.AnnAssign):
                targets = [node.target]
            for target in targets:
                if isinstance(target, ast.Name):
                    assigned.setdefault(target.id, []).append(rel)
            if isinstance(node, ast.ImportFrom) and node.module == "yawmi.limits":
                imported += [(rel, alias.name) for alias in node.names]
    for name in CAP_NAMES:
        assert assigned.get(name) == ["limits.py"], (name, assigned.get(name))
    for name, home in MOVED.items():
        homes = set(assigned.get(name, ()))
        assert "limits.py" in homes and homes <= {"limits.py", home}, (name, homes)
    assert imported == [], imported
    assert limits.MAX_EVENT_BYTES_PER_WINDOW >= 500 * 16 * 1024
