"""`GET /v1/export` (W15, S2): the caller's data as one JSON file, run as the tenant role.

Postgres tests use two seeded users (one row in every owned table, a device each, written with
foreign keys unchecked by `owned_rows`) and the real stores behind a real `yawmi_api` login. The
memory test checks the contract of an app with no database.
"""

import json
import re
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import asyncpg
import httpx
import pytest
from api_harness import SECRET, auth_header, build_app, http_client, open_api_login, open_pool
from pydantic import SecretStr
from test_account_delete_db import seed_user, wipe

from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import OWNED_TABLES, AsyncpgUsersStore
from yawmi.db.pool import get_pool
from yawmi.export import DROPPED_COLUMNS, EXPORT_EXCLUDED, EXPORT_TABLES
from yawmi.main import create_app
from yawmi.settings import Settings

SECRET_COLUMN = re.compile(r"(hash|token|secret|p256dh|^auth$|password)", re.IGNORECASE)


def _walk_keys(value: Any) -> set[str]:
    """Every key of every object in `value`, rows included."""
    if isinstance(value, dict):
        found = set(value)
        for item in value.values():
            found |= _walk_keys(item)
        return found
    if isinstance(value, list):
        return set().union(*(_walk_keys(v) for v in value)) if value else set()
    return set()


class Pg:
    """Two ordinary users on the shared test database, each with one row of everything."""

    def __init__(self, fixtures: asyncpg.Pool) -> None:
        self.fixtures = fixtures
        self.a, self.b = uuid.uuid4(), uuid.uuid4()
        self.headers: dict[uuid.UUID, dict[str, str]] = {}

    async def setup(self) -> None:
        await wipe(self.fixtures, (self.a, self.b))
        await seed_user(self.fixtures, self.a, "aaaa1111")
        await seed_user(self.fixtures, self.b, "bbbb2222")
        for user in (self.a, self.b):
            device = await self.fixtures.fetchval(
                "SELECT id FROM yawmi.devices WHERE user_id = $1", user
            )
            self.headers[user] = auth_header(device, "web", user)

    async def cleanup(self) -> None:
        await wipe(self.fixtures, (self.a, self.b))


@pytest.fixture
async def pg() -> AsyncIterator[Pg]:
    async with open_pool() as fixtures, open_api_login():
        world = Pg(fixtures)
        await world.setup()
        try:
            yield world
        finally:
            await world.cleanup()


@pytest.fixture
async def client(pg: Pg) -> AsyncIterator[httpx.AsyncClient]:
    pool = get_pool()
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib", jwt_secret=SecretStr(SECRET)
    )
    app = create_app(
        settings=settings, devices=AsyncpgDeviceStore(pool), users=AsyncpgUsersStore(pool)
    )
    app.state.use_db = True
    async with http_client(app) as c:
        yield c


async def export_of(client: httpx.AsyncClient, pg: Pg, user: uuid.UUID) -> httpx.Response:
    return await client.get("/v1/export", headers=pg.headers[user])


async def test_export_shape_version_1(client: httpx.AsyncClient, pg: Pg) -> None:
    response = await export_of(client, pg, pg.a)
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"format", "version", "exported_at", "user", "tables"}
    assert body["format"] == "yawmi-export" and body["version"] == 1
    assert datetime.fromisoformat(body["exported_at"]).tzinfo is not None
    assert body["user"] == {"id": str(pg.a), "email": "aaaa1111@x.test"}
    assert response.headers["content-type"].startswith("application/json")
    assert re.fullmatch(
        r'attachment; filename="yawmi-export-\d{4}-\d{2}-\d{2}\.json"',
        response.headers["content-disposition"],
    )
    assert response.headers["cache-control"] == "no-store"


async def test_export_contains_every_owned_table_or_justified_exclusion(
    client: httpx.AsyncClient, pg: Pg
) -> None:
    assert set(EXPORT_EXCLUDED) <= set(OWNED_TABLES)
    assert all(reason.strip() for reason in EXPORT_EXCLUDED.values())
    assert set(EXPORT_TABLES) | set(EXPORT_EXCLUDED) == set(OWNED_TABLES)
    tables = (await export_of(client, pg, pg.a)).json()["tables"]
    for table in OWNED_TABLES:
        if table in EXPORT_EXCLUDED:
            assert table not in tables, table
        else:
            assert table in tables, table
            assert len(tables[table]) >= 1, f"{table}: the seeded row is missing from the export"
    assert "devices" in tables and len(tables["devices"]) == 1


async def test_export_has_no_other_users_rows(client: httpx.AsyncClient, pg: Pg) -> None:
    for mine, theirs in ((pg.a, pg.b), (pg.b, pg.a)):
        response = await export_of(client, pg, mine)
        text = response.text
        assert str(theirs) not in text
        assert ("bbbb2222" if theirs == pg.b else "aaaa1111") not in text
        for table, rows in response.json()["tables"].items():
            if table == "devices":
                assert [r["name"] for r in rows] == [
                    "dev aaaa1111" if mine == pg.a else "dev bbbb2222"
                ]
                continue
            expected = await pg.fixtures.fetchval(
                f"SELECT count(*) FROM yawmi.{table} WHERE user_id = $1",
                mine,
            )
            assert len(rows) == expected, table


async def test_export_has_no_secret_columns(client: httpx.AsyncClient, pg: Pg) -> None:
    response = await export_of(client, pg, pg.a)
    keys = _walk_keys(response.json()["tables"])
    assert [k for k in sorted(keys) if SECRET_COLUMN.search(k)] == []
    for forbidden in ("p256dh", "auth", "refresh_hash", "request_hash", "refresh_rotated_at"):
        assert forbidden not in keys
    assert "https://push.example" not in response.text  # the push endpoints are not exported
    assert all(
        DROPPED_COLUMNS[t] and isinstance(DROPPED_COLUMNS[t], frozenset) for t in DROPPED_COLUMNS
    )
    # a device is its name, kind and dates only
    device = response.json()["tables"]["devices"][0]
    assert set(device) == {"name", "kind", "paired_at", "revoked_at"}


async def test_export_is_stable_between_two_calls(client: httpx.AsyncClient, pg: Pg) -> None:
    first = (await export_of(client, pg, pg.a)).json()
    second = (await export_of(client, pg, pg.a)).json()
    assert first["tables"] == second["tables"]


async def test_export_filename_uses_the_users_time_zone(
    client: httpx.AsyncClient, pg: Pg, monkeypatch: pytest.MonkeyPatch
) -> None:
    await pg.fixtures.execute(
        "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'time_zone', $2::jsonb)"
        " ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
        pg.a,
        json.dumps("Pacific/Kiritimati"),  # UTC+14
    )
    monkeypatch.setattr("yawmi.export.utc_now", lambda: datetime(2026, 12, 3, 23, 30, tzinfo=UTC))
    disposition = (await export_of(client, pg, pg.a)).headers["content-disposition"]
    assert disposition == 'attachment; filename="yawmi-export-2026-12-04.json"'
    other = (await export_of(client, pg, pg.b)).headers["content-disposition"]
    assert other == 'attachment; filename="yawmi-export-2026-12-04.json"'  # Riyadh: 02:30 next day


async def test_export_needs_a_device_token(client: httpx.AsyncClient) -> None:
    assert (await client.get("/v1/export")).status_code == 401


async def test_export_without_a_database_is_an_empty_but_complete_file() -> None:
    app = build_app(lambda _app: None)
    async with http_client(app) as client:
        response = await client.get("/v1/export", headers=auth_header(uuid.uuid4()))
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body["tables"]) == {*EXPORT_TABLES, "devices"}
    assert all(rows == [] for rows in body["tables"].values())
