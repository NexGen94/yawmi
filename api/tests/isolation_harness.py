"""The world of the generic isolation walk (design T3, section 7): three users, each seeded with
one of everything through the public routes, on the in-memory or the Postgres backend.

* A is the owner, B and C ordinary users. Each has a device token that carries its `uid`, and a
  unique `marker` that every free-text field it writes contains.
* `seed_user` creates the user's rows through public routes only and returns a `Fingerprint`:
  every id, code and ref it created, keyed by the name the route tables look them up by, and the
  set of strings no other user may ever see (the marker and the unique ids).
* `snapshot` is a user's normalised view of everything it can read (timestamps stripped), plus
  the push endpoints the backend holds for it (no route lists them), to compare before and after
  another user's writes.

The memory backend installs a `PerUser` view for every store a factory scopes, so a factory that
forgets `scoped(..., tenant)` hands the route the view itself and the walk sees a 500. It has no
local goals tables (the local goal writer is built on the pool), so the goal writes that need them
are walked on Postgres only (`POSTGRES_ONLY` in `test_tenant_isolation`).

The Postgres backend runs on a scratch database of its own, created next to `TEST_DATABASE_URL`
and dropped afterwards, so the owner's rows the walk writes never meet another suite's. The app's
pool logs in as `yawmi_api` itself (`session_user` is the API role), as in production; the scratch
database is set up and inspected through a superuser pool whose sessions default to the owner
(`db_schema.create_owner_pool`). It is skipped without `TEST_DATABASE_URL`, and a failure in CI.
"""

import base64
import json
import os
import re
import secrets
from collections.abc import AsyncIterator, Callable, Iterable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlsplit, urlunsplit
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from ai_harness import RecordingProvider
from api_harness import IN_CI, SECRET, TokenDevices, auth_header, http_client
from conftest import SERVER_NOW
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from db_schema import create_owner_pool, ensure_latest_schema
from fake_provider import DEEPER_OPTIONS, DEEPER_QUESTION, JOURNAL_PREFIX, LINES
from fastapi import FastAPI
from pydantic import SecretStr

from yawmi import limits
from yawmi.ai.consent import InMemoryConsentStore
from yawmi.ai.memory import InMemoryMemoryStore
from yawmi.ai.quota import AsyncpgAiUsageStore, InMemoryAiUsageStore
from yawmi.ai.reader import InMemorySessionReader
from yawmi.ai.service import InsightService
from yawmi.ai.store import InMemoryInsightStore
from yawmi.appointments.store import InMemoryAppointmentStore
from yawmi.auth.users import InMemoryUsersStore
from yawmi.db.pool import get_pool, set_pool
from yawmi.db.tenant import OWNER_ID, PerUser, Tenant, tenant_db
from yawmi.events.memory_store import InMemoryEventStore
from yawmi.focus.memory import InMemoryFocusStore
from yawmi.goals.changes_memory import InMemoryGoalChangeStore
from yawmi.goals.child_weights_store import InMemoryChildWeightStore
from yawmi.goals.memory import InMemoryGoalsReader, InMemoryGoalTaskStore
from yawmi.habits.categories import InMemoryCategoryStore
from yawmi.habits.kept_store import InMemoryKeptStore
from yawmi.habits.memory import InMemoryHabitStore
from yawmi.habits.store import StoredHabit
from yawmi.health.memory_store import InMemoryHealthStore
from yawmi.indicators.memory import InMemoryIndicatorStore
from yawmi.journal.memory import InMemoryJournalReader
from yawmi.main import create_app
from yawmi.notes.memory import InMemoryNoteStore
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.settings import Settings
from yawmi.today.memory import InMemoryTodayReader
from yawmi.today.reader import CardRow, CycleRow, GoalRow, MilestoneRow

DAY = date(2026, 11, 10)  # "today" in Riyadh under the conftest clock (SERVER_NOW)
EARLIER = SERVER_NOW - timedelta(hours=2)
LATER = SERVER_NOW - timedelta(hours=1)
PUSH_HOST = "https://web.push.apple.com/"
PROVIDER = "anthropic"


# ---------------------------------------------------------------------------
# Users and what they leave behind
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Actor:
    """One user of the walk, with the device whose token it calls with."""

    label: str
    user_id: UUID
    device_id: UUID
    marker: str

    @property
    def is_owner(self) -> bool:
        return self.user_id == OWNER_ID

    @property
    def headers(self) -> dict[str, str]:
        # `iphone` is every kind the user routes accept, the health upload's included
        return auth_header(self.device_id, "iphone", self.user_id)


@dataclass
class Fingerprint:
    """What `seed_user` created. `params` are looked up by the route tables (an id the backend
    could not create is a fresh value nobody owns); `secrets` are the strings that must never
    reach another user: the marker, the user and device ids, and every unique id created."""

    actor: Actor
    params: dict[str, str] = field(default_factory=dict)
    secrets: set[str] = field(default_factory=set)

    def __getitem__(self, key: str) -> str:
        return self.params[key]

    def add(self, key: str, value: object, *, secret: bool = True) -> str:
        text = str(value)
        self.params[key] = text
        if secret:
            self.secrets.add(text)
        return text


def new_actor(label: str, user_id: UUID) -> Actor:
    return Actor(label, user_id, uuid4(), f"mk{label}{secrets.token_hex(4)}")


def _require(response: httpx.Response, *codes: int) -> Any:
    assert response.status_code in codes, (
        f"seeding {response.request.method} {response.request.url.path}: "
        f"{response.status_code} {response.text}"
    )
    return response.json() if response.content else None


def _event(kind: str, payload: dict[str, Any], fp: Fingerprint) -> dict[str, Any]:
    event_id = uuid4()
    fp.secrets.add(str(event_id))
    return {"id": str(event_id), "type": kind, "payload": payload, "occurred_at": LATER.isoformat()}


def push_keys() -> dict[str, str]:
    """A subscription's keys: a fresh P-256 point and a 16-byte secret, base64url."""
    point = (
        ec.generate_private_key(ec.SECP256R1())
        .public_key()
        .public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    )
    return {"p256dh": _b64url(point), "auth": _b64url(os.urandom(16))}


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


ZONES = {"A": "Asia/Muscat", "B": "America/Los_Angeles", "C": "Europe/London"}
# V2-P9: a rest day of each user's own (none of them the Friday default)
REST_DAYS = {"A": 6, "B": 0, "C": None}


def habit_body(marker: str) -> dict[str, Any]:
    return {
        "title_ar": f"عادة {marker}",
        "kind": "boolean",
        "target_per_period": 1,
        "period": "day",
        "start_day": "2026-11-01",
        "identity_text": f"هوية {marker}",
        "reminders": [{"time": "07:30", "days_mask": 127}],
    }


def journal_event(kind: str, marker: str, fp: Fingerprint) -> dict[str, Any]:
    answers: dict[str, Any]
    if kind == "morning":
        answers = {
            "priorities": [{"title": f"أولوية {marker}"}],
            "enthusiasm": f"حماس {marker}",
            "gratitude": [f"امتنان {marker}"],
            "note": f"ملاحظة {marker}",
        }
    else:
        answers = {"win": f"إنجاز {marker}", "learned": f"درس {marker}", "note": f"ملاحظة {marker}"}
    payload = {"day": DAY.isoformat(), "part": kind, "answers": answers}
    return _event("journal_saved", payload, fp)


async def seed_user(
    client: httpx.AsyncClient, actor: Actor, *, local_goals: bool, logged_history: bool
) -> Fingerprint:
    """One of everything for `actor`, through the public routes only, every free text carrying
    its marker. `local_goals`: the backend has the local goal tables (cards, milestones, the
    change log); without them those ids are fresh values nobody owns. `logged_history`: the habit
    store reads the logs the events wrote, so a kept milestone can be seeded."""
    fp = Fingerprint(actor)
    fp.secrets |= {actor.marker, str(actor.user_id), str(actor.device_id)}
    h, m = actor.headers, actor.marker
    fp.add("day", DAY.isoformat(), secret=False)

    body = {"provider": PROVIDER, "personal_text": True}
    _require(await client.put("/v1/ai/consent", headers=h, json=body), 200)
    note = {"kind": "note", "text": f"ذاكرة {m}"}
    fp.add(
        "memory_id", _require(await client.post("/v1/ai/memory", headers=h, json=note), 201)["id"]
    )
    # W4: each user has a zone of their own, and the walk proves it is nobody else's to read
    zone = ZONES[actor.label]
    settings = {"mission": f"رسالة {m}", "vision": f"رؤية {m}", "time_zone": zone}
    _require(await client.patch("/v1/settings", headers=h, json=settings), 200)
    fp.add("time_zone", zone)
    rest = {"id": str(uuid4()), "weekday": REST_DAYS[actor.label]}
    _require(await client.put("/v1/rest-days", headers=h, json=rest), 200)
    fp.add("rest_id", rest["id"])

    cat_res = _require(
        await client.post("/v1/habit-categories", headers=h, json={"name_ar": f"فئة {m}"}),
        201,
    )
    cat_id = fp.add("category_id", cat_res["id"])
    habit = _require(
        await client.post("/v1/habits", headers=h, json={**habit_body(m), "category_id": cat_id}),
        201,
    )
    code = fp.add("habit_code", habit["code"])

    st_res = _require(
        await client.post(
            "/v1/tasks",
            headers=h,
            json={"title": f"مهمة مستقلة {m}", "note": f"ملاحظة مهمة {m}"},
        ),
        201,
    )
    fp.add("standalone_task_id", st_res["id"])
    for kind, item in (("habit", code), ("task", st_res["id"])):
        note = {"id": str(uuid4()), "kind": kind, "item": item, "body": f"ملاحظة سلسلة {m}"}
        fp.add(
            f"{kind}_note_id",
            _require(await client.post("/v1/notes", headers=h, json=note), 201)["id"],
        )

    appointment = {
        "id": str(uuid4()),
        "title": f"موعد {m}",
        "starts_at": f"{DAY.isoformat()}T09:00:00Z",
        "ends_at": f"{DAY.isoformat()}T10:00:00Z",
        "note": f"ملاحظة موعد {m}",
        "alert_minutes": [0, 30],
    }
    made = _require(await client.post("/v1/appointments", headers=h, json=appointment), 201)
    fp.add("appointment_id", made["id"])

    plan = {"title_ar": f"خطة {m}", "minutes": 25, "habit_code": code}
    fp.add(
        "plan_id", _require(await client.post("/v1/focus/plans", headers=h, json=plan), 201)["id"]
    )

    daily = {"day": DAY.isoformat(), "has_watch_night": True, "hrv_samples": 12, "steps": 4321}
    _require(await client.post("/v1/health/daily", headers=h, json=daily), 200)

    if local_goals:
        await _seed_goals(client, fp)
    else:
        # ids nobody owns: the routes that take them are still walked, and answer 404
        fp.add("card", f"absent-{uuid4()}", secret=False)
        fp.add("milestone", f"absent-{uuid4()}", secret=False)
        fp.add("change_id", uuid4(), secret=False)
        fp.add("task_id", uuid4(), secret=False)
        fp.add("outcome", "G-00000001", secret=False)
        fp.add("custom_outcome", f"G-{uuid4().hex[:8]}", secret=False)

    saved_task_id = fp.add("saved_task_id", str(uuid4()))
    events = [
        _event(
            "habit_logged",
            {"habit_code": code, "day": DAY.isoformat(), "status": "done", "note": f"ملاحظة {m}"},
            fp,
        ),
        _event(
            "task_saved",
            {
                "task_id": saved_task_id,
                "title": f"مهمة محفوظة {m}",
                "note": f"حفظ {m}",
                "done": False,
            },
            fp,
        ),
        journal_event("morning", m, fp),
        journal_event("evening", m, fp),
        _event("mood_logged", {"day": DAY.isoformat(), "score": 4, "feelings": [m]}, fp),
        _event(
            "focus_ended",
            {
                "habit_code": code,
                "started_at": EARLIER.isoformat(),
                "ended_at": LATER.isoformat(),
                "planned_minutes": 25,
                "actual_minutes": 25,
                "focus_rating": 4,
                "next_step": f"تالية {m}",
            },
            fp,
        ),
        _event(
            "breath_ended",
            {
                "pattern": "box",
                "started_at": EARLIER.isoformat(),
                "ended_at": LATER.isoformat(),
                "duration_seconds": 300,
                "feeling": "calmer",
            },
            fp,
        ),
        _event(
            "meditation_ended",
            {
                "practice": f"صمت {m}",
                "started_at": EARLIER.isoformat(),
                "ended_at": LATER.isoformat(),
                "duration_seconds": 600,
                "feeling": "same",
            },
            fp,
        ),
        # V2-P8: a synced preference carries the marker in the title it reads back with
        _event(
            "prefs_saved",
            {"key": "favorites", "value": [{"kind": "habit", "id": code, "title": f"مفضلة {m}"}]},
            fp,
        ),
    ]
    if local_goals:
        events.append(_event("goal_task_set", {"task_id": fp["task_id"], "done": True}, fp))
    result = _require(await client.post("/v1/events", headers=h, json={"events": events}), 200)
    assert result["accepted"] == len(events), result
    # the synced preference was kept for its owner (a positive control: a dropped event leaks nothing)
    synced = _require(await client.get("/v1/settings", headers=h), 200)["favorites"]
    assert synced is not None and synced["value"][0]["title"] == f"مفضلة {m}", synced
    if logged_history:
        await _seed_milestone(client, fp, code)

    indicator = {
        "subject_kind": "habit",
        "subject_ref": code,
        "title_ar": f"مؤشر {m}",
        "source": "habit_logs",
        "measure": "completion",
        "period": "week",
        "display": "ring",
    }
    path = f"/v1/indicators/habit/{code}"
    fp.add(
        "habit_indicator", _require(await client.put(path, headers=h, json=indicator), 200)["id"]
    )

    endpoint = fp.add("endpoint", f"{PUSH_HOST}{m}")
    push = {"endpoint": endpoint, "keys": push_keys()}
    _require(await client.post("/v1/push/subscribe", headers=h, json=push), 204)

    insight = await client.post("/v1/day/close", headers=h, json={"day": DAY.isoformat()})
    stored = _require(insight, 200)
    if isinstance(stored, dict) and stored.get("id"):
        fp.add("insight_id", stored["id"])
    return fp


async def _seed_milestone(client: httpx.AsyncClient, fp: Fingerprint, code: str) -> None:
    """V2-P9: seven days in a row before DAY, kept as the habit's «week» milestone, so a stored
    achievements row of each user is there for another user's reads (the export) to leak."""
    week = [DAY - timedelta(days=n) for n in range(7, 0, -1)]
    logs = [
        _event("habit_logged", {"habit_code": code, "day": d.isoformat(), "status": "done"}, fp)
        for d in week
    ]
    h = fp.actor.headers
    result = _require(await client.post("/v1/events", headers=h, json={"events": logs}), 200)
    assert result["accepted"] == len(logs), result
    kept = _require(await client.post("/v1/achievements/keep", headers=h), 200)
    [habit] = [row for row in kept["habits"] if row["code"] == code]
    assert {"kind": "week", "earned_on": week[-1].isoformat()} in habit["earned"], habit


async def _seed_goals(client: httpx.AsyncClient, fp: Fingerprint) -> None:
    """A local card, a milestone on it, a task and an indicator on the card, and the change log
    those writes leave (each changed field is one row)."""
    h, m = fp.actor.headers, fp.actor.marker
    goals = _require(await client.get("/v1/goals", headers=h), 200)
    outcomes = [o["code"] for o in goals.get("outcomes", [])]
    fp.add("outcome", outcomes[0] if outcomes else "G-00000001", secret=False)
    custom = _require(
        await client.post(
            "/v1/outcomes",
            headers=h,
            json={
                "title": f"هدف كبير {m}",
                "description": f"وصف هدف {m}",
                "target_date": "2028-12-31",
                "domain": "mind",
            },
        ),
        201,
    )
    fp.add("custom_outcome", custom["code"])
    card = {
        "title": f"بطاقة {m}",
        "status": "قيد التنفيذ",
        "next_step": f"خطوة {m}",
        "why": f"سبب {m}",
        "outcome_codes": [custom["code"]],
    }
    card_id = fp.add(
        "card", _require(await client.post("/v1/cards", headers=h, json=card), 201)["page_id"]
    )
    _require(
        await client.put(
            f"/v1/goals/{custom['code']}/children/{card_id}", headers=h, json={"weight": 3}
        ),
        200,
    )
    milestone = {"title": f"محطة {m}", "card_page_ids": [card_id], "criterion": f"معيار {m}"}
    created = await client.post("/v1/milestones", headers=h, json=milestone)
    fp.add("milestone", _require(created, 201)["page_id"])
    edit = {"next_step": f"خطوة ثانية {m}"}
    _require(await client.patch(f"/v1/cards/{card_id}", headers=h, json=edit), 200)
    task = {"title": f"مهمة {m}"}
    created = await client.post(f"/v1/goals/{card_id}/tasks", headers=h, json=task)
    fp.add("task_id", _require(created, 201)["id"])
    indicator = {
        "subject_kind": "goal",
        "subject_ref": card_id,
        "title_ar": f"مؤشر هدف {m}",
        "source": "tasks",
        "measure": "completion",
        "period": "all",
        "display": "bar",
    }
    put = await client.put(f"/v1/indicators/goal/{card_id}", headers=h, json=indicator)
    fp.add("goal_indicator", _require(put, 200)["id"])
    changes = _require(await client.get("/v1/goal-changes", headers=h), 200)["items"]
    assert changes, "the local writes left no change"
    for change in changes:
        fp.secrets.add(str(change["id"]))
    # the newest change (the card's second next step) is the one that can be undone
    fp.add("change_id", changes[0]["id"])


# ---------------------------------------------------------------------------
# Snapshots
# ---------------------------------------------------------------------------

# timestamps and other values that change without a write of the user's
_VOLATILE = re.compile(r"(_at|_since|^as_of|^now)$")


def normalise(value: Any) -> Any:
    """`value` without the keys that change on their own (timestamps, cursors)."""
    if isinstance(value, dict):
        return {k: normalise(v) for k, v in value.items() if not _VOLATILE.search(k)}
    if isinstance(value, list):
        return [normalise(v) for v in value]
    return value


def render(response: httpx.Response) -> str:
    """One line of a snapshot: the request, the status and the normalised body."""
    try:
        body: Any = normalise(response.json()) if response.content else None
    except json.JSONDecodeError:
        body = response.text
    request = response.request
    return (
        f"{request.method} {request.url.path}?{request.url.query.decode()} -> "
        f"{response.status_code} {json.dumps(body, ensure_ascii=False, sort_keys=True)}"
    )


# ---------------------------------------------------------------------------
# The in-memory backend: one world of stores per user, behind `PerUser` views
# ---------------------------------------------------------------------------


class LocalMemorySource(InMemoryGoalsReader):
    """An empty local goals source for one user of the memory backend: the reads of
    `GoalsSource` over the in-memory reader, nothing of anyone else."""

    async def today_cycles(self) -> list[CycleRow]:
        return []

    async def today_milestones(self) -> list[MilestoneRow]:
        return []

    async def today_goals(self) -> list[GoalRow]:
        return []

    async def today_cards(self) -> list[CardRow]:
        return []

    async def milestone(self, page_id: str) -> None:
        return None

    async def card(self, page_id: str) -> None:
        return None

    async def outcome_deadline(self, code: str) -> None:
        return None

    async def kpi(self, code: str) -> None:
        return None

    async def latest_reading(self, code: str, today: date, since: date | None = None) -> None:
        return None

    async def resolve_ref(self, ref: str) -> None:
        return None


class LinkedHabitStore(InMemoryHabitStore):
    """The habit store of one memory world: a habit it creates exists for the event store too,
    as the habits table does for the events on Postgres."""

    def __init__(self, events: InMemoryEventStore) -> None:
        super().__init__()
        self._events = events

    async def insert(self, habit: StoredHabit) -> bool:
        added = await super().insert(habit)
        if added:
            self._events.habits.add(habit.code)
        return added


class MemoryWorld:
    """Every in-memory store of one user."""

    def __init__(self, registry: dict[str, InMemoryPushStore]) -> None:
        self.goal_tasks = InMemoryGoalTaskStore()
        self.prefs = InMemoryPrefsStore()
        self.events = InMemoryEventStore(tasks=self.goal_tasks, prefs=self.prefs)
        self.habits = LinkedHabitStore(self.events)
        self.habit_categories = InMemoryCategoryStore(habits=self.habits)
        self.today = InMemoryTodayReader()
        self.journal = InMemoryJournalReader(events=self.events)
        self.focus = InMemoryFocusStore(events=self.events)
        self.health = InMemoryHealthStore()
        self.ai_consent = InMemoryConsentStore()
        self.ai_memory = InMemoryMemoryStore()
        self.ai_usage = InMemoryAiUsageStore()
        self.kept = InMemoryKeptStore()
        self.insights_store = InMemoryInsightStore()
        self.push_store = InMemoryPushStore(registry=registry)
        self.indicators = InMemoryIndicatorStore()
        self.goal_changes = InMemoryGoalChangeStore(_no_field_write)
        self.goal_child_weights = InMemoryChildWeightStore()
        self.sessions = InMemorySessionReader()
        self.goals_source = LocalMemorySource()
        self.item_notes = InMemoryNoteStore(tasks=self.goal_tasks, habits=self.habits)
        self.appointments = InMemoryAppointmentStore()


async def _no_field_write(*_: object) -> None:
    """The memory worlds have no goal rows for an undo to write back to."""


# every `app.state` store a factory reads through `scoped(..., tenant)`
SCOPED_STORES = (
    "events",
    "habits",
    "habit_categories",
    "today",
    "journal",
    "focus",
    "health",
    "ai_consent",
    "ai_memory",
    "ai_usage",
    "kept",
    "insights_store",
    "prefs",
    "push_store",
    "goal_tasks",
    "indicators",
    "goal_changes",
    "goal_child_weights",
    "sessions",
    "goals_source",
    "item_notes",
    "appointments",
)


class WorldView(PerUser[Any]):
    """`app.state.<name>`: the store of that name in the world of the request's user. A user
    without a world is a `KeyError`, so a request that reached the store as nobody fails."""

    def __init__(self, worlds: dict[UUID, MemoryWorld], name: str) -> None:
        super().__init__(lambda: None)
        self._worlds = worlds
        self._name = name

    def for_user(self, user_id: UUID) -> Any:
        return getattr(self._worlds[user_id], self._name)


class MemoryBackend:
    kind = "memory"
    local_goals = False
    # the in-memory habit store does not read the logs of the events, so no milestone is earned
    logged_history = False

    def __init__(self) -> None:
        self.worlds: dict[UUID, MemoryWorld] = {}
        self._registry: dict[str, InMemoryPushStore] = {}

    async def add_users(self, actors: Iterable[Actor]) -> None:
        for actor in actors:
            self.worlds[actor.user_id] = MemoryWorld(self._registry)

    def install(self, app: FastAPI) -> None:
        for name in SCOPED_STORES:
            setattr(app.state, name, WorldView(self.worlds, name))

    async def push_endpoints(self, actor: Actor) -> list[str]:
        return sorted(self.worlds[actor.user_id].push_store.subs)

    async def seed_usage(self, actor: Actor) -> None:
        """The owner is never charged, so its meter row is written straight through its store."""
        store = self.worlds[actor.user_id].ai_usage
        assert await store.reserve_free("closure", DAY, 1) is not None

    async def usage_rows(self, actor: Actor) -> list[str]:
        rows = self.worlds[actor.user_id].ai_usage.rows
        return sorted(f"{bucket}:{day}" for bucket, day in rows)

    async def close(self) -> None:
        pass


# ---------------------------------------------------------------------------
# The Postgres backend: a scratch database, the app's pool a real `yawmi_api` login
# ---------------------------------------------------------------------------


def _database_url() -> str:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not")
        pytest.skip("TEST_DATABASE_URL is not set (database tests run in CI)")
    return url


def with_database(url: str, name: str) -> str:
    parts = urlsplit(url)
    return urlunsplit((parts.scheme, parts.netloc, f"/{name}", parts.query, parts.fragment))


async def open_api_login(url: str) -> asyncpg.Pool:
    """A pool that logs in as `yawmi_api` itself on the database of `url` (as `api_harness.
    open_api_login`, on another database). Two connections: the role is capped at five."""
    target = urlsplit(url)
    if not target.hostname:
        pytest.skip("TEST_DATABASE_URL has no TCP host; cannot log in as yawmi_api")
    try:
        return await asyncpg.create_pool(
            user="yawmi_api",
            host=target.hostname,
            port=target.port or 5432,
            database=target.path.lstrip("/"),
            min_size=1,
            max_size=2,
            server_settings={"search_path": "yawmi", "timezone": "UTC"},
        )
    except asyncpg.InvalidAuthorizationSpecificationError:
        if IN_CI:
            raise
        pytest.skip("this test database does not accept a yawmi_api login without a credential")


class PostgresBackend:
    kind = "postgres"
    local_goals = True
    logged_history = True

    def __init__(self) -> None:
        self.url = _database_url()
        self.name = f"yawmi_t5_walk_{secrets.token_hex(4)}"
        self.admin: asyncpg.Pool | None = None
        self.api: asyncpg.Pool | None = None
        self._previous: Any = None

    async def open(self) -> None:
        server = await asyncpg.connect(self.url)
        try:
            await server.execute(f'CREATE DATABASE "{self.name}"')
        finally:
            await server.close()
        scratch = with_database(self.url, self.name)
        self.admin = await create_owner_pool(scratch, max_size=2)
        await ensure_latest_schema(self.admin)
        self.api = await open_api_login(scratch)
        try:
            self._previous = get_pool()
        except RuntimeError:
            self._previous = None
        set_pool(self.api)

    async def add_users(self, actors: Iterable[Actor]) -> None:
        assert self.admin is not None
        for actor in actors:
            if not actor.is_owner:
                await self.admin.execute("INSERT INTO yawmi.users (id) VALUES ($1)", actor.user_id)
            await self.admin.execute(
                "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, $2, 'iphone', $3)",
                actor.device_id,
                f"walk {actor.label}",
                actor.user_id,
            )

    def install(self, app: FastAPI) -> None:
        # every store is the production one, over the `yawmi_api` pool. `create_app` takes an
        # injected device store for a test without a database, which switches `use_db` off and
        # makes `get_calendar` answer the default zone; here there is a database, so the
        # calendar is each user's own, as in production.
        app.state.use_db = True

    async def seed_usage(self, actor: Actor) -> None:
        """As the memory backend: the owner's meter row, through its own tenant store."""
        store = AsyncpgAiUsageStore(tenant_db(Tenant(actor.user_id), pool=self.api))
        assert await store.reserve_free("closure", DAY, 1) is not None

    async def usage_rows(self, actor: Actor) -> list[str]:
        assert self.admin is not None
        rows = await self.admin.fetch(
            "SELECT bucket, day FROM yawmi.ai_usage WHERE user_id = $1 ORDER BY 1, 2",
            actor.user_id,
        )
        return sorted(f"{r['bucket']}:{r['day']}" for r in rows)

    async def push_endpoints(self, actor: Actor) -> list[str]:
        assert self.admin is not None
        rows = await self.admin.fetch(
            "SELECT endpoint FROM yawmi.push_subscriptions WHERE user_id = $1 ORDER BY endpoint",
            actor.user_id,
        )
        return [r["endpoint"] for r in rows]

    async def close(self) -> None:
        set_pool(self._previous)
        for pool in (self.api, self.admin):
            if pool is not None:
                await pool.close()
        server = await asyncpg.connect(self.url)
        try:
            await server.execute(f'DROP DATABASE IF EXISTS "{self.name}" WITH (FORCE)')
        finally:
            await server.close()


# ---------------------------------------------------------------------------
# The walk's world
# ---------------------------------------------------------------------------


@dataclass
class Walk:
    backend: Any
    app: FastAPI
    client: httpx.AsyncClient
    provider: RecordingProvider
    actors: dict[str, Actor]
    prints: dict[str, Fingerprint]
    before: dict[tuple[str, str], list[str]] = field(default_factory=dict)  # pair -> snapshot

    @property
    def kind(self) -> str:
        return str(self.backend.kind)


def make_app(backend: Any, devices: TokenDevices, users: InMemoryUsersStore) -> FastAPI:
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
    )
    app = create_app(settings=settings, devices=devices, users=users)
    backend.install(app)
    return app


@asynccontextmanager
async def open_walk(kind: str) -> AsyncIterator[Walk]:
    """The seeded world of `kind` (`memory` or `postgres`), torn down afterwards."""
    backend: Any = MemoryBackend() if kind == "memory" else PostgresBackend()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr("yawmi.events.models.server_now", lambda: SERVER_NOW)
        # SEC-6: the walk's attackers must still reach the provider, so that the prompt-leak check
        # is not vacuous; the free buckets keep their real caps
        patch.setattr(limits, "AI_USER_DAILY_REQUESTS", 100_000)
        patch.setattr(limits, "AI_USER_PER_MINUTE", 100_000)
        patch.setattr(limits, "AI_OWNER_PER_MINUTE", 100_000)
        if isinstance(backend, PostgresBackend):
            await backend.open()
        try:
            devices = TokenDevices()
            users = InMemoryUsersStore(devices=devices)
            others = [await users.ensure(uuid4(), None) for _ in range(2)]
            actors = {
                "A": new_actor("A", OWNER_ID),
                "B": new_actor("B", others[0].id),
                "C": new_actor("C", others[1].id),
            }
            for actor in actors.values():
                devices.add_device(actor.device_id, "iphone", f"walk {actor.label}", actor.user_id)
            await backend.add_users(actors.values())
            app = make_app(backend, devices, users)
            provider = RecordingProvider(fake_reply)
            app.state.insights = InsightService(provider, app.state.settings)
            async with http_client(app) as client:
                prints = {
                    label: await seed_user(
                        client,
                        actor,
                        local_goals=backend.local_goals,
                        logged_history=backend.logged_history,
                    )
                    for label, actor in actors.items()
                }
                # B and C hold a `closure` meter row from their seed `day/close` (a free charge);
                # A is the owner and never charged, so its row is written directly
                await backend.seed_usage(actors["A"])
                for label, actor in actors.items():
                    rows = await backend.usage_rows(actor)
                    assert rows == [f"closure:{DAY}"], (label, rows)
                yield Walk(backend, app, client, provider, actors, prints)
        finally:
            await backend.close()


def fake_reply(payload: dict[str, Any]) -> dict[str, Any]:
    """A valid reply of every kind (the end-to-end suite's fake provider, `tools/fake_provider`):
    the walk checks what the provider was sent, not what it says."""
    ids = [s["id"] for s in payload.get("sources", [])]
    if payload.get("kind") == "deeper":
        first = ids[:1]
        options = [{"title": t, "source_id": first[0]} for t in DEEPER_OPTIONS] if first else []
        return {
            "lines": [],
            "question": DEEPER_QUESTION,
            "source_ids": first,
            "priorities": options,
        }
    cited = ids[:1]
    if payload.get("kind") == "weekly":
        journals = [i for i in ids if i.startswith(JOURNAL_PREFIX)][:2]
        cited = list(dict.fromkeys([*cited, *journals]))
    return {"lines": list(LINES), "question": None, "source_ids": cited, "priorities": []}


Call = dict[str, Any]  # `path` (path parameters), `query`, and `json` for a write
Builder = Callable[[Fingerprint, Fingerprint], Call]  # (victim, attacker) -> call
