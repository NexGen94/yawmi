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
from api_harness import auth_header, build_app, http_client, open_api_login
from fastapi import FastAPI
from goals_harness import open_goals_pool
from test_local_goals import clear_local_tables, ensure_local_tables

from yawmi.db.pool import set_pool
from yawmi.db.tenant import OWNER_ID, MirrorUnavailable, PerUser, Tenant, TenantPool
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.goals.reader import AsyncpgGoalsReader
from yawmi.goals.source import MirrorGoalsSource
from yawmi.habits.store import AsyncpgMirrorReader
from yawmi.imports.mirror import read_mirror_bundle
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.prefs.store import AsyncpgPrefsStore, goals_source_from_stored
from yawmi.today.reader import AsyncpgTodayReader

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


# --- the mirror is the owner's only (design T3 section 4, step T4) ---------------------------------
#
# A second user is always on the local goals: the switch is never read for them, the mirror is
# never queried for them, and the database says the same through the real `yawmi_api` login
# (`open_api_login`), where the tenant role of a non-owner holds nothing on `raqib` or `yawmi_ro`.

OTHER_OUTCOME = "G-0b5e7a11"


@pytest.fixture
async def api_login(backend: Backend) -> AsyncIterator[asyncpg.Pool]:
    """The app's pool logs in as `yawmi_api` itself, as in production."""
    async with open_api_login() as pool:
        yield pool


async def second_user(app: FastAPI, backend: Backend) -> tuple[UUID, dict[str, str]]:
    """A user that is not the owner, with a row in `yawmi.users` and a web device."""
    user = await app.state.users.ensure(uuid4(), "second@example.test")
    await backend.pool.execute("INSERT INTO yawmi.users (id) VALUES ($1)", user.id)
    device = await app.state.devices.create_device("second web", "web", "hash", user.id)
    return user.id, auth_header(device, "web", user_id=user.id)


@pytest.fixture
async def other_user_rows(backend: Backend) -> AsyncIterator[list[UUID]]:
    """The users `second_user` made, removed with their rows after the test."""
    made: list[UUID] = []
    yield made
    for user_id in made:
        await backend.pool.execute("DELETE FROM yawmi.user_settings WHERE user_id = $1", user_id)
        await backend.pool.execute("DELETE FROM yawmi.outcomes WHERE user_id = $1", user_id)
        await backend.pool.execute("DELETE FROM yawmi.users WHERE id = $1", user_id)


def watch_switch(monkeypatch: pytest.MonkeyPatch) -> list[UUID | None]:
    """Every read of the switch, by the tenant that made it (`None`: a pool that is no tenant's)."""
    seen: list[UUID | None] = []
    real = AsyncpgPrefsStore.get_goals_source

    async def spy(self: AsyncpgPrefsStore) -> Any:
        pool = self._pool
        seen.append(pool.tenant.user_id if isinstance(pool, TenantPool) else None)
        return await real(self)

    monkeypatch.setattr(AsyncpgPrefsStore, "get_goals_source", spy)
    return seen


async def test_a_non_owner_reads_only_their_own_local_goals_and_never_the_switch(
    backend: Backend,
    api_login: asyncpg.Pool,
    other_user_rows: list[UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await backend.seed_mirror_outcome("O1", title="عنوان المرآة")
    await backend.seed_local_outcome("O2", title="عنوان المالك المحلي")  # the owner's own rows
    seen = watch_switch(monkeypatch)
    app = build_app(lambda a: None)
    async with http_client(app) as c:
        other, headers = await second_user(app, backend)
        other_user_rows.append(other)
        await backend.pool.execute(
            "INSERT INTO yawmi.outcomes (user_id, code, title, track, target_date, acceptance)"
            " VALUES ($1, $2, 'عنوان المستخدم', 'المسار', '2027-06-30', 'معيار')",
            other,
            OTHER_OUTCOME,
        )
        shown = await c.get("/v1/goals", headers=headers)
        owner = await c.get("/v1/goals", headers=auth())

    assert shown.status_code == 200, shown.text
    assert shown.json()["goals_source"] == "local"
    assert [o["code"] for o in shown.json()["outcomes"]] == [OTHER_OUTCOME]
    assert "المرآة" not in shown.text and "المالك" not in shown.text
    assert other not in seen  # the switch is not even asked for them
    # and the owner still reads the mirror through the real yawmi_api login
    assert owner.json()["goals_source"] == "mirror"
    assert [o["code"] for o in owner.json()["outcomes"]] == ["O1"]
    assert OWNER_ID in seen


async def test_a_stored_switch_value_does_not_move_a_non_owner_to_the_mirror(
    backend: Backend, api_login: asyncpg.Pool, other_user_rows: list[UUID]
) -> None:
    await backend.seed_mirror_outcome("O1", title="عنوان المرآة")
    app = build_app(lambda a: None)
    async with http_client(app) as c:
        other, headers = await second_user(app, backend)
        other_user_rows.append(other)
        await backend.pool.execute(
            "INSERT INTO yawmi.user_settings (user_id, key, value)"
            " VALUES ($1, 'goals_source', '\"mirror\"'::jsonb)",
            other,
        )
        shown = await c.get("/v1/goals", headers=headers)
    assert shown.status_code == 200, shown.text
    assert shown.json()["goals_source"] == "local"
    assert shown.json()["outcomes"] == []


async def test_a_non_owner_gets_410_on_the_mirror_routes_and_the_local_path_elsewhere(
    backend: Backend, api_login: asyncpg.Pool, other_user_rows: list[UUID]
) -> None:
    page_id = await backend.seed_mirror_card("card", title="بطاقة المرآة", outcome="O1")
    app = build_app(lambda a: None)
    async with http_client(app) as c:
        other, headers = await second_user(app, backend)
        other_user_rows.append(other)
        edits = await c.get("/v1/goal-edits", headers=headers)
        cancel = await c.post(f"/v1/goal-edits/{uuid4()}/cancel", headers=headers)
        patched = await c.patch("/v1/outcomes/O1", json={"title": "عنوان"}, headers=headers)
        to_habit = await c.post(f"/v1/goals/{page_id}/to-habit", headers=headers)
        owner_patched = await c.patch("/v1/outcomes/O1", json={"title": "عنوان"}, headers=auth())
    assert edits.status_code == 410
    assert cancel.status_code == 410
    assert patched.status_code == 404  # `require_local` passes: the local path, no such outcome
    assert to_habit.status_code == 404  # the mirror's page is not theirs to see
    assert page_id not in to_habit.text
    assert owner_patched.status_code == 409  # the owner is on the mirror: local writes refused


async def test_the_yawmi_api_login_reads_no_mirror_object_and_only_the_owner_role_does(
    backend: Backend, api_login: asyncpg.Pool
) -> None:
    await backend.seed_mirror_outcome("O1", title="عنوان المرآة")
    as_owner = TenantPool(api_login, Tenant(OWNER_ID))
    as_other = TenantPool(api_login, Tenant(uuid4()))
    assert await as_owner.fetchval("SELECT count(*) FROM raqib.goals") == 1
    assert await as_owner.fetchval("SELECT count(*) FROM yawmi_ro.notion_card_fields") == 0
    for relation in ("raqib.goals", "yawmi_ro.notion_card_fields", "raqib.v_journal_daily"):
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await as_other.fetchval(f"SELECT count(*) FROM {relation}")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await api_login.fetchval(f"SELECT count(*) FROM {relation}")  # plain yawmi_api too


async def test_every_mirror_reader_refuses_a_tenant_that_is_not_the_owner(
    backend: Backend, api_login: asyncpg.Pool
) -> None:
    other = TenantPool(api_login, Tenant(uuid4()))
    with pytest.raises(MirrorUnavailable):
        AsyncpgGoalsReader(other)
    with pytest.raises(MirrorUnavailable):
        AsyncpgMirrorReader(other)
    with pytest.raises(MirrorUnavailable):
        MirrorGoalsSource(other)
    with pytest.raises(MirrorUnavailable):
        await AsyncpgTodayReader(other).cycles()
    with pytest.raises(MirrorUnavailable):
        await read_mirror_bundle(api_login, tenant=Tenant(uuid4()))
    assert AsyncpgGoalsReader(TenantPool(api_login, Tenant(OWNER_ID)))  # the owner's is built


async def test_the_switch_is_the_owners_alone(backend: Backend, api_login: asyncpg.Pool) -> None:
    owner = AsyncpgPrefsStore(TenantPool(api_login, Tenant(OWNER_ID)))
    other = AsyncpgPrefsStore(TenantPool(api_login, Tenant(uuid4())))
    assert await other.get_goals_source() == "local"  # whatever is stored, and nothing is read
    with pytest.raises(MirrorUnavailable):
        await other.set_goals_source("mirror")
    await owner.set_goals_source("local")
    assert await owner.get_goals_source() == "local"
    assert await backend.pool.fetchval("SELECT count(*) FROM yawmi.user_settings") == 1


async def test_a_mirror_reader_reached_by_mistake_answers_410_with_no_detail() -> None:
    """The net under the routes' checks: `MirrorUnavailable` is a 410 that names nothing."""
    app = build_app(lambda a: None)

    @app.get("/v1/_probe")
    async def probe() -> None:
        raise MirrorUnavailable

    async with http_client(app) as c:
        shown = await c.get("/v1/_probe")
    assert shown.status_code == 410
    assert shown.json() == {"detail": "مرآة الأهداف غير متاحة لهذا الحساب"}


async def test_an_injected_source_is_never_a_non_owners_unless_it_is_theirs_per_user(
    backend: Backend, api_login: asyncpg.Pool, other_user_rows: list[UUID]
) -> None:
    """The one production injector (the parity check) builds the owner's local source. A plain
    injected source, even a local one reading the mirror's readings, is not handed to anyone else;
    a `PerUser` one is, as each user's own."""
    await backend.seed_local_outcome("O2", title="عنوان المالك المحلي")
    shared = LocalGoalsSource(TenantPool(api_login, Tenant(OWNER_ID)), mirror_readings=True)

    def install_shared(app: FastAPI) -> None:
        app.state.goals_source = shared

    class OwnLocal(PerUser[LocalGoalsSource]):
        def for_user(self, user_id: UUID) -> LocalGoalsSource:
            return LocalGoalsSource(TenantPool(api_login, Tenant(user_id)))

    def install_per_user(app: FastAPI) -> None:
        app.state.goals_source = OwnLocal(lambda: shared)

    for install in (install_shared, install_per_user):
        app = build_app(install)
        async with http_client(app) as c:
            other, headers = await second_user(app, backend)
            other_user_rows.append(other)
            shown = await c.get("/v1/goals", headers=headers)
            owner = await c.get("/v1/goals", headers=auth())
        assert shown.status_code == 200, shown.text
        assert shown.json()["outcomes"] == [], install.__name__  # not the owner's rows
        assert [o["code"] for o in owner.json()["outcomes"]] == ["O2"]  # the owner is served


async def test_an_older_injected_reader_is_the_mirror_and_a_non_owner_never_gets_it(
    backend: Backend, api_login: asyncpg.Pool, other_user_rows: list[UUID]
) -> None:
    from yawmi.goals.memory import InMemoryGoalsReader

    def install(app: FastAPI) -> None:
        app.state.goals = InMemoryGoalsReader()

    app = build_app(install)
    async with http_client(app) as c:
        other, headers = await second_user(app, backend)
        other_user_rows.append(other)
        shown = await c.get("/v1/goals", headers=headers)
        owner = await c.get("/v1/goals", headers=auth())
    assert shown.status_code == 200, shown.text
    assert shown.json()["goals_source"] == "local"
    assert owner.json()["goals_source"] == "mirror"
