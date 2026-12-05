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
from uuid import UUID, uuid4

import httpx
import pytest
from isolation_harness import Actor, Walk, habit_body, open_walk

from yawmi import caps, limits
from yawmi.caps import CARDLESS_MILESTONES, CapReached, cap_message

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


@pytest.mark.parametrize("kind", KINDS)
async def test_the_default_cap_counts_open_tasks_only_after_as_many_done_ones(kind: str) -> None:
    """D-118 at the real default: a user with `MAX_OPEN_TASKS` done tasks and one short of the cap
    open ones can still add one more open task, and the one after is refused."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        h = actor.headers
        cap = limits.MAX_OPEN_TASKS
        for i in range(cap):  # one open at a time, so the cap is never reached on the way
            made = await walk.client.post("/v1/tasks", headers=h, json={"title": f"منجزة {i}"})
            assert made.status_code == 201, made.text
            done = await walk.client.patch(
                f"/v1/tasks/{made.json()['id']}", headers=h, json={"done": True}
            )
            assert done.status_code == 200, done.text
        open_now = await _count(walk, actor, "/v1/tasks?status=open")
        for i in range(cap - 1 - open_now):
            made = await walk.client.post("/v1/tasks", headers=h, json={"title": f"مفتوحة {i}"})
            assert made.status_code == 201, made.text
        assert await _count(walk, actor, "/v1/tasks?status=open") == cap - 1
        last = await walk.client.post("/v1/tasks", headers=h, json={"title": "الأخيرة"})
        assert last.status_code == 201, last.text
        refused = await walk.client.post("/v1/tasks", headers=h, json={"title": "زائدة"})
        assert refused.status_code == 409, refused.text
        assert refused.headers["X-Yawmi-Error"] == "task_limit"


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


async def test_a_milestone_on_several_cards_counts_on_the_fullest_and_a_relink_is_checked_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Ruling: a create is refused when ANY of its cards is full, and so is a relink that makes
    a milestone join a full card. A relink that only leaves cards, or joins cards with room, is an
    update and passes (it does not grow any card)."""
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
        url = f"/v1/milestones/{moved.json()['page_id']}"
        relinked = await walk.client.patch(url, headers=h, json={"card_page_ids": full})
        assert relinked.status_code == 409, relinked.text  # joining a full card grows it
        assert relinked.headers["X-Yawmi-Error"] == "milestone_limit"
        both_now = await walk.client.patch(url, headers=h, json={"card_page_ids": full + other})
        assert both_now.status_code == 409, both_now.text  # joining one full card is enough
        kept = await walk.client.patch(url, headers=h, json={"card_page_ids": other, "title": "ع"})
        assert kept.status_code == 200, kept.text  # nothing joined: an ordinary update


async def test_a_relink_cannot_launder_milestones_past_the_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Review repro: fill card A, move its milestones to card B (or to none) so A is empty again,
    and repeat. Each move that joins a full card, or the full cardless bucket, is refused."""
    async with open_walk("postgres") as walk:
        h = walk.actors["B"].headers
        cards = []
        for i in range(2):
            made = await walk.client.post("/v1/cards", headers=h, json={"title": f"هدف {i}"})
            assert made.status_code == 201, made.text
            cards.append(made.json()["page_id"])
        card_a, card_b = cards
        monkeypatch.setattr(limits, "MAX_GOAL_MILESTONES_PER_CARD", 2)

        async def add(cards_: list[str], n: int) -> httpx.Response:
            return await walk.client.post(
                "/v1/milestones", headers=h, json={"title": f"م {n}", "card_page_ids": cards_}
            )

        async def move(page_id: str, cards_: list[str]) -> httpx.Response:
            return await walk.client.patch(
                f"/v1/milestones/{page_id}", headers=h, json={"card_page_ids": cards_}
            )

        on_a = [(await add([card_a], n)).json()["page_id"] for n in range(2)]
        on_b = [(await add([card_b], n)).json()["page_id"] for n in range(2)]
        # card B is full: moving A's milestones there is refused, A keeps them
        refused = await move(on_a[0], [card_b])
        assert refused.status_code == 409, refused.text
        assert refused.headers["X-Yawmi-Error"] == "milestone_limit"
        assert refused.json() == {"detail": cap_message("milestone", 2)}  # the goal's own cap
        # the cardless bucket has room for two: B's milestones may leave their card ...
        assert (await move(on_b[0], [])).status_code == 200
        assert (await move(on_b[1], [])).status_code == 200
        # ... but then it is full, and a third milestone cannot be cardless
        full = await move(on_a[0], [])
        assert full.status_code == 409, full.text
        assert full.headers["X-Yawmi-Error"] == "milestone_limit"
        # the bucket is account-wide: the message must not say the cap is per goal
        assert full.json() == {"detail": cap_message("milestone", 2, noun=CARDLESS_MILESTONES)}
        assert (await add([], 9)).status_code == 409  # the same bucket refuses a create
        # leaving one card for another card with room is fine, and card A is still full
        assert (await move(on_b[0], [card_b])).status_code == 200
        again = await add([card_a], 7)
        assert again.status_code == 409, again.text


async def test_undoing_a_card_change_cannot_rejoin_a_full_card(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_walk("postgres") as walk:
        h = walk.actors["B"].headers
        cards = []
        for i in range(2):
            made = await walk.client.post("/v1/cards", headers=h, json={"title": f"هدف {i}"})
            assert made.status_code == 201, made.text
            cards.append(made.json()["page_id"])
        card_a, card_b = cards
        monkeypatch.setattr(limits, "MAX_GOAL_MILESTONES_PER_CARD", 1)

        async def add(card: str, n: int) -> str:
            made = await walk.client.post(
                "/v1/milestones", headers=h, json={"title": f"م {n}", "card_page_ids": [card]}
            )
            assert made.status_code == 201, made.text
            return str(made.json()["page_id"])

        first = await add(card_a, 0)
        moved = await walk.client.patch(
            f"/v1/milestones/{first}", headers=h, json={"card_page_ids": [card_b]}
        )
        assert moved.status_code == 200, moved.text
        await add(card_a, 1)  # card A is full again, by another milestone
        changes = await walk.client.get(
            "/v1/goal-changes", headers=h, params={"target_id": first, "limit": 50}
        )
        change = next(c for c in changes.json()["items"] if c["field"] == "card_page_ids")
        undone = await walk.client.post(f"/v1/goal-changes/{change['id']}/undo", headers=h)
        assert undone.status_code == 409, undone.text
        assert undone.headers["X-Yawmi-Error"] == "milestone_limit"
        again = await walk.client.get("/v1/goal-changes", headers=h, params={"target_id": first})
        still = next(c for c in again.json()["items"] if c["field"] == "card_page_ids")
        assert still["undone_at"] is None  # nothing was written


# The owner's plan (`notion-import/milestones.json`): 122 milestones over 34 goals, the most on one
# goal 12, none without a goal, 6 of them on two goals; its 12 big goals each hold some cards.
OWNER_MILESTONES_PER_CARD = [12, 8, 7, 6, 6, *[5] * 8, *[4] * 5, *[3] * 5, *[2] * 3, *[1] * 8]
OWNER_OUTCOMES = 12
OWNER_MILESTONES = 122
OWNER_TWO_CARD_MILESTONES = 6


def _owner_milestone_cards() -> list[list[int]]:
    """The card indexes of each milestone, with the owner's count of milestones on every card."""
    left = list(OWNER_MILESTONES_PER_CARD)
    paired: list[list[int]] = []
    for j in range(OWNER_TWO_CARD_MILESTONES):  # a milestone on two goals counts on both
        paired.append([j, j + OWNER_TWO_CARD_MILESTONES])
        left[j] -= 1
        left[j + OWNER_TWO_CARD_MILESTONES] -= 1
    single = [[card] for card, count in enumerate(left) for _ in range(count)]
    return single + paired


async def test_a_plan_shaped_like_the_owners_fits_every_cap() -> None:
    """D-118: 12 big goals, 34 goals (cards), 122 milestones (up to 12 on one goal, 6 on two goals)
    and some habits, indicators and open tasks pass every default cap."""
    cards_of = _owner_milestone_cards()
    assert len(cards_of) == OWNER_MILESTONES
    assert len(OWNER_MILESTONES_PER_CARD) <= limits.MAX_GOAL_CARDS
    assert max(OWNER_MILESTONES_PER_CARD) <= limits.MAX_GOAL_MILESTONES_PER_CARD
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        h = actor.headers
        outcomes = []
        for i in range(OWNER_OUTCOMES):
            made = await walk.client.post(
                "/v1/outcomes",
                headers=h,
                json={
                    "title": f"هدف كبير {i}",
                    "description": f"وصف {i}",
                    "target_date": "2031-12-31",
                    "domain": "mind",
                },
            )
            assert made.status_code == 201, made.text
            outcomes.append(made.json()["code"])
        card_ids = []
        for i in range(len(OWNER_MILESTONES_PER_CARD)):
            made = await walk.client.post(
                "/v1/cards",
                headers=h,
                json={"title": f"هدف {i}", "outcome_codes": [outcomes[i % OWNER_OUTCOMES]]},
            )
            assert made.status_code == 201, made.text
            card_ids.append(made.json()["page_id"])
        for n, cards in enumerate(cards_of):
            made = await walk.client.post(
                "/v1/milestones",
                headers=h,
                json={"title": f"محطة {n}", "card_page_ids": [card_ids[c] for c in cards]},
            )
            assert made.status_code == 201, (n, made.text)
        for i in range(20):
            made = await RESOURCES["habit"][1](walk, actor, i)
            assert made.status_code == 201, made.text
            made = await _put_indicator(walk, actor, i)
            assert made.status_code == 200, made.text
        for i in range(40):
            made = await walk.client.post("/v1/tasks", headers=h, json={"title": f"مهمة {i}"})
            assert made.status_code == 201, made.text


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


@pytest.mark.parametrize("route", ["/v1/tasks/{}", "/v1/goal-tasks/{}"])
@pytest.mark.parametrize("change", [{"done": True}, {"archived": True}])
async def test_a_task_patch_takes_the_caps_lock_before_the_task_row(
    route: str, change: dict[str, bool]
) -> None:
    """Lock order: the event path takes the caps lock and then writes task rows, so a PATCH that
    can reopen a task must take the caps lock first. While the caps lock is held elsewhere the
    PATCH waits, and the task row it will write is still free (it holds nothing a batch needs)."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        made = await walk.client.post("/v1/tasks", headers=actor.headers, json={"title": "م"})
        assert made.status_code == 201, made.text
        task_id = made.json()["id"]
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
            patching = asyncio.create_task(
                walk.client.patch(route.format(task_id), headers=actor.headers, json=change)
            )
            await asyncio.sleep(0.5)
            assert not patching.done()  # asserted first: the PATCH waits on the caps lock
            async with walk.backend.admin.acquire() as conn, conn.transaction():
                row = await conn.fetchrow(
                    "SELECT id FROM yawmi.goal_tasks WHERE id = $1 FOR UPDATE NOWAIT",
                    UUID(task_id),
                )
                assert row is not None  # the row is free: the PATCH is not holding it
            free.set()
            await holder
            reply = await asyncio.wait_for(patching, 15)
            assert reply.status_code == 200, reply.text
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
    "LIST_PAGE_DEFAULT",
    "PULL_MAX_BYTES",
    "MAX_PAYLOAD_NUMBER_CHARS",
    "EVENT_QUOTA_WINDOW",
    "MAX_EVENTS_PER_WINDOW",
    "MAX_EVENT_BYTES_PER_WINDOW",
    "EVENT_QUOTA_RETRY_AFTER",
)
MOVED = {"MAX_CUSTOM_OUTCOMES": "goals/local_store.py", "PULL_LIMIT": "routes/events.py"}


def test_caps_live_in_limits_and_are_read_at_call_time() -> None:
    """Every SEC-2 cap is assigned only in `limits.py`, and no module imports one by name.

    SEC-1's `MAX_BATCH` and `MAX_PAYLOAD_BYTES` (and its body limits) are fixed at import time and
    stay importable by name.
    """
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
    owned = {*CAP_NAMES, *MOVED}
    assert [pair for pair in imported if pair[1] in owned] == [], imported
    assert limits.MAX_EVENT_BYTES_PER_WINDOW >= limits.MAX_BATCH * limits.MAX_PAYLOAD_BYTES


def test_the_cardless_milestone_cap_names_what_it_counts() -> None:
    """The shared bucket of milestones with no goal is not a per-goal cap, and says so."""
    per_goal = cap_message("milestone", 50)
    shared = cap_message("milestone", 50, noun=CARDLESS_MILESTONES)
    assert "الهدف الواحد" in per_goal
    assert "الهدف الواحد" not in shared and "غير المرتبطة" in shared and "50" in shared
    assert CapReached("milestone", 50, noun=CARDLESS_MILESTONES).noun == CARDLESS_MILESTONES
    assert CapReached("milestone", 50).noun == "المحطات في الهدف الواحد"


class _TenantPool:
    """The one thing `user_gate` reads from a pool: the tenant it is bound to."""

    def __init__(self, user_id: UUID) -> None:
        self.tenant = type("Tenant", (), {"user_id": user_id})()


async def test_a_task_spawned_in_the_gate_does_not_keep_its_pass_after_the_gate_is_released() -> (
    None
):
    """`create_task` copies the context, pass included. Re-entry is for the holder only: once the
    gate is released, a task that outlives the block queues like anyone else."""
    pool = _TenantPool(uuid4())
    go, other_in, other_done, child_in, child_done = (asyncio.Event() for _ in range(5))

    async def child() -> None:
        await go.wait()
        async with caps.user_gate(pool):
            child_in.set()
            await child_done.wait()

    async def other() -> None:
        async with caps.user_gate(pool):
            other_in.set()
            await other_done.wait()

    async with caps.user_gate(pool):
        spawned = asyncio.create_task(child())  # inherits the pass of this block
        async with caps.user_gate(pool):  # the holder itself still re-enters
            pass
    taken = asyncio.create_task(other())
    await asyncio.wait_for(other_in.wait(), 2)
    go.set()
    await asyncio.sleep(0.1)
    assert not child_in.is_set(), "the child went through a gate another request holds"
    other_done.set()
    await asyncio.wait_for(child_in.wait(), 2)
    child_done.set()
    await asyncio.wait_for(asyncio.gather(spawned, taken), 2)
    assert caps._USER_GATES == {}


async def test_a_task_gathered_inside_the_gate_passes_while_its_parent_holds_it() -> None:
    """The case re-entry exists for: work the holder awaits cannot deadlock on its own gate."""
    pool = _TenantPool(uuid4())

    async def inner() -> int:
        async with caps.user_gate(pool):
            return 1

    async with caps.user_gate(pool):
        assert await asyncio.wait_for(asyncio.gather(inner(), inner()), 2) == [1, 1]
    assert caps._USER_GATES == {}
