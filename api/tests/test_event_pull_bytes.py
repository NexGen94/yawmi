"""`GET /v1/events` is bounded in bytes as Postgres renders the payload (F3), for stored rows too."""

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from isolation_harness import Actor, Walk, open_walk

from yawmi import limits
from yawmi.db.tenant import Tenant, TenantPool
from yawmi.events.store import AsyncpgEventStore

KINDS = ("memory", "postgres")
OCCURRED = "2026-11-10T10:00:00+00:00"


def ev(payload: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "type": "app_opened",
        "payload": payload or {},
        "occurred_at": OCCURRED,
    }


async def newest(walk: Walk, actor: Actor) -> str | None:
    since: str | None = None
    while True:
        params: dict[str, Any] = {"limit": 500, **({"since": since} if since else {})}
        r = await walk.client.get("/v1/events", headers=actor.headers, params=params)
        assert r.status_code == 200, r.text
        if not r.json()["events"]:
            return since
        since = r.json()["next_since"]


async def pages(walk: Walk, actor: Actor, since: str | None) -> list[list[str]]:
    out: list[list[str]] = []
    while True:
        params: dict[str, Any] = {"limit": 500, **({"since": since} if since else {})}
        r = await walk.client.get("/v1/events", headers=actor.headers, params=params)
        assert r.status_code == 200, r.text
        events = r.json()["events"]
        if not events:
            return out
        out.append([e["id"] for e in events])
        since = r.json()["next_since"]


@pytest.mark.parametrize("kind", KINDS)
async def test_a_pull_page_stops_at_the_byte_budget(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        since = await newest(walk, actor)
        monkeypatch.setattr(limits, "PULL_MAX_BYTES", 10_000)
        batch = [ev({"t": "x" * 4_000}) for _ in range(10)]
        assert (
            await walk.client.post("/v1/events", headers=actor.headers, json={"events": batch})
        ).status_code == 200
        got = await pages(walk, actor, since)
        assert len(got[0]) == 3  # asserted first: 0, 4 and 8 KB before the rows, then 12 KB
        flat = [i for page in got for i in page]
        assert flat == [e["id"] for e in batch]  # the other seven exactly once, in order


@pytest.mark.parametrize("kind", KINDS)
async def test_a_page_holds_at_least_one_row_even_over_the_budget(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with open_walk(kind) as walk:
        actor = walk.actors["B"]
        since = await newest(walk, actor)
        monkeypatch.setattr(limits, "PULL_MAX_BYTES", 1_000)
        batch = [ev({"t": "y" * 4_000}), ev({"t": "z" * 4_000})]
        await walk.client.post("/v1/events", headers=actor.headers, json={"events": batch})
        got = await pages(walk, actor, since)
        assert [len(p) for p in got] == [1, 1]


async def test_pull_pages_equal_the_old_pull_when_the_budget_does_not_bind() -> None:
    old_rest = (
        "SELECT id, device_id, type, payload, occurred_at, tz, received_at FROM yawmi.events"
        " WHERE received_at = $1 AND id > $2 ORDER BY id"
    )
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        batch = [ev({"n": i}) for i in range(12)]
        await walk.client.post("/v1/events", headers=actor.headers, json={"events": batch})
        pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
        store = AsyncpgEventStore(pool)
        rows = await pool.fetch("SELECT received_at FROM yawmi.events ORDER BY received_at")
        stamps = [None, rows[0]["received_at"], rows[len(rows) // 2]["received_at"]]
        for since in stamps:
            for limit in (1, 2, 5, 500):
                old = list(await pool.fetch(_old_pull(), since, limit))
                if len(old) == limit:
                    last = old[-1]
                    old += await pool.fetch(old_rest, last["received_at"], last["id"])
                new = await store.pull(since, limit)
                assert [e.id for e in new] == [r["id"] for r in old], (since, limit)


def _old_pull() -> str:
    return (
        "SELECT id, device_id, type, payload, occurred_at, tz, received_at FROM yawmi.events"
        " WHERE received_at > coalesce($1::timestamptz, '-infinity'::timestamptz)"
        " ORDER BY received_at, id LIMIT $2"
    )


async def test_stored_rows_from_before_are_bounded_per_page() -> None:
    """Rows stored before the number rule: 5e-324 is 6 characters in and 326 out of Postgres."""
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        admin = walk.backend.admin
        since = await newest(walk, actor)
        base = datetime(2030, 1, 1, tzinfo=UTC)
        text = json.dumps({"v": [5e-324] * 2_000})
        ids = [uuid4() for _ in range(3)]
        for i, event_id in enumerate(ids):
            await admin.execute(
                "INSERT INTO yawmi.events (id, user_id, type, payload, occurred_at, received_at)"
                " VALUES ($1, $2, 'app_opened', $3::jsonb, $4, $4)",
                event_id,
                actor.user_id,
                text,
                base + timedelta(seconds=i),
            )
        r = await walk.client.get(
            "/v1/events", headers=actor.headers, params={"since": since, "limit": 500}
        )
        assert r.status_code == 200, r.text
        first = r.json()["events"]
        total = 0
        for e in first:
            total += int(
                await admin.fetchval(
                    "SELECT octet_length(payload::text) FROM yawmi.events WHERE id = $1::uuid",
                    e["id"],
                )
            )
        biggest = int(
            await admin.fetchval(
                "SELECT max(octet_length(payload::text)) FROM yawmi.events WHERE user_id = $1",
                actor.user_id,
            )
        )
        assert biggest > 600_000  # the premise: one row renders far above its 16 KiB input
        assert len(first) <= 2  # asserted first: three rows would be about 2 MB
        assert total <= limits.PULL_MAX_BYTES + biggest
