"""`410 Gone` on the goal edits and the Notion port, only while `goals_source = local`.

With the local source the goals are written in place (`yawmi.goal_changes`), so the pending-edit
log (`GET /v1/goal-edits`, `POST /v1/goal-edits/{id}/cancel`) and the applier's port
(`GET /v1/notion/changes`, `POST /v1/notion/changes/{id}/result`) are gone; on the mirror they
work as before. Postgres only: the switch is a row of `yawmi.user_settings`.
"""

from collections.abc import AsyncIterator
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import auth_header, build_app, http_client
from goals_harness import open_goals_pool
from test_local_goals import ensure_local_tables

from yawmi.db.pool import set_pool
from yawmi.prefs.store import AsyncpgPrefsStore

DEVICE = UUID("00000000-0000-7000-8000-000000000732")
SERVICE = UUID("00000000-0000-7000-8000-000000000733")
GONE = "انتقل مصدر الأهداف إلى التخزين المحلي"


def auth() -> dict[str, str]:
    return auth_header(DEVICE)


def service_auth() -> dict[str, str]:
    return auth_header(SERVICE, "service")


class Backend:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.prefs = AsyncpgPrefsStore(pool)

    async def cleanup(self) -> None:
        await self.pool.execute("DELETE FROM yawmi.user_settings WHERE key = 'goals_source'")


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
    app = build_app(lambda app: None)
    app.state.devices.add_device(SERVICE, "service")  # a service token must name a live device
    async with http_client(app) as c:
        yield c


async def test_goal_edits_returns_410_only_when_goals_source_is_local(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.prefs.set_goals_source("mirror")
    assert (await client.get("/v1/goal-edits", headers=auth())).status_code == 200
    assert (await client.get("/v1/notion/changes", headers=service_auth())).status_code == 200

    await backend.prefs.set_goals_source("local")
    r_edits = await client.get("/v1/goal-edits", headers=auth())
    r_cancel = await client.post(f"/v1/goal-edits/{uuid4()}/cancel", headers=auth())
    r_notion = await client.get("/v1/notion/changes", headers=service_auth())
    r_res = await client.post(
        f"/v1/notion/changes/{uuid4()}/result",
        json={"ok": True},
        headers=service_auth(),
    )
    for r in (r_edits, r_cancel, r_notion, r_res):
        assert r.status_code == 410


async def test_the_gone_answer_is_arabic_and_the_tokens_are_still_checked_first(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.prefs.set_goals_source("local")
    resp = await client.get("/v1/goal-edits", headers=auth())
    assert resp.json()["detail"] == GONE
    # the token rules come first: a device token on the port is still 403, none is 401
    assert (await client.get("/v1/notion/changes", headers=auth())).status_code == 403
    assert (await client.get("/v1/goal-edits")).status_code == 401
    # and back on the mirror the next request works again
    await backend.prefs.set_goals_source("mirror")
    assert (await client.get("/v1/goal-edits", headers=auth())).status_code == 200
