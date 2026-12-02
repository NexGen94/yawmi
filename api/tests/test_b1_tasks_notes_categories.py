"""B1 (H-10 + L-10): standalone tasks, completion notes, and habit categories.

Covers the 24 cases of H-10 §6 adapted to multi-user tenancy, plus multi-user isolation checks,
running against both the in-memory stores (`PerUser`) and Postgres (`TEST_DATABASE_URL`).
"""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Protocol
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import SECRET, TokenDevices, auth_header, http_client
from db_schema import (
    create_owner_pool,
    ensure_latest_schema,
    install_api_pool,
    uninstall_api_pool,
)
from fastapi import FastAPI
from pydantic import SecretStr
from system_habit_fixtures import insert_system_habits

from yawmi.auth.tokens import issue_access
from yawmi.auth.users import InMemoryUsersStore, User
from yawmi.db.tenant import OWNER_ID, PerUser, Tenant, TenantPool
from yawmi.events.memory_store import InMemoryEventStore
from yawmi.goals.child_weights_store import InMemoryChildWeightStore
from yawmi.goals.memory import InMemoryGoalsReader, InMemoryGoalTaskStore
from yawmi.goals.rows import OutcomeRow
from yawmi.habits.categories import InMemoryCategoryStore
from yawmi.habits.memory import InMemoryHabitStore
from yawmi.habits.store import StoredHabit
from yawmi.indicators.memory import InMemoryIndicatorStore
from yawmi.main import create_app
from yawmi.settings import Settings
from yawmi.today.memory import InMemoryTodayReader
from yawmi.today.reader import GoalRow

OTHER_ID = UUID("00000000-0000-7000-8000-0000000000b1")
OWNER_DEVICE = UUID("00000000-0000-7000-8000-000000000b01")
OTHER_DEVICE = UUID("00000000-0000-7000-8000-000000000b02")
PREFIX = "b1_"


def owner_auth(kind: str = "web") -> dict[str, str]:
    return auth_header(OWNER_DEVICE, kind, OWNER_ID)


def other_auth(kind: str = "web") -> dict[str, str]:
    token = issue_access(OTHER_DEVICE, kind, SECRET, 3600, user_id=OTHER_ID)
    return {"Authorization": f"Bearer {token}"}


class Backend(Protocol):
    def install(self, app: FastAPI) -> None: ...
    async def add_outcome(self, code: str) -> None: ...
    async def add_system_habit(self, code: str) -> None: ...
    async def raw_task(self, task_id: UUID) -> dict[str, Any] | None: ...
    async def raw_habit_log(self, code: str, day: date) -> dict[str, Any] | None: ...


class _World:
    def __init__(self) -> None:
        self.habits = InMemoryHabitStore()
        self.goal_tasks = InMemoryGoalTaskStore()
        self.events = InMemoryEventStore(tasks=self.goal_tasks)
        self.today = InMemoryTodayReader()
        self.goals = InMemoryGoalsReader()
        self.indicators = InMemoryIndicatorStore()
        self.goal_child_weights = InMemoryChildWeightStore()
        self.habit_categories = InMemoryCategoryStore(habits=self.habits)


class MemoryBackend:
    def __init__(self) -> None:
        self.worlds: dict[UUID, _World] = {OWNER_ID: _World(), OTHER_ID: _World()}

    def install(self, app: FastAPI) -> None:
        app.state.habits = PerUser(lambda: None)
        app.state.habits._stores = {u: w.habits for u, w in self.worlds.items()}
        app.state.events = PerUser(lambda: None)
        app.state.events._stores = {u: w.events for u, w in self.worlds.items()}
        app.state.goal_tasks = PerUser(lambda: None)
        app.state.goal_tasks._stores = {u: w.goal_tasks for u, w in self.worlds.items()}
        app.state.today = PerUser(lambda: None)
        app.state.today._stores = {u: w.today for u, w in self.worlds.items()}
        app.state.goals = PerUser(lambda: None)
        app.state.goals._stores = {u: w.goals for u, w in self.worlds.items()}
        app.state.indicators = PerUser(lambda: None)
        app.state.indicators._stores = {u: w.indicators for u, w in self.worlds.items()}
        app.state.goal_child_weights = PerUser(lambda: None)
        app.state.goal_child_weights._stores = {
            u: w.goal_child_weights for u, w in self.worlds.items()
        }
        app.state.habit_categories = PerUser(lambda: None)
        app.state.habit_categories._stores = {u: w.habit_categories for u, w in self.worlds.items()}

    async def add_outcome(self, code: str) -> None:
        w = self.worlds[OWNER_ID]
        row = OutcomeRow(code, f"مخرج {code}", "المسار", date(2035, 12, 31), "معيار", "active")
        w.goals.outcome_rows.append(row)
        w.today.goal_rows.append(
            GoalRow(row.code, row.title, row.target_date, row.status, row.track)
        )

    async def add_system_habit(self, code: str) -> None:
        h = StoredHabit(
            code=code,
            title_ar="عادة نظامية",
            goal_ref=None,
            outcome="G-00000001",
            ac_ref=None,
            kind="boolean",
            unit=None,
            target_per_period=Decimal(1),
            period="day",
            schedule_kind="every_day",
            weekday_mask=None,
            every_n=None,
            anchor_day=None,
            anchor="free",
            start_day=date(2026, 11, 1),
            end_day=None,
            system=True,
            created_by="seed",
            active=True,
        )
        self.worlds[OWNER_ID].habits.habits[code] = h

    async def raw_task(self, task_id: UUID) -> dict[str, Any] | None:
        t = self.worlds[OWNER_ID].goal_tasks.tasks.get(task_id)
        if t is None:
            return None
        return {
            "id": t.id,
            "goal_ref": t.goal_ref,
            "title": t.title,
            "due_day": t.due_day,
            "note": t.note,
            "done_at": t.done_at,
            "done_logged_at": t.done_logged_at,
            "saved_logged_at": t.saved_logged_at,
            "archived_at": t.archived_at,
        }

    async def raw_habit_log(self, code: str, day: date) -> dict[str, Any] | None:
        log = self.worlds[OWNER_ID].events.habit_logs.get((code, day))
        if log is None:
            return None
        return {"status": log.status, "value": log.value, "note": log.note}


class PostgresBackend:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self._keep_tasks: list[UUID] = []
        self._keep_logs: list[UUID] = []
        self._keep_habits: list[str] = []
        self._keep_categories: list[UUID] = []
        self._keep_goals: list[str] = []

    def install(self, app: FastAPI) -> None:
        pass

    async def _cleanup_test_actors(self) -> None:
        await self.pool.execute("DELETE FROM yawmi.goal_tasks WHERE user_id = $1", OTHER_ID)
        await self.pool.execute("DELETE FROM yawmi.habit_logs WHERE user_id = $1", OTHER_ID)
        await self.pool.execute("DELETE FROM yawmi.habit_reminders WHERE user_id = $1", OTHER_ID)
        await self.pool.execute("DELETE FROM yawmi.habits WHERE user_id = $1", OTHER_ID)
        await self.pool.execute("DELETE FROM yawmi.habit_categories WHERE user_id = $1", OTHER_ID)
        await self.pool.execute(
            "DELETE FROM yawmi.events WHERE device_id = ANY($1::uuid[])",
            [OWNER_DEVICE, OTHER_DEVICE],
        )
        await self.pool.execute(
            "DELETE FROM yawmi.devices WHERE id = ANY($1::uuid[])", [OWNER_DEVICE, OTHER_DEVICE]
        )
        await self.pool.execute("DELETE FROM yawmi.users WHERE id = $1", OTHER_ID)

    async def setup(self) -> None:
        await self._cleanup_test_actors()
        self._keep_tasks = [
            r["id"] for r in await self.pool.fetch("SELECT id FROM yawmi.goal_tasks")
        ]
        self._keep_logs = [
            r["id"] for r in await self.pool.fetch("SELECT id FROM yawmi.habit_logs")
        ]
        self._keep_habits = [
            r["code"]
            for r in await self.pool.fetch(
                "SELECT code FROM yawmi.habits WHERE user_id = $1", OWNER_ID
            )
        ]
        self._keep_categories = [
            r["id"] for r in await self.pool.fetch("SELECT id FROM yawmi.habit_categories")
        ]
        self._keep_goals = [
            r["code"]
            for r in await self.pool.fetch(
                "SELECT code FROM yawmi.outcomes WHERE user_id = $1", OWNER_ID
            )
        ]
        await self.pool.execute(
            "INSERT INTO yawmi.users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", OTHER_ID
        )
        for dev_id, user_id in ((OWNER_DEVICE, OWNER_ID), (OTHER_DEVICE, OTHER_ID)):
            await self.pool.execute(
                "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, $2, 'web', $3)"
                " ON CONFLICT (id) DO NOTHING",
                dev_id,
                f"{PREFIX}web",
                user_id,
            )

    async def cleanup(self) -> None:
        await self.pool.execute(
            "DELETE FROM yawmi.goal_tasks WHERE user_id = $1 OR NOT (id = ANY($2::uuid[]))",
            OTHER_ID,
            self._keep_tasks,
        )
        await self.pool.execute(
            "DELETE FROM yawmi.habit_logs WHERE user_id = $1 OR NOT (id = ANY($2::uuid[]))",
            OTHER_ID,
            self._keep_logs,
        )
        await self.pool.execute(
            "DELETE FROM yawmi.habit_reminders"
            " WHERE user_id = $1 OR (user_id = $2 AND NOT (habit_code = ANY($3::text[])))",
            OTHER_ID,
            OWNER_ID,
            self._keep_habits,
        )
        await self.pool.execute(
            "DELETE FROM yawmi.habits"
            " WHERE user_id = $1 OR (user_id = $2 AND NOT system AND NOT (code = ANY($3::text[])))",
            OTHER_ID,
            OWNER_ID,
            self._keep_habits,
        )
        await self.pool.execute(
            "DELETE FROM yawmi.habit_categories WHERE user_id = $1 OR NOT (id = ANY($2::uuid[]))",
            OTHER_ID,
            self._keep_categories,
        )
        await self.pool.execute(
            "DELETE FROM yawmi.outcomes"
            " WHERE user_id = $1 AND code = 'G-00000001' AND NOT (code = ANY($2::text[]))",
            OWNER_ID,
            self._keep_goals,
        )
        await self._cleanup_test_actors()

    async def add_outcome(self, code: str) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, status)"
            " VALUES ($1, 'مخرج', 'مسار', '2035-12-31', 'معيار', 'active')"
            " ON CONFLICT (user_id, code) DO NOTHING",
            code,
        )

    async def add_system_habit(self, code: str) -> None:
        await insert_system_habits(self.pool, (code,))

    async def raw_task(self, task_id: UUID) -> dict[str, Any] | None:
        row = await TenantPool(self.pool, Tenant(OWNER_ID)).fetchrow(
            "SELECT id, goal_ref, title, due_day, note, done_at, done_logged_at, saved_logged_at,"
            " archived_at FROM yawmi.goal_tasks WHERE id = $1",
            task_id,
        )
        return None if row is None else dict(row)

    async def raw_habit_log(self, code: str, day: date) -> dict[str, Any] | None:
        row = await TenantPool(self.pool, Tenant(OWNER_ID)).fetchrow(
            "SELECT status, value, note FROM yawmi.habit_logs WHERE habit_code = $1 AND day = $2",
            code,
            day,
        )
        return None if row is None else dict(row)


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Backend]:
    if request.param == "memory":
        yield MemoryBackend()
        return
    import os

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if os.environ.get("CI"):
            pytest.fail("CI is set but TEST_DATABASE_URL is not")
        pytest.skip("TEST_DATABASE_URL is not set (database tests run in CI)")
    pool = await create_owner_pool(url)
    await ensure_latest_schema(pool)
    pg = PostgresBackend(pool)
    await pg.setup()
    api = await install_api_pool()
    try:
        yield pg
    finally:
        await uninstall_api_pool(api)
        await pg.cleanup()
        await pool.close()


@pytest.fixture
async def client(backend: Backend) -> AsyncIterator[httpx.AsyncClient]:
    devices = TokenDevices()
    devices.add_device(OWNER_DEVICE, "web", "owner", OWNER_ID)
    devices.add_device(OTHER_DEVICE, "web", "other", OTHER_ID)
    users = InMemoryUsersStore(devices=devices)
    users._users[OTHER_ID] = User(id=OTHER_ID, email=None, is_owner=False, status="active")
    users._created[OTHER_ID] = datetime.now(UTC)
    cfg = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
    )
    app = create_app(settings=cfg, devices=devices, users=users)
    backend.install(app)
    # In memory, link habits -> events so habit_logged validates habit existence
    if isinstance(backend, MemoryBackend):
        for w in backend.worlds.values():
            orig_insert = w.habits.insert

            async def _insert_and_track(
                habit: StoredHabit, _orig: Any = orig_insert, _ev: Any = w.events
            ) -> bool:
                ok = await _orig(habit)
                if ok:
                    _ev.habits.add(habit.code)
                return ok

            w.habits.insert = _insert_and_track  # type: ignore[method-assign]
    async with http_client(app) as c:
        yield c


def _ev(type_: str, payload: dict[str, Any], at: str = "2026-11-10T09:00:00Z") -> dict[str, Any]:
    return {"id": str(uuid4()), "type": type_, "payload": payload, "occurred_at": at}


async def _post_events(
    client: httpx.AsyncClient, events: list[dict[str, Any]], headers: dict[str, str] | None = None
) -> httpx.Response:
    return await client.post("/v1/events", json={"events": events}, headers=headers or owner_auth())


async def _create_habit(
    client: httpx.AsyncClient,
    title: str = "عادة",
    headers: dict[str, str] | None = None,
    **extra: Any,
) -> dict[str, Any]:
    resp = await client.post(
        "/v1/habits",
        json={
            "title_ar": f"{PREFIX}{title}",
            "kind": "boolean",
            "period": "day",
            "target_per_period": 1,
            **extra,
        },
        headers=headers or owner_auth(),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()  # type: ignore[no-any-return]


# ---------------------------------------------------------------------------
# Cases 1–7: task_saved and goal_task_set events
# ---------------------------------------------------------------------------


async def test_task_saved_event_creates_task_without_goal(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    task_id = uuid4()
    resp = await _post_events(
        client,
        [_ev("task_saved", {"task_id": str(task_id), "title": "مهمة مستقلة", "done": False})],
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"accepted": 1, "duplicates": 0}
    raw = await backend.raw_task(task_id)
    assert raw is not None
    assert raw["goal_ref"] is None
    listed = await client.get("/v1/tasks", headers=owner_auth())
    assert listed.status_code == 200, listed.text
    items = listed.json()["items"]
    assert [t["id"] for t in items] == [str(task_id)]
    assert items[0]["goal_ref"] is None


async def test_task_saved_with_note_roundtrips_exactly(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    task_id = uuid4()
    note = "ركعتان قبل الفجر"
    resp = await _post_events(
        client,
        [_ev("task_saved", {"task_id": str(task_id), "title": "صلاة", "note": note, "done": True})],
    )
    assert resp.status_code == 200, resp.text
    raw = await backend.raw_task(task_id)
    assert raw is not None
    assert raw["note"] == note
    listed = await client.get("/v1/tasks", params={"status": "all"}, headers=owner_auth())
    assert listed.json()["items"][0]["note"] == note


async def test_task_saved_blank_note_is_stored_null(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    task_id = uuid4()
    resp = await _post_events(
        client,
        [
            _ev(
                "task_saved",
                {"task_id": str(task_id), "title": "مهمة", "note": "   ", "done": False},
            )
        ],
    )
    assert resp.status_code == 200, resp.text
    raw = await backend.raw_task(task_id)
    assert raw is not None
    assert raw["note"] is None


async def test_task_saved_note_over_500_is_422(client: httpx.AsyncClient, backend: Backend) -> None:
    task_id = uuid4()
    resp = await _post_events(
        client,
        [
            _ev(
                "task_saved",
                {"task_id": str(task_id), "title": "مهمة", "note": "م" * 501, "done": False},
            )
        ],
    )
    assert resp.status_code == 422, resp.text
    assert resp.json()["errors"][0]["type"] == "string_too_long"
    assert await backend.raw_task(task_id) is None


async def test_task_saved_older_than_stored_snapshot_is_ignored(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    task_id = uuid4()
    newer = _ev(
        "task_saved",
        {"task_id": str(task_id), "title": "الأحدث", "note": "ملاحظة حديثة", "done": True},
        at="2026-11-10T10:00:00Z",
    )
    older = _ev(
        "task_saved",
        {"task_id": str(task_id), "title": "الأقدم", "note": "ملاحظة قديمة", "done": False},
        at="2026-11-10T09:00:00Z",
    )
    assert (await _post_events(client, [newer])).status_code == 200
    assert (await _post_events(client, [older])).status_code == 200
    raw = await backend.raw_task(task_id)
    assert raw is not None
    assert raw["title"] == "الأحدث"
    assert raw["note"] == "ملاحظة حديثة"
    assert raw["done_at"] is not None


async def test_task_saved_done_false_clears_done_at(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    task_id = uuid4()
    await _post_events(
        client,
        [
            _ev(
                "task_saved",
                {"task_id": str(task_id), "title": "مهمة", "done": True},
                at="2026-11-10T09:00:00Z",
            )
        ],
    )
    await _post_events(
        client,
        [
            _ev(
                "task_saved",
                {"task_id": str(task_id), "title": "مهمة", "done": False},
                at="2026-11-10T10:00:00Z",
            )
        ],
    )
    raw = await backend.raw_task(task_id)
    assert raw is not None
    assert raw["done_at"] is None
    open_tasks = await client.get("/v1/tasks", params={"status": "open"}, headers=owner_auth())
    assert [t["id"] for t in open_tasks.json()["items"]] == [str(task_id)]


async def test_goal_task_set_still_ticks_a_standalone_task(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    created = await client.post("/v1/tasks", json={"title": "مهمة مستقلة"}, headers=owner_auth())
    assert created.status_code == 201
    task_id = UUID(created.json()["id"])
    at = datetime(2026, 11, 10, 13, 0, tzinfo=UTC)
    resp = await _post_events(
        client,
        [_ev("goal_task_set", {"task_id": str(task_id), "done": True}, at=at.isoformat())],
    )
    assert resp.status_code == 200
    raw = await backend.raw_task(task_id)
    assert raw is not None
    assert raw["done_at"] == at
    assert raw["saved_logged_at"] == at
    # An older task_saved snapshot must not overwrite this goal_task_set
    older_saved = _ev(
        "task_saved",
        {"task_id": str(task_id), "title": "قديم", "done": False},
        at="2026-11-10T12:30:00Z",
    )
    await _post_events(client, [older_saved])
    raw_after = await backend.raw_task(task_id)
    assert raw_after is not None
    assert raw_after["done_at"] == at


# ---------------------------------------------------------------------------
# Cases 8–16: /v1/tasks, /v1/goals counts, overdue_days, validation
# ---------------------------------------------------------------------------


async def test_goal_tasks_list_excludes_standalone_tasks(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add_outcome("G-00000001")
    await client.post("/v1/tasks", json={"title": "مستقلة"}, headers=owner_auth())
    await client.post(
        "/v1/tasks", json={"title": "للهدف", "goal_ref": "G-00000001"}, headers=owner_auth()
    )
    resp = await client.get("/v1/goals/G-00000001/tasks", headers=owner_auth())
    assert resp.status_code == 200, resp.text
    assert [t["title"] for t in resp.json()["items"]] == ["للهدف"]


async def test_goal_task_counts_ignore_standalone_tasks(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add_outcome("G-00000001")
    await client.post(
        "/v1/tasks", json={"title": "للهدف", "goal_ref": "G-00000001"}, headers=owner_auth()
    )
    before = next(
        o
        for o in (await client.get("/v1/goals", headers=owner_auth())).json()["outcomes"]
        if o["code"] == "G-00000001"
    )["indicator"]
    assert (before["value"], before["target"]) == (0.0, 1.0)

    # Add two standalone tasks (one open, one done)
    t_done = (
        await client.post("/v1/tasks", json={"title": "مستقلة منجزة"}, headers=owner_auth())
    ).json()
    await client.patch(f"/v1/tasks/{t_done['id']}", json={"done": True}, headers=owner_auth())
    await client.post("/v1/tasks", json={"title": "مستقلة مفتوحة"}, headers=owner_auth())

    after = next(
        o
        for o in (await client.get("/v1/goals", headers=owner_auth())).json()["outcomes"]
        if o["code"] == "G-00000001"
    )["indicator"]
    assert after == before


async def test_tasks_list_filters_by_goal_and_status(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add_outcome("G-00000001")
    s_open = (
        await client.post("/v1/tasks", json={"title": "مستقلة مفتوحة"}, headers=owner_auth())
    ).json()
    g_open = (
        await client.post(
            "/v1/tasks",
            json={"title": "هدف مفتوحة", "goal_ref": "G-00000001"},
            headers=owner_auth(),
        )
    ).json()
    g_done = (
        await client.post(
            "/v1/tasks", json={"title": "هدف منجزة", "goal_ref": "G-00000001"}, headers=owner_auth()
        )
    ).json()
    await client.patch(f"/v1/tasks/{g_done['id']}", json={"done": True}, headers=owner_auth())

    async def ids(params: dict[str, Any]) -> set[str]:
        res = await client.get("/v1/tasks", params=params, headers=owner_auth())
        assert res.status_code == 200, res.text
        return {item["id"] for item in res.json()["items"]}

    assert await ids({}) == {s_open["id"], g_open["id"]}
    assert await ids({"goal_ref": "none", "status": "open"}) == {s_open["id"]}
    assert await ids({"goal_ref": "none", "status": "done"}) == set()
    assert await ids({"goal_ref": "G-00000001", "status": "open"}) == {g_open["id"]}
    assert await ids({"goal_ref": "G-00000001", "status": "done"}) == {g_done["id"]}
    assert await ids({"goal_ref": "G-00000001", "status": "all"}) == {g_open["id"], g_done["id"]}
    assert await ids({"status": "all"}) == {s_open["id"], g_open["id"], g_done["id"]}


async def test_task_overdue_days_uses_riyadh_day(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    created = (
        await client.post(
            "/v1/tasks",
            json={"title": "مهمة متأخرة", "due_day": "2026-11-09"},
            headers=owner_auth(),
        )
    ).json()
    # 21:30Z on 2026-11-09 is 00:30+03:00 on 2026-11-10 in Asia/Riyadh
    monkeypatch.setattr(
        "yawmi.events.models.server_now", lambda: datetime(2026, 11, 9, 21, 30, tzinfo=UTC)
    )
    items = (await client.get("/v1/tasks", headers=owner_auth())).json()["items"]
    task = next(i for i in items if i["id"] == created["id"])
    assert task["overdue_days"] == 1


async def test_task_without_due_day_is_not_overdue(client: httpx.AsyncClient) -> None:
    created = (
        await client.post("/v1/tasks", json={"title": "بلا موعد"}, headers=owner_auth())
    ).json()
    assert created["due_day"] is None
    assert created["overdue_days"] is None


async def test_create_task_with_unknown_goal_ref_is_404(client: httpx.AsyncClient) -> None:
    resp = await client.post(
        "/v1/tasks", json={"title": "مهمة", "goal_ref": "G-00000063"}, headers=owner_auth()
    )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "لا مخرج ولا بطاقة ولا محطة بهذا المعرّف"}


async def test_create_task_without_goal_ref_is_201(client: httpx.AsyncClient) -> None:
    resp = await client.post("/v1/tasks", json={"title": "مهمة مستقلة"}, headers=owner_auth())
    assert resp.status_code == 201, resp.text
    assert resp.json()["goal_ref"] is None


async def test_patch_task_empty_body_is_422(client: httpx.AsyncClient) -> None:
    created = (await client.post("/v1/tasks", json={"title": "مهمة"}, headers=owner_auth())).json()
    resp = await client.patch(f"/v1/tasks/{created['id']}", json={}, headers=owner_auth())
    assert resp.status_code == 422, resp.text
    assert resp.json()["errors"][0]["type"] == "empty_patch"


@pytest.mark.parametrize(
    "params",
    [
        pytest.param({"from": "1999-01-01"}, id="from-too-early"),
        pytest.param({"to": "2100-01-01"}, id="to-too-late"),
    ],
)
async def test_tasks_list_rejects_single_bound_out_of_range(
    client: httpx.AsyncClient, params: dict[str, str]
) -> None:
    resp = await client.get("/v1/tasks", params=params, headers=owner_auth())
    assert resp.status_code == 422, resp.text
    assert resp.json()["errors"][0]["type"] == "day_out_of_range"


async def test_patch_unknown_task_with_unknown_goal_ref_returns_task_not_found(
    client: httpx.AsyncClient,
) -> None:
    resp = await client.patch(
        f"/v1/tasks/{uuid4()}", json={"goal_ref": "G-00000063"}, headers=owner_auth()
    )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "المهمة غير موجودة"}


async def test_patch_existing_task_with_unknown_goal_ref_returns_ref_not_found(
    client: httpx.AsyncClient,
) -> None:
    created = (await client.post("/v1/tasks", json={"title": "مهمة"}, headers=owner_auth())).json()
    resp = await client.patch(
        f"/v1/tasks/{created['id']}", json={"goal_ref": "G-00000063"}, headers=owner_auth()
    )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "لا مخرج ولا بطاقة ولا محطة بهذا المعرّف"}


async def test_archived_task_leaves_tasks_total(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    await backend.add_outcome("G-00000001")
    created = (
        await client.post(
            "/v1/tasks", json={"title": "مهمة", "goal_ref": "G-00000001"}, headers=owner_auth()
        )
    ).json()
    patched = await client.patch(
        f"/v1/tasks/{created['id']}", json={"archived": True}, headers=owner_auth()
    )
    assert patched.status_code == 200
    assert patched.json()["archived"] is True
    assert (await client.get("/v1/tasks", headers=owner_auth())).json()["items"] == []
    with_arch = (
        await client.get("/v1/tasks", params={"include_archived": "true"}, headers=owner_auth())
    ).json()["items"]
    assert [t["id"] for t in with_arch] == [created["id"]]
    ind = next(
        o
        for o in (await client.get("/v1/goals", headers=owner_auth())).json()["outcomes"]
        if o["code"] == "G-00000001"
    )["indicator"]
    assert ind["target"] is None


# ---------------------------------------------------------------------------
# Cases 17–20: habit_logged.note and GET /v1/habit-logs
# ---------------------------------------------------------------------------


async def test_habit_logged_note_is_stored_with_the_day(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    habit = await _create_habit(client)
    code = habit["code"]
    resp = await _post_events(
        client,
        [
            _ev(
                "habit_logged",
                {"habit_code": code, "day": "2026-11-10", "status": "done", "note": "ملاحظة اليوم"},
            )
        ],
    )
    assert resp.status_code == 200, resp.text
    row = await backend.raw_habit_log(code, date(2026, 11, 10))
    assert row is not None
    assert row["note"] == "ملاحظة اليوم"


async def test_habit_note_replaced_by_a_later_log_same_day(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    habit = await _create_habit(client)
    code = habit["code"]
    await _post_events(
        client,
        [
            _ev(
                "habit_logged",
                {"habit_code": code, "day": "2026-11-10", "status": "done", "note": "شعور جيد"},
                at="2026-11-10T09:00:00Z",
            )
        ],
    )
    await _post_events(
        client,
        [
            _ev(
                "habit_logged",
                {"habit_code": code, "day": "2026-11-10", "status": "skip"},
                at="2026-11-10T10:00:00Z",
            )
        ],
    )
    row = await backend.raw_habit_log(code, date(2026, 11, 10))
    assert row is not None
    assert row["status"] == "skip"
    assert row["note"] is None


async def test_habit_logged_without_note_still_validates(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    habit = await _create_habit(client)
    code = habit["code"]
    resp = await _post_events(
        client,
        [_ev("habit_logged", {"habit_code": code, "day": "2026-11-10", "status": "done"})],
    )
    assert resp.status_code == 200
    row = await backend.raw_habit_log(code, date(2026, 11, 10))
    assert row is not None
    assert row["note"] is None


async def test_habit_logs_endpoint_returns_note(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    habit = await _create_habit(client)
    code = habit["code"]
    if isinstance(backend, MemoryBackend):
        # Link events habit_logs into InMemoryTodayReader if needed by the route
        from yawmi.today.reader import LogRow

        backend.worlds[OWNER_ID].today.logs.append(
            LogRow(
                habit_code=code, day=date(2026, 11, 10), value=None, status="done", note="ملاحظة"
            )
        )
    else:
        await _post_events(
            client,
            [
                _ev(
                    "habit_logged",
                    {
                        "habit_code": code,
                        "day": "2026-11-10",
                        "status": "done",
                        "note": "ملاحظة",
                    },
                )
            ],
        )
    res = await client.get(
        "/v1/habit-logs",
        params={"from": "2026-11-01", "to": "2026-11-10", "code": code},
        headers=owner_auth(),
    )
    assert res.status_code == 200, res.text
    assert res.json()["logs"] == [
        {"habit_code": code, "day": "2026-11-10", "value": None, "status": "done", "note": "ملاحظة"}
    ]


# ---------------------------------------------------------------------------
# Cases 21–23: habit categories and multi-user isolation
# ---------------------------------------------------------------------------


async def test_habit_category_create_and_assign(client: httpx.AsyncClient) -> None:
    cat = await client.post(
        "/v1/habit-categories", json={"name_ar": "صحة", "position": 2}, headers=owner_auth()
    )
    assert cat.status_code == 201, cat.text
    cat_body = cat.json()
    assert cat_body["name_ar"] == "صحة"
    assert cat_body["position"] == 2
    assert cat_body["archived"] is False
    assert cat_body["habit_count"] == 0

    habit = await _create_habit(client, "مشي")
    patched = await client.patch(
        f"/v1/habits/{habit['code']}", json={"category_id": cat_body["id"]}, headers=owner_auth()
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["category_id"] == cat_body["id"]

    habits = (await client.get("/v1/habits", headers=owner_auth())).json()
    assert next(h for h in habits if h["code"] == habit["code"])["category_id"] == cat_body["id"]

    cats = (await client.get("/v1/habit-categories", headers=owner_auth())).json()["items"]
    assert cats == [{**cat_body, "habit_count": 1}]


async def test_habit_category_name_duplicate_is_409(client: httpx.AsyncClient) -> None:
    first = await client.post("/v1/habit-categories", json={"name_ar": "صحة"}, headers=owner_auth())
    assert first.status_code == 201
    dup = await client.post("/v1/habit-categories", json={"name_ar": " صحة "}, headers=owner_auth())
    assert dup.status_code == 409, dup.text
    assert dup.json() == {"detail": "اسم الفئة مستخدم"}
    assert (
        len((await client.get("/v1/habit-categories", headers=owner_auth())).json()["items"]) == 1
    )

    # Another user CAN create a category with the same name
    other_cat = await client.post(
        "/v1/habit-categories", json={"name_ar": "صحة"}, headers=other_auth()
    )
    assert other_cat.status_code == 201, other_cat.text


async def test_archived_category_keeps_its_habits(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    cat = (
        await client.post("/v1/habit-categories", json={"name_ar": "عبادة"}, headers=owner_auth())
    ).json()
    habit = await _create_habit(client, "ورد", category_id=cat["id"])

    # No DELETE endpoint on categories
    deleted = await client.delete(f"/v1/habit-categories/{cat['id']}", headers=owner_auth())
    assert deleted.status_code == 405

    archived = await client.patch(
        f"/v1/habit-categories/{cat['id']}", json={"archived": True}, headers=owner_auth()
    )
    assert archived.status_code == 200
    assert archived.json()["archived"] is True

    # Habit keeps its category_id
    listed = (await client.get("/v1/habits", headers=owner_auth())).json()
    assert next(h for h in listed if h["code"] == habit["code"])["category_id"] == cat["id"]

    # Assigning another habit to the archived category is refused with 422
    other_habit = await _create_habit(client, "أخرى")
    bad = await client.patch(
        f"/v1/habits/{other_habit['code']}", json={"category_id": cat["id"]}, headers=owner_auth()
    )
    assert bad.status_code == 422

    # System habit cannot change category_id -> 409
    await backend.add_system_habit("study_minutes")
    cat2 = (
        await client.post("/v1/habit-categories", json={"name_ar": "تعلم"}, headers=owner_auth())
    ).json()
    sys_resp = await client.patch(
        "/v1/habits/study_minutes", json={"category_id": cat2["id"]}, headers=owner_auth()
    )
    assert sys_resp.status_code == 409


async def test_multi_user_isolation_for_tasks_and_categories(client: httpx.AsyncClient) -> None:
    a_cat = (
        await client.post("/v1/habit-categories", json={"name_ar": "فئة أ"}, headers=owner_auth())
    ).json()
    a_task = (await client.post("/v1/tasks", json={"title": "مهمة أ"}, headers=owner_auth())).json()

    b_habit = await _create_habit(client, "عادة ب", headers=other_auth())

    # B cannot see A's task or category
    assert (await client.get("/v1/tasks", headers=other_auth())).json()["items"] == []
    assert (await client.get("/v1/habit-categories", headers=other_auth())).json()["items"] == []

    # B cannot patch A's task or category
    assert (
        await client.patch(f"/v1/tasks/{a_task['id']}", json={"done": True}, headers=other_auth())
    ).status_code == 404
    assert (
        await client.patch(
            f"/v1/habit-categories/{a_cat['id']}", json={"name_ar": "اختراق"}, headers=other_auth()
        )
    ).status_code == 404

    # B cannot assign A's category_id to B's habit
    assert (
        await client.patch(
            f"/v1/habits/{b_habit['code']}",
            json={"category_id": a_cat["id"]},
            headers=other_auth(),
        )
    ).status_code == 422

    # B sending task_saved with A's task_id creates B's own row and leaves A's untouched
    await _post_events(
        client,
        [_ev("task_saved", {"task_id": a_task["id"], "title": "تعديل ب", "done": True})],
        headers=other_auth(),
    )
    a_items = (await client.get("/v1/tasks", headers=owner_auth())).json()["items"]
    assert a_items[0]["title"] == "مهمة أ"
    assert a_items[0]["done_at"] is None
