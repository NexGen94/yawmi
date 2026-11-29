"""The import engine (`yawmi.imports`, Task 4): preview, apply, conflicts and a guarded undo.

An import run is previewed from a normalized `ImportBundle` (source `mirror` only in Phase A),
then applied in one transaction, and may be undone while it is the latest applied run and no
local change has touched its rows since. Every behaviour below runs against both stores: the
in-memory one and Postgres (the tables of migration 0004), through the same `ImportBackend`
calls, so the two keep the same rules.

The local tables are seeded through an earlier import where a test needs rows that already
exist; a local edit is a value written to the row plus its `yawmi.goal_changes` row.
"""

import asyncio
import copy
import json
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import pytest
from goals_harness import open_goals_pool
from test_local_goals import clear_local_tables, ensure_local_tables

from yawmi.imports.memory import InMemoryImportStore
from yawmi.imports.models import (
    ImportBundle,
    ImportCard,
    ImportConflictError,
    ImportCycle,
    ImportGoalEdit,
    ImportKpi,
    ImportKpiReading,
    ImportMilestone,
    ImportOutcome,
    ImportPreviewOut,
)
from yawmi.imports.store import AsyncpgImportStore

NOW = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)
SEEDED = NOW - timedelta(days=3)
EDITED = NOW - timedelta(days=1)
PREFIX = "t44_"


# ---------------------------------------------------------------------------
# Bundle builders
# ---------------------------------------------------------------------------


def outcome(code: str = "O1", **kw: Any) -> ImportOutcome:
    values: dict[str, Any] = {
        "code": code,
        "title": "مخرج " + code,
        "track": "المسار",
        "target_date": date(2031, 12, 31),
        "acceptance": "معيار " + code,
        "status": "active",
        "domain": "health",
        "position": 0,
    }
    return ImportOutcome(**{**values, **kw})


def cycle(no: int = 1) -> ImportCycle:
    return ImportCycle(
        cycle_no=no,
        stage_no=1,
        start_date=date(2026, 10, 31),
        end_date=date(2026, 12, 11),
        review_start=date(2026, 12, 11),
        review_end=date(2026, 12, 13),
        theme="موضوع",
        gate="بوابة",
    )


def card(ext: str, **kw: Any) -> ImportCard:
    values: dict[str, Any] = {
        "external_id": ext,
        "title": "بطاقة " + ext,
        "status": "active",
        "outcome_codes": ["O1"],
    }
    return ImportCard(**{**values, **kw})


def milestone(ext: str, **kw: Any) -> ImportMilestone:
    values: dict[str, Any] = {
        "external_id": ext,
        "title": "محطة " + ext,
        "outcome_code": "O1",
        "cycle_no": 1,
        "due_date": date(2026, 12, 1),
    }
    return ImportMilestone(**{**values, **kw})


def kpi(code: str = "workshops", **kw: Any) -> ImportKpi:
    values: dict[str, Any] = {
        "code": code,
        "name": "مؤشر " + code,
        "unit": "ورشة",
        "direction": "up",
        "target": Decimal(4),
        "frequency": "cycle",
        "goal_code": "O1",
    }
    return ImportKpi(**{**values, **kw})


def reading(code: str, day: date, value: str) -> ImportKpiReading:
    return ImportKpiReading(kpi_code=code, reading_date=day, value=Decimal(value))


def full_bundle(**kw: Any) -> ImportBundle:
    """Every table of the bundle, nothing locally edited: the reimport test's plan."""
    values: dict[str, Any] = {
        "outcomes": [outcome("O1"), outcome("O2", domain="mind")],
        "cycles": [cycle(1)],
        "cards": [card("c-new"), card("c-two", outcome_codes=["O1", "O2"])],
        "milestones": [
            milestone("m-new", card_external_ids=["c-new"]),
            milestone("m-two", done=True, card_external_ids=["c-new", "c-two"]),
        ],
        "kpis": [kpi("workshops")],
        "kpi_readings": [
            reading("workshops", date(2026, 11, 1), "1"),
            reading("workshops", date(2026, 11, 8), "2.50"),
        ],
    }
    return ImportBundle(**{**values, **kw})


# ---------------------------------------------------------------------------
# One backend, two stores
# ---------------------------------------------------------------------------


class ImportBackend:
    """The store under test and what a test needs around it (seeds, local edits, reads)."""

    store: Any

    async def create_preview(
        self, source: Any, bundle: ImportBundle, now: datetime
    ) -> ImportPreviewOut:
        return await self.store.create_preview(source, bundle, now)  # type: ignore[no-any-return]

    async def apply_run(self, run_id: UUID, resolutions: dict[str, Any], now: datetime) -> Any:
        return await self.store.apply_run(run_id, resolutions, now)

    async def undo_run(self, run_id: UUID, now: datetime) -> Any:
        return await self.store.undo_run(run_id, now)

    async def seed(self, bundle: ImportBundle, at: datetime = SEEDED) -> ImportPreviewOut:
        """Rows that exist before the test: an earlier import, applied."""
        preview = await self.create_preview("mirror", bundle, at)
        assert await self.apply_run(preview.run_id, {}, at) is not None
        return preview

    async def record_local_change(
        self, *, target_kind: str, target_id: str, field: str, new_value: Any, at: datetime
    ) -> None:
        raise NotImplementedError

    async def local_edit(
        self, kind: str, external_id: str, field: str, value: Any, at: datetime
    ) -> None:
        """A local write: the value in the row, and its change row (by page id, as Task 3)."""
        raise NotImplementedError

    async def undo_local_edit(
        self, kind: str, external_id: str, field: str, value: Any, at: datetime
    ) -> None:
        """A local change undone: the old value back in the row, the change row marked undone
        (as `POST /v1/goal-changes/{id}/undo` does)."""
        raise NotImplementedError

    async def get_milestone_by_ext(self, external_id: str) -> Any:
        raise NotImplementedError

    async def snapshot(self) -> Any:
        raise NotImplementedError

    async def ref_map(self) -> dict[str, tuple[str, str]]:
        raise NotImplementedError

    async def active_changes(self) -> list[tuple[str, str, str, Any]]:
        """`(target_kind, target_id, field, new_value)` of the changes not undone, by time."""
        raise NotImplementedError

    async def local_milestone_on(self, card_external_id: str) -> None:
        """A milestone made here after the import, on an imported card (no external id)."""
        raise NotImplementedError

    async def item_rows(self, run_id: UUID) -> list[tuple[str, str, str, Any, Any]]:
        """`(table_name, external_id or record_id, action, incoming_row, previous_row)`."""
        raise NotImplementedError

    async def seed_task(self, goal_ref: str) -> None:
        raise NotImplementedError

    async def seed_habit(self, code: str, goal_ref: str) -> None:
        raise NotImplementedError

    async def cleanup(self) -> None:
        pass


class _Obj:
    def __init__(self, values: dict[str, Any]) -> None:
        self.__dict__.update(values)


class MemoryImport(ImportBackend):
    kind = "memory"

    def __init__(self) -> None:
        self.store = InMemoryImportStore()

    async def record_local_change(
        self, *, target_kind: str, target_id: str, field: str, new_value: Any, at: datetime
    ) -> None:
        self.store.goal_changes.append(
            {
                "id": uuid4(),
                "target_kind": target_kind,
                "target_id": target_id,
                "field": field,
                "old_value": None,
                "new_value": new_value,
                "note": "تعديل محلي",
                "at": at,
                "undone_at": None,
            }
        )

    async def local_edit(
        self, kind: str, external_id: str, field: str, value: Any, at: datetime
    ) -> None:
        rows = self.store.milestones if kind == "milestone" else self.store.cards
        row = next(r for r in rows.values() if r["external_id"] == external_id)
        row[field] = value
        row["updated_at"] = at
        await self.record_local_change(
            target_kind=kind, target_id=external_id, field=field, new_value=value, at=at
        )

    async def undo_local_edit(
        self, kind: str, external_id: str, field: str, value: Any, at: datetime
    ) -> None:
        rows = self.store.milestones if kind == "milestone" else self.store.cards
        row = next(r for r in rows.values() if r["external_id"] == external_id)
        row[field] = value
        row["updated_at"] = at
        for c in self.store.goal_changes:
            if (c["target_kind"], c["target_id"], c["field"], c["undone_at"]) == (
                kind,
                external_id,
                field,
                None,
            ):
                c["undone_at"] = at

    async def get_milestone_by_ext(self, external_id: str) -> Any:
        row = next(r for r in self.store.milestones.values() if r["external_id"] == external_id)
        return _Obj(row)

    async def snapshot(self) -> Any:
        return copy.deepcopy(self.store.data_tables())

    async def ref_map(self) -> dict[str, tuple[str, str]]:
        return {k: (v["target_kind"], v["new_ref"]) for k, v in self.store.goal_ref_map.items()}

    async def active_changes(self) -> list[tuple[str, str, str, Any]]:
        return [
            (c["target_kind"], c["target_id"], c["field"], c["new_value"])
            for c in self.store.goal_changes
            if c["undone_at"] is None
        ]

    async def local_milestone_on(self, card_external_id: str) -> None:
        card_id = next(
            k for k, r in self.store.cards.items() if r["external_id"] == card_external_id
        )
        m_id = uuid4()
        self.store.milestones[m_id] = {
            "id": m_id,
            "title": "محطة محلية",
            "outcome": None,
            "cycle_no": None,
            "due_date": None,
            "done": False,
            "done_at": None,
            "criterion": None,
            "evidence": None,
            "external_id": None,
            "updated_at": NOW,
        }
        self.store.milestone_cards.add((m_id, card_id))

    async def item_rows(self, run_id: UUID) -> list[tuple[str, str, str, Any, Any]]:
        return [
            (
                i["table_name"],
                i["external_id"] or i["record_id"],
                i["action"],
                i["incoming_row"],
                i["previous_row"],
            )
            for i in self.store.items
            if i["run_id"] == run_id
        ]

    async def seed_task(self, goal_ref: str) -> None:
        self.store.goal_refs.append(("goal_tasks", goal_ref))

    async def seed_habit(self, code: str, goal_ref: str) -> None:
        del code
        self.store.goal_refs.append(("habits", goal_ref))


SNAPSHOT_TABLES = {
    "outcomes": "code",
    "cycles": "cycle_no",
    "cards": "id",
    "card_outcomes": "card_id, outcome",
    "milestones": "id",
    "milestone_cards": "milestone_id, card_id",
    "kpis": "code",
    "kpi_readings": "id",
    "goal_ref_map": "old_ref",
}


class PostgresImport(ImportBackend):
    kind = "postgres"

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.store = AsyncpgImportStore(pool)
        self.tasks: list[UUID] = []

    async def setup(self) -> None:
        await self.cleanup()

    async def cleanup(self) -> None:
        await clear_local_tables(self.pool)
        await self.pool.execute("DELETE FROM yawmi.goal_tasks WHERE id = ANY($1)", self.tasks)
        await self.pool.execute("DELETE FROM yawmi.habits WHERE code LIKE $1", PREFIX + "%")

    async def record_local_change(
        self, *, target_kind: str, target_id: str, field: str, new_value: Any, at: datetime
    ) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.goal_changes (id, target_kind, target_id, field, old_value,"
            " new_value, note, at) VALUES ($1, $2, $3, $4, NULL, $5::jsonb, 'تعديل محلي', $6)",
            uuid4(),
            target_kind,
            target_id,
            field,
            json.dumps(new_value, ensure_ascii=False),
            at,
        )

    async def local_edit(
        self, kind: str, external_id: str, field: str, value: Any, at: datetime
    ) -> None:
        assert field in {"title", "evidence", "status"}
        table = "milestones" if kind == "milestone" else "cards"
        await self.pool.execute(
            f"UPDATE yawmi.{table} SET {field} = $2, updated_at = $3 WHERE external_id = $1",
            external_id,
            value,
            at,
        )
        await self.record_local_change(
            target_kind=kind, target_id=external_id, field=field, new_value=value, at=at
        )

    async def undo_local_edit(
        self, kind: str, external_id: str, field: str, value: Any, at: datetime
    ) -> None:
        assert field in {"title", "evidence", "status"}
        table = "milestones" if kind == "milestone" else "cards"
        await self.pool.execute(
            f"UPDATE yawmi.{table} SET {field} = $2, updated_at = $3 WHERE external_id = $1",
            external_id,
            value,
            at,
        )
        await self.pool.execute(
            "UPDATE yawmi.goal_changes SET undone_at = $4 WHERE target_kind = $1"
            " AND target_id = $2 AND field = $3 AND undone_at IS NULL",
            kind,
            external_id,
            field,
            at,
        )

    async def get_milestone_by_ext(self, external_id: str) -> Any:
        row = await self.pool.fetchrow(
            "SELECT * FROM yawmi.milestones WHERE external_id = $1", external_id
        )
        assert row is not None
        return _Obj(dict(row))

    async def snapshot(self) -> Any:
        out = {}
        for table, order in SNAPSHOT_TABLES.items():
            rows = await self.pool.fetch(f"SELECT * FROM yawmi.{table} ORDER BY {order}")
            out[table] = [dict(r) for r in rows]
        return out

    async def ref_map(self) -> dict[str, tuple[str, str]]:
        rows = await self.pool.fetch("SELECT old_ref, target_kind, new_ref FROM yawmi.goal_ref_map")
        return {r["old_ref"]: (r["target_kind"], r["new_ref"]) for r in rows}

    async def active_changes(self) -> list[tuple[str, str, str, Any]]:
        rows = await self.pool.fetch(
            "SELECT target_kind, target_id, field, new_value FROM yawmi.goal_changes"
            " WHERE undone_at IS NULL ORDER BY at, id"
        )
        return [
            (r["target_kind"], r["target_id"], r["field"], json.loads(r["new_value"])) for r in rows
        ]

    async def local_milestone_on(self, card_external_id: str) -> None:
        m_id = uuid4()
        await self.pool.execute(
            "INSERT INTO yawmi.milestones (id, title) VALUES ($1, 'محطة محلية')", m_id
        )
        await self.pool.execute(
            "INSERT INTO yawmi.milestone_cards (milestone_id, card_id)"
            " SELECT $1, id FROM yawmi.cards WHERE external_id = $2",
            m_id,
            card_external_id,
        )

    async def item_rows(self, run_id: UUID) -> list[tuple[str, str, str, Any, Any]]:
        rows = await self.pool.fetch(
            "SELECT table_name, coalesce(external_id, record_id) AS ref, action, incoming_row,"
            " previous_row FROM yawmi.import_items WHERE run_id = $1",
            run_id,
        )

        def load(raw: str | None) -> Any:
            return None if raw is None else json.loads(raw)

        return [
            (
                r["table_name"],
                r["ref"],
                r["action"],
                load(r["incoming_row"]),
                load(r["previous_row"]),
            )
            for r in rows
        ]

    async def seed_task(self, goal_ref: str) -> None:
        task_id = uuid4()
        self.tasks.append(task_id)
        await self.pool.execute(
            "INSERT INTO yawmi.goal_tasks (id, goal_ref, title) VALUES ($1, $2, 'مهمة')",
            task_id,
            goal_ref,
        )

    async def seed_habit(self, code: str, goal_ref: str) -> None:
        await self.pool.execute(
            "INSERT INTO yawmi.habits (code, title_ar, goal_ref, kind, target_per_period, period,"
            " start_day, created_by) VALUES ($1, 'عادة', $2, 'boolean', 1, 'day', '2026-10-31',"
            " 'user')",
            PREFIX + code,
            goal_ref,
        )


@pytest.fixture(params=["memory", "postgres"])
async def import_backend(request: pytest.FixtureRequest) -> AsyncIterator[ImportBackend]:
    if request.param == "memory":
        yield MemoryImport()
        return
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    backend = PostgresImport(pool)
    await backend.setup()
    try:
        yield backend
    finally:
        await backend.cleanup()
        await pool.close()


# ---------------------------------------------------------------------------
# The tests of the brief
# ---------------------------------------------------------------------------


async def test_import_preview_detects_new_changed_identical_and_conflict(
    import_backend: ImportBackend,
) -> None:
    # 1 unchanged outcome, 1 changed card (not locally edited since the last import),
    # 1 milestone locally edited via goal_changes after the last import
    await import_backend.seed(
        ImportBundle(
            outcomes=[outcome("O1")],
            cycles=[cycle(1)],
            cards=[card("c-chg", title="قديم")],
            milestones=[milestone("m-conf", title="عنوان المرآة")],
        )
    )
    await import_backend.local_edit("milestone", "m-conf", "title", "تعديل التطبيق", EDITED)
    bundle = ImportBundle(
        outcomes=[outcome("O1")],
        cycles=[cycle(1)],
        cards=[card("c-new"), card("c-chg", title="جديد")],
        milestones=[milestone("m-conf", title="تعديل المرآة")],
    )

    preview = await import_backend.create_preview("mirror", bundle, NOW)

    actions = {(i.table_name, i.external_id): i.action for i in preview.items}
    assert actions[("outcomes", "O1")] == "skip"
    assert actions[("cards", "c-new")] == "insert"
    assert actions[("cards", "c-chg")] == "update"
    assert actions[("milestones", "m-conf")] == "conflict"
    changed = next(i for i in preview.items if i.external_id == "c-chg")
    assert (changed.changed_fields, changed.conflict_fields) == (["title"], [])
    conflict = next(i for i in preview.items if i.external_id == "m-conf")
    assert conflict.conflict_fields == ["title"]
    assert preview.counts == {"insert": 1, "update": 1, "skip": 2, "conflict": 1}
    assert preview.warnings == []


async def test_reimport_same_bundle_twice_produces_zero_changes(
    import_backend: ImportBackend,
) -> None:
    bundle = full_bundle()
    p1 = await import_backend.create_preview("mirror", bundle, NOW)
    assert p1.counts["insert"] == len(p1.items) == 10
    await import_backend.apply_run(p1.run_id, {}, NOW)

    p2 = await import_backend.create_preview("mirror", bundle, NOW + timedelta(minutes=5))

    assert all(i.action == "skip" for i in p2.items)
    assert p2.counts == {"insert": 0, "update": 0, "skip": len(p2.items), "conflict": 0}
    # matched by external id and natural keys: the same rows, nothing duplicated
    assert {(i.table_name, i.record_id) for i in p2.items} == {
        (i.table_name, i.record_id) for i in p1.items
    }


async def test_import_conflict_keeps_local_unless_resolved_and_missing_card_warns(
    import_backend: ImportBackend,
) -> None:
    await import_backend.seed(
        ImportBundle(
            outcomes=[outcome("O1")],
            cycles=[cycle(1)],
            milestones=[milestone("m-conf", title="عنوان المرآة")],
        )
    )
    # Milestone m-conf locally edited to title="تعديل التطبيق"; bundle carries "تعديل المرآة"
    await import_backend.local_edit("milestone", "m-conf", "title", "تعديل التطبيق", EDITED)
    # Milestone m-dangling references missing card_external_id="missing-card-99"
    bundle = ImportBundle(
        outcomes=[outcome("O1")],
        cycles=[cycle(1)],
        milestones=[
            milestone("m-conf", title="تعديل المرآة"),
            milestone("m-dangling", card_external_ids=["missing-card-99"]),
        ],
    )

    p1 = await import_backend.create_preview("mirror", bundle, NOW)
    assert any(w.code == "missing_card_ref" and w.ref == "missing-card-99" for w in p1.warnings)
    await import_backend.apply_run(p1.run_id, {}, NOW)
    assert (await import_backend.get_milestone_by_ext("m-conf")).title == "تعديل التطبيق"
    assert (await import_backend.get_milestone_by_ext("m-dangling")).title == "محطة m-dangling"

    # The kept local value stays a conflict on the next import: never overwritten silently
    p2 = await import_backend.create_preview("mirror", bundle, NOW + timedelta(minutes=1))
    assert {i.external_id: i.action for i in p2.items}["m-conf"] == "conflict"
    # Explicit take_import resolution overrides the conflicting field
    key = f"milestones:{p2.milestone_record_id('m-conf')}:title"
    await import_backend.apply_run(p2.run_id, {key: "take_import"}, NOW + timedelta(minutes=1))
    assert (await import_backend.get_milestone_by_ext("m-conf")).title == "تعديل المرآة"

    # Resolved: the next import has nothing left to do
    p3 = await import_backend.create_preview("mirror", bundle, NOW + timedelta(minutes=2))
    assert p3.counts["conflict"] == p3.counts["update"] == p3.counts["insert"] == 0


async def test_import_undo_restores_previous_state(
    import_backend: ImportBackend,
) -> None:
    await import_backend.seed(
        ImportBundle(
            outcomes=[outcome("O1", title="قديم")],
            cycles=[cycle(1)],
            cards=[card("c-chg", title="قديم")],
            milestones=[milestone("m-old", card_external_ids=["c-chg"])],
            kpis=[kpi("workshops", target=Decimal("4.50"))],
            kpi_readings=[reading("workshops", date(2026, 11, 1), "1.0")],
        )
    )
    snapshot_before = await import_backend.snapshot()
    bundle = full_bundle(
        outcomes=[outcome("O1", title="جديد"), outcome("O2")],
        cards=[card("c-chg", title="جديد", outcome_codes=["O2"]), card("c-new")],
        milestones=[
            milestone("m-old", done=True, card_external_ids=["c-new"]),
            milestone("m-new", outcome_code="O2", card_external_ids=["c-chg", "c-new"]),
        ],
        kpis=[kpi("workshops", target=Decimal(5), goal_code="O2"), kpi("books")],
        kpi_readings=[
            reading("workshops", date(2026, 11, 1), "3"),
            reading("books", date(2026, 11, 2), "1"),
        ],
    )

    p = await import_backend.create_preview("mirror", bundle, NOW)
    assert p.counts["update"] >= 4 and p.counts["insert"] >= 5
    await import_backend.apply_run(p.run_id, {}, NOW)
    assert await import_backend.snapshot() != snapshot_before

    undone = await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=2))
    assert undone is not None and undone.undone_at is not None
    assert await import_backend.snapshot() == snapshot_before
    # Re-undo raises 409 ImportConflictError
    with pytest.raises(ImportConflictError) as exc_info:
        await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=3))
    assert exc_info.value.status_code == 409


async def test_import_undo_rejected_after_local_edits(
    import_backend: ImportBackend,
) -> None:
    bundle = full_bundle()
    p = await import_backend.create_preview("mirror", bundle, NOW)
    await import_backend.apply_run(p.run_id, {}, NOW)
    # Record a local edit in goal_changes on one imported row after applied_at
    await import_backend.record_local_change(
        target_kind="milestone",
        target_id=p.milestone_record_id("m-new"),
        field="title",
        new_value="تعديل محلي بعد الاستيراد",
        at=NOW + timedelta(minutes=1),
    )
    with pytest.raises(ImportConflictError) as exc_info:
        await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=2))
    assert exc_info.value.status_code == 409


async def test_import_undo_removes_the_child_weights_of_the_rows_it_deletes() -> None:
    """A weight set on an imported card or outcome must not stop the run's undo (FK from
    `goal_child_weights`): the run deletes the rows it inserted, so their weights go with them."""
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    backend = PostgresImport(pool)
    await backend.setup()
    try:
        p = await backend.create_preview("mirror", full_bundle(), NOW)
        await backend.apply_run(p.run_id, {}, NOW)
        card_id = UUID(p.record_id("cards", "c-two"))
        await pool.execute(
            "INSERT INTO yawmi.goal_child_weights (outcome, card_id, weight) VALUES ('O1', $1, 3)",
            card_id,
        )
        undone = await backend.undo_run(p.run_id, NOW + timedelta(minutes=2))
        assert undone is not None and undone.undone_at is not None
        assert await pool.fetchval("SELECT count(*) FROM yawmi.goal_child_weights") == 0
    finally:
        await backend.cleanup()
        await pool.close()


async def test_reimport_that_unlinks_a_card_drops_the_weight_of_the_old_link() -> None:
    """J5 on the import path: a card an import moves off a big goal loses that goal's weight."""
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    backend = PostgresImport(pool)
    await backend.setup()
    try:
        seeded = await backend.seed(full_bundle())
        card_id = UUID(seeded.record_id("cards", "c-two"))
        await pool.execute(
            "INSERT INTO yawmi.goal_child_weights (outcome, card_id, weight)"
            " VALUES ('O1', $1, 3), ('O2', $1, 2)",
            card_id,
        )
        bundle = full_bundle(cards=[card("c-new"), card("c-two", outcome_codes=["O1"])])
        p = await backend.create_preview("mirror", bundle, NOW)
        await backend.apply_run(p.run_id, {}, NOW)
        rows = await pool.fetch("SELECT outcome, weight FROM yawmi.goal_child_weights")
        assert [(r["outcome"], float(r["weight"])) for r in rows] == [("O1", 3.0)]
    finally:
        await backend.cleanup()
        await pool.close()


async def test_import_undo_drops_a_weight_on_an_outcome_the_run_inserted() -> None:
    """The second run adds outcome O2 and links an older card to it; weighing that link must not
    stop the second run's undo."""
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    backend = PostgresImport(pool)
    await backend.setup()
    try:
        first = ImportBundle(
            outcomes=[outcome("O1")], cycles=[cycle(1)], cards=[card("c-old", outcome_codes=["O1"])]
        )
        seeded = await backend.seed(first)
        card_id = UUID(seeded.record_id("cards", "c-old"))
        second = ImportBundle(
            outcomes=[outcome("O1"), outcome("O2", domain="mind")],
            cycles=[cycle(1)],
            cards=[card("c-old", outcome_codes=["O1", "O2"])],
        )
        p = await backend.create_preview("mirror", second, NOW)
        await backend.apply_run(p.run_id, {}, NOW)
        await pool.execute(
            "INSERT INTO yawmi.goal_child_weights (outcome, card_id, weight) VALUES ('O2', $1, 2)",
            card_id,
        )
        undone = await backend.undo_run(p.run_id, NOW + timedelta(minutes=2))
        assert undone is not None and undone.undone_at is not None
        assert await pool.fetchval("SELECT count(*) FROM yawmi.goal_child_weights") == 0
        assert await pool.fetchval("SELECT count(*) FROM yawmi.outcomes WHERE code = 'O2'") == 0
    finally:
        await backend.cleanup()
        await pool.close()


async def test_import_reports_unmatched_goal_refs_without_failing(
    import_backend: ImportBackend,
) -> None:
    await import_backend.seed_task(goal_ref="orphan-task-ref")
    await import_backend.seed_habit(code="h_orphan", goal_ref="orphan-habit-ref")
    await import_backend.seed_task(goal_ref="c-new")  # matched by the bundle: no warning
    bundle = full_bundle()

    preview = await import_backend.create_preview("mirror", bundle, NOW)

    missing = {w.ref for w in preview.warnings if w.code == "unmatched_goal_ref"}
    assert {"orphan-task-ref", "orphan-habit-ref"}.issubset(missing)
    assert "c-new" not in missing
    assert await import_backend.apply_run(preview.run_id, {}, NOW) is not None


# ---------------------------------------------------------------------------
# The rules around them
# ---------------------------------------------------------------------------


async def test_unknown_runs_are_none_and_a_run_applies_once(
    import_backend: ImportBackend,
) -> None:
    assert await import_backend.apply_run(uuid4(), {}, NOW) is None
    assert await import_backend.undo_run(uuid4(), NOW) is None
    assert await import_backend.store.get_run(uuid4()) is None

    p = await import_backend.create_preview("mirror", full_bundle(), NOW)
    with pytest.raises(ImportConflictError):  # not applied yet: nothing to undo
        await import_backend.undo_run(p.run_id, NOW)
    applied = await import_backend.apply_run(p.run_id, {}, NOW)
    assert applied is not None and applied.applied_at == NOW
    assert applied.counts == {"insert": 10, "update": 0, "skip": 0, "conflict": 0}
    with pytest.raises(ImportConflictError) as exc_info:
        await import_backend.apply_run(p.run_id, {}, NOW)
    assert exc_info.value.status_code == 409


async def test_only_the_latest_applied_run_can_be_undone(
    import_backend: ImportBackend,
) -> None:
    p1 = await import_backend.seed(full_bundle())
    p2 = await import_backend.create_preview(
        "mirror", full_bundle(outcomes=[outcome("O1", title="ثانٍ"), outcome("O2")]), NOW
    )
    await import_backend.apply_run(p2.run_id, {}, NOW)

    with pytest.raises(ImportConflictError):
        await import_backend.undo_run(p1.run_id, NOW + timedelta(minutes=1))
    assert await import_backend.undo_run(p2.run_id, NOW + timedelta(minutes=1)) is not None
    # p1 is the latest applied run left
    assert await import_backend.undo_run(p1.run_id, NOW + timedelta(minutes=2)) is not None
    assert await import_backend.snapshot() == {table: [] for table in SNAPSHOT_TABLES}

    runs = await import_backend.store.list_runs()
    assert [r.id for r in runs] == [p2.run_id, p1.run_id]
    assert all(r.undone_at is not None for r in runs)


async def test_apply_refuses_a_stale_preview(import_backend: ImportBackend) -> None:
    first = await import_backend.create_preview("mirror", full_bundle(), NOW)
    other = await import_backend.create_preview(
        "mirror", ImportBundle(outcomes=[outcome("O1", title="آخر")]), NOW
    )
    await import_backend.apply_run(other.run_id, {}, NOW)

    with pytest.raises(ImportConflictError):  # O1 exists now: the preview no longer holds
        await import_backend.apply_run(first.run_id, {}, NOW + timedelta(minutes=1))
    assert (await import_backend.store.get_run(first.run_id)).applied_at is None


async def test_apply_maps_old_refs_and_undo_removes_them(import_backend: ImportBackend) -> None:
    p = await import_backend.create_preview("mirror", full_bundle(), NOW)
    await import_backend.apply_run(p.run_id, {}, NOW)

    mapped = await import_backend.ref_map()
    assert mapped["O1"] == ("outcome", "O1")
    assert mapped["c-new"] == ("card", p.record_id("cards", "c-new"))
    assert mapped["m-two"] == ("milestone", p.milestone_record_id("m-two"))

    await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=1))
    assert await import_backend.ref_map() == {}


async def test_goal_edits_are_logged_once_and_undone_with_their_run(
    import_backend: ImportBackend,
) -> None:
    edit = ImportGoalEdit(
        target_kind="milestone",
        target_ref="m-new",
        field="evidence",
        old_value=None,
        new_value="دليل جديد",
        note="2026-11-11 · يومي: الدليل من «—» إلى «دليل جديد»",
    )
    bundle = full_bundle(
        milestones=[milestone("m-new", evidence="دليل جديد"), milestone("m-two")],
        goal_edits=[edit],
    )
    p1 = await import_backend.create_preview("mirror", bundle, NOW)
    await import_backend.apply_run(p1.run_id, {}, NOW)
    assert await import_backend.active_changes() == [
        ("milestone", "m-new", "evidence", "دليل جديد")
    ]

    # a second import of the same bundle logs nothing more and changes nothing
    p2 = await import_backend.create_preview("mirror", bundle, NOW + timedelta(minutes=1))
    assert p2.counts["skip"] == len(p2.items)
    await import_backend.apply_run(p2.run_id, {}, NOW + timedelta(minutes=1))
    assert len(await import_backend.active_changes()) == 1

    await import_backend.undo_run(p2.run_id, NOW + timedelta(minutes=2))
    await import_backend.undo_run(p1.run_id, NOW + timedelta(minutes=3))
    assert await import_backend.active_changes() == []


async def test_get_run_counts_what_each_run_applied(import_backend: ImportBackend) -> None:
    p = await import_backend.create_preview("mirror", full_bundle(), NOW)
    await import_backend.apply_run(p.run_id, {}, NOW)
    later = await import_backend.create_preview(
        "mirror",
        ImportBundle(
            kpis=[kpi("workshops")],
            kpi_readings=[reading("workshops", date(2026, 11, 9), "7")],
        ),
        NOW + timedelta(minutes=1),
    )
    await import_backend.apply_run(later.run_id, {}, NOW + timedelta(minutes=1))

    run = await import_backend.store.get_run(later.run_id)
    assert run is not None and run.counts == {"insert": 1, "update": 0, "skip": 1, "conflict": 0}
    assert (run.source, run.started_at, run.applied_at) == (
        "mirror",
        later.started_at,
        later.started_at,
    )
    assert [r.id for r in await import_backend.store.list_runs(limit=1)] == [later.run_id]


async def test_undo_refused_when_a_later_row_refers_to_an_inserted_one(
    import_backend: ImportBackend,
) -> None:
    p = await import_backend.create_preview("mirror", full_bundle(), NOW)
    await import_backend.apply_run(p.run_id, {}, NOW)
    await import_backend.local_milestone_on("c-two")
    before = await import_backend.snapshot()

    with pytest.raises(ImportConflictError):
        await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=1))
    # nothing was undone halfway
    assert await import_backend.snapshot() == before
    assert (await import_backend.store.get_run(p.run_id)).undone_at is None


async def test_items_keep_incoming_and_previous_rows_apart(import_backend: ImportBackend) -> None:
    await import_backend.seed(ImportBundle(outcomes=[outcome("O1", title="قديم")]))
    bundle = ImportBundle(outcomes=[outcome("O1", title="جديد"), outcome("O2")], cycles=[cycle(1)])
    p = await import_backend.create_preview("mirror", bundle, NOW)

    # preview: what the run would write, nothing about the rows before it
    previewed = {
        ref: (incoming, previous)
        for _, ref, _, incoming, previous in await import_backend.item_rows(p.run_id)
    }
    assert previewed["O1"][0]["values"]["title"] == "جديد" and previewed["O1"][1] is None
    assert all(previous is None for _, previous in previewed.values())

    await import_backend.apply_run(p.run_id, {}, NOW)
    applied = {
        (t, ref): (action, incoming, previous)
        for t, ref, action, incoming, previous in await import_backend.item_rows(p.run_id)
    }
    action, incoming, previous = applied[("outcomes", "O1")]
    assert (action, incoming["values"]["title"], previous["title"]) == ("update", "جديد", "قديم")
    assert applied[("outcomes", "O2")][2] is None  # an insert has no row before it
    assert applied[("cycles", "1")][2] is None
    data = [v for (t, _), v in applied.items() if t in ("outcomes", "cycles")]
    assert len(data) == 3 and all(incoming is not None for _, incoming, _ in data)


# ---------------------------------------------------------------------------
# The value guard of the import undo: every touched row must still hold what the run wrote
# ---------------------------------------------------------------------------


async def test_import_undo_refused_after_an_older_local_change_is_undone(
    import_backend: ImportBackend,
) -> None:
    """Probe B of the final review: a local change (status a -> b), then an import that brings
    another field (the mirror caught up with b), then the local change is undone (status a).
    That undo leaves no change row later than the run's apply, but the row no longer holds
    what the run wrote: undoing the run (which would put b back while the log says the change
    is undone) is a 409, and nothing moves."""
    await import_backend.seed(
        ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T", status="a")])
    )
    await import_backend.local_edit("card", "c1", "status", "b", EDITED)
    bundle = ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T-new", status="b")])
    p = await import_backend.create_preview("mirror", bundle, NOW)
    item = next(i for i in p.items if i.external_id == "c1")
    assert (item.action, item.changed_fields) == ("update", ["title"])
    await import_backend.apply_run(p.run_id, {}, NOW)
    await import_backend.undo_local_edit("card", "c1", "status", "a", NOW + timedelta(minutes=1))
    before = await import_backend.snapshot()

    with pytest.raises(ImportConflictError) as exc_info:
        await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=2))
    assert exc_info.value.status_code == 409
    assert await import_backend.snapshot() == before
    assert (await import_backend.store.get_run(p.run_id)).undone_at is None


async def test_import_undo_refused_when_a_kept_conflict_field_moved_since(
    import_backend: ImportBackend,
) -> None:
    """The guard covers every field of a touched row, also one the run kept local: undoing the
    local change behind a kept conflict after the apply blocks the run's undo too."""
    await import_backend.seed(
        ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T", status="a")])
    )
    await import_backend.local_edit("card", "c1", "status", "b", EDITED)
    bundle = ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T-new", status="m")])
    p = await import_backend.create_preview("mirror", bundle, NOW)
    item = next(i for i in p.items if i.external_id == "c1")
    assert (item.action, item.conflict_fields) == ("conflict", ["status"])
    await import_backend.apply_run(p.run_id, {}, NOW)  # status b kept, title written
    await import_backend.undo_local_edit("card", "c1", "status", "a", NOW + timedelta(minutes=1))

    with pytest.raises(ImportConflictError):
        await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=2))


async def test_import_undo_still_works_when_the_rows_hold_what_the_run_wrote(
    import_backend: ImportBackend,
) -> None:
    """A local change made and undone before the run leaves the rows as the run wrote them:
    the run's undo goes through."""
    await import_backend.seed(
        ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T", status="a")])
    )
    await import_backend.local_edit("card", "c1", "status", "b", EDITED)
    await import_backend.undo_local_edit("card", "c1", "status", "a", EDITED + timedelta(hours=1))
    before = await import_backend.snapshot()
    bundle = ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T-new", status="a")])
    p = await import_backend.create_preview("mirror", bundle, NOW)
    await import_backend.apply_run(p.run_id, {}, NOW)

    undone = await import_backend.undo_run(p.run_id, NOW + timedelta(minutes=1))
    assert undone is not None and undone.undone_at is not None
    assert await import_backend.snapshot() == before


# ---------------------------------------------------------------------------
# Apply against a local write that commits while the run waits (Postgres only: two sessions)
# ---------------------------------------------------------------------------


async def test_apply_never_overwrites_a_local_write_that_commits_while_it_waits() -> None:
    """Minor 3 of the final review: a local PATCH holds the card's row and commits while the
    apply waits for it. The apply then sees the row as it is now: its plan no longer holds,
    so it is a 409 and the local value stays (it never writes the values it read before)."""
    pool = await open_goals_pool()
    await ensure_local_tables(pool)
    backend = PostgresImport(pool)
    await backend.setup()
    try:
        await backend.seed(
            ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T", status="a")])
        )
        p = await backend.create_preview(
            "mirror",
            ImportBundle(outcomes=[outcome("O1")], cards=[card("c1", title="T-new", status="a")]),
            NOW,
        )
        other = await pool.acquire()
        try:
            tx = other.transaction()
            await tx.start()
            # the local write holds the row, as a PATCH does inside its transaction
            await other.execute("SELECT 1 FROM yawmi.cards WHERE external_id = 'c1' FOR UPDATE")
            apply = asyncio.create_task(backend.apply_run(p.run_id, {}, NOW))
            await asyncio.sleep(0.3)
            assert not apply.done()  # waiting on the row
            await other.execute(
                "UPDATE yawmi.cards SET next_step = 'خطوة محلية' WHERE external_id = 'c1'"
            )
            await tx.commit()
        finally:
            await pool.release(other)
        with pytest.raises(ImportConflictError):
            await apply
        row = await pool.fetchrow(
            "SELECT title, next_step FROM yawmi.cards WHERE external_id = 'c1'"
        )
        assert row is not None and (row["title"], row["next_step"]) == ("T", "خطوة محلية")
        assert (await backend.store.get_run(p.run_id)).applied_at is None
    finally:
        await backend.cleanup()
        await pool.close()
