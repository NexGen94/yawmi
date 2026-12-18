"""Refresh-token reuse detection (C-27, L-19, T-11), on the in-memory store and on Postgres
through a real `yawmi_api` login (the `backend` fixture).

Each rotation keeps the hash it replaced (`devices.prev_refresh_hash`, migration 0026). Presenting
exactly that previous token for a live device whose hash was last rotated more than
`REFRESH_REUSE_GRACE` ago is reuse: the device is revoked and its push subscriptions dropped, so
whoever holds the newer token (the thief or the owner) loses it too, and the next refresh says
`revoked`. Inside the grace (D-186) the previous token is accepted once and answers with the very
successor its rotation issued (a reload while the startup refresh was in flight, two refreshes
racing with one token): the session goes on and nothing else changes. A second replay inside the
grace is reuse, as one past it. Any other wrong token (random text with a known device id, a
token two rotations old) is a plain 401 that changes nothing: knowing a device id is not enough to
log anyone out (C-27 fix). A current hash that is merely too old is no reuse either. The answer to
the reused token itself is the same 401 as before: no new oracle.
"""

import asyncio
import logging
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.tokens import REFRESH_REUSE_GRACE, hash_refresh, new_refresh, successor_refresh
from yawmi.main import create_app
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.settings import Settings

SECRET = "test-secret-for-refresh-reuse-0123456789"
TTL = timedelta(days=90)
DEVICE_NAME = "t-c27-reuse"
ENDPOINT_PREFIX = "https://push.example.test/c27-"
UNAUTHORIZED = {"detail": "غير مصرّح"}


class World:
    """A user with one device, on either backend, and a way to move its rotation clock."""

    def __init__(self, backend: Any) -> None:
        self.backend = backend
        self.pushes = InMemoryPushStore()
        if backend.kind == "memory":
            backend.devices.on_revoke = self.pushes.forget_device

    async def device(self, kind: str = "iphone") -> tuple[UUID, str]:
        user = await self.backend.users.ensure(self.backend.track(uuid4()), None)
        raw, digest = new_refresh()
        device_id = await self.backend.devices.create_device(DEVICE_NAME, kind, digest, user.id)
        await self.subscribe(device_id, user.id)
        return device_id, raw

    async def subscribe(self, device_id: UUID, user_id: UUID) -> None:
        endpoint = ENDPOINT_PREFIX + uuid4().hex
        if self.backend.kind == "postgres":
            await self.backend.fixtures.execute(
                "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
                " VALUES ($1, $2, $3, 'k', 'a')",
                user_id,
                endpoint,
                device_id,
            )
            return
        assert await self.pushes.upsert_subscription(device_id, endpoint, "k", "a") == "ok"

    async def push_count(self, device_id: UUID) -> int:
        if self.backend.kind == "postgres":
            return await self.backend.fixtures.fetchval(
                "SELECT count(*) FROM yawmi.push_subscriptions WHERE device_id = $1", device_id
            )
        return sum(1 for s in self.pushes.subs.values() if s.device_id == device_id)

    async def age(self, device_id: UUID, by: timedelta) -> None:
        """Move the device's last rotation `by` into the past."""
        if self.backend.kind == "postgres":
            await self.backend.fixtures.execute(
                "UPDATE yawmi.devices SET refresh_rotated_at = refresh_rotated_at - $2::interval"
                " WHERE id = $1",
                device_id,
                by,
            )
            return
        store = self.backend.devices
        store._rotated_at[device_id] -= by  # the column `refresh_rotated_at`

    async def revoked(self, device_id: UUID) -> bool:
        device = await self.backend.devices.get_device(device_id)
        assert device is not None
        return device.revoked_at is not None and device.refresh_hash is None

    async def rotate(self, device_id: UUID, raw: str) -> str | None:
        """One rotation as the route does it (the successor derived from `raw`): the raw token the
        route would hand out, or `None` if refused."""
        new_raw, new_digest = successor_refresh(raw, device_id, SECRET)
        ok = await self.backend.devices.rotate_refresh(
            device_id, hash_refresh(raw), new_digest, max_age=TTL
        )
        return new_raw if ok else None

    async def cleanup(self) -> None:
        if self.backend.kind == "postgres":
            await self.backend.fixtures.execute(
                "DELETE FROM yawmi.push_subscriptions WHERE endpoint LIKE $1", ENDPOINT_PREFIX + "%"
            )


@pytest.fixture
async def world(backend: Any) -> AsyncIterator[World]:
    w = World(backend)
    await w.cleanup()
    try:
        yield w
    finally:
        await w.cleanup()  # before the backend deletes the devices the rows point at


PAST_GRACE = REFRESH_REUSE_GRACE + timedelta(seconds=5)


async def test_a_rotated_token_presented_again_revokes_the_device(world: World) -> None:
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    await world.age(device_id, PAST_GRACE)

    assert await world.rotate(device_id, first) is None  # the old token fails...
    assert await world.revoked(device_id)  # ...and the device is revoked
    assert await world.push_count(device_id) == 0
    assert await world.rotate(device_id, second) is None  # the newer token is dead too


async def test_inside_the_grace_the_predecessor_once_gets_its_successor_back(world: World) -> None:
    """D-186 (was: inside the grace a replay is refused and changes nothing). The reply to the first
    rotation never arrived: the same old token, once, gets the successor that rotation issued."""
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    await world.age(device_id, REFRESH_REUSE_GRACE - timedelta(seconds=5))

    assert await world.rotate(device_id, first) == second  # the same successor, no new family
    assert not await world.revoked(device_id)
    assert await world.push_count(device_id) == 1
    assert await world.rotate(device_id, second) is not None  # the session goes on


async def test_a_second_replay_inside_the_grace_is_reuse(world: World) -> None:
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    assert await world.rotate(device_id, first) == second  # the one replay the grace allows

    assert await world.rotate(device_id, first) is None  # a second one, still inside the grace
    assert await world.revoked(device_id)
    assert await world.push_count(device_id) == 0
    assert await world.rotate(device_id, second) is None  # the successor is dead too


async def test_an_accepted_replay_is_logged_and_a_second_one_is_still_reuse(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    """Audit (security review of D-186): every replay the grace accepts is one `yawmi.auth` line
    with the device id and the times, never a token, a hash or an address. A plain rotation logs
    nothing, and a second replay after the accepted one is still reuse."""
    device_id, first = await world.device()
    with caplog.at_level(logging.INFO, logger="yawmi.auth"):
        second = await world.rotate(device_id, first)
        assert second is not None
        assert not [r for r in caplog.records if "grace" in r.getMessage()]  # a rotation: silent

        assert await world.rotate(device_id, first) == second
    accepted = [r for r in caplog.records if "grace replay accepted" in r.getMessage()]
    assert len(accepted) == 1
    assert accepted[0].name == "yawmi.auth"
    line = accepted[0].getMessage()
    assert str(device_id) in line
    assert "rotated_at=" in line
    assert "at=" in line
    for secret in (first, second, hash_refresh(first), hash_refresh(second)):
        assert secret not in caplog.text

    caplog.clear()
    with caplog.at_level(logging.INFO, logger="yawmi.auth"):
        assert await world.rotate(device_id, first) is None  # the second replay: reuse
    assert await world.revoked(device_id)
    assert await world.push_count(device_id) == 0
    assert not [r for r in caplog.records if "grace replay accepted" in r.getMessage()]


async def test_a_replay_whose_current_hash_is_not_its_successor_is_refused(world: World) -> None:
    """The grace answers only with the successor derived from the presented token: a device whose
    current hash came from elsewhere (a token rotated before D-186, random) gets the old plain 401
    inside the grace, and nothing changes."""
    device_id, first = await world.device()
    newer, newer_digest = new_refresh()
    assert await world.backend.devices.rotate_refresh(
        device_id, hash_refresh(first), newer_digest, max_age=TTL
    )
    assert await world.rotate(device_id, first) is None
    assert not await world.revoked(device_id)
    assert await world.rotate(device_id, newer) is not None


async def test_a_replay_for_a_revoked_device_inside_the_grace_is_refused(world: World) -> None:
    device_id, first = await world.device()
    assert await world.rotate(device_id, first) is not None
    assert await world.backend.devices.revoke(device_id)
    assert await world.rotate(device_id, first) is None


async def test_a_replay_with_another_device_or_another_users_token_succeeds_nowhere(
    world: World,
) -> None:
    """Isolation: the grace is per device. My predecessor under your device id, or your token under
    mine, is a plain wrong token: refused, nobody revoked, and my own one replay is still there."""
    mine, first = await world.device()
    theirs, their_raw = await world.device()
    second = await world.rotate(mine, first)
    assert second is not None
    their_next = await world.rotate(theirs, their_raw)
    assert their_next is not None

    assert await world.rotate(theirs, first) is None
    assert await world.rotate(mine, their_raw) is None
    assert successor_refresh(first, theirs, SECRET) != successor_refresh(first, mine, SECRET)
    assert not await world.revoked(mine)
    assert not await world.revoked(theirs)
    assert await world.rotate(mine, first) == second
    assert await world.rotate(theirs, their_raw) == their_next


async def test_two_rotations_racing_with_one_token_get_the_same_successor(world: World) -> None:
    """(e) Concurrency: two refreshes with the same token at once. One rotates, the other gets the
    grace; both hold the same successor, which is the device's only live hash: never two."""
    device_id, first = await world.device()
    a, b = await asyncio.gather(world.rotate(device_id, first), world.rotate(device_id, first))
    assert a is not None
    assert a == b
    assert not await world.revoked(device_id)
    device = await world.backend.devices.get_device(device_id)
    assert device is not None
    assert device.refresh_hash == hash_refresh(a)
    assert await world.rotate(device_id, a) is not None


def test_the_successor_is_derived_per_token_device_and_secret() -> None:
    device_id, other = uuid4(), uuid4()
    raw, digest = successor_refresh("token", device_id, SECRET)
    assert (raw, digest) == successor_refresh("token", device_id, SECRET)
    assert digest == hash_refresh(raw)
    assert len(raw) == 43  # the shape of `new_refresh`: 256 bits, URL-safe, unpadded
    assert raw.replace("-", "").replace("_", "").isalnum()
    assert raw != successor_refresh("token2", device_id, SECRET)[0]
    assert raw != successor_refresh("token", other, SECRET)[0]
    assert raw != successor_refresh("token", device_id, SECRET + "x")[0]
    assert successor_refresh("\ud800", device_id, SECRET)[1]  # a lone surrogate hashes, no error


async def test_a_current_token_past_the_ttl_is_refused_but_not_revoked(world: World) -> None:
    device_id, raw = await world.device()
    await world.age(device_id, TTL + timedelta(seconds=1))

    assert await world.rotate(device_id, raw) is None
    assert not await world.revoked(device_id)
    assert await world.push_count(device_id) == 1


async def test_a_reused_token_for_a_revoked_or_unknown_device_changes_nothing(
    world: World,
) -> None:
    device_id, raw = await world.device()
    assert await world.backend.devices.revoke(device_id)
    before = await world.backend.devices.get_device(device_id)
    await world.age(device_id, PAST_GRACE)
    assert await world.rotate(device_id, "not-the-token") is None
    assert await world.backend.devices.get_device(device_id) == before  # revoked once, unchanged
    assert await world.rotate(uuid4(), raw) is None  # unknown id: no error, nothing to revoke


async def test_a_service_device_is_never_revoked_by_a_refresh(world: World) -> None:
    user = await world.backend.users.ensure(world.backend.track(uuid4()), None)
    device_id = await world.backend.devices.create_device(DEVICE_NAME, "service", "x", user.id)
    await world.age(device_id, PAST_GRACE)
    assert await world.rotate(device_id, "not-the-token") is None
    device = await world.backend.devices.get_device(device_id)
    assert device is not None
    assert device.revoked_at is None


@pytest.mark.parametrize("rotations", [0, 1, 2])
async def test_a_random_token_with_a_known_device_id_revokes_nothing(
    world: World, rotations: int
) -> None:
    """The isolation review's attack: a device id (the access token's `sub`, the first part of the
    cookie) and random text, past the grace. Before the fix this logged the device out."""
    device_id, current = await world.device()
    for _ in range(rotations):
        rotated = await world.rotate(device_id, current)
        assert rotated is not None
        current = rotated
    await world.age(device_id, PAST_GRACE)

    for guess in (new_refresh()[0], "x", ""):
        assert await world.rotate(device_id, guess) is None
    assert not await world.revoked(device_id)
    assert await world.push_count(device_id) == 1
    assert await world.rotate(device_id, current) is not None  # the owner's token still works


async def test_a_token_two_rotations_old_is_refused_and_revokes_nothing(world: World) -> None:
    """Only the hash the last rotation replaced is remembered: an older one is a plain wrong token."""
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    third = await world.rotate(device_id, second)
    assert third is not None
    await world.age(device_id, PAST_GRACE)

    assert await world.rotate(device_id, first) is None
    assert not await world.revoked(device_id)
    assert await world.rotate(device_id, third) is not None


async def test_a_replay_inside_the_grace_then_again_past_it_revokes(world: World) -> None:
    """A lost reply retried at once gets the successor back (D-186; was: refused and harmless); the
    same old token presented again once the grace is over is reuse."""
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    assert await world.rotate(device_id, first) == second  # at once: inside the grace
    assert not await world.revoked(device_id)

    await world.age(device_id, PAST_GRACE)
    assert await world.rotate(device_id, first) is None
    assert await world.revoked(device_id)
    assert await world.push_count(device_id) == 0


async def test_a_revoked_device_keeps_no_previous_hash(world: World) -> None:
    if world.backend.kind != "postgres":
        pytest.skip("the column is Postgres; the memory store has no such row")
    device_id, first = await world.device()
    assert await world.rotate(device_id, first) is not None
    assert await world.backend.fixtures.fetchval(
        "SELECT prev_refresh_hash FROM yawmi.devices WHERE id = $1", device_id
    ) == hash_refresh(first)
    await world.age(device_id, PAST_GRACE)
    assert await world.rotate(device_id, first) is None
    assert await world.revoked(device_id)
    row = await world.backend.fixtures.fetchrow(
        "SELECT refresh_hash, prev_refresh_hash FROM yawmi.devices WHERE id = $1", device_id
    )
    assert (row["refresh_hash"], row["prev_refresh_hash"]) == (None, None)


# --- through the route: the reused token gets the usual 401, the next refresh says revoked ---


def make_app(backend: Any) -> FastAPI:
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
    )
    return create_app(settings=settings, devices=backend.devices)


@pytest.fixture
async def client(world: World) -> AsyncIterator[httpx.AsyncClient]:
    transport = ASGITransport(app=make_app(world.backend))
    async with httpx.AsyncClient(transport=transport, base_url="https://yawmi.test") as c:
        yield c


async def test_through_the_route_a_reused_token_revokes_the_native_device(
    world: World, client: httpx.AsyncClient
) -> None:
    device_id, first = await world.device()
    body = {"device_id": str(device_id), "refresh_token": first}
    good = await client.post("/v1/auth/refresh", json=body)
    assert good.status_code == 200
    newer = good.json()["refresh_token"]
    await world.age(device_id, PAST_GRACE)

    reused = await client.post("/v1/auth/refresh", json=body)
    assert reused.status_code == 401
    assert reused.json() == UNAUTHORIZED
    assert "x-yawmi-session" not in reused.headers  # the same answer as any other refusal
    assert await world.revoked(device_id)

    after = await client.post(
        "/v1/auth/refresh", json={"device_id": str(device_id), "refresh_token": newer}
    )
    assert after.status_code == 401
    assert after.headers["x-yawmi-session"] == "revoked"


async def test_through_the_route_a_reused_cookie_revokes_the_web_device(
    world: World, client: httpx.AsyncClient
) -> None:
    device_id, first = await world.device("web")
    old_cookie = {"Cookie": f"yawmi_rt={device_id}.{first}"}
    good = await client.post("/v1/auth/refresh", headers=old_cookie)
    assert good.status_code == 200
    client.cookies.clear()
    await world.age(device_id, PAST_GRACE)

    reused = await client.post("/v1/auth/refresh", headers=old_cookie)
    assert reused.status_code == 401
    assert await world.revoked(device_id)
    assert await world.push_count(device_id) == 0


async def test_revoking_one_users_device_for_reuse_leaves_another_users_rows_alone(
    world: World,
) -> None:
    mine, first = await world.device()
    theirs, their_raw = await world.device()
    assert await world.rotate(mine, first) is not None
    await world.age(mine, PAST_GRACE)
    await world.age(theirs, PAST_GRACE)

    assert await world.rotate(mine, first) is None
    assert await world.revoked(mine)
    assert await world.push_count(mine) == 0
    assert not await world.revoked(theirs)  # the other user's device and subscription survive
    assert await world.push_count(theirs) == 1
    assert await world.rotate(theirs, their_raw) is not None


@pytest.mark.parametrize("carrier", ["body", "cookie"])
async def test_through_the_route_a_random_token_is_a_plain_401_and_the_session_lives(
    world: World, client: httpx.AsyncClient, carrier: str
) -> None:
    device_id, first = await world.device("web" if carrier == "cookie" else "iphone")
    await world.age(device_id, PAST_GRACE)

    def ask(raw: str) -> dict[str, Any]:
        if carrier == "body":
            return {"json": {"device_id": str(device_id), "refresh_token": raw}}
        return {"headers": {"Cookie": f"yawmi_rt={device_id}.{raw}"}}

    forged = await client.post("/v1/auth/refresh", **ask(new_refresh()[0]))
    assert forged.status_code == 401
    assert forged.json() == UNAUTHORIZED
    assert "x-yawmi-session" not in forged.headers
    assert not await world.revoked(device_id)
    assert await world.push_count(device_id) == 1

    client.cookies.clear()
    again = await client.post("/v1/auth/refresh", **ask(new_refresh()[0]))
    assert again.status_code == 401
    assert "x-yawmi-session" not in again.headers  # never `revoked`: the web keeps its outbox

    client.cookies.clear()
    real = await client.post("/v1/auth/refresh", **ask(first))
    assert real.status_code == 200


@pytest.mark.parametrize("carrier", ["body", "cookie"])
async def test_through_the_route_a_reload_during_the_startup_refresh_keeps_the_session(
    world: World, client: httpx.AsyncClient, carrier: str
) -> None:
    """The e2e failure (CI run 50271056500, `e2e/tasks.spec.ts:122`): the server rotated, the reply
    was lost to a reload, the reload sends the old token. It gets the same successor, and the
    session goes on."""
    device_id, first = await world.device("web" if carrier == "cookie" else "iphone")

    def ask(raw: str) -> dict[str, Any]:
        if carrier == "body":
            return {"json": {"device_id": str(device_id), "refresh_token": raw}}
        return {"headers": {"Cookie": f"yawmi_rt={device_id}.{raw}"}}

    def issued(response: httpx.Response) -> str:
        if carrier == "body":
            return response.json()["refresh_token"]
        return response.cookies["yawmi_rt"].split(".", 1)[1]

    lost = await client.post("/v1/auth/refresh", **ask(first))  # its reply never reached the page
    assert lost.status_code == 200
    client.cookies.clear()

    reload = await client.post("/v1/auth/refresh", **ask(first))
    assert reload.status_code == 200
    assert "x-yawmi-session" not in reload.headers
    assert issued(reload) == issued(lost)
    assert not await world.revoked(device_id)
    client.cookies.clear()
    assert (await client.post("/v1/auth/refresh", **ask(issued(reload)))).status_code == 200


async def test_through_the_route_two_racing_refreshes_share_one_successor(
    world: World, client: httpx.AsyncClient
) -> None:
    device_id, first = await world.device("web")
    cookie = {"Cookie": f"yawmi_rt={device_id}.{first}"}
    a, b = await asyncio.gather(
        client.post("/v1/auth/refresh", headers=cookie),
        client.post("/v1/auth/refresh", headers=cookie),
    )
    assert (a.status_code, b.status_code) == (200, 200)
    assert a.cookies["yawmi_rt"] == b.cookies["yawmi_rt"]
    assert not await world.revoked(device_id)
    device = await world.backend.devices.get_device(device_id)
    assert device is not None
    assert device.refresh_hash == hash_refresh(a.cookies["yawmi_rt"].split(".", 1)[1])


async def test_three_rotations_racing_with_one_token_spend_the_grace_and_revoke(
    world: World,
) -> None:
    """Three refreshes with the same token at once (current outcome, once-only grace): one rotates,
    one gets the grace (the same successor), and the third comes after the grace is spent, which
    is reuse: the device is revoked, so the successor the first two hold is dead too. The web's
    Web Lock keeps one browser's tabs from racing like this; two reloads that both lost their
    reply would."""
    device_id, first = await world.device()
    results = await asyncio.gather(*(world.rotate(device_id, first) for _ in range(3)))
    issued = [r for r in results if r is not None]
    assert len(issued) == 2
    assert issued[0] == issued[1]
    assert results.count(None) == 1
    assert await world.revoked(device_id)
    assert await world.push_count(device_id) == 0
    assert await world.rotate(device_id, issued[0]) is None


async def test_through_the_route_three_racing_refreshes_end_in_revoked(
    world: World, client: httpx.AsyncClient
) -> None:
    device_id, first = await world.device("web")
    cookie = {"Cookie": f"yawmi_rt={device_id}.{first}"}
    answers = await asyncio.gather(
        *(client.post("/v1/auth/refresh", headers=cookie) for _ in range(3))
    )
    assert sorted(a.status_code for a in answers) == [200, 200, 401]
    ok = [a for a in answers if a.status_code == 200]
    assert ok[0].cookies["yawmi_rt"] == ok[1].cookies["yawmi_rt"]
    refused = next(a for a in answers if a.status_code == 401)
    assert "x-yawmi-session" not in refused.headers  # the reused token gets the plain 401
    assert await world.revoked(device_id)
    client.cookies.clear()
    after = await client.post(
        "/v1/auth/refresh", headers={"Cookie": f"yawmi_rt={ok[0].cookies['yawmi_rt']}"}
    )
    assert after.status_code == 401
    assert after.headers["x-yawmi-session"] == "revoked"
