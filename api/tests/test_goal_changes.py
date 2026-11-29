"""Direct local writes of the goals with an audit log and undo (`yawmi.goal_changes`, Task 3).

With `goals_source = local` the goal routes write the local tables of migration 0004 in place:
`PATCH /v1/outcomes/{code}`, `POST /v1/cards`, `POST /v1/milestones`, and the old
`PATCH /v1/milestones/{page_id}` and `PATCH /v1/cards/{page_id}`. Every changed field is one row
of `yawmi.goal_changes` (old value, new value, a dated Arabic note, the device), written in the
same transaction as the change. `POST /v1/goal-changes/{id}/undo` puts the old value back, only
for the latest change not undone of its `(target_kind, target_id, field)`; anything else is a
409. With `goals_source = mirror` the local-only routes are a 409 and the old routes keep their
goal edits.

Postgres only: the local tables have no memory twin (the undo rules of the memory change store
are checked on their own at the end). The server's day is 2026-11-10 (the pinned clock of
`conftest.py`).
"""

import asyncio
import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import auth_header, build_app, http_client
from goals_harness import open_goals_pool
from test_local_goals import clear_local_tables, ensure_local_tables

from yawmi.db.pool import set_pool
from yawmi.goals.changes_memory import InMemoryGoalChangeStore
from yawmi.goals.changes_store import (
    AsyncpgGoalChangeStore,
    FieldChange,
    GoalChangeConflictError,
    ordered_id,
)
from yawmi.goals.local_store import read_fields, write_field
from yawmi.prefs.store import AsyncpgPrefsStore

DEVICE = UUID("00000000-0000-7000-8000-000000000731")
MIRROR_PAGES = ["ext-1"]
NOW = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)


def auth() -> dict[str, str]:
    return auth_header(DEVICE)


class LocalBackend:
    """Rows of the local tables, of the mirror and of the settings, removed afterwards."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.prefs = AsyncpgPrefsStore(pool)

    async def setup(self) -> None:
        await self.cleanup()
        await self.pool.execute(
            "INSERT INTO yawmi.devices (id, name, kind, paired_at) VALUES ($1, $2, 'web', now())",
            DEVICE,
            "goal changes tests",
        )

    async def cleanup(self) -> None:
        await clear_local_tables(self.pool)
        await self.pool.execute(
            "DELETE FROM raqib.notion_milestones WHERE page_id = ANY($1)", MIRROR_PAGES
        )
        await self.pool.execute("DELETE FROM yawmi.user_settings WHERE key = 'goals_source'")
        await self.pool.execute("DELETE FROM yawmi.devices WHERE id = $1", DEVICE)

    async def seed_outcome(self, code: str, *, title: str = "مخرج") -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
            " VALUES ($1, $2, 'المسار', '2027-06-30', 'معيار') ON CONFLICT (user_id, code) DO NOTHING",
            code,
            title,
        )

    async def seed_cycle(self, no: int) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.cycles (cycle_no, stage_no, start_date, end_date, review_start,"
            " review_end, theme, gate) VALUES ($1, 1, '2026-10-31', '2026-12-11', '2026-12-11',"
            " '2026-12-11', 'موضوع', 'بوابة')",
            no,
        )

    async def _milestone(
        self, external_id: str | None, outcome: str, title: str, done: bool
    ) -> str:
        await self.seed_outcome(outcome)
        row_id = uuid4()
        await self.pool.execute(
            "INSERT INTO yawmi.milestones (id, title, outcome, done, external_id)"
            " VALUES ($1, $2, $3, $4, $5)",
            row_id,
            title,
            outcome,
            done,
            external_id,
        )
        return external_id or str(row_id)

    async def seed_milestone(
        self, key: str, *, outcome: str, title: str, done: bool = False
    ) -> str:
        """A milestone made here: its page id is its uuid (`key` only names it in the test)."""
        del key
        return await self._milestone(None, outcome, title, done)

    async def seed_local_milestone(self, external_id: str, *, outcome: str, title: str) -> str:
        """A milestone imported from the mirror: its page id is the Notion page id."""
        return await self._milestone(external_id, outcome, title, False)

    async def seed_mirror_milestone(self, page_id: str, *, outcome: str, title: str) -> str:
        await self.pool.execute(
            "INSERT INTO raqib.notion_milestones (page_id, title, outcome_code)"
            " VALUES ($1, $2, $3)",
            page_id,
            title,
            outcome,
        )
        return page_id

    async def seed_card(self, *, title: str = "بطاقة", status: str | None = "active") -> str:
        row_id = uuid4()
        await self.pool.execute(
            "INSERT INTO yawmi.cards (id, title, status) VALUES ($1, $2, $3)",
            row_id,
            title,
            status,
        )
        return str(row_id)

    async def changes_count(self) -> int:
        return int(await self.pool.fetchval("SELECT count(*) FROM yawmi.goal_changes"))

    async def change_row(self, change_id: str) -> asyncpg.Record:
        row = await self.pool.fetchrow(
            "SELECT device_id, old_value, new_value, note FROM yawmi.goal_changes WHERE id = $1",
            UUID(change_id),
        )
        assert row is not None
        return row


@pytest.fixture
async def local_backend() -> AsyncIterator[LocalBackend]:
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    b = LocalBackend(pool)
    await b.setup()
    set_pool(pool)
    try:
        yield b
    finally:
        set_pool(None)
        await b.cleanup()
        await pool.close()


@pytest.fixture
async def client(local_backend: LocalBackend) -> AsyncIterator[httpx.AsyncClient]:
    # nothing injected: every store is the production one over the test pool
    async with http_client(build_app(lambda app: None)) as c:
        yield c


async def all_changes(client: httpx.AsyncClient, **params: str) -> list[dict[str, Any]]:
    resp = await client.get("/v1/goal-changes", params=params, headers=auth())
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]  # type: ignore[no-any-return]


def error_types(resp: httpx.Response) -> list[str]:
    return [e["type"] for e in resp.json()["errors"]]


# ---------------------------------------------------------------------------
# The tests of the brief
# ---------------------------------------------------------------------------


async def test_goal_change_recorded_and_undone(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="قديم", done=False)

    patch_resp = await client.patch(
        f"/v1/milestones/{m_id}",
        json={"title": "محدّث", "done": True, "criterion": "معيار جديد"},
        headers=auth(),
    )
    assert patch_resp.status_code == 200
    body = patch_resp.json()
    assert (body["title"], body["done"], body["criterion"], body["pending"]) == (
        "محدّث",
        True,
        "معيار جديد",
        [],
    )

    changes = (await client.get("/v1/goal-changes", headers=auth())).json()["items"]
    assert len(changes) == 3
    title_change = next(c for c in changes if c["field"] == "title")
    assert (title_change["old_value"], title_change["new_value"]) == ("قديم", "محدّث")
    assert title_change["undone_at"] is None

    undo_resp = await client.post(f"/v1/goal-changes/{title_change['id']}/undo", headers=auth())
    assert undo_resp.status_code == 200
    assert undo_resp.json()["undone_at"] is not None
    # Re-undo returns 409
    assert (
        await client.post(f"/v1/goal-changes/{title_change['id']}/undo", headers=auth())
    ).status_code == 409
    goals = (await client.get("/v1/goals", headers=auth())).json()
    m_after = next(m for m in goals["milestones"] if m["page_id"] == m_id)
    assert (m_after["title"], m_after["done"]) == ("قديم", True)


async def test_undo_rejected_when_newer_change_exists(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="أول")

    await client.patch(f"/v1/milestones/{m_id}", json={"title": "ثانٍ"}, headers=auth())
    await client.patch(f"/v1/milestones/{m_id}", json={"title": "ثالث"}, headers=auth())

    changes = (await client.get("/v1/goal-changes", headers=auth())).json()["items"]
    title_changes = [c for c in changes if c["field"] == "title"]
    older = next(c for c in title_changes if c["new_value"] == "ثانٍ")
    newer = next(c for c in title_changes if c["new_value"] == "ثالث")

    # Older change cannot be undone while newer non-undone change exists -> 409
    older_url = f"/v1/goal-changes/{older['id']}/undo"
    newer_url = f"/v1/goal-changes/{newer['id']}/undo"
    assert (await client.post(older_url, headers=auth())).status_code == 409
    # Undoing the latest succeeds, then undoing the now-latest older change succeeds
    assert (await client.post(newer_url, headers=auth())).status_code == 200
    assert (await client.post(older_url, headers=auth())).status_code == 200


async def test_create_card_and_milestone_and_patch_outcome_in_local_mode(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    await local_backend.seed_outcome("O1", title="صحة")
    o_patch = await client.patch("/v1/outcomes/O1", json={"domain": "health"}, headers=auth())
    assert o_patch.status_code == 200

    card_resp = await client.post(
        "/v1/cards",
        json={"title": "بطاقة جديدة", "status": "active", "outcome_codes": ["O1"], "why": "السبب"},
        headers=auth(),
    )
    assert card_resp.status_code == 201
    card_id = card_resp.json()["page_id"]

    ms_resp = await client.post(
        "/v1/milestones",
        json={"title": "محطة جديدة", "outcome_code": "O1", "card_page_ids": [card_id]},
        headers=auth(),
    )
    assert ms_resp.status_code == 201


async def test_switch_back_to_mirror_after_local_edits_restores_mirror_and_preserves_local_data(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.seed_mirror_milestone("ext-1", outcome="O1", title="عنوان المرآة")
    await local_backend.seed_local_milestone("ext-1", outcome="O1", title="عنوان المرآة")
    await local_backend.prefs.set_goals_source("local")
    assert (
        await client.patch("/v1/milestones/ext-1", json={"title": "تعديل محلي"}, headers=auth())
    ).status_code == 200

    # Switch back to mirror
    await local_backend.prefs.set_goals_source("mirror")
    goals_mirror = (await client.get("/v1/goals", headers=auth())).json()
    assert goals_mirror["goals_source"] == "mirror"
    assert goals_mirror["milestones"][0]["title"] == "عنوان المرآة"
    # Local-only write endpoints return 409 while on mirror
    assert (
        await client.post("/v1/cards", json={"title": "مرفوض"}, headers=auth())
    ).status_code == 409
    # Re-switching to local recovers the preserved local edit
    await local_backend.prefs.set_goals_source("local")
    goals_local = (await client.get("/v1/goals", headers=auth())).json()
    assert goals_local["goals_source"] == "local"
    assert goals_local["milestones"][0]["title"] == "تعديل محلي"


# ---------------------------------------------------------------------------
# The rows of the log
# ---------------------------------------------------------------------------


async def test_each_changed_field_is_one_row_with_its_dated_note_and_device(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="قديم")
    resp = await client.patch(
        f"/v1/milestones/{m_id}",
        # `title` unchanged writes nothing; `due_date` and `done` change
        json={"title": "قديم", "due_date": "2026-11-14", "done": True},
        headers=auth(),
    )
    assert resp.status_code == 200, resp.text
    changes = await all_changes(client)
    assert sorted(c["field"] for c in changes) == ["done", "due_date"]
    assert {c["target_kind"] for c in changes} == {"milestone"}
    assert {c["target_id"] for c in changes} == {m_id}
    due = next(c for c in changes if c["field"] == "due_date")
    assert (due["old_value"], due["new_value"]) == (None, "2026-11-14")
    assert due["note"] == "2026-11-10 · يومي: الموعد من «—» إلى «2026-11-14»"
    row = await local_backend.change_row(due["id"])
    assert row["device_id"] == DEVICE
    assert json.loads(row["old_value"]) is None  # a JSON null: the field was empty
    done = next(c for c in changes if c["field"] == "done")
    assert done["note"] == "2026-11-10 · يومي: الإنجاز من «مفتوحة» إلى «منجزة»"


async def test_a_patch_equal_to_the_stored_values_writes_no_row(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="قديم")
    resp = await client.patch(f"/v1/milestones/{m_id}", json={"title": "قديم"}, headers=auth())
    assert resp.status_code == 200
    assert await local_backend.changes_count() == 0


async def test_an_invalid_field_writes_nothing_at_all(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """A valid `title` with an unknown card: 422, and neither the title nor a row is written."""
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="قديم")
    resp = await client.patch(
        f"/v1/milestones/{m_id}",
        json={"title": "جديد", "card_page_ids": [str(uuid4())]},
        headers=auth(),
    )
    assert resp.status_code == 422, resp.text
    assert error_types(resp) == ["relation_unknown"]
    assert await local_backend.changes_count() == 0
    goals = (await client.get("/v1/goals", headers=auth())).json()
    assert next(m for m in goals["milestones"] if m["page_id"] == m_id)["title"] == "قديم"


async def test_the_log_filters_by_target_newest_first(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    first = await local_backend.seed_milestone("m1", outcome="O1", title="أ")
    second = await local_backend.seed_milestone("m2", outcome="O1", title="ب")
    for page, title in ((first, "أ1"), (second, "ب1"), (first, "أ2")):
        resp = await client.patch(f"/v1/milestones/{page}", json={"title": title}, headers=auth())
        assert resp.status_code == 200
    mine = await all_changes(client, target_kind="milestone", target_id=first)
    assert [c["new_value"] for c in mine] == ["أ2", "أ1"]
    assert len(await all_changes(client)) == 3
    assert await all_changes(client, target_kind="card") == []


# ---------------------------------------------------------------------------
# Creating, and the fields of §4
# ---------------------------------------------------------------------------


async def test_a_created_card_is_shown_with_its_fields_and_logged(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    await local_backend.seed_outcome("O1")
    resp = await client.post(
        "/v1/cards",
        json={
            "title": "بطاقة جديدة",
            "status": "active",
            "outcome_codes": ["O1"],
            "why": "السبب",
            "next_step": "الخطوة",
            "target_date": "2027-03-01",
        },
        headers=auth(),
    )
    assert resp.status_code == 201, resp.text
    card = resp.json()
    assert UUID(card["page_id"])  # a card made here is its uuid
    assert (card["title"], card["status"], card["outcome_codes"]) == (
        "بطاقة جديدة",
        "active",
        ["O1"],
    )
    assert (card["why"], card["next_step"], card["target_date"]) == (
        "السبب",
        "الخطوة",
        "2027-03-01",
    )
    assert card["pending"] == []
    changes = await all_changes(client, target_kind="card", target_id=card["page_id"])
    assert sorted(c["field"] for c in changes) == [
        "next_step",
        "outcome_codes",
        "status",
        "target_date",
        "title",
        "why",
    ]
    assert all(c["old_value"] is None for c in changes)
    # a creation is not undone: closing is by status, nothing is deleted
    title = next(c for c in changes if c["field"] == "title")
    undo = await client.post(f"/v1/goal-changes/{title['id']}/undo", headers=auth())
    assert undo.status_code == 409


async def test_a_created_milestone_links_its_cards_and_cycle(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    await local_backend.seed_outcome("O1")
    await local_backend.seed_cycle(71)
    card = await local_backend.seed_card()
    resp = await client.post(
        "/v1/milestones",
        json={
            "title": "محطة",
            "outcome_code": "O1",
            "cycle_no": 71,
            "due_date": "2026-12-01",
            "criterion": "المعيار",
            "card_page_ids": [card],
        },
        headers=auth(),
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert (body["outcome_code"], body["cycle_no"], body["card_page_ids"]) == ("O1", 71, [card])
    assert (body["due_date"], body["criterion"], body["done"]) == ("2026-12-01", "المعيار", False)


async def test_patching_a_card_in_local_mode_writes_its_fields_and_relations(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    await local_backend.seed_outcome("O1")
    await local_backend.seed_outcome("O2")
    card = await local_backend.seed_card(title="قديمة")
    resp = await client.patch(
        f"/v1/cards/{card}",
        # a status no other card has is fine here: the local tables are the plan now
        json={"title": "جديدة", "status": "paused", "outcome_codes": ["O2", "O1"], "why": "لأن"},
        headers=auth(),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["title"], body["status"], body["outcome_codes"], body["why"]) == (
        "جديدة",
        "paused",
        ["O1", "O2"],
        "لأن",
    )
    rel = next(c for c in await all_changes(client) if c["field"] == "outcome_codes")
    assert (rel["old_value"], rel["new_value"]) == ([], ["O1", "O2"])
    # undoing the relation puts the old (empty) set back
    assert (
        await client.post(f"/v1/goal-changes/{rel['id']}/undo", headers=auth())
    ).status_code == (200)
    goals = (await client.get("/v1/goals", headers=auth())).json()
    assert next(c for c in goals["cards"] if c["page_id"] == card)["outcome_codes"] == []


async def test_patching_an_outcome_logs_each_field(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    await local_backend.seed_outcome("O1", title="صحة")
    resp = await client.patch(
        "/v1/outcomes/O1",
        json={"title": "الصحة", "domain": "health", "position": 3, "target_date": "2028-01-01"},
        headers=auth(),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["code"], body["title"], body["target_date"]) == ("O1", "الصحة", "2028-01-01")
    changes = await all_changes(client, target_kind="outcome", target_id="O1")
    assert sorted(c["field"] for c in changes) == ["domain", "position", "target_date", "title"]
    domain = next(c for c in changes if c["field"] == "domain")
    assert (domain["old_value"], domain["new_value"]) == (None, "health")
    stored = await local_backend.pool.fetchrow(
        "SELECT domain, position FROM yawmi.outcomes WHERE code = 'O1'"
    )
    assert (stored["domain"], stored["position"]) == ("health", 3)


@pytest.mark.parametrize(
    ("path", "body", "error"),
    [
        ("/v1/outcomes/O1", {"domain": "sport"}, "literal_error"),
        ("/v1/outcomes/O1", {"target_date": "2032-01-01"}, "target_date_out_of_range"),
        ("/v1/outcomes/O1", {"title": None}, "string_type"),
        ("/v1/outcomes/O1", {}, "empty_patch"),
        ("/v1/outcomes/O1", {"code": "O2"}, "extra_forbidden"),
        ("/v1/milestones/{m}", {"due_date": "2026-10-30"}, "due_date_out_of_range"),
        ("/v1/milestones/{m}", {"outcome_code": "O9"}, "relation_unknown"),
        ("/v1/milestones/{m}", {"cycle_no": 99}, "relation_unknown"),
        ("/v1/milestones/{m}", {"page_id": "x"}, "extra_forbidden"),
        ("/v1/milestones/{m}", {"title": "  "}, "title_blank"),
        ("/v1/cards", {"title": "ب", "outcome_codes": ["O9"]}, "relation_unknown"),
        ("/v1/cards", {"status": "active"}, "missing"),
        ("/v1/milestones", {"title": "م", "card_page_ids": ["nope"]}, "relation_unknown"),
    ],
)
async def test_invalid_local_writes_are_422(
    client: httpx.AsyncClient,
    local_backend: LocalBackend,
    path: str,
    body: dict[str, Any],
    error: str,
) -> None:
    await local_backend.prefs.set_goals_source("local")
    await local_backend.seed_outcome("O1")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="محطة")
    url = path.replace("{m}", m_id)
    method = client.patch if "{" in path or path.startswith("/v1/outcomes") else client.post
    resp = await method(url, json=body, headers=auth())
    assert resp.status_code == 422, resp.text
    assert error in error_types(resp)
    assert await local_backend.changes_count() == 0


async def test_unknown_targets_are_404(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    for resp in (
        await client.patch("/v1/outcomes/O7", json={"title": "x"}, headers=auth()),
        await client.patch(f"/v1/milestones/{uuid4()}", json={"title": "x"}, headers=auth()),
        await client.patch(f"/v1/cards/{uuid4()}", json={"title": "x"}, headers=auth()),
        await client.post(f"/v1/goal-changes/{uuid4()}/undo", headers=auth()),
    ):
        assert resp.status_code == 404, resp.text


# ---------------------------------------------------------------------------
# The mirror: local-only routes are 409, the old routes keep their goal edits
# ---------------------------------------------------------------------------


async def test_local_only_routes_are_409_on_the_mirror(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.seed_outcome("O1")
    for resp in (
        await client.post(
            "/v1/outcomes", json={"title": "x", "target_date": "2028-01-01"}, headers=auth()
        ),
        await client.patch("/v1/outcomes/O1", json={"title": "x"}, headers=auth()),
        await client.post("/v1/cards", json={"title": "x"}, headers=auth()),
        await client.post("/v1/milestones", json={"title": "x"}, headers=auth()),
        await client.post(f"/v1/goal-changes/{uuid4()}/undo", headers=auth()),
    ):
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"] == "التعديل المباشر متاح حين يكون مصدر الأهداف محلياً"
    assert await local_backend.changes_count() == 0
    # the log stays readable on the mirror
    assert await all_changes(client) == []


async def test_on_the_mirror_the_old_patch_still_refuses_local_fields(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.seed_mirror_milestone("ext-1", outcome="O1", title="عنوان المرآة")
    resp = await client.patch("/v1/milestones/ext-1", json={"title": "x"}, headers=auth())
    assert resp.status_code == 422
    assert error_types(resp) == ["field_not_editable"]
    assert await local_backend.changes_count() == 0


async def test_a_null_due_date_on_the_mirror_is_still_422_as_before(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.seed_mirror_milestone("ext-1", outcome="O1", title="عنوان المرآة")
    for body, error in (
        ({"due_date": None}, {"loc": ["body", "due_date"], "type": "date_type"}),
        ({"evidence": None}, {"loc": ["body", "evidence"], "type": "string_type"}),
        ({"done": None}, {"loc": ["body", "done"], "type": "bool_type"}),
    ):
        resp = await client.patch("/v1/milestones/ext-1", json=body, headers=auth())
        assert resp.status_code == 422
        assert resp.json() == {"detail": "طلب غير صالح", "errors": [error]}
    pending = await local_backend.pool.fetchval(
        "SELECT count(*) FROM yawmi.goal_edits WHERE page_id = 'ext-1'"
    )
    assert pending == 0
    assert await local_backend.changes_count() == 0


# ---------------------------------------------------------------------------
# Clearing with null on the local source
# ---------------------------------------------------------------------------


async def test_clearing_due_date_and_evidence_with_null_is_logged_and_undone(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="محطة")
    await local_backend.pool.execute(
        "UPDATE yawmi.milestones SET due_date = '2026-11-14', evidence = 'دليل',"
        " criterion = 'معيار' WHERE id = $1",
        UUID(m_id),
    )
    resp = await client.patch(
        f"/v1/milestones/{m_id}",
        json={"due_date": None, "evidence": None, "criterion": None},
        headers=auth(),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["due_date"], body["evidence"], body["criterion"]) == (None, None, None)
    changes = {c["field"]: c for c in await all_changes(client)}
    assert sorted(changes) == ["criterion", "due_date", "evidence"]
    assert (changes["due_date"]["old_value"], changes["due_date"]["new_value"]) == (
        "2026-11-14",
        None,
    )
    assert (changes["evidence"]["old_value"], changes["evidence"]["new_value"]) == ("دليل", None)
    assert changes["due_date"]["note"] == "2026-11-10 · يومي: الموعد من «2026-11-14» إلى «—»"
    row = await local_backend.change_row(changes["due_date"]["id"])
    assert json.loads(row["new_value"]) is None  # a JSON null: cleared
    # an absent field is unchanged
    assert body["title"] == "محطة"

    for field in ("due_date", "evidence"):
        undo = await client.post(f"/v1/goal-changes/{changes[field]['id']}/undo", headers=auth())
        assert undo.status_code == 200, undo.text
    goals = (await client.get("/v1/goals", headers=auth())).json()
    after = next(m for m in goals["milestones"] if m["page_id"] == m_id)
    assert (after["due_date"], after["evidence"], after["criterion"]) == (
        "2026-11-14",
        "دليل",
        None,
    )


async def test_clearing_card_fields_with_null_in_local_mode(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    card = await local_backend.seed_card(title="بطاقة", status="active")
    await local_backend.pool.execute(
        "UPDATE yawmi.cards SET target_date = '2027-01-01', next_step = 'خطوة', why = 'سبب'"
        " WHERE id = $1",
        UUID(card),
    )
    resp = await client.patch(
        f"/v1/cards/{card}",
        json={"status": None, "target_date": None, "next_step": None, "why": None},
        headers=auth(),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert [body[f] for f in ("status", "target_date", "next_step", "why")] == [None] * 4
    changes = {c["field"]: c for c in await all_changes(client)}
    assert sorted(changes) == ["next_step", "status", "target_date", "why"]
    assert all(c["new_value"] is None for c in changes.values())
    assert changes["status"]["old_value"] == "active"
    # a non-nullable field still refuses null
    resp = await client.patch(f"/v1/cards/{card}", json={"title": None}, headers=auth())
    assert resp.status_code == 422
    assert error_types(resp) == ["string_type"]


def test_the_patch_bodies_document_every_local_field_and_their_nulls() -> None:
    spec = build_app(lambda app: None).openapi()
    schemas = spec["components"]["schemas"]
    for path, name in (
        ("/v1/milestones/{page_id}", "MilestoneEdit"),
        ("/v1/cards/{page_id}", "CardEdit"),
    ):
        body = spec["paths"][path]["patch"]["requestBody"]["content"]["application/json"]
        assert body["schema"] == {"$ref": f"#/components/schemas/{name}"}
        assert schemas[name]["additionalProperties"] is False
    milestone = schemas["MilestoneEdit"]["properties"]
    assert sorted(milestone) == sorted(
        [
            "title",
            "done",
            "due_date",
            "criterion",
            "evidence",
            "outcome_code",
            "cycle_no",
            "card_page_ids",
        ]
    )
    card = schemas["CardEdit"]["properties"]
    assert sorted(card) == sorted(
        ["title", "status", "target_date", "next_step", "why", "outcome_codes"]
    )

    def nullable(prop: dict[str, Any]) -> bool:
        return any(alt.get("type") == "null" for alt in prop.get("anyOf", []))

    assert {f for f, p in milestone.items() if nullable(p)} == {
        "due_date",
        "criterion",
        "evidence",
        "outcome_code",
        "cycle_no",
    }
    assert {f for f, p in card.items() if nullable(p)} == {
        "status",
        "target_date",
        "next_step",
        "why",
    }
    assert "required" not in schemas["MilestoneEdit"]
    assert "required" not in schemas["CardEdit"]


async def test_an_undo_waits_for_a_write_of_the_same_field_and_then_refuses(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """A write of the field commits while the undo waits on the row: the undo then sees the
    newer change and is a conflict, and the newer value stays."""
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="أول")
    resp = await client.patch(f"/v1/milestones/{m_id}", json={"title": "ثانٍ"}, headers=auth())
    assert resp.status_code == 200
    [first] = await all_changes(client)
    store = AsyncpgGoalChangeStore(local_backend.pool, write_field, read_fields)

    other = await local_backend.pool.acquire()
    try:
        tx = other.transaction()
        await tx.start()
        # the other write holds the row, as a PATCH does inside its transaction
        await other.execute("SELECT 1 FROM yawmi.milestones WHERE id = $1 FOR UPDATE", UUID(m_id))
        undo = asyncio.create_task(store.undo(UUID(first["id"]), NOW))
        await asyncio.sleep(0.3)
        assert not undo.done()  # waiting on the row
        await other.execute("UPDATE yawmi.milestones SET title = 'ثالث' WHERE id = $1", UUID(m_id))
        await other.execute(
            "INSERT INTO yawmi.goal_changes (id, target_kind, target_id, field, old_value,"
            " new_value, note, at) VALUES ($1, 'milestone', $2, 'title', '\"ثانٍ\"',"
            " '\"ثالث\"', 'ملاحظة', $3)",
            ordered_id(),
            m_id,
            NOW,
        )
        await tx.commit()
    finally:
        await local_backend.pool.release(other)
    with pytest.raises(GoalChangeConflictError):
        await undo
    goals = (await client.get("/v1/goals", headers=auth())).json()
    assert next(m for m in goals["milestones"] if m["page_id"] == m_id)["title"] == "ثالث"
    assert (await store.get(UUID(first["id"]))).undone_at is None  # type: ignore[union-attr]


# ---------------------------------------------------------------------------
# The undo rules of the memory store
# ---------------------------------------------------------------------------


async def test_memory_store_keeps_the_same_undo_rules() -> None:
    written: list[tuple[str, str, str, object]] = []

    async def writer(
        conn: object, kind: str, target_id: str, field: str, value: object, now: datetime
    ) -> None:
        written.append((kind, target_id, field, value))

    store = InMemoryGoalChangeStore(writer)

    async def apply(conn: object) -> tuple[str, list[FieldChange]]:
        return "m1", [FieldChange("title", "أ", "ب", "ملاحظة")]

    [first] = await store.record_and_apply("milestone", None, NOW, apply)

    async def apply_again(conn: object) -> tuple[str, list[FieldChange]]:
        return "m1", [FieldChange("title", "ب", "ج", "ملاحظة")]

    [second] = await store.record_and_apply("milestone", None, NOW, apply_again)
    assert [c.id for c in await store.list()] == [second.id, first.id]
    with pytest.raises(GoalChangeConflictError):
        await store.undo(first.id, NOW)
    assert (await store.undo(second.id, NOW)).undone_at == NOW
    with pytest.raises(GoalChangeConflictError):
        await store.undo(second.id, NOW)
    await store.undo(first.id, NOW)
    assert written == [("milestone", "m1", "title", "ب"), ("milestone", "m1", "title", "أ")]
    with pytest.raises(LookupError):
        await store.undo(uuid4(), NOW)


# ---------------------------------------------------------------------------
# `undoable`: whether the undo route would take the change now (the same rule as the undo)
# ---------------------------------------------------------------------------


async def _undo_status(client: httpx.AsyncClient, change_id: str) -> int:
    return (await client.post(f"/v1/goal-changes/{change_id}/undo", headers=auth())).status_code


async def test_undoable_is_true_for_the_latest_change_of_a_field_not_undone(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="أول")
    resp = await client.patch(f"/v1/milestones/{m_id}", json={"title": "ثانٍ"}, headers=auth())
    assert resp.status_code == 200
    [change] = await all_changes(client)
    assert change["undoable"] is True
    assert await _undo_status(client, change["id"]) == 200


async def test_undoable_is_false_for_a_value_given_at_creation(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    resp = await client.post("/v1/cards", json={"title": "بطاقة", "why": "السبب"}, headers=auth())
    assert resp.status_code == 201, resp.text
    created = await all_changes(client)
    assert {c["field"] for c in created} >= {"title", "why"}
    assert all(c["undoable"] is False for c in created)
    for change in created:
        assert await _undo_status(client, change["id"]) == 409


async def test_undoable_is_false_once_the_change_is_undone(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="أول")
    await client.patch(f"/v1/milestones/{m_id}", json={"title": "ثانٍ"}, headers=auth())
    [change] = await all_changes(client)
    undo = await client.post(f"/v1/goal-changes/{change['id']}/undo", headers=auth())
    assert undo.status_code == 200
    assert undo.json()["undoable"] is False
    [after] = await all_changes(client)
    assert after["undoable"] is False
    assert await _undo_status(client, change["id"]) == 409


async def test_undoable_is_false_for_a_change_a_newer_one_of_the_same_field_replaced(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="أول")
    await client.patch(f"/v1/milestones/{m_id}", json={"title": "ثانٍ"}, headers=auth())
    await client.patch(
        f"/v1/milestones/{m_id}", json={"title": "ثالث", "criterion": "معيار"}, headers=auth()
    )
    changes = await all_changes(client)
    older = next(c for c in changes if c["new_value"] == "ثانٍ")
    newer = next(c for c in changes if c["new_value"] == "ثالث")
    other_field = next(c for c in changes if c["field"] == "criterion")
    assert (older["undoable"], newer["undoable"], other_field["undoable"]) == (False, True, True)
    assert await _undo_status(client, older["id"]) == 409
    # once the newer one is undone, the older one is the latest of its field again
    assert await _undo_status(client, newer["id"]) == 200
    again = {c["id"]: c["undoable"] for c in await all_changes(client)}
    assert (again[older["id"]], again[newer["id"]]) == (True, False)
    assert await _undo_status(client, older["id"]) == 200


async def test_memory_store_tells_undoable_by_the_same_rule() -> None:
    async def writer(
        conn: object, kind: str, target_id: str, field: str, value: object, now: datetime
    ) -> None:
        return None

    store = InMemoryGoalChangeStore(writer)

    async def create(conn: object) -> tuple[str, list[FieldChange]]:
        return "m1", [FieldChange("criterion", None, "معيار", "إنشاء", created=True)]

    async def first(conn: object) -> tuple[str, list[FieldChange]]:
        return "m1", [FieldChange("title", "أ", "ب", "ملاحظة")]

    async def second(conn: object) -> tuple[str, list[FieldChange]]:
        return "m1", [FieldChange("title", "ب", "ج", "ملاحظة")]

    [made] = await store.record_and_apply("milestone", None, NOW, create)
    [one] = await store.record_and_apply("milestone", None, NOW, first)
    assert one.undoable is True
    [two] = await store.record_and_apply("milestone", None, NOW, second)
    flags = {c.id: c.undoable for c in await store.list()}
    assert (flags[made.id], flags[one.id], flags[two.id]) == (False, False, True)
    assert (await store.undo(two.id, NOW)).undoable is False
    flags = {c.id: c.undoable for c in await store.list()}
    assert (flags[one.id], flags[two.id]) == (True, False)
    assert (await store.get(one.id)).undoable is True  # type: ignore[union-attr]


# ---------------------------------------------------------------------------
# The value guard: an undo puts the old value back only over the value the change wrote
# ---------------------------------------------------------------------------


async def test_a_write_that_leaves_no_change_row_blocks_the_undo(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """Probe A of the final review: a local change (a -> b), then a write of the same field that
    logs no `goal_changes` row (an import brings m). The change is no longer undoable, the undo
    is a 409, and the newer value stays."""
    await local_backend.prefs.set_goals_source("local")
    card_id = await local_backend.seed_card(title="بطاقة", status="a")
    resp = await client.patch(f"/v1/cards/{card_id}", json={"status": "b"}, headers=auth())
    assert resp.status_code == 200, resp.text
    [change] = await all_changes(client)
    assert change["undoable"] is True
    # what an import writes: the value, and no row of the change log
    await local_backend.pool.execute(
        "UPDATE yawmi.cards SET status = 'm' WHERE id = $1", UUID(card_id)
    )

    [after] = await all_changes(client)
    assert after["undoable"] is False
    assert await _undo_status(client, change["id"]) == 409
    status = await local_backend.pool.fetchval(
        "SELECT status FROM yawmi.cards WHERE id = $1", UUID(card_id)
    )
    assert status == "m"
    row = await local_backend.pool.fetchrow(
        "SELECT undone_at FROM yawmi.goal_changes WHERE id = $1", UUID(change["id"])
    )
    assert row is not None and row["undone_at"] is None


async def test_undoable_follows_the_value_back(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """The guard compares values: once the field holds the change's value again, it is
    undoable again; an empty text and no value are the same value."""
    await local_backend.prefs.set_goals_source("local")
    card_id = await local_backend.seed_card(title="بطاقة", status="a")
    await client.patch(f"/v1/cards/{card_id}", json={"next_step": "خطوة"}, headers=auth())
    await local_backend.pool.execute(
        "UPDATE yawmi.cards SET next_step = 'أخرى' WHERE id = $1", UUID(card_id)
    )
    [change] = await all_changes(client)
    assert change["undoable"] is False
    await local_backend.pool.execute(
        "UPDATE yawmi.cards SET next_step = 'خطوة' WHERE id = $1", UUID(card_id)
    )
    [change] = await all_changes(client)
    assert change["undoable"] is True
    # cleared to no value, then written as an empty text: the same value
    await client.patch(f"/v1/cards/{card_id}", json={"next_step": None}, headers=auth())
    await local_backend.pool.execute(
        "UPDATE yawmi.cards SET next_step = '' WHERE id = $1", UUID(card_id)
    )
    cleared = next(c for c in await all_changes(client) if c["new_value"] is None)
    assert cleared["undoable"] is True
    assert await _undo_status(client, cleared["id"]) == 200


async def test_undoable_is_false_when_the_target_is_gone(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """The deferred Task 6 minor: a target removed since (an undone import deletes the rows it
    inserted) makes the change not undoable, as the route already refused it."""
    await local_backend.prefs.set_goals_source("local")
    card_id = await local_backend.seed_card(title="بطاقة", status="a")
    await client.patch(f"/v1/cards/{card_id}", json={"status": "b"}, headers=auth())
    await local_backend.pool.execute("DELETE FROM yawmi.cards WHERE id = $1", UUID(card_id))
    [change] = await all_changes(client)
    assert change["undoable"] is False
    assert await _undo_status(client, change["id"]) == 409


async def test_the_change_log_comes_in_pages_with_a_cursor(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """R-handover M-14: 50 by default, 200 at most, `before` = the last id of the page before;
    a page keeps the value guard of its rows."""
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="0")
    for n in range(1, 6):
        resp = await client.patch(f"/v1/milestones/{m_id}", json={"title": str(n)}, headers=auth())
        assert resp.status_code == 200, resp.text
    everything = await all_changes(client)
    assert [c["new_value"] for c in everything] == ["5", "4", "3", "2", "1"]
    first = (await client.get("/v1/goal-changes", params={"limit": 2}, headers=auth())).json()
    assert [c["new_value"] for c in first["items"]] == ["5", "4"]
    assert first["items"][0]["undoable"] is True and first["items"][1]["undoable"] is False
    assert first["next_before"] == first["items"][-1]["id"]
    rest = await client.get(
        "/v1/goal-changes", params={"limit": 3, "before": first["next_before"]}, headers=auth()
    )
    assert [c["new_value"] for c in rest.json()["items"]] == ["3", "2", "1"]
    assert rest.json()["next_before"] is None
    for limit in (0, 201):
        bad = await client.get("/v1/goal-changes", params={"limit": limit}, headers=auth())
        assert bad.status_code == 422


async def test_undoing_card_links_to_a_card_that_is_gone_is_409_not_a_silent_drop(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """R-handover M-11: the undo would put back a link to a card an undone import removed; the
    old `INSERT ... SELECT` dropped it quietly and called the undo a success."""
    await local_backend.prefs.set_goals_source("local")
    card_id = await local_backend.seed_card(title="بطاقة")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="محطة")
    url = f"/v1/milestones/{m_id}"
    assert (await client.patch(url, json={"card_page_ids": [card_id]}, headers=auth())).is_success
    assert (await client.patch(url, json={"card_page_ids": []}, headers=auth())).is_success
    await local_backend.pool.execute("DELETE FROM yawmi.cards WHERE id = $1", UUID(card_id))
    unlink = next(c for c in await all_changes(client) if c["new_value"] == [])
    assert await _undo_status(client, unlink["id"]) == 409
    [after] = [c for c in await all_changes(client) if c["id"] == unlink["id"]]
    assert after["undone_at"] is None


async def test_undoing_done_puts_back_the_original_done_at(
    client: httpx.AsyncClient, local_backend: LocalBackend
) -> None:
    """Minor 1: reopening a milestone and undoing that restores when it was done, not now."""
    await local_backend.prefs.set_goals_source("local")
    m_id = await local_backend.seed_milestone("m1", outcome="O1", title="محطة", done=True)
    done_at = datetime(2026, 11, 1, 9, 30, tzinfo=UTC)
    await local_backend.pool.execute(
        "UPDATE yawmi.milestones SET done_at = $2 WHERE id = $1", UUID(m_id), done_at
    )
    resp = await client.patch(f"/v1/milestones/{m_id}", json={"done": False}, headers=auth())
    assert resp.status_code == 200, resp.text
    reopened = await local_backend.pool.fetchrow(
        "SELECT done, done_at FROM yawmi.milestones WHERE id = $1", UUID(m_id)
    )
    assert reopened is not None and (reopened["done"], reopened["done_at"]) == (False, None)
    [change] = await all_changes(client)
    assert await _undo_status(client, change["id"]) == 200
    back = await local_backend.pool.fetchrow(
        "SELECT done, done_at FROM yawmi.milestones WHERE id = $1", UUID(m_id)
    )
    assert back is not None and (back["done"], back["done_at"]) == (True, done_at)


async def test_memory_store_keeps_the_value_guard() -> None:
    """The memory store, given a reader of the current values, refuses the same way."""
    values: dict[tuple[str, str], dict[str, object]] = {("card", "c1"): {"status": "a"}}

    async def writer(
        conn: object, kind: str, target_id: str, field: str, value: object, now: datetime
    ) -> None:
        values[(kind, target_id)][field] = value

    async def reader(conn: object, kind: str, target_id: str, *, lock: bool) -> dict[str, object]:
        if (kind, target_id) not in values:
            raise LookupError(target_id)
        return dict(values[(kind, target_id)])

    store = InMemoryGoalChangeStore(writer, reader)

    async def change(conn: object) -> tuple[str, list[FieldChange]]:
        values[("card", "c1")]["status"] = "b"
        return "c1", [FieldChange("status", "a", "b", "ملاحظة")]

    [one] = await store.record_and_apply("card", None, NOW, change)
    assert one.undoable is True
    values[("card", "c1")]["status"] = "m"  # written without a change row
    assert (await store.get(one.id)).undoable is False  # type: ignore[union-attr]
    with pytest.raises(GoalChangeConflictError):
        await store.undo(one.id, NOW)
    assert values[("card", "c1")]["status"] == "m"
    values[("card", "c1")]["status"] = "b"
    assert (await store.undo(one.id, NOW)).undone_at == NOW
    assert values[("card", "c1")]["status"] == "a"
