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
from dataclasses import dataclass, field, replace
from datetime import date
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

    async def add_habit(self, title: str, **fields: Any) -> str:
        """A habit through the public route; returns its code."""
        body = {
            "title_ar": title,
            "kind": "boolean",
            "target_per_period": 1,
            "period": "day",
            "start_day": "2026-11-01",
            **fields,
        }
        resp = await self.world.client.post("/v1/habits", json=body, headers=self.headers)
        assert resp.status_code == 201, resp.text
        return str(resp.json()["code"])

    async def add_milestone(self, title: str, due: str, done: bool = False) -> str:
        """A milestone: through the public route on Postgres (the local goal tables), a row of
        the user's listing on the memory backend (which has no goal tables); returns its id."""
        if self.world.kind == "postgres":
            body = {"title": title, "due_date": due, "done": done}
            resp = await self.world.client.post("/v1/milestones", json=body, headers=self.headers)
            assert resp.status_code == 201, resp.text
            return str(resp.json()["page_id"])
        from yawmi.today.reader import MilestoneRow

        source = self.world.backend.worlds[self.actor.user_id].goals_source
        page_id = f"m-{uuid4()}"
        source.rows.append(MilestoneRow(page_id, title, None, None, date.fromisoformat(due), done))
        return page_id

    async def move_milestone(self, page_id: str, due: str) -> None:
        if self.world.kind == "postgres":
            resp = await self.world.client.patch(
                f"/v1/milestones/{page_id}", json={"due_date": due}, headers=self.headers
            )
            assert resp.status_code == 200, resp.text
            return
        source = self.world.backend.worlds[self.actor.user_id].goals_source
        source.rows[:] = [
            replace(r, due_date=date.fromisoformat(due)) if r.page_id == page_id else r
            for r in source.rows
        ]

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
        from isolation_harness import LocalMemorySource, new_actor  # it imports `conftest`

        from yawmi.today.memory import InMemoryTodayReader
        from yawmi.today.reader import LogRow, MilestoneRow

        user = await self.users.ensure(uuid4(), None)
        actor = new_actor(label, user.id)
        self.devices.add_device(actor.device_id, "iphone", f"world {label}", actor.user_id)
        await self.backend.add_users([actor])
        if self.kind == "memory":

            class ListingSource(LocalMemorySource):
                """The memory user's goals source with the milestones a test lists."""

                rows: list[MilestoneRow]

                def __init__(self) -> None:
                    super().__init__()
                    self.rows = []

                async def today_milestones(self) -> list[MilestoneRow]:
                    return list(self.rows)

            memory_world = self.backend.worlds[actor.user_id]
            memory_world.goals_source = ListingSource()

            class LoggedToday(InMemoryTodayReader):
                """The memory reader of the day screens, with the habit logs the user's events
                projected (as the habit_logs table has them on Postgres)."""

                def _projected(self) -> list[LogRow]:
                    return [
                        LogRow(h.habit_code, h.day, h.value, h.status, h.note)
                        for h in memory_world.events.habit_logs.values()
                    ]

                async def habit_logs_range(
                    self, first: date, last: date, code: str | None = None
                ) -> list[LogRow]:
                    rows = [
                        r
                        for r in self._projected()
                        if first <= r.day <= last and (code is None or r.habit_code == code)
                    ]
                    return sorted(rows, key=lambda r: (r.day, r.habit_code))

            memory_world.today = LoggedToday()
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
