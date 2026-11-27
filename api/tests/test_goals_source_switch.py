"""The `goals_source` switch: `mirror` (default) or `local`, read from `yawmi.user_settings` on
every request, so flipping it needs no redeploy and no rebuilt app.

Postgres only: the switch is a row of `yawmi.user_settings` and the local source reads the local
tables of migration 0004. The server's day is 2026-11-10 (the pinned clock of `conftest.py`).
"""

import json
from collections.abc import AsyncIterator
from datetime import date
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import auth_header, build_app, http_client
from goals_harness import open_goals_pool
from test_local_goals import clear_local_tables, ensure_local_tables

from yawmi.db.pool import set_pool
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.prefs.store import AsyncpgPrefsStore, goals_source_from_stored

DEVICE = UUID("00000000-0000-7000-8000-000000000431")
PREFIX = "t32_"
OUTCOMES = [f"O{n}" for n in range(1, 13)]
MIRROR_CYCLE, LOCAL_CYCLE = 61, 62


def auth() -> dict[str, str]:
    return auth_header(DEVICE)


class Backend:
    """Rows of the mirror, of the local tables and of the settings, removed afterwards."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.prefs = AsyncpgPrefsStore(pool)

    async def cleanup(self) -> None:
        pool = self.pool
        await clear_local_tables(pool)
        await pool.execute("DELETE FROM raqib.notion_cards WHERE page_id LIKE $1", PREFIX + "%")
        await pool.execute(
            "DELETE FROM raqib.cycles WHERE cycle_no = ANY($1)", [MIRROR_CYCLE, LOCAL_CYCLE]
        )
        await pool.execute("DELETE FROM raqib.goals WHERE code = ANY($1)", [*OUTCOMES, "weight"])
        await pool.execute("DELETE FROM yawmi.user_settings WHERE key = 'goals_source'")

    async def seed_mirror_outcome(self, code: str, *, title: str) -> None:
        await self.pool.execute(
            "INSERT INTO raqib.goals (code, title, track, target_date, acceptance)"
            " VALUES ($1, $2, 'المسار', '2027-06-30', 'معيار')",
            code,
            title,
        )

    async def seed_local_outcome(self, code: str, *, title: str) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, external_id)"
            " VALUES ($1, $2, 'المسار', '2027-06-30', 'معيار', $1)",
            code,
            title,
        )

    async def seed_mirror_card(self, key: str, *, title: str, outcome: str) -> str:
        page_id = PREFIX + key
        await self.pool.execute(
            "INSERT INTO raqib.notion_cards (page_id, title, outcome_codes)"
            " VALUES ($1, $2, $3::jsonb)",
            page_id,
            title,
            json.dumps([outcome]),
        )
        return page_id

    async def seed_local_card(self, key: str, *, title: str, outcome: str) -> UUID:
        card_id = uuid4()
        await self.pool.execute(
            "INSERT INTO yawmi.cards (id, title, external_id) VALUES ($1, $2, $3)",
            card_id,
            title,
            PREFIX + key,
        )
        await self.pool.execute(
            "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2)", card_id, outcome
        )
        return card_id

    async def seed_cycles(self) -> None:
        """A mirror cycle and a local one, each containing today, with different numbers."""
        for table, no in (("raqib.cycles", MIRROR_CYCLE), ("yawmi.cycles", LOCAL_CYCLE)):
            await self.pool.execute(
                f"INSERT INTO {table} (cycle_no, stage_no, start_date, end_date, review_start,"
                " review_end, theme, gate) VALUES ($1, 1, $2, $3, $3, $3, 'موضوع', 'بوابة')",
                no,
                date(2026, 10, 31),
                date(2026, 12, 11),
            )

    async def plant_raw_setting(self, key: str, value: Any) -> None:
        """A stored value as it is, without the store's validation."""
        await self.pool.execute(
            "INSERT INTO yawmi.user_settings (key, value) VALUES ($1, $2::jsonb)"
            " ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
            key,
            json.dumps(value),
        )


@pytest.fixture
async def backend() -> AsyncIterator[Backend]:
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    b = Backend(pool)
    await b.cleanup()
    set_pool(pool)
    try:
        yield b
    finally:
        set_pool(None)
        await b.cleanup()
        await pool.close()


@pytest.fixture
async def client(backend: Backend) -> AsyncIterator[httpx.AsyncClient]:
    # nothing injected: every reader is the production one over the test pool
    async with http_client(build_app(lambda app: None)) as c:
        yield c


async def test_goals_source_defaults_to_mirror_and_switches_without_redeploy(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    assert await backend.prefs.get_goals_source() == "mirror"
    await backend.seed_mirror_outcome("O1", title="عنوان المرآة")
    await backend.seed_local_outcome("O1", title="عنوان محلي")

    r1 = await client.get("/v1/goals", headers=auth())
    assert r1.status_code == 200
    assert r1.json()["goals_source"] == "mirror"
    assert r1.json()["outcomes"][0]["title"] == "عنوان المرآة"

    # Flip in yawmi.user_settings directly without rebuilding the FastAPI app
    await backend.prefs.set_goals_source("local")
    r2 = await client.get("/v1/goals", headers=auth())
    assert r2.status_code == 200
    assert r2.json()["goals_source"] == "local"
    assert r2.json()["outcomes"][0]["title"] == "عنوان محلي"

    # Also applies to /v1/overview, /v1/today, /v1/goals/{ref}/to-habit, and grounding reader
    ov = await client.get("/v1/overview", headers=auth())
    assert ov.json()["outcomes"][0]["title"] == "عنوان محلي"

    # and back: the very next request reads the mirror again
    await backend.prefs.set_goals_source("mirror")
    r3 = await client.get("/v1/goals", headers=auth())
    assert r3.json()["goals_source"] == "mirror"
    assert r3.json()["outcomes"][0]["title"] == "عنوان المرآة"


async def test_today_plan_follows_the_switch(client: httpx.AsyncClient, backend: Backend) -> None:
    await backend.seed_cycles()
    mirror = await client.get("/v1/today", headers=auth())
    assert mirror.status_code == 200
    assert mirror.json()["plan"]["cycle"] == MIRROR_CYCLE

    await backend.prefs.set_goals_source("local")
    local = await client.get("/v1/today", headers=auth())
    assert local.status_code == 200
    assert local.json()["plan"]["cycle"] == LOCAL_CYCLE


async def test_to_habit_follows_the_switch_and_takes_the_local_uuid(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.seed_mirror_outcome("O1", title="مخرج")
    await backend.seed_local_outcome("O1", title="مخرج")
    page_id = await backend.seed_mirror_card("card", title="بطاقة المرآة", outcome="O1")
    card_id = await backend.seed_local_card("card", title="بطاقة محلية", outcome="O1")

    mirror = await client.post(f"/v1/goals/{page_id}/to-habit", headers=auth())
    assert mirror.status_code == 200, mirror.text
    assert mirror.json()["title_ar"] == "بطاقة المرآة"
    assert mirror.json()["goal_ref"] == page_id
    # the mirror knows no local uuid
    assert (await client.post(f"/v1/goals/{card_id}/to-habit", headers=auth())).status_code == 404

    await backend.prefs.set_goals_source("local")
    by_uuid = await client.post(f"/v1/goals/{card_id}/to-habit", headers=auth())
    assert by_uuid.status_code == 200, by_uuid.text
    assert by_uuid.json()["title_ar"] == "بطاقة محلية"
    # the draft links the habit to the page id the goals screen shows, not the raw uuid
    assert by_uuid.json()["goal_ref"] == page_id
    assert by_uuid.json()["outcome"] == "O1"


async def test_an_injected_source_wins_over_the_setting(backend: Backend) -> None:
    await backend.seed_mirror_outcome("O1", title="عنوان المرآة")
    await backend.seed_local_outcome("O1", title="عنوان محلي")

    def install(app: Any) -> None:
        app.state.goals_source = LocalGoalsSource(backend.pool, mirror_readings=True)

    async with http_client(build_app(install)) as c:
        body = (await c.get("/v1/goals", headers=auth())).json()
    assert await backend.prefs.get_goals_source() == "mirror"
    assert body["goals_source"] == "local"
    assert body["outcomes"][0]["title"] == "عنوان محلي"


async def test_corrupt_goals_source_falls_back_to_mirror(backend: Backend) -> None:
    await backend.plant_raw_setting("goals_source", {"bad": 1})
    assert await backend.prefs.get_goals_source() == "mirror"
    await backend.plant_raw_setting("goals_source", "invalid_mode")
    assert await backend.prefs.get_goals_source() == "mirror"
    await backend.plant_raw_setting("goals_source", "local")
    assert await backend.prefs.get_goals_source() == "local"


async def test_the_settings_route_neither_shows_nor_changes_goals_source(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.prefs.set_goals_source("local")
    shown = await client.get("/v1/settings", headers=auth())
    assert shown.status_code == 200
    assert "goals_source" not in shown.json()
    patched = await client.patch("/v1/settings", headers=auth(), json={"goals_source": "mirror"})
    assert patched.status_code == 422
    assert await backend.prefs.get_goals_source() == "local"


async def test_memory_prefs_store_keeps_goals_source() -> None:
    prefs = InMemoryPrefsStore()
    assert await prefs.get_goals_source() == "mirror"
    await prefs.set_goals_source("local")
    assert await prefs.get_goals_source() == "local"
    assert "goals_source" not in (await prefs.get()).model_dump()


@pytest.mark.parametrize(
    ("stored", "expected"),
    [
        ("local", "local"),  # a plain string (a JSON codec on the pool, a fake)
        ('"local"', "local"),  # jsonb text, as asyncpg returns it without a codec
        ("mirror", "mirror"),
        ('"mirror"', "mirror"),
        ('"invalid_mode"', "mirror"),
        ("invalid_mode", "mirror"),
        ('{"bad": 1}', "mirror"),
        ({"bad": 1}, "mirror"),
        (None, "mirror"),
    ],
)
def test_goals_source_from_stored_accepts_plain_and_json_text(stored: Any, expected: str) -> None:
    assert goals_source_from_stored(stored) == expected
