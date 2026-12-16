"""Refresh-token reuse detection (C-27, L-19, T-11), on the in-memory store and on Postgres
through a real `yawmi_api` login (the `backend` fixture).

Each rotation keeps the hash it replaced (`devices.prev_refresh_hash`, migration 0026). Presenting
exactly that previous token for a live device whose hash was last rotated more than
`REFRESH_REUSE_GRACE` ago is reuse: the device is revoked and its push subscriptions dropped, so
whoever holds the newer token (the thief or the owner) loses it too, and the next refresh says
`revoked`. Inside the grace it is a plain 401 and nothing changes (two refreshes racing with one
token, a retry after a lost reply). Any other wrong token (random text with a known device id, a
token two rotations old) is a plain 401 that changes nothing: knowing a device id is not enough to
log anyone out (C-27 fix). A current hash that is merely too old is no reuse either. The answer to
the reused token itself is the same 401 as before: no new oracle.
"""

from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.tokens import REFRESH_REUSE_GRACE, hash_refresh, new_refresh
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
        """One rotation as the route does it: the new raw token, or `None` if refused."""
        new_raw, new_digest = new_refresh()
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


async def test_inside_the_grace_a_replay_is_refused_and_changes_nothing(world: World) -> None:
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    await world.age(device_id, REFRESH_REUSE_GRACE - timedelta(seconds=5))

    assert await world.rotate(device_id, first) is None
    assert not await world.revoked(device_id)
    assert await world.push_count(device_id) == 1
    assert await world.rotate(device_id, second) is not None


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
    """A lost reply retried at once is refused and harmless; the same old token presented again once
    the grace is over is reuse."""
    device_id, first = await world.device()
    second = await world.rotate(device_id, first)
    assert second is not None
    assert await world.rotate(device_id, first) is None  # at once: inside the grace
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
