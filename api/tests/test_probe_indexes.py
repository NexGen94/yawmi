"""Migration 0017: the task-position probe and the `undoable` probe are index lookups (F9, F38).

Each plan is read as the tenant (`yawmi_user`, row-level security on), after `ANALYZE`, on a few
thousand seeded rows; the check is that the probe's scan names the new index, returns at most one
row, and filters nothing out, so its cost does not grow with the history.
"""

import json
import re
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from isolation_harness import Actor, Walk, open_walk

from yawmi.db.tenant import Tenant, TenantPool
from yawmi.goals.changes_store import LIST_CHANGES
from yawmi.goals.tasks_store import INSERT_TASK, NEXT_POSITION

OLD_POSITION = (
    "SELECT coalesce(max(position) + 1, 0) FROM yawmi.goal_tasks"
    " WHERE goal_ref IS NOT DISTINCT FROM $1::text"
)
SEED_ROWS = 4_000


def scans(plan: Any, relation: str) -> list[dict[str, Any]]:
    """Every node of the plan tree that scans `relation`."""
    found: list[dict[str, Any]] = []
    stack = [plan]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            if node.get("Relation Name") == relation and "Scan" in str(node.get("Node Type")):
                found.append(node)
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
    return found


async def explain(pool: TenantPool, sql: str, *args: Any) -> list[dict[str, Any]]:
    async with pool.acquire() as conn:
        text = await conn.fetchval(f"EXPLAIN (ANALYZE, FORMAT JSON) {sql}", *args)
    return json.loads(text) if isinstance(text, str) else text


async def seed_tasks(walk: Walk, actor: Actor) -> None:
    admin = walk.backend.admin
    for goal_ref in (None, "g-probe"):
        await admin.execute(
            "INSERT INTO yawmi.goal_tasks (id, user_id, goal_ref, title, position)"
            " SELECT gen_random_uuid(), $1, $2, 't', g FROM generate_series(1, $3::int) g",
            actor.user_id,
            goal_ref,
            SEED_ROWS,
        )
    await admin.execute("ANALYZE yawmi.goal_tasks")


async def test_task_position_probe_is_an_index_lookup() -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        await seed_tasks(walk, actor)
        pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
        branches = {
            "goal_tasks_position_idx": (
                "SELECT max(position) FROM yawmi.goal_tasks"
                " WHERE 'g-probe'::text IS NOT NULL AND goal_ref = 'g-probe'::text"
            ),
            "goal_tasks_standalone_position_idx": (
                "SELECT max(position) FROM yawmi.goal_tasks"
                " WHERE NULL::text IS NULL AND goal_ref IS NULL"
            ),
        }
        for index, sql in branches.items():
            plan = (await explain(pool, sql))[0]["Plan"]
            nodes = scans(plan, "goal_tasks")
            used = [n for n in nodes if n.get("Index Name") == index]
            assert used, (index, [(n["Node Type"], n.get("Index Name")) for n in nodes])
            for node in used:
                assert node["Actual Rows"] <= 1, node
                assert not node.get("Rows Removed by Filter"), node
        # after the plan assertions: the module's fragment holds exactly these two branches
        fragment = re.sub(r"\s+", " ", NEXT_POSITION)
        assert "goal_ref = $2::text" in fragment and "goal_ref IS NULL" in fragment
        assert "max(position)" in fragment and fragment.count("SELECT max(position)") == 2


async def test_new_task_positions_equal_the_old_rule() -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        h = actor.headers
        goals = (await walk.client.get("/v1/goals", headers=h)).json()
        ref = goals["outcomes"][0]["code"]
        pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
        made: list[str] = []
        for step in range(6):
            target = None if step % 2 == 0 else ref
            expected = await pool.fetchval(OLD_POSITION, target)
            path = "/v1/tasks" if target is None else f"/v1/goals/{ref}/tasks"
            r = await walk.client.post(path, headers=h, json={"title": f"م{step}"})
            assert r.status_code == 201, r.text
            assert r.json()["position"] == expected, (step, expected)
            made.append(r.json()["id"])
            # leave gaps: the rule is max + 1, not a count
            await walk.client.patch(
                f"/v1/tasks/{made[-1]}", headers=h, json={"position": 10 + step}
            )
        for step in range(2):  # the event path takes the same fragment
            expected = await pool.fetchval(OLD_POSITION, None)
            event = {
                "id": str(uuid4()),
                "type": "task_saved",
                "payload": {"task_id": str(uuid4()), "title": "حدث", "done": False},
                "occurred_at": "2026-11-10T10:00:00+00:00",
            }
            posted = await walk.client.post("/v1/events", headers=h, json={"events": [event]})
            assert posted.status_code == 200, posted.text
            row = await pool.fetchrow(
                "SELECT position FROM yawmi.goal_tasks WHERE id = $1::uuid",
                event["payload"]["task_id"],
            )
            assert row is not None and row["position"] == expected
        assert "NEXT_POSITION" in INSERT_TASK or "COALESCE" in INSERT_TASK


async def test_the_undoable_probe_uses_the_live_field_index() -> None:
    async with open_walk("postgres") as walk:
        actor = walk.actors["B"]
        admin = walk.backend.admin
        base = datetime(2026, 11, 1, tzinfo=UTC)
        await admin.execute(
            "INSERT INTO yawmi.goal_changes (id, user_id, target_kind, target_id, field,"
            " old_value, new_value, note, at)"
            " VALUES (gen_random_uuid(), $1, 'card', 'c1', 'why', '\"a\"', '\"b\"', 'n', $2)",
            actor.user_id,
            base,
        )
        await admin.execute(
            "INSERT INTO yawmi.goal_changes (id, user_id, target_kind, target_id, field,"
            " old_value, new_value, note, at)"
            " SELECT gen_random_uuid(), $1, 'card', 'c1', 'title', '\"a\"', '\"b\"', 'n',"
            " $2::timestamptz + g * interval '1 second' FROM generate_series(1, $3::int) g",
            actor.user_id,
            base,
            SEED_ROWS // 2,
        )
        await admin.execute("ANALYZE yawmi.goal_changes")
        pool = TenantPool(walk.backend.api, Tenant(actor.user_id))
        # a page that holds the old `why` row: the cursor sits just above it
        last_title = await pool.fetchval(
            "SELECT id FROM yawmi.goal_changes WHERE field = 'title' ORDER BY at, id LIMIT 1"
        )
        plan = (await explain(pool, LIST_CHANGES, "card", "c1", last_title, 5))[0]["Plan"]
        nodes = scans(plan, "goal_changes")
        probes = [n for n in nodes if n.get("Index Name") == "goal_changes_live_field_idx"]
        assert probes, [(n["Node Type"], n.get("Index Name")) for n in nodes]
        for node in probes:
            assert not node.get("Rows Removed by Filter"), node
            assert node["Actual Rows"] <= 1, node


@pytest.mark.parametrize(
    "name",
    [
        "goal_changes_live_field_idx",
        "goal_tasks_position_idx",
        "goal_tasks_standalone_position_idx",
    ],
)
async def test_the_three_indexes_exist_with_their_predicates(name: str) -> None:
    async with open_walk("postgres") as walk:
        row = await walk.backend.admin.fetchval(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = 'yawmi' AND indexname = $1", name
        )
        assert row is not None
        if name == "goal_changes_live_field_idx":
            assert "WHERE (undone_at IS NULL)" in row
        elif name == "goal_tasks_standalone_position_idx":
            assert "WHERE (goal_ref IS NULL)" in row
        else:
            assert '(user_id, goal_ref, "position")' in row
        kept = await walk.backend.admin.fetchval(
            "SELECT indexdef FROM pg_indexes WHERE indexname = 'goal_tasks_goal_ref_idx'"
        )
        assert kept is not None and "(user_id, goal_ref)" in kept
