"""In-memory `ImportStore`: for tests and local experiments, never production.

It keeps its own copy of the local tables of migration 0004 (rows as dicts with the same
columns), the change log and the runs, and decides through the same functions of `engine.py`
as the Postgres store: the same matching, conflicts, warnings, stale-preview check, undo guard
and restore. The foreign keys of 0004 are checked where a write or an undo could break them,
and a failed apply or undo leaves every table as it was (the state is copied first).

Its public attributes are its tables; a test seeds them directly (`goal_changes`, `goal_refs`).
"""

import copy
from collections.abc import Mapping
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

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

_STATE = (
    "outcomes",
    "cycles",
    "cards",
    "card_outcomes",
    "milestones",
    "milestone_cards",
    "kpis",
    "kpi_readings",
    "goal_ref_map",
    "goal_changes",
    "runs",
    "items",
)


class InMemoryImportStore:
    def __init__(self) -> None:
        self.outcomes: dict[str, dict[str, Any]] = {}
        self.cycles: dict[int, dict[str, Any]] = {}
        self.cards: dict[UUID, dict[str, Any]] = {}
        self.card_outcomes: set[tuple[UUID, str]] = set()
        self.milestones: dict[UUID, dict[str, Any]] = {}
        self.milestone_cards: set[tuple[UUID, UUID]] = set()
        self.kpis: dict[str, dict[str, Any]] = {}
        self.kpi_readings: dict[UUID, dict[str, Any]] = {}
        self.goal_ref_map: dict[str, dict[str, Any]] = {}
        self.goal_changes: list[dict[str, Any]] = []
        self.goal_refs: list[tuple[str, str]] = []  # (table, goal ref) of habits, tasks, ...
        self.runs: dict[UUID, dict[str, Any]] = {}
        self.items: list[dict[str, Any]] = []

    # -- reads -------------------------------------------------------------

    def data_tables(self) -> dict[str, list[dict[str, Any]]]:
        """Every local data table, rows sorted by key (relations as rows)."""
        return {
            "outcomes": [self.outcomes[k] for k in sorted(self.outcomes)],
            "cycles": [self.cycles[k] for k in sorted(self.cycles)],
            "cards": [self.cards[k] for k in sorted(self.cards)],
            "card_outcomes": [{"card_id": c, "outcome": o} for c, o in sorted(self.card_outcomes)],
            "milestones": [self.milestones[k] for k in sorted(self.milestones)],
            "milestone_cards": [
                {"milestone_id": m, "card_id": c} for m, c in sorted(self.milestone_cards)
            ],
            "kpis": [self.kpis[k] for k in sorted(self.kpis)],
            "kpi_readings": [self.kpi_readings[k] for k in sorted(self.kpi_readings)],
            "goal_ref_map": [self.goal_ref_map[k] for k in sorted(self.goal_ref_map)],
        }

    def _page_id(self, card_id: UUID) -> str:
        card = self.cards[card_id]
        return str(card["external_id"] or card_id)

    def _raw(self, table: str) -> list[dict[str, Any]]:
        if table == "outcomes":
            return list(self.outcomes.values())
        if table == "cycles":
            return list(self.cycles.values())
        if table == "cards":
            return [
                {**row, "outcome_codes": [o for c, o in self.card_outcomes if c == card_id]}
                for card_id, row in self.cards.items()
            ]
        if table == "milestones":
            return [
                {
                    **row,
                    "outcome_code": row["outcome"],
                    "card_page_ids": [
                        self._page_id(c) for m, c in self.milestone_cards if m == m_id
                    ],
                }
                for m_id, row in self.milestones.items()
            ]
        if table == "kpis":
            return list(self.kpis.values())
        return list(self.kpi_readings.values())

    def _state(self) -> LocalState:
        applied = {r["id"]: r for r in self.runs.values() if r["applied_at"] and not r["undone_at"]}
        return LocalState(
            records={t: [engine.local_record(t, raw) for raw in self._raw(t)] for t in DATA_TABLES},
            changes=[
                LocalChange(c["target_kind"], c["target_id"], c["field"], c["at"])
                for c in self.goal_changes
                if c["undone_at"] is None
            ],
            applied=[
                AppliedItem(
                    i["table_name"], i["record_id"], i["action"], applied[i["run_id"]]["applied_at"]
                )
                for i in self.items
                if i["run_id"] in applied
            ],
            ref_map={k: (v["target_kind"], v["new_ref"]) for k, v in self.goal_ref_map.items()},
            goal_refs=list(self.goal_refs),
        )

    def _run_out(self, run: dict[str, Any]) -> ImportRunOut:
        actions = [
            i["action"]
            for i in self.items
            if i["run_id"] == run["id"] and i["table_name"] in DATA_TABLES
        ]
        return ImportRunOut(**run, counts=count_actions(actions))

    async def get_run(self, run_id: UUID) -> ImportRunOut | None:
        run = self.runs.get(run_id)
        return None if run is None else self._run_out(run)

    async def list_runs(self, limit: int = 20) -> list[ImportRunOut]:
        runs = sorted(self.runs.values(), key=lambda r: (r["started_at"], r["id"]), reverse=True)
        return [self._run_out(r) for r in runs[:limit]]

    # -- preview -----------------------------------------------------------

    async def create_preview(
        self, source: ImportSource, bundle: ImportBundle, now: datetime
    ) -> ImportPreviewOut:
        items, warnings = engine.diff_bundle(bundle, self._state(), lambda: str(uuid4()))
        run_id = uuid4()
        self.runs[run_id] = {
            "id": run_id,
            "source": source,
            "started_at": now,
            "applied_at": None,
            "undone_at": None,
        }
        for item in items:
            self._add_item(
                run_id,
                item.table_name,
                item.record_id,
                item.external_id,
                item.action,
                item.incoming_row(),
            )
        for edit in bundle.goal_edits:
            self._add_item(
                run_id, CHANGES_TABLE, str(uuid4()), None, "insert", engine.edit_incoming_row(edit)
            )
        return engine.build_preview(run_id, source, now, items, warnings)

    def _add_item(
        self,
        run_id: UUID,
        table: str,
        record_id: str,
        external_id: str | None,
        action: str,
        incoming_row: Any,
        previous_row: Any = None,
    ) -> dict[str, Any]:
        item = {
            "id": uuid4(),
            "run_id": run_id,
            "table_name": table,
            "record_id": record_id,
            "external_id": external_id,
            "action": action,
            "incoming_row": incoming_row,
            "previous_row": previous_row,
        }
        self.items.append(item)
        return item

    # -- apply -------------------------------------------------------------

    async def apply_run(
        self, run_id: UUID, resolutions: Mapping[str, ConflictResolution], now: datetime
    ) -> ImportRunOut | None:
        run = self.runs.get(run_id)
        if run is None:
            return None
        engine.check_apply(run["applied_at"], run["undone_at"])
        saved = {name: copy.deepcopy(getattr(self, name)) for name in _STATE}
        try:
            self._apply(run, dict(resolutions), now)
        except BaseException:
            for name, value in saved.items():
                setattr(self, name, value)
            raise
        return self._run_out(self.runs[run_id])

    def _apply(
        self, run: dict[str, Any], resolutions: dict[str, ConflictResolution], now: datetime
    ) -> None:
        mine = [i for i in self.items if i["run_id"] == run["id"]]
        stored = engine.sort_items(
            engine.item_from_incoming(
                i["table_name"], i["record_id"], i["external_id"], i["action"], i["incoming_row"]
            )
            for i in mine
            if i["table_name"] in DATA_TABLES
        )
        state = self._state()
        engine.check_still_holds(stored, state)
        rows = {(i["table_name"], i["record_id"]): i for i in mine}
        locals_ = {(r.table_name, r.record_id): r for t in DATA_TABLES for r in state.of(t)}
        for item in stored:
            local = locals_.get((item.table_name, item.record_id))
            written, kept = engine.fields_to_write(item, resolutions)
            row = rows[(item.table_name, item.record_id)]
            row["action"] = engine.applied_action(item, kept)
            if item.action == "skip":
                continue
            if item.action != "insert":
                row["previous_row"] = self._previous(item.table_name, item.record_id)
            values = engine.merged_values(item, local, written)
            if item.action == "insert" or written:
                self._write(item, local, values, now)
            row["incoming_row"] = {
                **row["incoming_row"],
                "applied": engine.applied_values(item.table_name, values),
            }
        for old_ref, kind, new_ref in engine.ref_map_entries(stored):
            self._map_ref(run["id"], old_ref, kind, new_ref, now)
        for i in mine:
            if i["table_name"] == CHANGES_TABLE:
                self._log_edit(i, now)
        run["applied_at"] = now

    def _previous(self, table: str, record_id: str) -> dict[str, Any]:
        if table == "outcomes":
            return copy.deepcopy(self.outcomes[record_id])
        if table == "cycles":
            return copy.deepcopy(self.cycles[int(record_id)])
        if table == "cards":
            key = UUID(record_id)
            codes = sorted(o for c, o in self.card_outcomes if c == key)
            return {**copy.deepcopy(self.cards[key]), "outcome_codes": codes}
        if table == "milestones":
            key = UUID(record_id)
            cards = sorted(str(c) for m, c in self.milestone_cards if m == key)
            return {**copy.deepcopy(self.milestones[key]), "card_ids": cards}
        if table == "kpis":
            return copy.deepcopy(self.kpis[record_id])
        return copy.deepcopy(self.kpi_readings[UUID(record_id)])

    def _write(
        self, item: PlannedItem, local: LocalRecord | None, v: dict[str, Any], now: datetime
    ) -> None:
        table = item.table_name
        f = {name: from_json(name, value) for name, value in v.items()}
        if table == "outcomes":
            self.outcomes[item.record_id] = {
                "code": item.record_id,
                **{k: f[k] for k in engine.FIELDS["outcomes"]},
                "updated_at": now,
            }
        elif table == "cycles":
            no = int(item.record_id)
            self.cycles[no] = {
                "cycle_no": no,
                **{k: f[k] for k in engine.FIELDS["cycles"]},
                "updated_at": now,
            }
        elif table == "cards":
            key = UUID(item.record_id)
            plain = [k for k in engine.FIELDS["cards"] if k != "outcome_codes"]
            self.cards[key] = {
                "id": key,
                **{k: f[k] for k in plain},
                "external_id": item.external_id if local is None else local.external_id,
                "updated_at": now,
            }
            self.card_outcomes = {(c, o) for c, o in self.card_outcomes if c != key}
            self.card_outcomes |= {(key, code) for code in f["outcome_codes"]}
        elif table == "milestones":
            key = UUID(item.record_id)
            old = self.milestones.get(key)
            done_at = old["done_at"] if old else None
            if old is None or old["done"] != f["done"]:
                done_at = now if f["done"] else None
            self.milestones[key] = {
                "id": key,
                "title": f["title"],
                "outcome": f["outcome_code"],
                "cycle_no": f["cycle_no"],
                "due_date": f["due_date"],
                "done": f["done"],
                "done_at": done_at,
                "criterion": f["criterion"],
                "evidence": f["evidence"],
                "external_id": item.external_id if local is None else local.external_id,
                "updated_at": now,
            }
            pages = set(f["card_page_ids"])
            self.milestone_cards = {(m, c) for m, c in self.milestone_cards if m != key}
            self.milestone_cards |= {(key, c) for c in self.cards if self._page_id(c) in pages}
        elif table == "kpis":
            self.kpis[item.record_id] = {
                "code": item.record_id,
                **{k: f[k] for k in engine.FIELDS["kpis"]},
                "updated_at": now,
            }
        else:
            key = UUID(item.record_id)
            old = self.kpi_readings.get(key)
            self.kpi_readings[key] = {
                "id": key,
                "kpi_code": f["kpi_code"],
                "reading_date": f["reading_date"],
                "value": f["value"],
                "source": f["source"],
                "note": old["note"] if old else None,
                "created_at": old["created_at"] if old else now,
            }
        self._check_references(item)

    def _check_references(self, item: PlannedItem) -> None:
        """The foreign keys of 0004 for the row just written."""
        table, rid = item.table_name, item.record_id
        missing = False
        if table == "cards":
            missing = any(c == UUID(rid) and o not in self.outcomes for c, o in self.card_outcomes)
        elif table == "milestones":
            row = self.milestones[UUID(rid)]
            missing = (row["outcome"] is not None and row["outcome"] not in self.outcomes) or (
                row["cycle_no"] is not None and row["cycle_no"] not in self.cycles
            )
        elif table == "kpis":
            goal = self.kpis[rid]["goal_code"]
            missing = goal is not None and goal not in self.outcomes
        elif table == "kpi_readings":
            missing = self.kpi_readings[UUID(rid)]["kpi_code"] not in self.kpis
        if missing:
            raise ImportConflictError(f"a reference of {table} {rid} no longer exists")

    def _map_ref(self, run_id: UUID, old_ref: str, kind: str, new_ref: str, now: datetime) -> None:
        current = self.goal_ref_map.get(old_ref)
        wanted = {"target_kind": kind, "new_ref": new_ref}
        if current is not None and (current["target_kind"], current["new_ref"]) == (kind, new_ref):
            return
        if current is None:
            self.goal_ref_map[old_ref] = {
                "old_ref": old_ref,
                "target_kind": kind,
                "new_ref": new_ref,
                "created_at": now,
            }
            self._add_item(run_id, REF_MAP_TABLE, old_ref, None, "insert", wanted)
            return
        previous = copy.deepcopy(current)
        current.update(target_kind=kind, new_ref=new_ref)
        self._add_item(run_id, REF_MAP_TABLE, old_ref, None, "update", wanted, previous)

    def _log_edit(self, item: dict[str, Any], now: datetime) -> None:
        edit = item["incoming_row"]["edit"]
        exists = any(
            (c["target_kind"], c["target_id"], c["field"], c["new_value"], c["note"])
            == (
                edit["target_kind"],
                edit["target_ref"],
                edit["field"],
                edit["new_value"],
                edit["note"],
            )
            and c["undone_at"] is None
            for c in self.goal_changes
        )
        if exists:
            item["action"] = "skip"
            return
        self.goal_changes.append(
            {
                "id": UUID(item["record_id"]),
                "target_kind": edit["target_kind"],
                "target_id": edit["target_ref"],
                "field": edit["field"],
                "old_value": edit["old_value"],
                "new_value": edit["new_value"],
                "note": edit["note"],
                "at": now,
                "undone_at": None,
            }
        )

    # -- undo --------------------------------------------------------------

    async def undo_run(self, run_id: UUID, now: datetime) -> ImportRunOut | None:
        run = self.runs.get(run_id)
        if run is None:
            return None
        mine = [i for i in self.items if i["run_id"] == run_id]
        latest = max(
            (r for r in self.runs.values() if r["applied_at"] and not r["undone_at"]),
            key=lambda r: (r["applied_at"], r["started_at"], r["id"]),
            default=None,
        )
        touched = [
            (i["table_name"], i["record_id"], i["external_id"])
            for i in mine
            if i["action"] != "skip"
        ]
        changes = [(c["target_kind"], c["target_id"], c["at"]) for c in self.goal_changes]
        applied = [
            (i["table_name"], i["record_id"], (i["incoming_row"] or {}).get("applied"))
            for i in mine
            if i["table_name"] in DATA_TABLES and i["action"] != "skip"
        ]
        engine.check_undo(
            run_id,
            run["applied_at"],
            run["undone_at"],
            None if latest is None else latest["id"],
            run["applied_at"] is not None
            and (
                engine.edited_since(touched, changes, run["applied_at"])
                or engine.moved_since_apply(applied, self._state())
            ),
        )
        saved = {name: copy.deepcopy(getattr(self, name)) for name in _STATE}
        try:
            self._undo(mine, now)
        except BaseException:
            for name, value in saved.items():
                setattr(self, name, value)
            raise
        self.runs[run_id]["undone_at"] = now
        return self._run_out(self.runs[run_id])

    def _undo(self, mine: list[dict[str, Any]], now: datetime) -> None:
        for i in mine:
            if i["table_name"] in DATA_TABLES and i["action"] in ("update", "conflict"):
                self._restore(i["table_name"], i["record_id"], i["previous_row"])
        for table in reversed(DATA_TABLES):
            for i in mine:
                if i["table_name"] == table and i["action"] == "insert":
                    self._delete(table, i["record_id"])
        for i in mine:
            if i["table_name"] == REF_MAP_TABLE:
                if i["action"] == "insert":
                    del self.goal_ref_map[i["record_id"]]
                else:
                    self.goal_ref_map[i["record_id"]] = copy.deepcopy(i["previous_row"])
            elif i["table_name"] == CHANGES_TABLE and i["action"] == "insert":
                for c in self.goal_changes:
                    if c["id"] == UUID(i["record_id"]) and c["undone_at"] is None:
                        c["undone_at"] = now
                        c["note"] += UNDO_NOTE.format(day=day_of(now).isoformat())

    def _restore(self, table: str, record_id: str, previous: dict[str, Any]) -> None:
        row = copy.deepcopy(previous)
        if table == "outcomes":
            self.outcomes[record_id] = row
        elif table == "cycles":
            self.cycles[int(record_id)] = row
        elif table == "cards":
            key = UUID(record_id)
            codes = row.pop("outcome_codes")
            self.cards[key] = row
            self.card_outcomes = {(c, o) for c, o in self.card_outcomes if c != key}
            self.card_outcomes |= {(key, o) for o in codes}
        elif table == "milestones":
            key = UUID(record_id)
            cards = row.pop("card_ids")
            self.milestones[key] = row
            self.milestone_cards = {(m, c) for m, c in self.milestone_cards if m != key}
            self.milestone_cards |= {(key, UUID(c)) for c in cards}
        elif table == "kpis":
            self.kpis[record_id] = row
        else:
            self.kpi_readings[UUID(record_id)] = row

    def _delete(self, table: str, record_id: str) -> None:
        """Delete an inserted row; `ImportConflictError` if a row made since refers to it."""
        blocked = False
        if table == "outcomes":
            blocked = (
                any(o == record_id for _, o in self.card_outcomes)
                or any(m["outcome"] == record_id for m in self.milestones.values())
                or any(k["goal_code"] == record_id for k in self.kpis.values())
            )
            if not blocked:
                del self.outcomes[record_id]
        elif table == "cycles":
            no = int(record_id)
            blocked = any(m["cycle_no"] == no for m in self.milestones.values())
            if not blocked:
                del self.cycles[no]
        elif table == "cards":
            key = UUID(record_id)
            blocked = any(c == key for _, c in self.milestone_cards)
            if not blocked:
                self.card_outcomes = {(c, o) for c, o in self.card_outcomes if c != key}
                del self.cards[key]
        elif table == "milestones":
            key = UUID(record_id)
            self.milestone_cards = {(m, c) for m, c in self.milestone_cards if m != key}
            del self.milestones[key]
        elif table == "kpis":
            blocked = any(r["kpi_code"] == record_id for r in self.kpi_readings.values())
            if not blocked:
                del self.kpis[record_id]
        else:
            del self.kpi_readings[UUID(record_id)]
        if blocked:
            raise ImportConflictError(f"rows made since the import refer to {table} {record_id}")
