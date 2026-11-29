"""The import store: runs and items in `yawmi.import_runs` / `yawmi.import_items` (0004).

A preview stores the run (`applied_at IS NULL`) and one item per record of the bundle, with
what the run will write in `incoming_row` (its values, match key, changed fields and
conflicts). Applying reads `incoming_row` and fills `previous_row` with the row as it was just
before the write (with its relation set: `outcome_codes` of a card, `card_ids` of a milestone),
or leaves it `NULL` for an inserted or skipped record. Undo reads only `previous_row`: it
restores those rows exactly and deletes the inserted ones.

Apply and undo each run in one transaction that first takes the imports' advisory lock (so two
imports never interleave) and locks the run's row (`FOR UPDATE`), then every row the run writes
(`FOR UPDATE`), and only then reads the local state: a local write that commits meanwhile is
waited for and seen, never overwritten with values read before it. Apply refuses a run already
applied or undone, and a preview whose plan no longer holds against the tables (409). Applying
keeps in each written item's `incoming_row` what the run left in the record (`applied`). Undo
refuses a run not applied, already undone, not the latest applied run, one of whose touched
rows has a `goal_changes` row (by its local key or external id) later than `applied_at`, or one
of whose touched rows no longer holds what the run left in it (an undone change leaves no newer
row) (409); a row made since that refers to an inserted one also makes it a 409 (the foreign
key refuses the delete and the transaction rolls back).

Besides the data rows, applying records in the run's items the `goal_ref_map` rows it adds or
changes (`table_name = 'goal_ref_map'`) and the goal edits it carries over into
`yawmi.goal_changes` (`table_name = 'goal_changes'`; undo marks them undone, the log has no
`DELETE`). Only the six data tables count in a run's `counts`.
"""

import json
from collections.abc import Mapping
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

import asyncpg

from yawmi.goals.changes_store import UNDO_NOTE, day_of
from yawmi.imports import engine
from yawmi.imports.engine import (
    CHANGES_TABLE,
    DATA_TABLES,
    REF_MAP_TABLE,
    AppliedItem,
    LocalChange,
    LocalRecord,
    LocalState,
    PlannedItem,
    from_json,
)
from yawmi.imports.models import (
    ConflictResolution,
    ImportBundle,
    ImportConflictError,
    ImportPreviewOut,
    ImportRunOut,
    ImportSource,
    count_actions,
)


class ImportStore(Protocol):
    async def create_preview(
        self, source: ImportSource, bundle: ImportBundle, now: datetime
    ) -> ImportPreviewOut:
        """Diff the bundle against the local tables and store the run, not applied."""
        ...

    async def apply_run(
        self, run_id: UUID, resolutions: Mapping[str, ConflictResolution], now: datetime
    ) -> ImportRunOut | None:
        """Apply a previewed run; `None` if there is no such run, `ImportConflictError` if it
        cannot be applied."""
        ...

    async def undo_run(self, run_id: UUID, now: datetime) -> ImportRunOut | None:
        """Undo an applied run; `None` if there is no such run, `ImportConflictError` if it
        cannot be undone."""
        ...

    async def list_runs(self, limit: int = 20) -> list[ImportRunOut]:
        """The runs, newest first."""
        ...

    async def get_run(self, run_id: UUID) -> ImportRunOut | None: ...


# ---------------------------------------------------------------------------
# Reading the local state
# ---------------------------------------------------------------------------

LOAD_OUTCOMES = """
SELECT code, title, track, target_date, acceptance, status, domain, position, external_id
FROM yawmi.outcomes
"""

LOAD_CYCLES = """
SELECT cycle_no, stage_no, start_date, end_date, review_start, review_end, theme, gate
FROM yawmi.cycles
"""

LOAD_CARDS = """
SELECT c.id, c.external_id, c.title, c.status, c.target_date, c.next_step, c.why, c.position,
       coalesce(
         (SELECT array_agg(co.outcome) FROM yawmi.card_outcomes co WHERE co.card_id = c.id),
         '{}'::text[]
       ) AS outcome_codes
FROM yawmi.cards c
"""

LOAD_MILESTONES = """
SELECT m.id, m.external_id, m.title, m.outcome AS outcome_code, m.cycle_no, m.due_date, m.done,
       m.criterion, m.evidence,
       coalesce(
         (SELECT array_agg(coalesce(c.external_id, c.id::text))
          FROM yawmi.milestone_cards mc JOIN yawmi.cards c ON c.id = mc.card_id
          WHERE mc.milestone_id = m.id),
         '{}'::text[]
       ) AS card_page_ids
FROM yawmi.milestones m
"""

LOAD_KPIS = """
SELECT code, name, unit, direction, target, target_low, target_high, frequency, goal_code
FROM yawmi.kpis
"""

LOAD_READINGS = "SELECT id, kpi_code, reading_date, source, value FROM yawmi.kpi_readings"

LOAD_ACTIVE_CHANGES = """
SELECT target_kind, target_id, field, at FROM yawmi.goal_changes WHERE undone_at IS NULL
"""

LOAD_APPLIED_ITEMS = """
SELECT i.table_name, i.record_id, i.action, r.applied_at
FROM yawmi.import_items i JOIN yawmi.import_runs r ON r.id = i.run_id
WHERE r.applied_at IS NOT NULL AND r.undone_at IS NULL
"""

LOAD_REF_MAP = "SELECT old_ref, target_kind, new_ref FROM yawmi.goal_ref_map"

# every goal reference held outside the goal tables
LOAD_GOAL_REFS = """
SELECT 'habits' AS table_name, goal_ref AS ref FROM yawmi.habits WHERE goal_ref IS NOT NULL
UNION ALL
SELECT 'goal_tasks', goal_ref FROM yawmi.goal_tasks
UNION ALL
SELECT 'indicators', subject_ref FROM yawmi.indicators WHERE subject_kind = 'goal'
UNION ALL
SELECT 'focus_plans', goal_ref FROM yawmi.focus_plans WHERE goal_ref IS NOT NULL
"""

_LOADS = {
    "outcomes": LOAD_OUTCOMES,
    "cycles": LOAD_CYCLES,
    "cards": LOAD_CARDS,
    "milestones": LOAD_MILESTONES,
    "kpis": LOAD_KPIS,
    "kpi_readings": LOAD_READINGS,
}

# ---------------------------------------------------------------------------
# Runs and items
# ---------------------------------------------------------------------------

SERIALIZE = "SELECT pg_advisory_xact_lock(hashtext('yawmi.imports'))"

INSERT_RUN = "INSERT INTO yawmi.import_runs (id, source, started_at) VALUES ($1, $2, $3)"

INSERT_ITEM = """
INSERT INTO yawmi.import_items
  (id, run_id, table_name, record_id, external_id, action, incoming_row, previous_row)
VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
"""

LOCK_RUN = """
SELECT id, source, started_at, applied_at, undone_at
FROM yawmi.import_runs
WHERE id = $1
FOR UPDATE
"""

RUN_ITEMS = """
SELECT id, table_name, record_id, external_id, action, incoming_row, previous_row
FROM yawmi.import_items
WHERE run_id = $1
"""

UPDATE_ITEM = "UPDATE yawmi.import_items SET action = $2, previous_row = $3::jsonb WHERE id = $1"

# an applied data item: what the run did, the row before it, and what it left in the record
UPDATE_APPLIED_ITEM = """
UPDATE yawmi.import_items
SET action = $2, previous_row = $3::jsonb,
    incoming_row = incoming_row || jsonb_build_object('applied', $4::jsonb)
WHERE id = $1
"""

LATEST_APPLIED_RUN = """
SELECT id
FROM yawmi.import_runs
WHERE applied_at IS NOT NULL AND undone_at IS NULL
ORDER BY applied_at DESC, started_at DESC, id DESC
LIMIT 1
"""

MARK_RUN_APPLIED = "UPDATE yawmi.import_runs SET applied_at = $2 WHERE id = $1"
MARK_RUN_UNDONE = "UPDATE yawmi.import_runs SET undone_at = $2 WHERE id = $1"

# a change (undone or not) of a row the run touched, later than the run's apply
EDITED_SINCE = """
SELECT EXISTS (
  SELECT 1
  FROM yawmi.import_items i
  JOIN yawmi.goal_changes g
    ON g.target_kind = CASE i.table_name
                         WHEN 'outcomes' THEN 'outcome'
                         WHEN 'cards' THEN 'card'
                         WHEN 'milestones' THEN 'milestone'
                       END
   AND (g.target_id = i.record_id OR g.target_id = i.external_id)
  WHERE i.run_id = $1 AND i.action <> 'skip' AND g.at > $2::timestamptz
)
"""

_RUN_COLUMNS = """
SELECT r.id, r.source, r.started_at, r.applied_at, r.undone_at,
       coalesce(
         (SELECT array_agg(i.action) FROM yawmi.import_items i
          WHERE i.run_id = r.id AND i.table_name = ANY($2::text[])),
         '{}'::text[]
       ) AS actions
FROM yawmi.import_runs r
"""

GET_RUN = _RUN_COLUMNS + "WHERE r.id = $1"

LIST_RUNS = _RUN_COLUMNS + "ORDER BY r.started_at DESC, r.id DESC LIMIT $1"

# ---------------------------------------------------------------------------
# Rows before a write (locked), as they will be restored
# ---------------------------------------------------------------------------

PREVIOUS_OUTCOME = "SELECT to_jsonb(o) FROM yawmi.outcomes o WHERE o.code = $1 FOR UPDATE"
PREVIOUS_CYCLE = "SELECT to_jsonb(c) FROM yawmi.cycles c WHERE c.cycle_no = $1::smallint FOR UPDATE"
PREVIOUS_CARD = """
SELECT to_jsonb(c) || jsonb_build_object(
  'outcome_codes',
  coalesce(
    (SELECT jsonb_agg(co.outcome ORDER BY co.outcome)
     FROM yawmi.card_outcomes co WHERE co.card_id = c.id),
    '[]'::jsonb
  )
)
FROM yawmi.cards c
WHERE c.id = $1::uuid
FOR UPDATE OF c
"""
PREVIOUS_MILESTONE = """
SELECT to_jsonb(m) || jsonb_build_object(
  'card_ids',
  coalesce(
    (SELECT jsonb_agg(mc.card_id::text ORDER BY mc.card_id::text)
     FROM yawmi.milestone_cards mc WHERE mc.milestone_id = m.id),
    '[]'::jsonb
  )
)
FROM yawmi.milestones m
WHERE m.id = $1::uuid
FOR UPDATE OF m
"""
PREVIOUS_KPI = "SELECT to_jsonb(k) FROM yawmi.kpis k WHERE k.code = $1 FOR UPDATE"
PREVIOUS_READING = "SELECT to_jsonb(r) FROM yawmi.kpi_readings r WHERE r.id = $1::uuid FOR UPDATE"
PREVIOUS_REF = "SELECT to_jsonb(g) FROM yawmi.goal_ref_map g WHERE g.old_ref = $1 FOR UPDATE"

_PREVIOUS = {
    "outcomes": PREVIOUS_OUTCOME,
    "cycles": PREVIOUS_CYCLE,
    "cards": PREVIOUS_CARD,
    "milestones": PREVIOUS_MILESTONE,
    "kpis": PREVIOUS_KPI,
    "kpi_readings": PREVIOUS_READING,
}

# ---------------------------------------------------------------------------
# Writes
# ---------------------------------------------------------------------------

UPSERT_OUTCOME = """
INSERT INTO yawmi.outcomes
  (code, title, track, target_date, acceptance, status, domain, position, external_id,
   updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
ON CONFLICT (user_id, code) DO UPDATE
SET title = EXCLUDED.title, track = EXCLUDED.track, target_date = EXCLUDED.target_date,
    acceptance = EXCLUDED.acceptance, status = EXCLUDED.status, domain = EXCLUDED.domain,
    position = EXCLUDED.position, external_id = EXCLUDED.external_id,
    updated_at = EXCLUDED.updated_at
"""

UPSERT_CYCLE = """
INSERT INTO yawmi.cycles
  (cycle_no, stage_no, start_date, end_date, review_start, review_end, theme, gate, updated_at)
VALUES ($1::smallint, $2::smallint, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (user_id, cycle_no) DO UPDATE
SET stage_no = EXCLUDED.stage_no, start_date = EXCLUDED.start_date,
    end_date = EXCLUDED.end_date, review_start = EXCLUDED.review_start,
    review_end = EXCLUDED.review_end, theme = EXCLUDED.theme, gate = EXCLUDED.gate,
    updated_at = EXCLUDED.updated_at
"""

UPSERT_CARD = """
INSERT INTO yawmi.cards
  (id, external_id, title, status, target_date, next_step, why, position, updated_at)
VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (user_id, id) DO UPDATE
SET title = EXCLUDED.title, status = EXCLUDED.status, target_date = EXCLUDED.target_date,
    next_step = EXCLUDED.next_step, why = EXCLUDED.why, position = EXCLUDED.position,
    updated_at = EXCLUDED.updated_at
"""

SET_CARD_OUTCOMES_CLEAR = "DELETE FROM yawmi.card_outcomes WHERE card_id = $1::uuid"
SET_CARD_OUTCOMES_ADD = """
INSERT INTO yawmi.card_outcomes (card_id, outcome)
SELECT $1::uuid, code FROM unnest($2::text[]) AS code
"""

# The weight of a link an import removed goes too (J5), like a move made in the app.
DROP_UNLINKED_WEIGHTS = """
DELETE FROM yawmi.goal_child_weights
WHERE card_id = $1::uuid AND NOT (outcome = ANY($2::text[]))
"""

# done_at follows done: set when it turns true, cleared when it turns false, kept otherwise
UPSERT_MILESTONE = """
INSERT INTO yawmi.milestones
  (id, external_id, title, outcome, cycle_no, due_date, done, done_at, criterion, evidence,
   updated_at)
VALUES ($1::uuid, $2, $3, $4, $5::smallint, $6, $7::boolean,
        CASE WHEN $7::boolean THEN $10::timestamptz END, $8, $9, $10::timestamptz)
ON CONFLICT (user_id, id) DO UPDATE
SET title = EXCLUDED.title, outcome = EXCLUDED.outcome, cycle_no = EXCLUDED.cycle_no,
    due_date = EXCLUDED.due_date, done = EXCLUDED.done,
    done_at = CASE WHEN yawmi.milestones.done IS DISTINCT FROM EXCLUDED.done
                   THEN EXCLUDED.done_at ELSE yawmi.milestones.done_at END,
    criterion = EXCLUDED.criterion, evidence = EXCLUDED.evidence,
    updated_at = EXCLUDED.updated_at
"""

SET_MILESTONE_CARDS_CLEAR = "DELETE FROM yawmi.milestone_cards WHERE milestone_id = $1::uuid"
SET_MILESTONE_CARDS_ADD = """
INSERT INTO yawmi.milestone_cards (milestone_id, card_id)
SELECT $1::uuid, id FROM yawmi.cards WHERE coalesce(external_id, id::text) = ANY($2::text[])
"""

UPSERT_KPI = """
INSERT INTO yawmi.kpis
  (code, name, unit, direction, target, target_low, target_high, frequency, goal_code,
   updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
ON CONFLICT (user_id, code) DO UPDATE
SET name = EXCLUDED.name, unit = EXCLUDED.unit, direction = EXCLUDED.direction,
    target = EXCLUDED.target, target_low = EXCLUDED.target_low,
    target_high = EXCLUDED.target_high, frequency = EXCLUDED.frequency,
    goal_code = EXCLUDED.goal_code, updated_at = EXCLUDED.updated_at
"""

# the free-text `note` is never written: an update keeps it, an insert leaves it empty
UPSERT_READING = """
INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value, source, created_at)
VALUES ($1::uuid, $2, $3, $4, $5, $6)
ON CONFLICT (user_id, id) DO UPDATE SET value = EXCLUDED.value
"""

INSERT_REF = """
INSERT INTO yawmi.goal_ref_map (old_ref, target_kind, new_ref, created_at)
VALUES ($1, $2, $3, $4)
"""
UPDATE_REF = "UPDATE yawmi.goal_ref_map SET target_kind = $2, new_ref = $3 WHERE old_ref = $1"

SAME_CHANGE_ACTIVE = """
SELECT EXISTS (
  SELECT 1 FROM yawmi.goal_changes
  WHERE target_kind = $1 AND target_id = $2 AND field = $3 AND new_value = $4::jsonb
    AND note = $5 AND undone_at IS NULL
)
"""

INSERT_CHANGE = """
INSERT INTO yawmi.goal_changes (id, target_kind, target_id, field, old_value, new_value, note, at)
VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
"""

UNDO_CHANGE = """
UPDATE yawmi.goal_changes
SET undone_at = $2, note = note || $3
WHERE id = $1::uuid AND undone_at IS NULL
"""

# ---------------------------------------------------------------------------
# Undo: rows put back exactly, inserted rows deleted
# ---------------------------------------------------------------------------

RESTORE_OUTCOME = """
UPDATE yawmi.outcomes o
SET (title, track, target_date, acceptance, status, domain, position, external_id, updated_at) =
    (SELECT p.title, p.track, p.target_date, p.acceptance, p.status, p.domain, p.position,
            p.external_id, p.updated_at
     FROM jsonb_populate_record(NULL::yawmi.outcomes, $2::jsonb) p)
WHERE o.code = $1
"""
RESTORE_CYCLE = """
UPDATE yawmi.cycles c
SET (stage_no, start_date, end_date, review_start, review_end, theme, gate, updated_at) =
    (SELECT p.stage_no, p.start_date, p.end_date, p.review_start, p.review_end, p.theme, p.gate,
            p.updated_at
     FROM jsonb_populate_record(NULL::yawmi.cycles, $2::jsonb) p)
WHERE c.cycle_no = $1::smallint
"""
RESTORE_CARD = """
UPDATE yawmi.cards c
SET (title, status, target_date, next_step, why, position, external_id, updated_at) =
    (SELECT p.title, p.status, p.target_date, p.next_step, p.why, p.position, p.external_id,
            p.updated_at
     FROM jsonb_populate_record(NULL::yawmi.cards, $2::jsonb) p)
WHERE c.id = $1::uuid
"""
RESTORE_CARD_OUTCOMES = """
INSERT INTO yawmi.card_outcomes (card_id, outcome)
SELECT $1::uuid, jsonb_array_elements_text($2::jsonb -> 'outcome_codes')
"""
RESTORE_MILESTONE = """
UPDATE yawmi.milestones m
SET (title, outcome, cycle_no, due_date, done, done_at, criterion, evidence, external_id,
     updated_at) =
    (SELECT p.title, p.outcome, p.cycle_no, p.due_date, p.done, p.done_at, p.criterion,
            p.evidence, p.external_id, p.updated_at
     FROM jsonb_populate_record(NULL::yawmi.milestones, $2::jsonb) p)
WHERE m.id = $1::uuid
"""
RESTORE_MILESTONE_CARDS = """
INSERT INTO yawmi.milestone_cards (milestone_id, card_id)
SELECT $1::uuid, jsonb_array_elements_text($2::jsonb -> 'card_ids')::uuid
"""
RESTORE_KPI = """
UPDATE yawmi.kpis k
SET (name, unit, direction, target, target_low, target_high, frequency, goal_code,
     updated_at) =
    (SELECT p.name, p.unit, p.direction, p.target, p.target_low, p.target_high, p.frequency,
            p.goal_code, p.updated_at
     FROM jsonb_populate_record(NULL::yawmi.kpis, $2::jsonb) p)
WHERE k.code = $1
"""
RESTORE_READING = """
UPDATE yawmi.kpi_readings r
SET (kpi_code, reading_date, value, source, note, created_at) =
    (SELECT p.kpi_code, p.reading_date, p.value, p.source, p.note, p.created_at
     FROM jsonb_populate_record(NULL::yawmi.kpi_readings, $2::jsonb) p)
WHERE r.id = $1::uuid
"""
RESTORE_REF = """
UPDATE yawmi.goal_ref_map g
SET (target_kind, new_ref, created_at) =
    (SELECT p.target_kind, p.new_ref, p.created_at
     FROM jsonb_populate_record(NULL::yawmi.goal_ref_map, $2::jsonb) p)
WHERE g.old_ref = $1
"""

# A weight is a preference on the (outcome, card) edge: it goes with either end (0009).
DELETE_OUTCOME_WEIGHTS = "DELETE FROM yawmi.goal_child_weights WHERE outcome = $1"
DELETE_CARD_WEIGHTS = "DELETE FROM yawmi.goal_child_weights WHERE card_id = $1::uuid"
DELETE_OUTCOME = "DELETE FROM yawmi.outcomes WHERE code = $1"
DELETE_CYCLE = "DELETE FROM yawmi.cycles WHERE cycle_no = $1::smallint"
DELETE_CARD = "DELETE FROM yawmi.cards WHERE id = $1::uuid"
DELETE_MILESTONE = "DELETE FROM yawmi.milestones WHERE id = $1::uuid"
DELETE_KPI = "DELETE FROM yawmi.kpis WHERE code = $1"
DELETE_READING = "DELETE FROM yawmi.kpi_readings WHERE id = $1::uuid"
DELETE_REF = "DELETE FROM yawmi.goal_ref_map WHERE old_ref = $1"

_RESTORE = {
    "outcomes": RESTORE_OUTCOME,
    "cycles": RESTORE_CYCLE,
    "cards": RESTORE_CARD,
    "milestones": RESTORE_MILESTONE,
    "kpis": RESTORE_KPI,
    "kpi_readings": RESTORE_READING,
}
_DELETE = {
    "outcomes": DELETE_OUTCOME,
    "cycles": DELETE_CYCLE,
    "cards": DELETE_CARD,
    "milestones": DELETE_MILESTONE,
    "kpis": DELETE_KPI,
    "kpi_readings": DELETE_READING,
}


def _jsonb(value: Any) -> str | None:
    return None if value is None else json.dumps(value, ensure_ascii=False)


def _key(table: str, record_id: str) -> Any:
    """The record id as the table's key parameter."""
    return int(record_id) if table == "cycles" else record_id


def _run_out(row: asyncpg.Record) -> ImportRunOut:
    return ImportRunOut(
        id=row["id"],
        source=row["source"],
        started_at=row["started_at"],
        applied_at=row["applied_at"],
        undone_at=row["undone_at"],
        counts=count_actions(list(row["actions"])),
    )


class AsyncpgImportStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    # -- reads -------------------------------------------------------------

    async def _state(self, conn: asyncpg.Connection) -> LocalState:
        records = {}
        for table, sql in _LOADS.items():
            rows = await conn.fetch(sql)
            records[table] = [engine.local_record(table, dict(r)) for r in rows]
        return LocalState(
            records=records,
            changes=[
                LocalChange(r["target_kind"], r["target_id"], r["field"], r["at"])
                for r in await conn.fetch(LOAD_ACTIVE_CHANGES)
            ],
            applied=[
                AppliedItem(r["table_name"], r["record_id"], r["action"], r["applied_at"])
                for r in await conn.fetch(LOAD_APPLIED_ITEMS)
            ],
            ref_map={
                r["old_ref"]: (r["target_kind"], r["new_ref"])
                for r in await conn.fetch(LOAD_REF_MAP)
            },
            goal_refs=[(r["table_name"], r["ref"]) for r in await conn.fetch(LOAD_GOAL_REFS)],
        )

    async def get_run(self, run_id: UUID) -> ImportRunOut | None:
        row = await self._pool.fetchrow(GET_RUN, run_id, list(DATA_TABLES))
        return None if row is None else _run_out(row)

    async def list_runs(self, limit: int = 20) -> list[ImportRunOut]:
        rows = await self._pool.fetch(LIST_RUNS, limit, list(DATA_TABLES))
        return [_run_out(r) for r in rows]

    # -- preview -----------------------------------------------------------

    async def create_preview(
        self, source: ImportSource, bundle: ImportBundle, now: datetime
    ) -> ImportPreviewOut:
        run_id = uuid4()
        async with self._pool.acquire() as conn, conn.transaction():
            items, warnings = engine.diff_bundle(
                bundle, await self._state(conn), lambda: str(uuid4())
            )
            await conn.execute(INSERT_RUN, run_id, source, now)
            rows = [
                (
                    uuid4(),
                    run_id,
                    i.table_name,
                    i.record_id,
                    i.external_id,
                    i.action,
                    _jsonb(i.incoming_row()),
                    None,
                )
                for i in items
            ]
            rows += [
                (
                    uuid4(),
                    run_id,
                    CHANGES_TABLE,
                    str(uuid4()),
                    None,
                    "insert",
                    _jsonb(engine.edit_incoming_row(e)),
                    None,
                )
                for e in bundle.goal_edits
            ]
            await conn.executemany(INSERT_ITEM, rows)
        return engine.build_preview(run_id, source, now, items, warnings)

    # -- apply -------------------------------------------------------------

    async def apply_run(
        self, run_id: UUID, resolutions: Mapping[str, ConflictResolution], now: datetime
    ) -> ImportRunOut | None:
        try:
            async with self._pool.acquire() as conn, conn.transaction():
                await conn.execute(SERIALIZE)
                run = await conn.fetchrow(LOCK_RUN, run_id)
                if run is None:
                    return None
                engine.check_apply(run["applied_at"], run["undone_at"])
                await self._apply(conn, run_id, dict(resolutions), now)
                await conn.execute(MARK_RUN_APPLIED, run_id, now)
        except asyncpg.ForeignKeyViolationError as exc:
            raise ImportConflictError("a reference of the import no longer exists") from exc
        return await self.get_run(run_id)

    async def _apply(
        self,
        conn: asyncpg.Connection,
        run_id: UUID,
        resolutions: dict[str, ConflictResolution],
        now: datetime,
    ) -> None:
        mine = [dict(r) for r in await conn.fetch(RUN_ITEMS, run_id)]
        for row in mine:
            row["incoming_row"] = json.loads(row["incoming_row"])
        stored = engine.sort_items(
            engine.item_from_incoming(
                r["table_name"], r["record_id"], r["external_id"], r["action"], r["incoming_row"]
            )
            for r in mine
            if r["table_name"] in DATA_TABLES
        )
        # lock every row the run may write before reading the state: a local write that
        # commits meanwhile is waited for, and then seen by the plan check below
        previous_rows = {
            (item.table_name, item.record_id): await conn.fetchval(
                _PREVIOUS[item.table_name], _key(item.table_name, item.record_id)
            )
            for item in stored
            if item.action in ("update", "conflict")
        }
        state = await self._state(conn)
        engine.check_still_holds(stored, state)
        ids = {(r["table_name"], r["record_id"]): r["id"] for r in mine}
        locals_ = {(r.table_name, r.record_id): r for t in DATA_TABLES for r in state.of(t)}
        for item in stored:
            local = locals_.get((item.table_name, item.record_id))
            written, kept = engine.fields_to_write(item, resolutions)
            item_id = ids[(item.table_name, item.record_id)]
            if item.action == "skip":
                await conn.execute(UPDATE_ITEM, item_id, "skip", None)
                continue
            values = engine.merged_values(item, local, written)
            if item.action == "insert" or written:
                await self._write(conn, item, local, values, now)
            await conn.execute(
                UPDATE_APPLIED_ITEM,
                item_id,
                engine.applied_action(item, kept),
                previous_rows.get((item.table_name, item.record_id)),
                _jsonb(engine.applied_values(item.table_name, values)),
            )
        for old_ref, kind, new_ref in engine.ref_map_entries(stored):
            await self._map_ref(conn, run_id, state, old_ref, kind, new_ref, now)
        for row in mine:
            if row["table_name"] == CHANGES_TABLE:
                await self._log_edit(conn, row, now)

    async def _write(
        self,
        conn: asyncpg.Connection,
        item: PlannedItem,
        local: LocalRecord | None,
        values: dict[str, Any],
        now: datetime,
    ) -> None:
        f = {name: from_json(name, value) for name, value in values.items()}
        rid = item.record_id
        table = item.table_name
        if table == "outcomes":
            cols = engine.FIELDS["outcomes"]
            await conn.execute(UPSERT_OUTCOME, rid, *(f[c] for c in cols), now)
        elif table == "cycles":
            cols = engine.FIELDS["cycles"]
            await conn.execute(UPSERT_CYCLE, int(rid), *(f[c] for c in cols), now)
        elif table == "cards":
            external_id = item.external_id if local is None else local.external_id
            await conn.execute(
                UPSERT_CARD,
                rid,
                external_id,
                f["title"],
                f["status"],
                f["target_date"],
                f["next_step"],
                f["why"],
                f["position"],
                now,
            )
            await conn.execute(SET_CARD_OUTCOMES_CLEAR, rid)
            await conn.execute(SET_CARD_OUTCOMES_ADD, rid, f["outcome_codes"])
            await conn.execute(DROP_UNLINKED_WEIGHTS, rid, f["outcome_codes"])
        elif table == "milestones":
            external_id = item.external_id if local is None else local.external_id
            await conn.execute(
                UPSERT_MILESTONE,
                rid,
                external_id,
                f["title"],
                f["outcome_code"],
                f["cycle_no"],
                f["due_date"],
                f["done"],
                f["criterion"],
                f["evidence"],
                now,
            )
            await conn.execute(SET_MILESTONE_CARDS_CLEAR, rid)
            await conn.execute(SET_MILESTONE_CARDS_ADD, rid, f["card_page_ids"])
        elif table == "kpis":
            cols = engine.FIELDS["kpis"]
            await conn.execute(UPSERT_KPI, rid, *(f[c] for c in cols), now)
        else:
            await conn.execute(
                UPSERT_READING, rid, f["kpi_code"], f["reading_date"], f["value"], f["source"], now
            )

    async def _map_ref(
        self,
        conn: asyncpg.Connection,
        run_id: UUID,
        state: LocalState,
        old_ref: str,
        kind: str,
        new_ref: str,
        now: datetime,
    ) -> None:
        current = state.ref_map.get(old_ref)
        if current == (kind, new_ref):
            return
        if current is None:
            await conn.execute(INSERT_REF, old_ref, kind, new_ref, now)
            await conn.execute(
                INSERT_ITEM,
                uuid4(),
                run_id,
                REF_MAP_TABLE,
                old_ref,
                None,
                "insert",
                _jsonb({"target_kind": kind, "new_ref": new_ref}),
                None,
            )
            return
        previous = await conn.fetchval(PREVIOUS_REF, old_ref)
        await conn.execute(UPDATE_REF, old_ref, kind, new_ref)
        await conn.execute(
            INSERT_ITEM,
            uuid4(),
            run_id,
            REF_MAP_TABLE,
            old_ref,
            None,
            "update",
            _jsonb({"target_kind": kind, "new_ref": new_ref}),
            previous,
        )

    async def _log_edit(self, conn: asyncpg.Connection, row: dict[str, Any], now: datetime) -> None:
        edit = row["incoming_row"]["edit"]
        key = (edit["target_kind"], edit["target_ref"], edit["field"])
        new_value = _jsonb(edit["new_value"]) or "null"
        if await conn.fetchval(SAME_CHANGE_ACTIVE, *key, new_value, edit["note"]):
            await conn.execute(UPDATE_ITEM, row["id"], "skip", None)
            return
        await conn.execute(
            INSERT_CHANGE,
            row["record_id"],
            *key,
            _jsonb(edit["old_value"]) or "null",
            new_value,
            edit["note"],
            now,
        )
        await conn.execute(UPDATE_ITEM, row["id"], "insert", None)

    # -- undo --------------------------------------------------------------

    async def undo_run(self, run_id: UUID, now: datetime) -> ImportRunOut | None:
        try:
            async with self._pool.acquire() as conn, conn.transaction():
                await conn.execute(SERIALIZE)
                run = await conn.fetchrow(LOCK_RUN, run_id)
                if run is None:
                    return None
                latest = await conn.fetchval(LATEST_APPLIED_RUN)
                # the rows first (`_moved_since_apply` locks them), then the change log: a goal
                # change that holds a row lock commits before the log is read, so it is seen
                # (R-handover m-12)
                edited = run["applied_at"] is not None and (
                    await self._moved_since_apply(conn, run_id)
                    or bool(await conn.fetchval(EDITED_SINCE, run_id, run["applied_at"]))
                )
                engine.check_undo(run_id, run["applied_at"], run["undone_at"], latest, edited)
                await self._undo(conn, run_id, now)
                await conn.execute(MARK_RUN_UNDONE, run_id, now)
        except asyncpg.ForeignKeyViolationError as exc:
            raise ImportConflictError("rows made since the import refer to its rows") from exc
        return await self.get_run(run_id)

    async def _moved_since_apply(self, conn: asyncpg.Connection, run_id: UUID) -> bool:
        """The value guard: lock every data row the run touched, then compare it with what the
        run left in it (`incoming_row.applied`)."""
        touched = [
            (
                r["table_name"],
                r["record_id"],
                json.loads(r["incoming_row"]).get("applied") if r["incoming_row"] else None,
            )
            for r in await conn.fetch(RUN_ITEMS, run_id)
            if r["table_name"] in DATA_TABLES and r["action"] != "skip"
        ]
        for table, record_id, _ in touched:
            await conn.fetchval(_PREVIOUS[table], _key(table, record_id))
        return engine.moved_since_apply(touched, await self._state(conn))

    async def _undo(self, conn: asyncpg.Connection, run_id: UUID, now: datetime) -> None:
        mine = await conn.fetch(RUN_ITEMS, run_id)
        for i in mine:
            table = i["table_name"]
            if table in DATA_TABLES and i["action"] in ("update", "conflict"):
                key = _key(table, i["record_id"])
                await conn.execute(_RESTORE[table], key, i["previous_row"])
                if table == "cards":
                    await conn.execute(SET_CARD_OUTCOMES_CLEAR, key)
                    await conn.execute(RESTORE_CARD_OUTCOMES, key, i["previous_row"])
                elif table == "milestones":
                    await conn.execute(SET_MILESTONE_CARDS_CLEAR, key)
                    await conn.execute(RESTORE_MILESTONE_CARDS, key, i["previous_row"])
        for table in reversed(DATA_TABLES):
            for i in mine:
                if i["table_name"] == table and i["action"] == "insert":
                    key = _key(table, i["record_id"])
                    if table == "cards":
                        await conn.execute(DELETE_CARD_WEIGHTS, key)
                        await conn.execute(SET_CARD_OUTCOMES_CLEAR, key)
                    elif table == "milestones":
                        await conn.execute(SET_MILESTONE_CARDS_CLEAR, key)
                    elif table == "outcomes":
                        await conn.execute(DELETE_OUTCOME_WEIGHTS, key)
                    await conn.execute(_DELETE[table], key)
        note = UNDO_NOTE.format(day=day_of(now).isoformat())
        for i in mine:
            if i["table_name"] == REF_MAP_TABLE:
                if i["action"] == "insert":
                    await conn.execute(DELETE_REF, i["record_id"])
                else:
                    await conn.execute(RESTORE_REF, i["record_id"], i["previous_row"])
            elif i["table_name"] == CHANGES_TABLE and i["action"] == "insert":
                await conn.execute(UNDO_CHANGE, i["record_id"], now, note)
