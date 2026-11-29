"""Custom big goals (`POST /v1/outcomes`, `G-<8 hex>` codes, archived exclusion, cap 50)."""

from __future__ import annotations

import re
import secrets
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

import httpx
import pytest
from api_harness import auth_header as bearer
from api_harness import build_app, http_client
from fastapi import FastAPI
from goals_harness import MemoryGoals
from pydantic import ValidationError
from test_local_goals import clear_local_tables
from test_parity_phase_a import open_parity_pool

from yawmi.events.project import EveningAnswers
from yawmi.goals.changes_store import GoalChangeConflictError, GoalChangeOut
from yawmi.goals.deps import get_change_store, get_local_writer, goals_source_name
from yawmi.goals.local_store import (
    CUSTOM_OUTCOME_TRACK,
    MAX_CUSTOM_OUTCOMES,
    CustomOutcomeLimitExceeded,
    LocalGoalsSource,
    LocalGoalsWriter,
    LocalWriteInvalid,
)
from yawmi.goals.models import OutcomeIn
from yawmi.goals.reader import (
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.habits.memory import InMemoryHabitStore
from yawmi.prefs.store import GoalsSourceName
from yawmi.routes.goals import _outcome
from yawmi.today.assemble import build_outcomes, build_plan
from yawmi.today.reader import CardRow, CycleRow, GoalRow, MilestoneRow

TODAY = date(2026, 11, 10)
NOW = datetime(2026, 11, 10, 12, tzinfo=UTC)
DEVICE = "00000000-0000-7000-8000-000000000421"
CUSTOM_CODE_RE = re.compile(r"^G-[0-9a-f]{8}$")


def headers(kind: str = "web", user_id: str | None = None) -> dict[str, str]:
    if user_id is None:
        return bearer(UUID(DEVICE), kind)
    return bearer(UUID(DEVICE), kind, user_id=UUID(user_id))


# ---------------------------------------------------------------------------
# Pure validation & pattern unit tests
# ---------------------------------------------------------------------------


def test_evening_win_outcome_accepts_custom_code_and_rejects_bad_codes() -> None:
    parsed = EveningAnswers.model_validate({"win_outcome": "G-a1b2c3d4"})
    assert parsed.win_outcome == "G-a1b2c3d4"
    parsed_legacy = EveningAnswers.model_validate({"win_outcome": "O12"})
    assert parsed_legacy.win_outcome == "O12"
    for bad in ("G99", "G-A1B2C3D4", "G-123", "O0", "O13", ""):
        with pytest.raises(ValidationError):
            EveningAnswers.model_validate({"win_outcome": bad})


def test_to_habit_outcome_helper_keeps_custom_code() -> None:
    assert _outcome("O1") == "O1"
    assert _outcome("G-a1b2c3d4") == "G-a1b2c3d4"
    assert _outcome("G-AABBCCDD") is None
    assert _outcome("O13") is None
    assert _outcome(None) is None


def test_outcome_in_validation() -> None:
    valid = OutcomeIn.model_validate(
        {
            "title": "إتقان العربية الفصحى",
            "description": "  قراءة وممارسة يومية  ",
            "target_date": "2028-06-30",
            "domain": "mind",
        }
    )
    assert valid.title == "إتقان العربية الفصحى"
    assert valid.description == "قراءة وممارسة يومية"
    assert valid.domain == "mind"

    blank_desc = OutcomeIn.model_validate(
        {"title": "هدف بسيط", "description": "   ", "target_date": "2027-01-01"}
    )
    assert blank_desc.description is None
    assert blank_desc.domain is None

    for bad_payload in (
        {"title": "   ", "target_date": "2027-01-01"},
        {"title": "أ" * 201, "target_date": "2027-01-01"},
        {"title": "هدف", "target_date": "2026-10-30"},
        {"title": "هدف", "target_date": "2032-01-01"},
        {"title": "هدف", "target_date": "2027-01-01", "description": "ب" * 2001},
        {"title": "هدف", "target_date": "2027-01-01", "domain": "learning"},
        {"title": "هدف", "target_date": "2027-01-01", "code": "G-00000001"},
        {"title": "هدف", "target_date": "2027-01-01", "track": "مخصص"},
    ):
        with pytest.raises(ValidationError):
            OutcomeIn.model_validate(bad_payload)


def test_today_and_overview_builders_exclude_archived_outcomes_of_any_kind() -> None:
    cycles = [CycleRow(1, date(2026, 10, 31), date(2026, 12, 11), date(2026, 12, 18))]
    goals = [
        GoalRow("O1", "نشط قديم", date(2028, 1, 1), "active", "الصحة"),
        GoalRow("O2", "مؤرشف قديم", date(2028, 1, 1), "archived", "النفس"),
        GoalRow("G-1111aaaa", "نشط مخصص", date(2028, 1, 1), "active", "مخصص"),
        GoalRow("G-2222bbbb", "مؤرشف مخصص", date(2028, 1, 1), "archived", "مخصص"),
    ]
    milestones = [
        MilestoneRow("m1", "محطة 1", "O1", 1, date(2026, 11, 20), False),
        MilestoneRow("m2", "محطة 2", "O2", 1, date(2026, 11, 20), False),
        MilestoneRow("m3", "محطة 3", "G-1111aaaa", 1, date(2026, 11, 20), False),
        MilestoneRow("m4", "محطة 4", "G-2222bbbb", 1, date(2026, 11, 20), False),
    ]
    plan = build_plan(TODAY, cycles, milestones, goals=goals)
    assert plan.focus_outcomes == ["O1", "G-1111aaaa"]

    overview_outcomes = build_outcomes(goals, milestones, TODAY)
    assert [o.code for o in overview_outcomes] == ["O1", "G-1111aaaa"]
    goals_page_outcomes = build_outcomes(goals, milestones, TODAY, include_archived=True)
    assert [o.code for o in goals_page_outcomes] == ["O1", "O2", "G-1111aaaa", "G-2222bbbb"]


# ---------------------------------------------------------------------------
# In-memory local goals store (runs locally without Postgres)
# ---------------------------------------------------------------------------


@dataclass
class _MemGoals:
    outcomes_map: dict[str, dict[str, object]] = field(default_factory=dict)
    cycles_list: list[CycleFullRow] = field(default_factory=list)
    milestones_map: dict[str, MilestoneFullRow] = field(default_factory=dict)
    cards_map: dict[str, CardFullRow] = field(default_factory=dict)
    changes_list: list[GoalChangeOut] = field(default_factory=list)
    base_today: object = None

    def __getattr__(self, name: str) -> object:
        if self.base_today is not None:
            return getattr(self.base_today, name)
        raise AttributeError(name)

    @property
    def source_name(self) -> GoalsSourceName:
        return "local"

    def seed_outcome(self, code: str, title: str = "مخرج نظامي") -> None:
        self.outcomes_map[code] = {
            "code": code,
            "title": title,
            "track": "المسار",
            "target_date": date(2031, 12, 31),
            "acceptance": "معيار",
            "status": "active",
            "description": None,
            "domain": "health" if code == "O1" else None,
            "position": 0,
        }

    def seed_cycle(self, cycle_no: int, start: date, end: date, review_end: date) -> None:
        self.cycles_list.append(CycleFullRow(cycle_no, 1, start, end, end, review_end, "م", "ب"))

    def seed_milestone(self, page_id: str, outcome_code: str, *, due: date, cycle: int) -> None:
        self.milestones_map[page_id] = MilestoneFullRow(
            page_id=page_id,
            title="محطة",
            outcome_code=outcome_code,
            card_page_ids=(),
            cycle_no=cycle,
            due_date=due,
            done=False,
            criterion=None,
            evidence=None,
            notion_edited_at=None,
        )

    async def outcomes(self) -> list[OutcomeRow]:
        return [
            OutcomeRow(
                code=str(r["code"]),
                title=str(r["title"]),
                track=str(r["track"]),
                target_date=r["target_date"],  # type: ignore[arg-type]
                acceptance=str(r["acceptance"]),
                status=str(r["status"]),
                description=r["description"],  # type: ignore[arg-type]
                domain=r["domain"],  # type: ignore[arg-type]
                position=int(r["position"]),  # type: ignore[arg-type]
            )
            for r in self.outcomes_map.values()
        ]

    async def cycles(self) -> list[CycleFullRow]:
        return list(self.cycles_list)

    async def milestones(self) -> list[MilestoneFullRow]:
        return list(self.milestones_map.values())

    async def cards(self) -> list[CardFullRow]:
        return list(self.cards_map.values())

    async def card_fields(self) -> list[CardFieldsRow]:
        return []

    async def kpis(self) -> list[KpiRow]:
        return []

    async def latest_readings(self) -> dict[str, ReadingRow]:
        return {}

    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]:
        return []

    async def last_synced(self) -> datetime | None:
        return None

    async def resolve_ref(self, ref: str) -> str | None:
        if ref in self.milestones_map or ref in self.cards_map or ref in self.outcomes_map:
            return ref
        return None

    async def milestone(self, page_id: str) -> MilestoneFullRow | None:
        return self.milestones_map.get(page_id)

    async def card(self, page_id: str) -> CardFullRow | None:
        return self.cards_map.get(page_id)

    async def outcome_deadline(self, code: str) -> date | None:
        row = self.outcomes_map.get(code)
        return row["target_date"] if row is not None else None  # type: ignore[return-value]

    async def today_cycles(self) -> list[CycleRow]:
        return [
            CycleRow(c.cycle_no, c.start_date, c.end_date, c.review_end) for c in self.cycles_list
        ]

    async def today_milestones(self) -> list[MilestoneRow]:
        return [
            MilestoneRow(
                m.page_id,
                m.title,
                m.outcome_code,
                m.cycle_no,
                m.due_date,
                m.done,
                m.card_page_ids,
                m.notion_edited_at,
            )
            for m in self.milestones_map.values()
        ]

    async def today_goals(self) -> list[GoalRow]:
        return [
            GoalRow(
                str(r["code"]),
                str(r["title"]),
                r["target_date"],  # type: ignore[arg-type]
                str(r["status"]),
                str(r["track"]),
            )
            for r in self.outcomes_map.values()
        ]

    async def today_cards(self) -> list[CardRow]:
        return [
            CardRow(c.page_id, c.title, c.status, c.outcome_codes) for c in self.cards_map.values()
        ]


class _MemChangeStore:
    def __init__(self, mem: _MemGoals) -> None:
        self._mem = mem

    async def list(
        self,
        target_kind: object = None,
        target_id: object = None,
        *,
        limit: int = 50,
        before: object = None,
    ) -> list[GoalChangeOut]:
        items = list(reversed(self._mem.changes_list))
        if target_kind is not None:
            items = [i for i in items if i.target_kind == target_kind]
        if target_id is not None:
            items = [i for i in items if i.target_id == target_id]
        return items[:limit]

    async def undo(self, change_id: UUID, now: datetime) -> GoalChangeOut:
        for idx, item in enumerate(self._mem.changes_list):
            if item.id == change_id and item.undone_at is None:
                row = self._mem.outcomes_map[item.target_id]
                row[item.field] = item.old_value
                updated = item.model_copy(update={"undone_at": now})
                self._mem.changes_list[idx] = updated
                return updated
        raise LookupError(change_id)


class _MemWriter:
    def __init__(self, mem: _MemGoals) -> None:
        self._mem = mem

    async def outcome(self, code: str) -> dict[str, object] | None:
        return self._mem.outcomes_map.get(code)

    async def create_outcome(
        self, values: dict[str, object], device_id: UUID | None, now: datetime
    ) -> str:
        custom_count = sum(1 for c in self._mem.outcomes_map if c.startswith("G-"))
        if custom_count >= MAX_CUSTOM_OUTCOMES:
            raise CustomOutcomeLimitExceeded()
        code = f"G-{secrets.token_hex(4)}"
        position = (
            max((int(r["position"]) for r in self._mem.outcomes_map.values()), default=-1) + 1
        )  # type: ignore[arg-type]
        self._mem.outcomes_map[code] = {
            "code": code,
            "title": values["title"],
            "track": CUSTOM_OUTCOME_TRACK,
            "target_date": values["target_date"],
            "acceptance": "",
            "status": "active",
            "description": values.get("description"),
            "domain": values.get("domain"),
            "position": position,
        }
        return code

    async def patch_outcome(
        self, code: str, changes: dict[str, object], device_id: UUID | None, now: datetime
    ) -> list[GoalChangeOut]:
        row = self._mem.outcomes_map.get(code)
        if row is None:
            raise LookupError(code)
        out: list[GoalChangeOut] = []
        for field_name, new_val in changes.items():
            old_val = row.get(field_name)
            if old_val == new_val:
                continue
            row[field_name] = new_val
            change = GoalChangeOut(
                id=uuid4(),
                target_kind="outcome",
                target_id=code,
                field=field_name,
                old_value=old_val.isoformat() if isinstance(old_val, date) else old_val,  # type: ignore[arg-type]
                new_value=new_val.isoformat() if isinstance(new_val, date) else new_val,  # type: ignore[arg-type]
                note="تعديل",
                at=now,
                undone_at=None,
                undoable=True,
            )
            self._mem.changes_list.append(change)
            out.append(change)
        return out

    async def create_card(
        self, values: dict[str, object], device_id: UUID | None, now: datetime
    ) -> str:
        codes = tuple(values.get("outcome_codes") or ())  # type: ignore[arg-type]
        if any(c not in self._mem.outcomes_map for c in codes):
            raise LocalWriteInvalid(
                [{"loc": ("body", "outcome_codes"), "type": "relation_unknown", "msg": "err"}]
            )
        page_id = str(uuid4())
        self._mem.cards_map[page_id] = CardFullRow(
            page_id=page_id,
            title=str(values["title"]),
            status=str(values.get("status") or ""),
            outcome_codes=codes,
            notion_edited_at=now,
        )
        return page_id

    async def create_milestone(
        self, values: dict[str, object], device_id: UUID | None, now: datetime
    ) -> str:
        code = values.get("outcome_code")
        if code is not None and code not in self._mem.outcomes_map:
            raise LocalWriteInvalid(
                [{"loc": ("body", "outcome_code"), "type": "relation_unknown", "msg": "err"}]
            )
        page_id = str(uuid4())
        self._mem.milestones_map[page_id] = MilestoneFullRow(
            page_id=page_id,
            title=str(values["title"]),
            outcome_code=str(code) if code is not None else None,
            card_page_ids=(),
            cycle_no=values.get("cycle_no"),  # type: ignore[arg-type]
            due_date=values.get("due_date"),  # type: ignore[arg-type]
            done=bool(values.get("done")),
            criterion=None,
            evidence=None,
            notion_edited_at=now,
        )
        return page_id


@pytest.fixture
def mem_goals() -> _MemGoals:
    return _MemGoals()


@pytest.fixture
def local_app(mem_goals: _MemGoals) -> FastAPI:
    backend = MemoryGoals()

    def install(app: FastAPI) -> None:
        backend.install(app)
        app.state.habits = InMemoryHabitStore()
        mem_goals.base_today = app.state.today
        app.state.goals_source = mem_goals
        app.state.today = mem_goals

    app = build_app(install)
    writer = _MemWriter(mem_goals)
    changes = _MemChangeStore(mem_goals)
    app.dependency_overrides[goals_source_name] = lambda: "local"
    app.dependency_overrides[get_local_writer] = lambda: writer
    app.dependency_overrides[get_change_store] = lambda: changes
    return app


@pytest.fixture
async def client(local_app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(local_app) as c:
        yield c


# ---------------------------------------------------------------------------
# API integration tests (in-memory router + FastAPI stack)
# ---------------------------------------------------------------------------


async def test_create_custom_outcome_returns_201_and_shows_in_goals_and_overview(
    client: httpx.AsyncClient,
) -> None:
    unauth = await client.post("/v1/outcomes", json={"title": "هدف", "target_date": "2028-01-01"})
    assert unauth.status_code == 401
    svc = await client.post(
        "/v1/outcomes",
        headers=headers("service"),
        json={"title": "هدف", "target_date": "2028-01-01"},
    )
    assert svc.status_code == 403

    created_resp = await client.post(
        "/v1/outcomes",
        headers=headers("web"),
        json={
            "title": "بناء منتج رقمي",
            "description": "إطلاق النسخة الأولى",
            "target_date": "2028-06-30",
            "domain": "career",
        },
    )
    assert created_resp.status_code == 201, created_resp.text
    created = created_resp.json()
    assert CUSTOM_CODE_RE.fullmatch(created["code"])
    assert created["title"] == "بناء منتج رقمي"
    assert created["description"] == "إطلاق النسخة الأولى"
    assert created["target_date"] == "2028-06-30"
    assert created["domain"] == "career"
    assert created["track"] == "مخصص"
    assert created["acceptance"] == ""
    assert created["status"] == "active"

    goals_resp = await client.get("/v1/goals", headers=headers())
    assert goals_resp.status_code == 200
    outcomes = goals_resp.json()["outcomes"]
    assert len(outcomes) == 1
    o = outcomes[0]
    assert o["code"] == created["code"]
    assert o["description"] == "إطلاق النسخة الأولى"
    assert o["domain"] == "career"
    assert o["track"] == "مخصص"
    assert o["acceptance"] == ""
    assert o["status"] == "active"

    overview_resp = await client.get("/v1/overview", headers=headers())
    assert overview_resp.status_code == 200
    assert [row["code"] for row in overview_resp.json()["outcomes"]] == [created["code"]]


async def test_new_user_starts_with_no_outcomes_and_nullable_domain(
    client: httpx.AsyncClient,
) -> None:
    empty_goals = await client.get("/v1/goals", headers=headers())
    assert empty_goals.status_code == 200
    assert empty_goals.json()["outcomes"] == []

    resp = await client.post(
        "/v1/outcomes",
        headers=headers("iphone"),
        json={"title": "هدف عام", "target_date": "2029-12-31"},
    )
    assert resp.status_code == 201
    created = resp.json()
    assert created["domain"] is None
    assert created["description"] is None


async def test_edit_archive_restore_and_undo_custom_outcome(
    client: httpx.AsyncClient,
    mem_goals: _MemGoals,
) -> None:
    mem_goals.seed_cycle(1, date(2026, 10, 31), date(2026, 12, 11), date(2026, 12, 18))
    mem_goals.seed_outcome("O1", title="مخرج نظامي")
    created = (
        await client.post(
            "/v1/outcomes",
            headers=headers(),
            json={
                "title": "هدف قابل للتعديل",
                "description": "وصف أول",
                "target_date": "2028-01-01",
                "domain": "mind",
            },
        )
    ).json()
    code = created["code"]
    mem_goals.seed_milestone("m_sys", "O1", due=date(2026, 11, 20), cycle=1)
    mem_goals.seed_milestone("m_custom", code, due=date(2026, 11, 21), cycle=1)

    today_before = (await client.get("/v1/today", headers=headers())).json()
    assert set(today_before["plan"]["focus_outcomes"]) == {"O1", code}
    overview_before = (await client.get("/v1/overview", headers=headers())).json()
    assert {o["code"] for o in overview_before["outcomes"]} == {"O1", code}

    patched = await client.patch(
        f"/v1/outcomes/{code}",
        headers=headers(),
        json={"title": "عنوان محدّث", "description": None, "domain": None, "status": "archived"},
    )
    assert patched.status_code == 200
    p_body = patched.json()
    assert p_body["title"] == "عنوان محدّث"
    assert p_body["description"] is None
    assert p_body["domain"] is None
    assert p_body["status"] == "archived"

    assert (
        await client.patch(
            "/v1/outcomes/O1",
            headers=headers(),
            json={"status": "archived"},
        )
    ).status_code == 200

    today_archived = (await client.get("/v1/today", headers=headers())).json()
    assert today_archived["plan"]["focus_outcomes"] == []
    overview_archived = (await client.get("/v1/overview", headers=headers())).json()
    assert overview_archived["outcomes"] == []

    goals_archived = (await client.get("/v1/goals", headers=headers())).json()
    by_code = {o["code"]: o for o in goals_archived["outcomes"]}
    assert by_code[code]["status"] == "archived"
    assert by_code["O1"]["status"] == "archived"

    restored = await client.patch(
        f"/v1/outcomes/{code}",
        headers=headers(),
        json={"status": "active"},
    )
    assert restored.status_code == 200
    assert restored.json()["status"] == "active"

    today_restored = (await client.get("/v1/today", headers=headers())).json()
    assert today_restored["plan"]["focus_outcomes"] == [code]
    overview_restored = (await client.get("/v1/overview", headers=headers())).json()
    assert [o["code"] for o in overview_restored["outcomes"]] == [code]

    changes = (await client.get("/v1/goal-changes", headers=headers())).json()["items"]
    status_change = next(c for c in changes if c["field"] == "status" and c["target_id"] == code)
    undo_resp = await client.post(
        f"/v1/goal-changes/{status_change['id']}/undo",
        headers=headers(),
        json={},
    )
    assert undo_resp.status_code == 200
    goals_undone = (await client.get("/v1/goals", headers=headers())).json()
    assert next(o for o in goals_undone["outcomes"] if o["code"] == code)["status"] == "archived"

    missing = await client.patch(
        "/v1/outcomes/G-deadbeef", headers=headers(), json={"title": "غير موجود"}
    )
    assert missing.status_code == 404


async def test_custom_outcome_links_to_cards_milestones_tasks_habits_and_indicators(
    client: httpx.AsyncClient,
) -> None:
    created = (
        await client.post(
            "/v1/outcomes",
            headers=headers(),
            json={"title": "هدف مترابط", "target_date": "2028-12-31"},
        )
    ).json()
    code = created["code"]

    card_resp = await client.post(
        "/v1/cards",
        headers=headers(),
        json={"title": "بطاقة مخصصة", "outcome_codes": [code]},
    )
    assert card_resp.status_code == 201, card_resp.text
    assert card_resp.json()["outcome_codes"] == [code]

    ms_resp = await client.post(
        "/v1/milestones",
        headers=headers(),
        json={"title": "محطة مخصصة", "outcome_code": code, "due_date": "2027-06-01"},
    )
    assert ms_resp.status_code == 201, ms_resp.text
    assert ms_resp.json()["outcome_code"] == code
    ms_id = ms_resp.json()["page_id"]

    task_resp = await client.post(
        f"/v1/goals/{code}/tasks",
        headers=headers(),
        json={"title": "مهمة على الهدف"},
    )
    assert task_resp.status_code == 201, task_resp.text
    tasks_list = await client.get(f"/v1/goals/{code}/tasks", headers=headers())
    assert tasks_list.status_code == 200, tasks_list.text
    assert [t["title"] for t in tasks_list.json()["items"]] == ["مهمة على الهدف"]

    ind_resp = await client.put(
        f"/v1/indicators/goal/{code}",
        headers=headers(),
        json={
            "subject_kind": "goal",
            "subject_ref": code,
            "source": "tasks",
            "measure": "completion",
            "period": "all",
            "display": "bar",
            "target": 5,
        },
    )
    assert ind_resp.status_code == 200, ind_resp.text

    habit_resp = await client.post(
        "/v1/habits",
        headers=headers(),
        json={
            "title_ar": "عادة مرتبطة",
            "outcome": code,
            "goal_ref": code,
            "kind": "boolean",
            "target_per_period": 1,
            "period": "day",
            "schedule_kind": "every_day",
        },
    )
    assert habit_resp.status_code == 201, habit_resp.text
    assert habit_resp.json()["outcome"] == code

    to_habit_resp = await client.post(
        f"/v1/goals/{ms_id}/to-habit",
        headers=headers(),
        json={"period": "day"},
    )
    assert to_habit_resp.status_code == 200, to_habit_resp.text
    assert to_habit_resp.json()["outcome"] == code


async def test_creating_a_big_goal_on_the_mirror_is_refused(
    local_app: FastAPI,
    mem_goals: _MemGoals,
) -> None:
    del local_app.state.goals_source
    async with http_client(local_app) as mirror_client:
        resp = await mirror_client.post(
            "/v1/outcomes",
            headers=headers("web"),
            json={"title": "هدف على المرآة", "target_date": "2028-06-30"},
        )
    assert resp.status_code == 409
    assert mem_goals.outcomes_map == {}


async def test_big_goals_come_after_the_twelve_plan_outcomes(
    client: httpx.AsyncClient,
    mem_goals: _MemGoals,
) -> None:
    for code in ("O10", "O2", "O1"):
        mem_goals.seed_outcome(code)

    created_codes: list[str] = []
    for i in range(3):
        resp = await client.post(
            "/v1/outcomes",
            headers=headers(),
            json={"title": f"مخصص {i + 1}", "target_date": "2028-12-31"},
        )
        assert resp.status_code == 201, resp.text
        created_codes.append(resp.json()["code"])

    c_low, c_mid, c_high = sorted(created_codes)
    assert (
        await client.patch(f"/v1/outcomes/{c_high}", headers=headers(), json={"position": 10})
    ).status_code == 200
    assert (
        await client.patch(f"/v1/outcomes/{c_low}", headers=headers(), json={"position": 20})
    ).status_code == 200
    assert (
        await client.patch(f"/v1/outcomes/{c_mid}", headers=headers(), json={"position": 20})
    ).status_code == 200

    goals_resp = await client.get("/v1/goals", headers=headers())
    assert goals_resp.status_code == 200
    assert [o["code"] for o in goals_resp.json()["outcomes"]] == [
        "O1",
        "O2",
        "O10",
        c_high,
        c_low,
        c_mid,
    ]


async def test_unknown_custom_goal_code_is_refused_on_cards_milestones_and_tasks(
    client: httpx.AsyncClient,
) -> None:
    card_resp = await client.post(
        "/v1/cards",
        headers=headers(),
        json={"title": "بطاقة يتيمة", "outcome_codes": ["G-deadbeef"]},
    )
    assert card_resp.status_code == 422
    assert [e["type"] for e in card_resp.json()["errors"]] == ["relation_unknown"]

    ms_resp = await client.post(
        "/v1/milestones",
        headers=headers(),
        json={"title": "محطة يتيمة", "outcome_code": "G-deadbeef"},
    )
    assert ms_resp.status_code == 422
    assert [e["type"] for e in ms_resp.json()["errors"]] == ["relation_unknown"]

    assert (await client.get("/v1/goals/G-deadbeef/tasks", headers=headers())).status_code == 404
    assert (
        await client.post(
            "/v1/goals/G-deadbeef/tasks",
            headers=headers(),
            json={"title": "مهمة يتيمة"},
        )
    ).status_code == 404


async def test_custom_outcome_limit_is_50_per_user(
    client: httpx.AsyncClient,
    mem_goals: _MemGoals,
) -> None:
    mem_goals.seed_outcome("O1", title="مخرج مستورد")
    codes: list[str] = []
    for i in range(50):
        resp = await client.post(
            "/v1/outcomes",
            headers=headers(),
            json={"title": f"هدف {i + 1}", "target_date": "2028-12-31"},
        )
        assert resp.status_code == 201, (i, resp.text)
        codes.append(resp.json()["code"])

    arch = await client.patch(
        f"/v1/outcomes/{codes[0]}", headers=headers(), json={"status": "archived"}
    )
    assert arch.status_code == 200

    over = await client.post(
        "/v1/outcomes",
        headers=headers(),
        json={"title": "الهدف الحادي والخمسون", "target_date": "2028-12-31"},
    )
    assert over.status_code == 422
    assert len(set(codes)) == 50


# ---------------------------------------------------------------------------
# Postgres writer & RLS integration test (runs in CI via @needs_db)
# ---------------------------------------------------------------------------


async def test_pg_create_edit_undo_and_50_cap() -> None:
    device_id = UUID(DEVICE)
    async with open_parity_pool() as pool:
        from yawmi.goals.changes_store import AsyncpgGoalChangeStore
        from yawmi.goals.local_store import read_fields, write_field

        await pool.execute("DELETE FROM yawmi.devices WHERE id = $1", device_id)
        await pool.execute(
            "INSERT INTO yawmi.devices (id, name, kind, paired_at) VALUES ($1, $2, 'web', now())",
            device_id,
            "custom outcomes tests",
        )
        try:
            changes = AsyncpgGoalChangeStore(pool, write_field, read_fields)
            writer = LocalGoalsWriter(pool, changes)
            source = LocalGoalsSource(pool)
            code = await writer.create_outcome(
                {
                    "title": "هدف في قاعدة البيانات",
                    "description": "تفصيل",
                    "target_date": date(2028, 6, 30),
                    "domain": "science",
                },
                device_id,
                NOW,
            )
            assert CUSTOM_CODE_RE.fullmatch(code)
            rows = await source.outcomes()
            assert len(rows) == 1
            assert rows[0].code == code
            assert rows[0].description == "تفصيل"
            assert rows[0].domain == "science"

            creation_changes = await changes.list("outcome", code)
            assert creation_changes
            assert all(not c.undoable for c in creation_changes)
            with pytest.raises(GoalChangeConflictError):
                await changes.undo(creation_changes[0].id, NOW)

            edit_changes = await writer.patch_outcome(
                code, {"status": "archived", "description": None}, device_id, NOW
            )
            patched = await writer.outcome(code)
            assert patched is not None
            assert patched["status"] == "archived"
            assert patched["description"] is None

            for edit_change in edit_changes:
                assert edit_change.undoable is True
                undone_row = await changes.undo(edit_change.id, NOW)
                assert undone_row.undone_at == NOW
            restored = await writer.outcome(code)
            assert restored is not None
            assert restored["status"] == "active"
            assert restored["description"] == "تفصيل"

            # Seed 49 more (total 50) and confirm 51st raises CustomOutcomeLimitExceeded
            for i in range(49):
                await writer.create_outcome(
                    {"title": f"ع{i}", "target_date": date(2028, 12, 31)},
                    device_id,
                    NOW,
                )
            with pytest.raises(CustomOutcomeLimitExceeded):
                await writer.create_outcome(
                    {"title": "الهدف 51", "target_date": date(2028, 12, 31)},
                    device_id,
                    NOW,
                )
        finally:
            await clear_local_tables(pool)
            await pool.execute("DELETE FROM yawmi.devices WHERE id = $1", device_id)
