"""A world of many users for the feature tests that need a whole app (W5): one backend per test
module, a fresh user per test.

`open_world` is the isolation walk's backend (`isolation_harness`: the in-memory stores of every
user, or a scratch Postgres database whose pool logs in as `yawmi_api`) without its seeding.
`me` gives a test a user of its own, so tests share the module's backend and never see each
other's rows, and the Postgres database is created and migrated once per module.

The fixtures are imported by `conftest`. A test module marks itself
`pytest.mark.asyncio(loop_scope="module")`, as the walk does.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from api_harness import TokenDevices, http_client
from fastapi import FastAPI

from yawmi.auth.tokens import issue_access
from yawmi.auth.users import InMemoryUsersStore

if TYPE_CHECKING:
    from isolation_harness import Actor

BACKENDS = ("memory", "postgres")


@dataclass
class Me:
    """One user of the world and the calls a test makes as that user."""

    world: "World"
    actor: "Actor"
    counter: int = field(default=0)

    @property
    def headers(self) -> dict[str, str]:
        return self.actor.headers

    def headers_of(self, kind: str) -> dict[str, str]:
        """A token of another device kind (`service` is refused by every reader)."""
        token = issue_access(
            self.actor.device_id, kind, "test-secret-for-unit-tests-only-0123456789", 900,
            user_id=self.actor.user_id,
        )  # fmt: skip
        return {"Authorization": f"Bearer {token}"}

    async def get(self, path: str, **params: Any) -> httpx.Response:
        return await self.world.client.get(path, params=params, headers=self.headers)

    async def send(self, method: str, path: str, **body: Any) -> httpx.Response:
        return await self.world.client.request(method, path, json=body, headers=self.headers)

    async def post_events(self, *events: dict[str, Any]) -> httpx.Response:
        resp = await self.world.client.post(
            "/v1/events", json={"events": list(events)}, headers=self.headers
        )
        assert resp.status_code == 200, resp.text
        return resp

    async def set_zone(self, zone: str, week_start: str | None = None) -> None:
        body = {"time_zone": zone, **({"week_start": week_start} if week_start else {})}
        resp = await self.world.client.patch("/v1/settings", json=body, headers=self.headers)
        assert resp.status_code == 200, resp.text


@dataclass
class World:
    kind: str
    backend: Any
    app: FastAPI
    client: httpx.AsyncClient
    devices: TokenDevices
    users: InMemoryUsersStore

    async def new_user(self, label: str = "U") -> Me:
        from isolation_harness import new_actor  # not at the top: it imports `conftest`

        user = await self.users.ensure(uuid4(), None)
        actor = new_actor(label, user.id)
        self.devices.add_device(actor.device_id, "iphone", f"world {label}", actor.user_id)
        await self.backend.add_users([actor])
        return Me(self, actor)


@asynccontextmanager
async def open_world(kind: str) -> AsyncIterator[World]:
    from isolation_harness import MemoryBackend, PostgresBackend, make_app

    backend: Any = MemoryBackend() if kind == "memory" else PostgresBackend()
    if isinstance(backend, PostgresBackend):
        await backend.open()
    try:
        devices = TokenDevices()
        users = InMemoryUsersStore(devices=devices)
        app = make_app(backend, devices, users)
        async with http_client(app) as client:
            yield World(kind, backend, app, client, devices, users)
    finally:
        await backend.close()


@pytest_asyncio.fixture(scope="module", loop_scope="module", params=BACKENDS)
async def world(request: pytest.FixtureRequest) -> AsyncIterator[World]:
    async with open_world(request.param) as w:
        yield w


@pytest_asyncio.fixture(loop_scope="module")
async def me(world: World) -> Me:
    return await world.new_user()


def event(
    type_: str, payload: dict[str, Any], at: str = "2026-11-10T06:00:00Z", tz: str = "Asia/Riyadh"
) -> dict[str, Any]:
    return {"id": str(uuid4()), "type": type_, "payload": payload, "occurred_at": at, "tz": tz}


def journal(part: str, at: str, answers: dict[str, Any] | None = None, tz: str = "Asia/Riyadh"):
    return event("journal_saved", {"part": part, "answers": answers or {}}, at, tz)


def mood(score: int, at: str, tz: str = "Asia/Riyadh") -> dict[str, Any]:
    return event("mood_logged", {"score": score}, at, tz)
