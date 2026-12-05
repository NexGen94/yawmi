"""`POST /v1/events` under limits: the open-task cap, the rolling quota, the per-user ingest lock.

The tests run on the isolation walk (users A, B, C, each seeded; memory and Postgres backends).
Counts are read relative to what the seed left, so no test depends on the seeded rows.
"""

import asyncio
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from conftest import SERVER_NOW
from isolation_harness import Actor, Walk, habit_body, open_walk

from yawmi import caps, limits
from yawmi.db.tenant import Tenant, TenantPool
from yawmi.events.models import EventIn
from yawmi.events.project import plan
from yawmi.events.store import INGEST_LOCK_CLASS, AsyncpgEventStore, EventQuotaExceeded

KINDS = ("memory", "postgres")
OCCURRED = "2026-11-10T10:00:00+00:00"
QUOTA_DETAIL = "بلغ هذا الحساب حدّ الأحداث المستقبلة خلال 24 ساعة، وتُستقبل البقية لاحقاً"


def ev(kind: str = "app_opened", payload: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "type": kind,
        "payload": payload or {},
        "occurred_at": OCCURRED,
    }


def task_ev(task_id: UUID, title: str = "مهمة", *, done: bool = False) -> dict[str, Any]:
    return ev("task_saved", {"task_id": str(task_id), "title": title, "done": done})


async def post(walk: Walk, actor: Actor, events: list[dict[str, Any]]) -> httpx.Response:
    return await walk.client.post("/v1/events", headers=actor.headers, json={"events": events})


async def pulled(walk: Walk, actor: Actor) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    since: str | None = None
    while True:
        params = {"limit": 500, **({"since": since} if since else {})}
        r = await walk.client.get("/v1/events", headers=actor.headers, params=params)
        assert r.status_code == 200, r.text
        events = r.json()["events"]
        if not events:
            return out
        out += events
        since = r.json()["next_since"]


async def open_tasks(walk: Walk, actor: Actor) -> list[dict[str, Any]]:
    r = await walk.client.get("/v1/tasks?status=open", headers=actor.headers)
    assert r.status_code == 200, r.text
    return list(r.json()["items"])


def types(response: httpx.Response) -> list[tuple[int, str, list[Any]]]:
    return [(e["loc"][2], e["type"], e["loc"][3:]) for e in response.json()["errors"]]


# --- the open-task cap on the event path ------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
async def test_task_saved_past_the_cap_names_only_the_overflow_events(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        existing = await walk.client.post("/v1/tasks", headers=actor.headers, json={"title": "ق"})
        e1 = UUID(existing.json()["id"])
        now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", now + 1)  # room for one new task
        t1, t2 = uuid4(), uuid4()
        batch = [
            task_ev(t1),
            ev(),
            task_ev(t2),
            task_ev(t2, "تعديل"),
            task_ev(e1, "تعديل قائمة"),
        ]
        before = len(await pulled(walk, actor))
        refused = await post(walk, actor, batch)
        assert refused.status_code == 422, refused.text  # asserted first
        assert types(refused) == [
            (2, "task_limit", ["payload", "task_id"]),
            (3, "task_limit", ["payload", "task_id"]),
        ]
        assert len(await pulled(walk, actor)) == before
        assert len(await open_tasks(walk, actor)) == now
        resent = await post(walk, actor, [batch[0], batch[1], batch[4]])
        assert resent.status_code == 200, resent.text
        assert len(await open_tasks(walk, actor)) == now + 1


@pytest.mark.parametrize("kind", KINDS)
async def test_task_saved_above_the_cap_names_every_new_task(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        for i in range(3):
            await walk.client.post("/v1/tasks", headers=actor.headers, json={"title": f"م{i}"})
        now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", now - 2)  # above the cap: rows are kept
        refused = await post(walk, actor, [task_ev(uuid4()), task_ev(uuid4()), task_ev(uuid4())])
        assert refused.status_code == 422, refused.text
        assert [i for i, _, _ in types(refused)] == [0, 1, 2]
        assert len(await open_tasks(walk, actor)) == now


@pytest.mark.parametrize("kind", KINDS)
async def test_edits_and_replays_at_the_task_cap_are_accepted(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", now + 1)
        t1 = uuid4()
        first = [task_ev(t1)]
        assert (await post(walk, actor, first)).status_code == 200  # now at the cap
        edit = await post(walk, actor, [task_ev(t1, "عنوان جديد")])  # a new event, an old task
        assert edit.status_code == 200, edit.text
        assert edit.json()["accepted"] == 1
        titles = {t["title"] for t in await open_tasks(walk, actor)}
        assert "عنوان جديد" in titles and len(await open_tasks(walk, actor)) == now + 1
        replay = await post(walk, actor, first)
        assert replay.status_code == 200 and replay.json() == {"accepted": 0, "duplicates": 1}


@pytest.mark.parametrize("kind", KINDS)
async def test_reopening_a_done_task_by_event_respects_the_cap(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        done_id = uuid4()
        assert (await post(walk, actor, [task_ev(done_id, "منجزة", done=True)])).status_code == 200
        now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", now)  # full
        reopened = await post(walk, actor, [task_ev(done_id, "منجزة", done=False)])
        assert reopened.status_code == 422, reopened.text
        assert types(reopened) == [(0, "task_limit", ["payload", "task_id"])]


@pytest.mark.parametrize("kind", KINDS)
async def test_reopening_a_done_task_by_a_mark_event_respects_the_cap(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """`goal_task_set` is the other way a task opens; the cap must see it as well."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        done_id = uuid4()
        assert (await post(walk, actor, [task_ev(done_id, "منجزة", done=True)])).status_code == 200
        now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", now)  # full
        mark = ev("goal_task_set", {"task_id": str(done_id), "done": False})
        reopened = await post(walk, actor, [mark])
        assert reopened.status_code == 422, reopened.text
        assert types(reopened) == [(0, "task_limit", ["payload", "task_id"])]
        assert len(await open_tasks(walk, actor)) == now  # still done, nothing stored
        done = await post(
            walk, actor, [ev("goal_task_set", {"task_id": str(done_id), "done": True})]
        )
        assert done.status_code == 200, done.text  # marking done is never refused


@pytest.mark.parametrize("kind", KINDS)
async def test_event_order_and_timestamps_cannot_hide_an_open_task(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The store keeps the newest `logged_at`, not the last event of the batch, and applies the
    marks before the saves: a batch whose last event says "done" can still leave a task open."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", now)  # full
        fresh = uuid4()
        later = task_ev(fresh, "مفتوحة", done=False)
        later["occurred_at"] = "2026-11-10T12:00:00+00:00"
        earlier = task_ev(fresh, "مفتوحة", done=True)
        earlier["occurred_at"] = "2026-11-10T09:00:00+00:00"  # older: the open one wins in SQL
        refused = await post(walk, actor, [later, earlier])
        assert refused.status_code == 422, refused.text
        assert sorted(i for i, _, _ in types(refused)) == [0, 1]
        assert len(await open_tasks(walk, actor)) == now  # nothing stored
        # a done task, reopened by a save that a same-time mark says is done again
        done_id = uuid4()
        assert (await post(walk, actor, [task_ev(done_id, "منجزة", done=True)])).status_code == 200
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", len(await open_tasks(walk, actor)))
        reopen = task_ev(done_id, "منجزة", done=False)
        mark = ev("goal_task_set", {"task_id": str(done_id), "done": True})
        refused = await post(walk, actor, [reopen, mark])
        assert refused.status_code == 422, refused.text
        assert len(await open_tasks(walk, actor)) == now


def _at(event: dict[str, Any], when: datetime) -> dict[str, Any]:
    event["occurred_at"] = when.isoformat()
    return event


def _saved(
    task_id: UUID, when: datetime, *, done: bool, archived: bool, title: str = "مهمة"
) -> dict[str, Any]:
    payload = {"task_id": str(task_id), "title": title, "done": done, "archived": archived}
    return _at(ev("task_saved", payload), when)


@pytest.mark.parametrize("kind", KINDS)
async def test_a_save_cannot_unarchive_a_task_behind_a_done_guard(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review repro (D-118: a task that comes back must respect the cap). The store guards
    `archived_at` by `saved_logged_at` and `done_at` by `done_logged_at`, and a PATCH moves the
    first back without moving the second. A save dated between them then unarchives the task and
    leaves its done mark alone, so it ends open though the event says `done: true`."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        task = uuid4()
        start = SERVER_NOW - timedelta(hours=1)
        first = await post(walk, actor, [_saved(task, start, done=False, archived=False)])
        assert first.status_code == 200, first.text
        # (1) a mark "not done" dated a day ahead: done_logged_at = saved_logged_at = ahead
        ahead = SERVER_NOW + timedelta(hours=20)
        mark = _at(ev("goal_task_set", {"task_id": str(task), "done": False}), ahead)
        assert (await post(walk, actor, [mark])).status_code == 200
        # (2) a PATCH archives it and moves saved_logged_at back to now
        archived = await walk.client.patch(
            f"/v1/tasks/{task}", headers=actor.headers, json={"archived": True}
        )
        assert archived.status_code == 200, archived.text
        open_now = len(await open_tasks(walk, actor))
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", open_now)  # full
        # (3) a save between the two, "done" and not archived: it must count as opening
        between = _saved(task, SERVER_NOW + timedelta(hours=1), done=True, archived=False)
        refused = await post(walk, actor, [between])
        assert refused.status_code == 422, refused.text
        assert types(refused) == [(0, "task_limit", ["payload", "task_id"])]
        assert len(await open_tasks(walk, actor)) == open_now  # nothing stored


@pytest.mark.parametrize("kind", KINDS)
async def test_closing_saves_of_closed_tasks_are_never_counted_as_opening(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The per-field rule must not refuse what cannot open a task: a done task unarchived while
    still done, a new task saved done, an archived task marked done or not done."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        done_arch = uuid4()
        start = SERVER_NOW - timedelta(hours=3)
        saved = _saved(done_arch, start, done=True, archived=True)
        assert (await post(walk, actor, [saved])).status_code == 200
        arch_only = uuid4()
        saved = _saved(arch_only, start, done=False, archived=True)
        assert (await post(walk, actor, [saved])).status_code == 200
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", len(await open_tasks(walk, actor)))  # full
        later = SERVER_NOW - timedelta(hours=1)
        batch = [
            _saved(done_arch, later, done=True, archived=False),  # unarchived, still done
            _saved(uuid4(), later, done=True, archived=False),  # new, born done
            _saved(uuid4(), later, done=False, archived=True),  # new, born archived
            _saved(arch_only, later, done=True, archived=True),  # re-saved closed
            _at(ev("goal_task_set", {"task_id": str(arch_only), "done": False}), later),
            _at(ev("goal_task_set", {"task_id": str(done_arch), "done": True}), later),
        ]
        accepted = await post(walk, actor, batch)
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["accepted"] == len(batch)


async def _full_with_one_open_task(
    walk: Walk, actor: Actor, monkeypatch: pytest.MonkeyPatch
) -> tuple[UUID, datetime]:
    """A user at the cap whose last open task was saved by event; returns it and a later time."""
    old = uuid4()
    start = SERVER_NOW - timedelta(hours=2)
    saved = await post(walk, actor, [_saved(old, start, done=False, archived=False)])
    assert saved.status_code == 200, saved.text
    monkeypatch.setattr(limits, "MAX_OPEN_TASKS", len(await open_tasks(walk, actor)))  # full
    return old, SERVER_NOW - timedelta(hours=1)


def _closing(kind: str, task_id: UUID, when: datetime) -> dict[str, Any]:
    if kind == "mark":  # `goal_task_set`
        return _at(ev("goal_task_set", {"task_id": str(task_id), "done": True}), when)
    return _saved(task_id, when, done=kind == "done", archived=kind == "archive")


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("opens_first", [False, True])
@pytest.mark.parametrize("closer", ["mark", "done", "archive"])
async def test_a_batch_that_closes_a_task_makes_room_for_the_one_it_opens(
    kind: str, closer: str, opens_first: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    """D-118 caps the OPEN tasks, so "tick one, add one" is one ordinary batch of the web's outbox
    (it debounces 5 s) and must pass at the cap: the end state has as many open tasks as before."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        old, later = await _full_with_one_open_task(walk, actor, monkeypatch)
        fresh = uuid4()
        batch = [_closing(closer, old, later), _saved(fresh, later, done=False, archived=False)]
        if opens_first:
            batch.reverse()
        accepted = await post(walk, actor, batch)
        assert accepted.status_code == 200, accepted.text  # asserted first
        assert accepted.json()["accepted"] == 2
        open_ids = {t["id"] for t in await open_tasks(walk, actor)}
        assert str(fresh) in open_ids and str(old) not in open_ids
        assert len(open_ids) == limits.MAX_OPEN_TASKS


@pytest.mark.parametrize("kind", KINDS)
async def test_a_task_a_batch_saves_open_and_then_done_is_not_counted_as_opened(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The per-field over-count of fix round 1 is gone: two saves of one new task, the later one
    "done", leave it closed, so a user at the cap is not refused for it. (Two saves, not a save and
    a mark: the marks run before the saves, so that pair would end open.)"""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        _, later = await _full_with_one_open_task(walk, actor, monkeypatch)
        task = uuid4()
        first = _saved(task, later - timedelta(minutes=5), done=False, archived=False)
        second = _saved(task, later, done=True, archived=False)
        before = len(await open_tasks(walk, actor))
        accepted = await post(walk, actor, [first, second])
        assert accepted.status_code == 200, accepted.text  # asserted first
        assert accepted.json()["accepted"] == 2
        assert len(await open_tasks(walk, actor)) == before


@pytest.mark.parametrize("kind", KINDS)
async def test_a_refused_batch_names_only_the_tasks_past_the_room_its_closes_made(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        old, later = await _full_with_one_open_task(walk, actor, monkeypatch)
        kept, extra = uuid4(), uuid4()
        batch = [
            _closing("mark", old, later),
            _saved(kept, later, done=False, archived=False),
            _saved(extra, later, done=False, archived=False),  # one room only: this is the one over
            _saved(extra, later, done=False, archived=False, title="تعديل"),
        ]
        refused = await post(walk, actor, batch)
        assert refused.status_code == 422, refused.text  # asserted first
        assert types(refused) == [
            (2, "task_limit", ["payload", "task_id"]),
            (3, "task_limit", ["payload", "task_id"]),
        ]
        open_ids = {t["id"] for t in await open_tasks(walk, actor)}
        assert str(old) in open_ids and str(kept) not in open_ids  # nothing was stored
        resent = await post(walk, actor, [batch[0], batch[1]])
        assert resent.status_code == 200, resent.text
        assert len(await open_tasks(walk, actor)) == limits.MAX_OPEN_TASKS


@pytest.mark.parametrize("kind", KINDS)
async def test_a_close_that_loses_to_a_newer_write_makes_no_room(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The recount is of the end state: a "done" mark older than the task's newest mark changes
    nothing, so it cannot pay for another task opening."""
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        old = uuid4()
        start = SERVER_NOW - timedelta(hours=2)
        first = await post(walk, actor, [_saved(old, start, done=False, archived=False)])
        assert first.status_code == 200, first.text
        ahead = SERVER_NOW + timedelta(hours=20)  # a newest "not done" mark, dated ahead
        notdone = _at(ev("goal_task_set", {"task_id": str(old), "done": False}), ahead)
        assert (await post(walk, actor, [notdone])).status_code == 200
        monkeypatch.setattr(limits, "MAX_OPEN_TASKS", len(await open_tasks(walk, actor)))  # full
        older = _closing("mark", old, SERVER_NOW - timedelta(hours=1))  # loses to `ahead`
        refused = await post(
            walk, actor, [older, _saved(uuid4(), SERVER_NOW, done=False, archived=False)]
        )
        assert refused.status_code == 422, refused.text
        assert types(refused) == [(1, "task_limit", ["payload", "task_id"])]
        assert str(old) in {t["id"] for t in await open_tasks(walk, actor)}


async def test_a_batch_with_any_task_event_waits_for_the_caps_lock_before_reading_states() -> None:
    """The task states are read under the caps lock, even when no task looks like opening, so
    another process cannot archive or close a task between the read and the writes."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        task = uuid4()
        start = SERVER_NOW - timedelta(hours=2)
        first = await post(walk, actor, [_saved(task, start, done=False, archived=False)])
        assert first.status_code == 200, first.text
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
            later = SERVER_NOW - timedelta(hours=1)
            edit = _saved(task, later, done=False, archived=False, title="تعديل")  # opens nothing
            editing = asyncio.create_task(post(walk, actor, [edit]))
            await asyncio.sleep(0.5)
            assert not editing.done()  # asserted first: the batch waits on the caps lock
            free.set()
            await holder
            reply = await asyncio.wait_for(editing, 15)
            assert reply.status_code == 200, reply.text
        finally:  # a red test must release the lock, or closing the pools would wait for it
            free.set()
            await holder


# --- the rolling quota ------------------------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
async def test_a_batch_over_the_window_count_is_429(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        used = len(await pulled(walk, actor))
        monkeypatch.setattr(limits, "MAX_EVENTS_PER_WINDOW", used + 5)
        assert (await post(walk, actor, [ev() for _ in range(3)])).status_code == 200
        refused = await post(walk, actor, [ev() for _ in range(3)])
        assert refused.status_code == 429, refused.text  # asserted first
        assert refused.headers["Retry-After"] == "3600"
        assert refused.headers["X-Yawmi-Error"] == "event_quota"
        assert refused.json() == {"detail": QUOTA_DETAIL}
        assert len(await pulled(walk, actor)) == used + 3


@pytest.mark.parametrize("kind", KINDS)
async def test_a_replayed_batch_is_never_refused_by_the_quota(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        batch = [ev() for _ in range(3)]
        assert (await post(walk, actor, batch)).status_code == 200
        used = len(await pulled(walk, actor))
        monkeypatch.setattr(limits, "MAX_EVENTS_PER_WINDOW", used - 1)  # already over
        again = await post(walk, actor, batch)
        assert again.status_code == 200, again.text
        assert again.json() == {"accepted": 0, "duplicates": 3}
        assert (await post(walk, actor, [ev()])).status_code == 429  # a new event is refused


@pytest.mark.parametrize("kind", KINDS)
async def test_one_users_quota_does_not_limit_another(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        a, b = walk.actors["B"], walk.actors["C"]
        used_a, used_b = len(await pulled(walk, a)), len(await pulled(walk, b))
        cap = max(used_a, used_b) + 2
        monkeypatch.setattr(limits, "MAX_EVENTS_PER_WINDOW", cap)
        over = await post(walk, a, [ev() for _ in range(cap - used_a + 1)])
        assert over.status_code == 429, over.text
        assert (await post(walk, b, [ev()])).status_code == 200


async def test_events_older_than_the_window_do_not_count(monkeypatch: pytest.MonkeyPatch) -> None:
    from yawmi.events.memory_store import InMemoryEventStore

    now = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)
    clock = [now]
    store = InMemoryEventStore(clock=lambda: clock[0])
    monkeypatch.setattr(limits, "MAX_EVENTS_PER_WINDOW", 3)
    device = uuid4()

    def batch(n: int) -> Any:
        return plan([EventIn.model_validate(ev()) for _ in range(n)], "web")

    await store.ingest(device, batch(3))
    from yawmi.events.store import EventQuotaExceeded

    with pytest.raises(EventQuotaExceeded):
        await store.ingest(device, batch(1))
    clock[0] = now + limits.EVENT_QUOTA_WINDOW + timedelta(seconds=1)
    assert (await store.ingest(device, batch(1))).accepted == 1


async def test_postgres_events_older_than_the_window_do_not_count(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Q4 on Postgres: `WINDOW_USAGE` counts only the rows of the rolling window."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        assert walk.backend.admin is not None
        stored = int(
            await walk.backend.admin.fetchval(
                "SELECT count(*) FROM yawmi.events WHERE user_id = $1", actor.user_id
            )
        )
        now = datetime.now(UTC)
        clock = [now]
        pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
        store = AsyncpgEventStore(pool, clock=lambda: clock[0])
        monkeypatch.setattr(limits, "MAX_EVENTS_PER_WINDOW", stored + 3)

        def batch(n: int) -> Any:
            return plan([EventIn.model_validate(ev()) for _ in range(n)], "web")

        assert (await store.ingest(actor.device_id, batch(3))).accepted == 3
        with pytest.raises(EventQuotaExceeded):
            await store.ingest(actor.device_id, batch(1))
        clock[0] = now + limits.EVENT_QUOTA_WINDOW + timedelta(seconds=1)
        assert (await store.ingest(actor.device_id, batch(1))).accepted == 1


def _random_text(n: int) -> str:
    return secrets.token_urlsafe(n)[:n]


async def _stored_bytes(walk: Walk, actor: Actor) -> int:
    admin = walk.backend.admin
    return int(
        await admin.fetchval(
            "SELECT coalesce(sum(pg_column_size(payload)), 0) FROM yawmi.events WHERE user_id = $1",
            actor.user_id,
        )
    )


async def _relation_size(walk: Walk) -> int:
    return int(await walk.backend.admin.fetchval("SELECT pg_total_relation_size('yawmi.events')"))


async def test_a_batch_over_the_window_bytes_is_429(monkeypatch: pytest.MonkeyPatch) -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        monkeypatch.setattr(
            limits, "MAX_EVENT_BYTES_PER_WINDOW", await _stored_bytes(walk, actor) + 20_000
        )
        big = [ev(payload={"t": _random_text(8_000)}) for _ in range(3)]
        assert (await post(walk, actor, [big[0]])).status_code == 200
        assert (await post(walk, actor, [big[1]])).status_code == 200
        refused = await post(walk, actor, [big[2]])
        assert refused.status_code == 429, refused.text
        assert refused.headers["X-Yawmi-Error"] == "event_quota"


async def test_a_batch_refused_at_a_full_window_writes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        monkeypatch.setattr(limits, "MAX_EVENTS_PER_WINDOW", len(await pulled(walk, actor)))
        size = await _relation_size(walk)
        batch = [ev(payload={"t": _random_text(8_000)}) for _ in range(50)]
        refused = await post(walk, actor, batch)
        assert refused.status_code == 429, refused.text  # asserted first
        assert await _relation_size(walk) == size  # the pre-check wrote nothing


async def test_a_byte_crossing_batch_of_numbers_writes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Small integers are smaller as text than as jsonb binary: a text estimate would let the
    batch in, the insert would write it, and the post-check would roll it back."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        admin = walk.backend.admin
        numbers = ", ".join(str(i % 10) for i in range(2_600))
        batch = [ev(payload={"v": [int(x) for x in numbers.split(", ")]}) for _ in range(20)]
        texts = [__import__("json").dumps(e["payload"], ensure_ascii=False) for e in batch]
        upper = int(
            await admin.fetchval(
                "SELECT sum(pg_column_size(t::jsonb)) FROM unnest($1::text[]) t", texts
            )
        )
        text_total = sum(len(t.encode()) for t in texts)
        assert upper > text_total  # the premise: jsonb binary of small integers is bigger
        while await _stored_bytes(walk, actor) <= upper:  # random text fills the window first
            fill = [ev(payload={"t": _random_text(8_000)}) for _ in range(8)]
            assert (await post(walk, actor, fill)).status_code == 200
        monkeypatch.setattr(
            limits, "MAX_EVENT_BYTES_PER_WINDOW", await _stored_bytes(walk, actor) + text_total + 1
        )
        size = await _relation_size(walk)
        refused = await post(walk, actor, batch)
        assert refused.status_code == 429, refused.text
        assert await _relation_size(walk) == size


async def test_a_batch_over_an_empty_window_is_422_per_index(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        monkeypatch.setattr(limits, "MAX_EVENT_BYTES_PER_WINDOW", 20_000)
        batch = [ev(payload={"t": _random_text(8_000)}) for _ in range(3)]
        refused = await post(walk, actor, batch)
        assert refused.status_code == 422, refused.text  # never 429: it would not end
        assert types(refused) == [(2, "payload_too_large", ["payload"])]
        ids = {e["id"] for e in await pulled(walk, actor)}
        assert not ids & {e["id"] for e in batch}
        assert (await post(walk, actor, batch[:2])).status_code == 200


# --- the per-user ingest lock and the gate ----------------------------------------------------


async def _hold_ingest_key(
    walk: Walk, actor: Actor, ready: asyncio.Event, free: asyncio.Event
) -> None:
    """An owner transaction that holds the ingest lock of `actor` until `free` is set."""
    async with walk.backend.admin.acquire() as conn, conn.transaction():
        key = await conn.fetchval("SELECT hashtext($1::text)", str(actor.user_id))
        await conn.execute("SELECT pg_advisory_xact_lock($1, $2)", 0x59574D45, key)
        ready.set()
        await free.wait()


async def test_the_same_users_batch_waits_on_its_own_key_and_another_user_does_not() -> None:
    async with open_walk("postgres") as walk:
        a, b = walk.actors["B"], walk.actors["C"]
        ready, free = asyncio.Event(), asyncio.Event()
        holder = asyncio.create_task(_hold_ingest_key(walk, a, ready, free))
        try:
            await ready.wait()
            waiting = asyncio.create_task(post(walk, a, [ev()]))
            other = await asyncio.wait_for(post(walk, b, [ev()]), 15)  # B is not held up
            assert other.status_code == 200, other.text
            await asyncio.sleep(0.5)
            assert not waiting.done()  # asserted: A waits on A's own key
            free.set()
            await holder
            assert (await asyncio.wait_for(waiting, 15)).status_code == 200
            assert INGEST_LOCK_CLASS == 0x59574D45
        finally:  # a red test must release the lock, or closing the pools would wait for it
            free.set()
            await holder


async def test_a_users_waiting_batches_hold_no_pool_connection() -> None:
    async with open_walk("postgres") as walk:
        a, b = walk.actors["B"], walk.actors["C"]
        ready, free = asyncio.Event(), asyncio.Event()
        holder = asyncio.create_task(_hold_ingest_key(walk, a, ready, free))
        try:
            await ready.wait()
            waiting = [asyncio.create_task(post(walk, a, [ev()])) for _ in range(6)]
            await asyncio.sleep(0.5)
            reply = await asyncio.wait_for(
                walk.client.get("/v1/habits", headers=b.headers), 15
            )  # the pool has 4 connections: A's six waiters must not hold them
            assert reply.status_code == 200
            free.set()
            await holder
            done = await asyncio.wait_for(asyncio.gather(*waiting), 30)
            assert [r.status_code for r in done] == [200] * 6
            received = [e["received_at"] for e in await pulled(walk, a)]
            assert received == sorted(received) and len(set(received)) == len(received)
        finally:  # a red test must release the lock, or closing the pools would wait for it
            free.set()
            await holder


async def test_capped_creates_behind_a_parked_ingest_hold_no_pool_connection() -> None:
    """L8: ingest holds the caps lock while parked; the user's capped creates wait in asyncio."""
    async with open_walk("postgres") as walk:
        a, b = walk.actors["B"], walk.actors["C"]
        made = await walk.client.post("/v1/tasks", headers=a.headers, json={"title": "قائمة"})
        assert made.status_code == 201, made.text
        existing = made.json()["id"]
        ready, free = asyncio.Event(), asyncio.Event()

        async def park() -> None:
            assert walk.backend.admin is not None
            async with walk.backend.admin.acquire() as conn, conn.transaction():
                await conn.execute(
                    "SELECT 1 FROM yawmi.goal_tasks WHERE id = $1 FOR UPDATE", UUID(existing)
                )
                ready.set()
                await free.wait()

        holder = asyncio.create_task(park())
        try:
            await ready.wait()
            # a new task (takes the caps lock) and an edit of the locked one (parks the ingest)
            batch = asyncio.create_task(
                post(walk, a, [task_ev(uuid4()), task_ev(UUID(existing), "جديد")])
            )
            await asyncio.sleep(0.5)
            creates = [
                asyncio.create_task(walk.client.post(path, headers=a.headers, json=body))
                for path, body in (
                    ("/v1/habits", habit_body(f"l8{uuid4().hex[:6]}")),
                    ("/v1/habit-categories", {"name_ar": f"فئة {uuid4().hex[:6]}"}),
                    ("/v1/focus/plans", {"title_ar": "خطة", "minutes": 25}),
                )
            ]
            await asyncio.sleep(0.5)
            listed = await asyncio.wait_for(walk.client.get("/v1/habits", headers=b.headers), 15)
            assert listed.status_code == 200, listed.text  # asserted first: B is not starved
            created = await asyncio.wait_for(
                walk.client.post(
                    "/v1/habits", headers=b.headers, json=habit_body(f"l8b{uuid4().hex[:6]}")
                ),
                15,
            )
            assert created.status_code == 201, created.text
            assert not batch.done()
            free.set()
            await holder
            assert (await asyncio.wait_for(batch, 15)).status_code == 200
            done = await asyncio.wait_for(asyncio.gather(*creates), 30)
            assert [r.status_code for r in done] == [201, 201, 201]
        finally:  # a red test must release the lock, or closing the pools would wait for it
            free.set()
            await holder


async def test_a_cancelled_waiting_ingest_leaves_no_gate_entry() -> None:
    async with open_walk("postgres") as walk:
        a = walk.actors["B"]
        ready, free = asyncio.Event(), asyncio.Event()
        holder = asyncio.create_task(_hold_ingest_key(walk, a, ready, free))
        try:
            await ready.wait()
            first = asyncio.create_task(post(walk, a, [ev()]))
            await asyncio.sleep(0.3)
            second = asyncio.create_task(post(walk, a, [ev()]))
            await asyncio.sleep(0.5)
            second.cancel()
            with pytest.raises(asyncio.CancelledError):
                await second
            free.set()
            await holder
            assert (await asyncio.wait_for(first, 15)).status_code == 200
            assert (await asyncio.wait_for(post(walk, a, [ev()]), 15)).status_code == 200
            assert caps._USER_GATES == {}
        finally:  # a red test must release the lock, or closing the pools would wait for it
            free.set()
            await holder


async def test_ingest_without_a_tenant_raises() -> None:
    async with open_walk("postgres") as walk:
        store = AsyncpgEventStore(walk.backend.api)  # a plain pool: no tenant is bound
        planned = plan([EventIn.model_validate(ev())], "web")
        with pytest.raises(Exception) as info:
            await store.ingest(uuid4(), planned)
        assert isinstance(info.value, RuntimeError)
        assert "without a tenant" in str(info.value)


async def test_the_gate_keys_on_the_tenant_and_passes_through_without_one() -> None:
    async with open_walk("postgres") as walk:
        pool = TenantPool(walk.backend.api, Tenant(walk.actors["B"].user_id))
        async with caps.user_gate(pool):
            assert walk.actors["B"].user_id in caps._USER_GATES
            async with caps.user_gate(pool):  # the same task again: re-entrant
                pass
        assert caps._USER_GATES == {}
        async with caps.user_gate(walk.backend.api):  # no tenant: no gate
            assert caps._USER_GATES == {}
