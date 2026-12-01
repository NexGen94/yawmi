"""Tests for H-11 big-goal roll-up (`child_aggregate`), child weights routes, and parity."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import auth_header as bearer
from api_harness import build_app, http_client
from fastapi import FastAPI
from goals_harness import GoalsBackend
from test_local_goals import clear_local_tables, open_parity_pool

from yawmi.db.pool import set_pool
from yawmi.db.tenant import OWNER_ID
from yawmi.goals.assemble import child_aggregate
from yawmi.goals.child_weights_store import InMemoryChildWeightStore
from yawmi.goals.models import CardFull, GoalIndicatorValue
from yawmi.today.assemble import CardHabit

TODAY = date(2026, 11, 10)
NOW = datetime(2026, 11, 10, 12, tzinfo=UTC)
DEVICE = UUID("00000000-0000-7000-8000-000000000911")


def auth(kind: str = "web", user_id: UUID = OWNER_ID) -> dict[str, str]:
    return bearer(DEVICE, kind, user_id=user_id)


def _card(
    page_id: str,
    title: str,
    outcomes: list[str],
    *,
    source: str = "milestones",
    completion: float | None = None,
    status: str | None = None,
    habits: list[CardHabit] | None = None,
) -> CardFull:
    return CardFull(
        page_id=page_id,
        title=title,
        status=status,
        outcome_codes=outcomes,
        target_date=None,
        next_step=None,
        why=None,
        updated_at=None,
        habits=habits or [],
        habits_adherence_avg=None,
        milestones_total=0,
        milestones_done=0,
        tasks_total=0,
        tasks_done=0,
        indicator=GoalIndicatorValue(
            source=source,  # type: ignore[arg-type]
            value=None if completion is None else completion * 10,
            target=None if completion is None else 10.0,
            completion=completion,
        ),
        pending=[],
    )


# ---------------------------------------------------------------------------
# Pure unit tests for `child_aggregate`
# ---------------------------------------------------------------------------


def test_a_big_goal_averages_its_children_equally() -> None:
    cards = [
        _card("c1", "أ", ["G-00000001"], source="milestones", completion=0.5),
        _card("c2", "ب", ["G-00000001"], source="milestones", completion=0.5),
    ]
    agg = child_aggregate("G-00000001", cards)
    assert agg.completion == pytest.approx(0.5)
    assert agg.weighted is False
    assert agg.children_counted == 2
    assert agg.children_total == 2
    assert agg.measured == 2
    assert agg.unmeasured == 0
    assert [(c.child_ref, c.weight, c.completion) for c in agg.children] == [
        ("c1", 1.0, 0.5),
        ("c2", 1.0, 0.5),
    ]


def test_a_weighted_child_pulls_the_average_by_its_weight() -> None:
    cards = [
        _card("a", "أ", ["G-00000001"], source="milestones", completion=1.0),
        _card("b", "ب", ["G-00000001"], source="milestones", completion=0.0),
    ]
    agg = child_aggregate("G-00000001", cards, weights={("G-00000001", "a"): 3.0})
    assert agg.completion == pytest.approx(0.75)
    assert agg.weighted is True
    assert agg.children_counted == 2
    assert agg.children_total == 2
    assert [(c.child_ref, c.weight, c.completion) for c in agg.children] == [
        ("a", 3.0, 1.0),
        ("b", 1.0, 0.0),
    ]


def test_a_child_without_a_measure_is_left_out_of_the_average() -> None:
    cards = [
        _card("a", "أ", ["G-00000001"], source="milestones", completion=0.5),
        _card("c", "ج", ["G-00000001"], source="tasks", completion=None),
    ]
    agg = child_aggregate("G-00000001", cards)
    assert agg.completion == pytest.approx(0.5)
    assert agg.children_counted == 1
    assert agg.children_total == 2
    assert agg.measured == 1
    assert agg.unmeasured == 1
    assert agg.weighted is False


def test_a_big_goal_whose_children_are_all_unmeasured_has_no_aggregate() -> None:
    cards = [
        _card("a", "أ", ["G-00000001"], source="tasks", completion=None),
        _card("b", "ب", ["G-00000001"], source="tasks", completion=None),
    ]
    agg = child_aggregate("G-00000001", cards)
    assert agg.completion is None
    assert agg.children_counted == 0
    assert agg.children_total == 2
    assert agg.measured == 0
    assert agg.unmeasured == 2


def test_a_habit_only_child_does_not_enter_the_aggregate() -> None:
    habit = CardHabit(code="h1", title_ar="عادة", adherence=0.6, total_done=3.0)
    cards = [
        _card("b", "ب", ["G-00000001"], source="linked_habits", completion=0.6, habits=[habit])
    ]
    agg = child_aggregate("G-00000001", cards)
    assert agg.completion is None
    assert agg.children_counted == 0
    assert agg.children_total == 1
    assert agg.measured == 0
    assert agg.unmeasured == 1
    assert agg.children[0].completion is None


def test_a_child_with_tasks_only_counts_through_its_tasks() -> None:
    cards = [_card("e", "هـ", ["G-00000001"], source="tasks", completion=0.5)]
    agg = child_aggregate("G-00000001", cards)
    assert agg.completion == pytest.approx(0.5)
    assert agg.children_counted == 1
    assert agg.children_total == 1
    assert agg.measured == 1


def test_the_same_child_under_two_big_goals_counts_in_each() -> None:
    cards = [_card("a", "أ", ["G-00000001", "G-00000002"], source="milestones", completion=0.5)]
    agg_1 = child_aggregate("G-00000001", cards, weights={("G-00000001", "a"): 3.0})
    agg_2 = child_aggregate("G-00000002", cards, weights={("G-00000001", "a"): 3.0})
    assert agg_1.completion == pytest.approx(0.5)
    assert agg_2.completion == pytest.approx(0.5)
    assert agg_1.weighted is True
    assert agg_2.weighted is False
    assert agg_1.children[0].weight == 3.0
    assert agg_2.children[0].weight == 1.0


def test_a_big_goal_without_children_has_an_empty_aggregate() -> None:
    agg = child_aggregate("G-00000003", [])
    assert agg.completion is None
    assert agg.weighted is False
    assert agg.children_counted == 0
    assert agg.children_total == 0
    assert agg.measured == 0
    assert agg.unmeasured == 0
    assert agg.children == []


def test_a_closed_child_stays_in_the_children_list() -> None:
    cards = [
        _card(
            "c_done", "منتهية", ["G-00000001"], source="milestones", completion=1.0, status="مغلقة"
        ),
        _card(
            "c_empty",
            "مغلقة بلا مقياس",
            ["G-00000001"],
            source="tasks",
            completion=None,
            status="مغلقة",
        ),
    ]
    agg = child_aggregate("G-00000001", cards)
    assert [c.child_ref for c in agg.children] == ["c_empty", "c_done"]
    assert agg.completion == pytest.approx(1.0)
    assert agg.children_counted == 1
    assert agg.children_total == 2
    assert agg.measured == 1
    assert agg.unmeasured == 1


def test_children_are_ordered_by_title_then_page_id() -> None:
    cards = [
        _card("z2", "باء", ["G-00000001"], source="tasks", completion=1.0),
        _card("z1", "ألف", ["G-00000001"], source="tasks", completion=0.0),
        _card("a1", "ألف", ["G-00000001"], source="tasks", completion=0.5),
    ]
    agg = child_aggregate("G-00000001", cards)
    assert [c.child_ref for c in agg.children] == ["a1", "z1", "z2"]


def test_a_weight_row_for_a_missing_edge_is_ignored() -> None:
    cards = [_card("a", "أ", ["G-00000001"], source="tasks", completion=0.5)]
    agg = child_aggregate("G-00000001", cards, weights={("G-00000001", "missing"): 10.0})
    assert agg.completion == pytest.approx(0.5)
    assert agg.weighted is False
    assert agg.children_total == 1


# ---------------------------------------------------------------------------
# API integration tests on GoalsBackend (memory + postgres)
# ---------------------------------------------------------------------------


@pytest.fixture
def app(goals_backend: GoalsBackend) -> FastAPI:
    return build_app(goals_backend.install)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(app) as c:
        yield c


async def test_aggregation_does_not_change_milestone_completion(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    b = goals_backend
    await b.outcome("G-00000001")
    await b.outcome("G-00000003")
    await b.milestone("m1", "G-00000001", done=True)
    await b.milestone("m2", "G-00000001", done=False)
    await b.card("a", outcomes=["G-00000001"])
    await b.milestone("m3", None, cards=["a"], done=True)
    for i in range(8):
        await b.milestone(f"o3m{i}", "G-00000003", done=i < 3)

    resp = await client.get("/v1/goals", headers=auth())
    assert resp.status_code == 200, resp.text
    by_code = {o["code"]: o for o in resp.json()["outcomes"]}

    o1 = by_code["G-00000001"]
    assert o1["milestones_done"] == 1
    assert o1["milestones_total"] == 2
    assert o1["completion"] == pytest.approx(0.5)
    assert o1["aggregate"]["completion"] == pytest.approx(1.0)
    assert o1["aggregate"]["children_counted"] == 1
    assert o1["aggregate"]["children_total"] == 1

    o3 = by_code["G-00000003"]
    assert o3["milestones_done"] == 3
    assert o3["milestones_total"] == 8
    assert o3["completion"] == pytest.approx(3 / 8)
    assert o3["aggregate"]["children"] == []
    assert o3["aggregate"]["completion"] is None
    assert o3["aggregate"]["children_total"] == 0


async def test_habit_only_card_stays_out_of_aggregate_in_get_goals(
    client: httpx.AsyncClient, goals_backend: GoalsBackend
) -> None:
    b = goals_backend
    await b.pause_other_habits()
    await b.outcome("G-00000001")
    card = await b.card("b", outcomes=["G-00000001"])
    await b.habit("hb", goal_ref=card)
    await b.log("hb", TODAY, None)

    resp = await client.get("/v1/goals", headers=auth())
    assert resp.status_code == 200, resp.text
    body = resp.json()
    o1 = next(o for o in body["outcomes"] if o["code"] == "G-00000001")
    assert o1["aggregate"]["completion"] is None
    assert o1["aggregate"]["children_counted"] == 0
    assert o1["aggregate"]["unmeasured"] == 1
    c = next(x for x in body["cards"] if x["page_id"] == card)
    assert len(c["habits"]) == 1


# ---------------------------------------------------------------------------
# Routes & Local Postgres tests (PUT/DELETE weight, move card, parity)
# ---------------------------------------------------------------------------


@pytest.fixture
async def local_pool() -> AsyncIterator[asyncpg.Pool]:
    async with open_parity_pool() as pool:
        await pool.execute("DELETE FROM yawmi.devices WHERE id = $1", DEVICE)
        await pool.execute(
            "INSERT INTO yawmi.devices (id, name, kind, paired_at) VALUES ($1, $2, 'web', now())",
            DEVICE,
            "aggregate tests",
        )
        set_pool(pool)
        try:
            yield pool
        finally:
            set_pool(None)
            await clear_local_tables(pool)
            await pool.execute("DELETE FROM yawmi.devices WHERE id = $1", DEVICE)


async def test_child_weight_outside_the_bounds_is_422(local_pool: asyncpg.Pool) -> None:
    await local_pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-00000001', 'الصحة', 'المسار', '2028-12-31', 'معيار')"
    )
    card_id = uuid4()
    await local_pool.execute("INSERT INTO yawmi.cards (id, title) VALUES ($1, 'بطاقة')", card_id)
    await local_pool.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'G-00000001')", card_id
    )
    app = build_app(lambda _: None)
    async with http_client(app) as c:
        for bad in (0, -2, 100.5, True, "3"):
            r_bad = await c.put(
                f"/v1/goals/G-00000001/children/{card_id}", json={"weight": bad}, headers=auth()
            )
            assert r_bad.status_code == 422, (bad, r_bad.text)
        r_extra = await c.put(
            f"/v1/goals/G-00000001/children/{card_id}",
            json={"weight": 2, "extra": 1},
            headers=auth(),
        )
        assert r_extra.status_code == 422
        r_ok = await c.put(
            f"/v1/goals/G-00000001/children/{card_id}", json={"weight": 100}, headers=auth()
        )
        assert r_ok.status_code == 200, r_ok.text
        assert r_ok.json() == {
            "parent_ref": "G-00000001",
            "child_ref": str(card_id),
            "weight": 100.0,
        }
        r_frac = await c.put(
            f"/v1/goals/G-00000001/children/{card_id}", json={"weight": 2.5}, headers=auth()
        )
        assert r_frac.status_code == 200
        assert r_frac.json()["weight"] == 2.5


async def test_setting_a_weight_needs_a_link_between_parent_and_child(
    local_pool: asyncpg.Pool,
) -> None:
    await local_pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-00000001', 'الأول', 'المسار', '2028-12-31', 'معيار'),"
        "        ('G-00000002', 'الثاني', 'المسار', '2028-12-31', 'معيار')"
    )
    card_id = uuid4()
    await local_pool.execute(
        "INSERT INTO yawmi.cards (id, title) VALUES ($1, 'بطاقة في الثاني')", card_id
    )
    await local_pool.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'G-00000002')", card_id
    )
    app = build_app(lambda _: None)
    async with http_client(app) as c:
        unauth = await c.put(f"/v1/goals/G-00000002/children/{card_id}", json={"weight": 2})
        assert unauth.status_code == 401
        svc = await c.put(
            f"/v1/goals/G-00000002/children/{card_id}",
            json={"weight": 2},
            headers=auth("service"),
        )
        assert svc.status_code == 403
        wrong_parent = await c.put(
            f"/v1/goals/G-00000001/children/{card_id}", json={"weight": 2}, headers=auth()
        )
        assert wrong_parent.status_code == 404
        assert wrong_parent.json()["detail"] == "لا هدف صغير بهذا الربط"
        missing_card = await c.put(
            f"/v1/goals/G-00000002/children/{uuid4()}", json={"weight": 2}, headers=auth()
        )
        assert missing_card.status_code == 404
        del_wrong = await c.delete(f"/v1/goals/G-00000001/children/{card_id}", headers=auth())
        assert del_wrong.status_code == 404
    assert await local_pool.fetchval("SELECT count(*) FROM yawmi.goal_child_weights") == 0


async def test_deleting_a_weight_returns_the_child_to_one(local_pool: asyncpg.Pool) -> None:
    await local_pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-00000001', 'الأول', 'المسار', '2028-12-31', 'معيار')"
    )
    c1, c2 = uuid4(), uuid4()
    await local_pool.execute(
        "INSERT INTO yawmi.cards (id, title) VALUES ($1, 'أ'), ($2, 'ب')", c1, c2
    )
    await local_pool.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'G-00000001'), ($2, 'G-00000001')",
        c1,
        c2,
    )
    await local_pool.execute(
        "INSERT INTO yawmi.milestones (id, title, done) VALUES ($1, 'م1', true), ($2, 'م2', false)",
        uuid4(),
        uuid4(),
    )
    m_rows = await local_pool.fetch("SELECT id, title FROM yawmi.milestones")
    m1 = next(r["id"] for r in m_rows if r["title"] == "م1")
    m2 = next(r["id"] for r in m_rows if r["title"] == "م2")
    await local_pool.execute(
        "INSERT INTO yawmi.milestone_cards (milestone_id, card_id) VALUES ($1, $2), ($3, $4)",
        m1,
        c1,
        m2,
        c2,
    )
    app = build_app(lambda _: None)
    async with http_client(app) as c:
        put_resp = await c.put(
            f"/v1/goals/G-00000001/children/{c1}", json={"weight": 3}, headers=auth()
        )
        assert put_resp.status_code == 200
        g1 = (await c.get("/v1/goals", headers=auth())).json()
        o1_before = next(o for o in g1["outcomes"] if o["code"] == "G-00000001")
        assert o1_before["aggregate"]["completion"] == pytest.approx(0.75)
        assert o1_before["aggregate"]["weighted"] is True

        del_resp = await c.delete(f"/v1/goals/G-00000001/children/{c1}", headers=auth())
        assert del_resp.status_code == 204
        g2 = (await c.get("/v1/goals", headers=auth())).json()
        o1_after = next(o for o in g2["outcomes"] if o["code"] == "G-00000001")
        assert o1_after["aggregate"]["completion"] == pytest.approx(0.5)
        assert o1_after["aggregate"]["weighted"] is False
        assert all(ch["weight"] == 1.0 for ch in o1_after["aggregate"]["children"])


async def test_a_put_weight_is_stored_in_postgres_and_survives_the_next_request(
    local_pool: asyncpg.Pool,
) -> None:
    """Regression for PR 84: the weight store must be the database one on the Postgres path,
    not a throwaway in-memory store built per request (`weights` came back as 1 on read)."""
    await local_pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-00000001', 'الأول', 'المسار', '2028-12-31', 'معيار')"
    )
    card_id = uuid4()
    await local_pool.execute("INSERT INTO yawmi.cards (id, title) VALUES ($1, 'بطاقة')", card_id)
    await local_pool.execute(
        "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, 'G-00000001')", card_id
    )
    app = build_app(lambda _: None)
    async with http_client(app) as c:
        put_resp = await c.put(
            f"/v1/goals/G-00000001/children/{card_id}", json={"weight": 3}, headers=auth()
        )
        assert put_resp.status_code == 200
        stored = await local_pool.fetch(
            "SELECT outcome, card_id, weight FROM yawmi.goal_child_weights"
        )
        assert [(r["outcome"], r["card_id"], float(r["weight"])) for r in stored] == [
            ("G-00000001", card_id, 3.0)
        ]
        goals = (await c.get("/v1/goals", headers=auth())).json()
        o1 = next(o for o in goals["outcomes"] if o["code"] == "G-00000001")
        assert [(ch["child_ref"], ch["weight"]) for ch in o1["aggregate"]["children"]] == [
            (str(card_id), 3.0)
        ]
        assert o1["aggregate"]["weighted"] is True


async def test_moving_a_child_and_undoing_a_move_drops_its_old_weight(
    local_pool: asyncpg.Pool,
) -> None:
    await local_pool.execute(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance)"
        " VALUES ('G-00000001', 'الأول', 'المسار', '2028-12-31', 'معيار'),"
        "        ('G-00000002', 'الثاني', 'المسار', '2028-12-31', 'معيار')"
    )
    app = build_app(lambda _: None)
    async with http_client(app) as c:
        created = await c.post(
            "/v1/cards",
            json={"title": "بطاقة منقولة", "outcome_codes": ["G-00000001"]},
            headers=auth(),
        )
        assert created.status_code == 201
        card_id = created.json()["page_id"]
        assert (
            await c.put(
                f"/v1/goals/G-00000001/children/{card_id}", json={"weight": 3}, headers=auth()
            )
        ).status_code == 200

        moved = await c.patch(
            f"/v1/cards/{card_id}", json={"outcome_codes": ["G-00000002"]}, headers=auth()
        )
        assert moved.status_code == 200
        assert (
            await local_pool.fetchval(
                "SELECT count(*) FROM yawmi.goal_child_weights WHERE card_id = $1",
                UUID(card_id),
            )
            == 0
        )
        g_moved = (await c.get("/v1/goals", headers=auth())).json()
        o1_moved = next(o for o in g_moved["outcomes"] if o["code"] == "G-00000001")
        o2_moved = next(o for o in g_moved["outcomes"] if o["code"] == "G-00000002")
        assert o1_moved["aggregate"]["children"] == []
        assert [ch["child_ref"] for ch in o2_moved["aggregate"]["children"]] == [card_id]

        changes = (
            await c.get(
                "/v1/goal-changes",
                params={"target_kind": "card", "target_id": card_id},
                headers=auth(),
            )
        ).json()["items"]
        move_change = next(
            ch for ch in changes if ch["field"] == "outcome_codes" and ch["undoable"]
        )
        undone = await c.post(f"/v1/goal-changes/{move_change['id']}/undo", headers=auth())
        assert undone.status_code == 200

        assert (
            await local_pool.fetchval(
                "SELECT count(*) FROM yawmi.goal_child_weights WHERE card_id = $1",
                UUID(card_id),
            )
            == 0
        )
        g_undone = (await c.get("/v1/goals", headers=auth())).json()
        o1_undone = next(o for o in g_undone["outcomes"] if o["code"] == "G-00000001")
        assert o1_undone["aggregate"]["weighted"] is False
        assert o1_undone["aggregate"]["children"][0]["weight"] == 1.0


async def test_a_card_cannot_be_a_parent_of_a_card(local_pool: asyncpg.Pool) -> None:
    app = build_app(lambda _: None)
    async with http_client(app) as c:
        parent = await c.post("/v1/cards", json={"title": "بطاقة أم"}, headers=auth())
        assert parent.status_code == 201
        parent_id = parent.json()["page_id"]
        bad = await c.post(
            "/v1/cards",
            json={"title": "بطاقة ابنة", "outcome_codes": [parent_id]},
            headers=auth(),
        )
        assert bad.status_code == 422
        assert [e["type"] for e in bad.json()["errors"]] == ["relation_unknown"]


async def test_in_memory_child_weight_store_crud() -> None:
    store = InMemoryChildWeightStore()
    assert await store.weights_map() == {}
    assert await store.put("G-00000001", "c1", 2.5, NOW) is True
    assert await store.weights_map() == {("G-00000001", "c1"): 2.5}
    assert await store.delete("G-00000001", "c1") is True
    assert await store.delete("G-00000001", "c1") is False
    assert await store.weights_map() == {}
