"""Tests for `GET`, `PUT`, and `DELETE` `/v1/indicators` (memory and Postgres backends)."""

import json
import urllib.parse
from collections.abc import AsyncIterator
from typing import Any, Protocol
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import auth_header as bearer
from api_harness import build_app, http_client, open_backend
from db_schema import owner_db
from fastapi import FastAPI

from yawmi.indicators.memory import InMemoryIndicatorStore
from yawmi.indicators.models import IndicatorIO
from yawmi.indicators.store import AsyncpgIndicatorStore

DEVICE_ID = UUID("00000000-0000-7000-8000-000000000402")


class Backend(Protocol):
    indicators: Any

    def install(self, app: FastAPI) -> None: ...
    async def setup(self) -> None: ...
    async def cleanup(self) -> None: ...


class MemoryBackend:
    def __init__(self) -> None:
        self.indicators = InMemoryIndicatorStore()

    def install(self, app: FastAPI) -> None:
        app.state.indicators = self.indicators

    async def setup(self) -> None:
        pass

    async def cleanup(self) -> None:
        self.indicators = InMemoryIndicatorStore()


class PostgresBackend:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.indicators = AsyncpgIndicatorStore(owner_db())

    def install(self, app: FastAPI) -> None:
        app.state.indicators = self.indicators

    async def setup(self) -> None:
        await self.cleanup()
        await self.pool.execute(
            "INSERT INTO yawmi.devices (id, name, kind, paired_at) VALUES ($1, $2, 'web', now())"
            " ON CONFLICT (id) DO NOTHING",
            DEVICE_ID,
            "t10 indicators test device",
        )

    async def cleanup(self) -> None:
        await self.pool.execute("DELETE FROM yawmi.indicators")


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Backend]:
    async with open_backend(request.param, MemoryBackend, PostgresBackend) as b:
        yield b


@pytest.fixture
def app(backend: Backend) -> FastAPI:
    return build_app(backend.install)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(app) as c:
        yield c


def auth_header() -> dict[str, str]:
    return bearer(DEVICE_ID)


async def test_habit_indicator_validation_errors(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    # habit with source "milestones" -> 422
    resp = await client.put(
        "/v1/indicators/habit/reading",
        json={
            "subject_kind": "habit",
            "subject_ref": "reading",
            "source": "milestones",
            "measure": "completion",
            "period": "week",
            "display": "ring",
        },
        headers=auth_header(),
    )
    assert resp.status_code == 422, resp.text

    # habit with reminder -> 422
    resp = await client.put(
        "/v1/indicators/habit/reading",
        json={
            "subject_kind": "habit",
            "subject_ref": "reading",
            "source": "habit_logs",
            "measure": "completion",
            "period": "week",
            "display": "ring",
            "reminder": {"time": "20:00", "days_mask": 127},
        },
        headers=auth_header(),
    )
    assert resp.status_code == 422, resp.text


async def test_goal_indicator_crud_and_deduplication(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    # Initially empty list
    get_resp = await client.get("/v1/indicators", headers=auth_header())
    assert get_resp.status_code == 200
    assert get_resp.json() == {"items": []}

    # goal with tasks and reminder -> 200
    item = {
        "subject_kind": "goal",
        "subject_ref": "G-00000001",
        "title_ar": "مؤشر الهدف الصحي",
        "source": "tasks",
        "measure": "completion",
        "target": 10.0,
        "period": "cycle",
        "display": "bar",
        "reminder": {"time": "20:00", "days_mask": 127},
    }
    put_resp = await client.put("/v1/indicators/goal/G-00000001", json=item, headers=auth_header())
    assert put_resp.status_code == 200, put_resp.text
    saved = put_resp.json()
    assert saved["subject_kind"] == "goal"
    assert saved["subject_ref"] == "G-00000001"
    assert saved["reminder"] == {"time": "20:00", "days_mask": 127}

    # PUT second time with updated title keeps exactly one row
    item["title_ar"] = "عنوان معدل"
    put_resp2 = await client.put("/v1/indicators/goal/G-00000001", json=item, headers=auth_header())
    assert put_resp2.status_code == 200
    assert put_resp2.json()["title_ar"] == "عنوان معدل"

    list_resp = await client.get("/v1/indicators", headers=auth_header())
    assert list_resp.status_code == 200
    items = list_resp.json()["items"]
    assert len(items) == 1
    assert items[0]["title_ar"] == "عنوان معدل"

    # DELETE -> 204
    del_resp = await client.delete("/v1/indicators/goal/G-00000001", headers=auth_header())
    assert del_resp.status_code == 204

    # List is now empty
    list_resp_after = await client.get("/v1/indicators", headers=auth_header())
    assert list_resp_after.status_code == 200
    assert list_resp_after.json() == {"items": []}


def goal_body(**over: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "subject_kind": "goal",
        "subject_ref": "G-00000001",
        "source": "tasks",
        "measure": "completion",
        "period": "cycle",
        "display": "bar",
    }
    return body | over


def habit_body(**over: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "subject_kind": "habit",
        "subject_ref": "read",
        "source": "habit_logs",
        "measure": "strength",
        "period": "week",
        "display": "ring",
    }
    return body | over


def raw_json(headers: dict[str, str] | None = None) -> dict[str, str]:
    return (headers or auth_header()) | {"Content-Type": "application/json"}


async def test_the_subject_is_the_urls_and_a_mismatching_body_is_a_422_that_stores_nothing(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    # a habit body sent to a goal URL, and a goal body (with a reminder) sent to a habit URL
    for url, body in (
        ("/v1/indicators/goal/G-00000001", habit_body()),
        ("/v1/indicators/habit/read", goal_body(reminder={"time": "20:00", "days_mask": 127})),
        ("/v1/indicators/goal/G-00000001", goal_body(subject_ref="G-00000002")),
        ("/v1/indicators/goal/G-00000001", goal_body(subject_kind="habit", source="habit_logs")),
    ):
        resp = await client.put(url, json=body, headers=auth_header())
        assert resp.status_code == 422, (url, resp.text)
    assert await backend.indicators.list() == []


async def test_a_body_without_the_subject_is_a_422(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    body = goal_body()
    del body["subject_kind"]
    resp = await client.put("/v1/indicators/goal/G-00000001", json=body, headers=auth_header())
    assert resp.status_code == 422, resp.text


@pytest.mark.parametrize(
    "over",
    [
        {"title_ar": "عنوان\x00خبيث"},
        {"title_ar": "أ" * 5000},
        {"title_ar": "أ" * 81},
        {"title_ar": "   "},
        {"title_ar": ""},
        {"target": 0},
        {"target": -1},
        {"target": float("inf")},
        {"target": 1e12},
    ],
)
async def test_the_new_text_and_number_fields_are_validated(
    client: httpx.AsyncClient, backend: Backend, over: dict[str, Any]
) -> None:
    resp = await client.put(
        "/v1/indicators/goal/G-00000001",
        content=json.dumps(goal_body(**over)).encode(),
        headers=raw_json(),
    )
    assert resp.status_code == 422, resp.text
    assert await backend.indicators.list() == []


async def test_a_lone_surrogate_in_the_title_is_a_422(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    raw = json.dumps(goal_body())[:-1] + ', "title_ar": "' + "\\" + 'ud800"}'
    resp = await client.put(
        "/v1/indicators/goal/G-00000001", content=raw.encode(), headers=raw_json()
    )
    assert resp.status_code == 422, resp.text


@pytest.mark.parametrize("ref", ["%20", "%20%20", "%00", "a%00b", "x" * 129])
async def test_a_blank_nul_or_long_subject_ref_is_a_422_on_every_verb(
    client: httpx.AsyncClient, backend: Backend, ref: str
) -> None:
    decoded = urllib.parse.unquote(ref)
    put = await client.put(
        f"/v1/indicators/goal/{ref}", json=goal_body(subject_ref=decoded), headers=auth_header()
    )
    assert put.status_code == 422, put.text
    delete = await client.delete(f"/v1/indicators/goal/{ref}", headers=auth_header())
    assert delete.status_code == 422, delete.text
    assert await backend.indicators.list() == []


async def test_the_id_is_the_servers_and_stays_when_the_indicator_is_replaced(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    first = await client.put(
        "/v1/indicators/goal/G-00000001",
        json=goal_body(id=str(uuid4()), updated_at="2001-01-01T00:00:00Z"),
        headers=auth_header(),
    )
    assert first.status_code == 200, first.text
    second = await client.put(
        "/v1/indicators/goal/G-00000001", json=goal_body(title_ar="ثانٍ"), headers=auth_header()
    )
    assert second.json()["id"] == first.json()["id"]
    assert second.json()["updated_at"] >= first.json()["updated_at"]
    assert not second.json()["updated_at"].startswith("2001")


async def test_the_store_lists_puts_and_deletes_by_the_registry_names(backend: Backend) -> None:
    saved = await backend.indicators.put(IndicatorIO(**goal_body()))
    assert (saved.subject_kind, saved.subject_ref) == ("goal", "G-00000001")
    assert [i.subject_ref for i in await backend.indicators.list()] == ["G-00000001"]
    assert await backend.indicators.delete("goal", "G-00000001") is True
    assert await backend.indicators.delete("goal", "G-00000001") is False
    assert await backend.indicators.list() == []


async def test_the_put_body_is_the_one_indicator_schema(
    client: httpx.AsyncClient, backend: Backend, app: FastAPI
) -> None:
    spec = app.openapi()
    schemas = spec["components"]["schemas"]
    assert "IndicatorIn" not in schemas
    put = spec["paths"]["/v1/indicators/{subject_kind}/{subject_ref}"]["put"]
    body = put["requestBody"]["content"]["application/json"]["schema"]
    assert body == {"$ref": "#/components/schemas/IndicatorIO"}
    # one schema serves as request and response: no `-Input` / `-Output` pair
    assert not [name for name in schemas if name.startswith("IndicatorIO-")]
