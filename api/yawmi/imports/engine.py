"""The pure part of an import: matching, the diff, conflicts, warnings and the preview.

Nothing here reads or writes a database: a store loads the local tables into a `LocalState`,
calls `diff_bundle`, and writes what the `PlannedItem`s say. Both stores (`store.py` and
`memory.py`) go through these functions, so they decide alike.

Values are compared in their JSON form (`to_json`): a day as ISO text, a number as the text of
its `Decimal` (compared as a number), a relation as a sorted list. The field names of outcomes,
cards and milestones are those of `yawmi.goal_changes` (`outcome_code`, `card_page_ids`, ...),
so a local change and an imported value meet on the same name.

Matching: an outcome by its external id, else its code; a card or a milestone by its external
id; a cycle by its number; a KPI by its code; a reading by `(kpi_code, reading_date, source)`.

A changed field of an outcome, a card or a milestone is a conflict when it was edited here: an
active `goal_changes` row of that target (by its local key or its external id) and field, later
than the last applied, not undone, import of that record that did not leave it in conflict. A
conflict kept local therefore stays a conflict on the next import until it is resolved, rather
than being overwritten silently.
"""

import json
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from yawmi.imports.models import (
    ConflictResolution,
    ImportBundle,
    ImportConflictError,
    ImportGoalEdit,
    ImportPreviewItem,
    ImportPreviewOut,
    ImportSource,
    ImportTable,
    ImportWarning,
    ImportWarningCode,
    PreviewAction,
    count_actions,
)

# the order records are written in (parents first); undo deletes in the reverse order
DATA_TABLES: tuple[ImportTable, ...] = (
    "cycles",
    "outcomes",
    "cards",
    "milestones",
    "kpis",
    "kpi_readings",
)
TARGET_KINDS: dict[str, str] = {"outcomes": "outcome", "cards": "card", "milestones": "milestone"}
REF_MAP_TABLE = "goal_ref_map"
CHANGES_TABLE = "goal_changes"

FIELDS: dict[str, tuple[str, ...]] = {
    "outcomes": (
        "title",
        "track",
        "target_date",
        "acceptance",
        "status",
        "domain",
        "position",
        "external_id",
    ),
    "cycles": ("stage_no", "start_date", "end_date", "review_start", "review_end", "theme", "gate"),
    "cards": ("title", "status", "target_date", "next_step", "why", "position", "outcome_codes"),
    "milestones": (
        "title",
        "outcome_code",
        "cycle_no",
        "due_date",
        "done",
        "criterion",
        "evidence",
        "card_page_ids",
    ),
    "kpis": (
        "name",
        "unit",
        "direction",
        "target",
        "target_low",
        "target_high",
        "frequency",
        "goal_code",
    ),
    "kpi_readings": ("value",),
}
DATE_FIELDS = frozenset(
    {"target_date", "start_date", "end_date", "review_start", "review_end", "due_date"}
    | {"reading_date"}
)
NUMERIC_FIELDS = frozenset({"target", "target_low", "target_high", "value"})
LIST_FIELDS = frozenset({"outcome_codes", "card_page_ids"})

TABLE_LABELS = {
    "habits": "العادات",
    "goal_tasks": "مهام الأهداف",
    "indicators": "المؤشرات",
    "focus_plans": "خطط التركيز",
    "cards": "البطاقات",
    "milestones": "المحطات",
    "kpis": "المؤشرات الرقمية",
    "kpi_readings": "قراءات المؤشرات",
}

JsonValue = Any  # str | int | bool | list[str] | None


# ---------------------------------------------------------------------------
# Values
# ---------------------------------------------------------------------------


def to_json(name: str, value: object) -> JsonValue:
    """The JSON form of a field value."""
    if value is None:
        return None
    if name in LIST_FIELDS:
        return sorted(str(v) for v in cast(Iterable[object], value))
    if isinstance(value, date | datetime):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, UUID):
        return str(value)
    return value


def from_json(name: str, value: JsonValue) -> object:
    """A field value back from its JSON form, as the database column takes it."""
    if value is None:
        return None
    if name in DATE_FIELDS:
        return date.fromisoformat(value)
    if name in NUMERIC_FIELDS:
        return Decimal(value)
    return value


def same(name: str, a: JsonValue, b: JsonValue) -> bool:
    if name in NUMERIC_FIELDS and a is not None and b is not None:
        return Decimal(a) == Decimal(b)
    return bool(a == b)


# ---------------------------------------------------------------------------
# Local state
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class LocalRecord:
    table_name: str
    record_id: str
    external_id: str | None
    key: str
    values: dict[str, JsonValue]


@dataclass(frozen=True)
class LocalChange:
    """An active (not undone) row of `yawmi.goal_changes`."""

    target_kind: str
    target_id: str
    field: str
    at: datetime


@dataclass(frozen=True)
class AppliedItem:
    """An item of an applied, not undone, run."""

    table_name: str
    record_id: str
    action: str
    applied_at: datetime


@dataclass
class LocalState:
    records: dict[str, list[LocalRecord]] = field(default_factory=dict)
    changes: list[LocalChange] = field(default_factory=list)
    applied: list[AppliedItem] = field(default_factory=list)
    ref_map: dict[str, tuple[str, str]] = field(default_factory=dict)
    goal_refs: list[tuple[str, str]] = field(default_factory=list)  # (table, goal ref)

    def of(self, table: str) -> list[LocalRecord]:
        return self.records.get(table, [])


def match_key(table: str, row: dict[str, Any]) -> str:
    """The key a record of the bundle (or a local row) is matched on, as text."""
    if table == "outcomes" or table == "kpis":
        return str(row["code"])
    if table == "cycles":
        return str(row["cycle_no"])
    if table == "kpi_readings":
        return f"{row['kpi_code']}|{to_json('reading_date', row['reading_date'])}|{row['source']}"
    return str(row["external_id"])


def local_record(table: str, raw: dict[str, Any]) -> LocalRecord:
    """A local row (its columns, plus `outcome_codes` / `card_page_ids` of a card / milestone)
    as the engine compares it."""
    values = {name: to_json(name, raw[name]) for name in FIELDS[table]}
    if table in ("outcomes", "kpis"):
        record_id = str(raw["code"])
    elif table == "cycles":
        record_id = str(raw["cycle_no"])
    else:
        record_id = str(raw["id"])
    external_id = raw.get("external_id")
    key = record_id if table in ("cards", "milestones") and external_id is None else None
    return LocalRecord(
        table_name=table,
        record_id=record_id,
        external_id=external_id,
        key=key if key is not None else match_key(table, raw),
        values=values,
    )


# ---------------------------------------------------------------------------
# Normalizing the bundle: references resolved, warnings collected
# ---------------------------------------------------------------------------


@dataclass
class _Warnings:
    items: list[ImportWarning] = field(default_factory=list)
    seen: set[tuple[str, str, str | None, str]] = field(default_factory=set)

    def add(self, code: ImportWarningCode, table: str, record: str | None, ref: str) -> None:
        if (code, table, record, ref) in self.seen:
            return
        self.seen.add((code, table, record, ref))
        self.items.append(
            ImportWarning(
                code=code, table_name=table, record=record, ref=ref, message=_message(code, ref)
            )
        )


def _message(code: ImportWarningCode, ref: str) -> str:
    return {
        "unmatched_goal_ref": f"مرجع هدف لا يقابله مخرج ولا بطاقة ولا محطة: {ref}",
        "missing_card_ref": f"بطاقة غير موجودة تشير إليها محطة: {ref}",
        "missing_outcome_ref": f"مخرج غير موجود يشار إليه: {ref}",
        "missing_cycle_ref": f"دورة غير موجودة يشار إليها: {ref}",
        "missing_kpi_ref": f"مؤشر غير موجود لقراءة: {ref}",
    }[code]


def normalize_bundle(
    bundle: ImportBundle, state: LocalState
) -> tuple[dict[str, list[dict[str, JsonValue]]], list[ImportWarning]]:
    """The bundle's records as JSON rows, every reference checked against the bundle and the
    local tables: one that matches nothing is dropped (a relation) or emptied (a single
    reference), with a warning; a reading of an unknown KPI is left out."""
    warnings = _Warnings()
    outcomes = {o.code for o in bundle.outcomes} | {r.record_id for r in state.of("outcomes")}
    cycles = {c.cycle_no for c in bundle.cycles} | {int(r.record_id) for r in state.of("cycles")}
    cards = {c.external_id for c in bundle.cards} | {r.key for r in state.of("cards")}
    kpis = {k.code for k in bundle.kpis} | {r.record_id for r in state.of("kpis")}
    rows: dict[str, list[dict[str, JsonValue]]] = {table: [] for table in DATA_TABLES}

    def dump(model: Any) -> dict[str, JsonValue]:
        return {name: to_json(name, value) for name, value in model.model_dump().items()}

    for o in bundle.outcomes:
        rows["outcomes"].append(dump(o))
    for c in bundle.cycles:
        rows["cycles"].append(dump(c))
    for card in bundle.cards:
        row = dump(card)
        for code in card.outcome_codes:
            if code not in outcomes:
                warnings.add("missing_outcome_ref", "cards", card.external_id, code)
        row["outcome_codes"] = sorted({c for c in card.outcome_codes if c in outcomes})
        rows["cards"].append(row)
    for m in bundle.milestones:
        row = dump(m)
        del row["card_external_ids"]
        if m.outcome_code is not None and m.outcome_code not in outcomes:
            warnings.add("missing_outcome_ref", "milestones", m.external_id, m.outcome_code)
            row["outcome_code"] = None
        if m.cycle_no is not None and m.cycle_no not in cycles:
            warnings.add("missing_cycle_ref", "milestones", m.external_id, str(m.cycle_no))
            row["cycle_no"] = None
        for ref in m.card_external_ids:
            if ref not in cards:
                warnings.add("missing_card_ref", "milestones", m.external_id, ref)
        row["card_page_ids"] = sorted({c for c in m.card_external_ids if c in cards})
        rows["milestones"].append(row)
    for k in bundle.kpis:
        row = dump(k)
        if k.goal_code is not None and k.goal_code not in outcomes:
            warnings.add("missing_outcome_ref", "kpis", k.code, k.goal_code)
            row["goal_code"] = None
        rows["kpis"].append(row)
    for r in bundle.kpi_readings:
        if r.kpi_code not in kpis:
            warnings.add("missing_kpi_ref", "kpi_readings", None, r.kpi_code)
            continue
        rows["kpi_readings"].append(dump(r))

    known = (
        outcomes
        | {o.external_id for o in bundle.outcomes if o.external_id}
        | {r.external_id for r in state.of("outcomes") if r.external_id}
        | cards
        | {r.record_id for r in state.of("cards")}
        | {m.external_id for m in bundle.milestones}
        | {r.key for r in state.of("milestones")}
        | {r.record_id for r in state.of("milestones")}
        | set(state.ref_map)
    )
    for table, ref in state.goal_refs:
        if ref not in known:
            warnings.add("unmatched_goal_ref", table, None, ref)
    return rows, warnings.items


# ---------------------------------------------------------------------------
# The plan: one item per record
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class PlannedItem:
    table_name: str
    record_id: str
    external_id: str | None
    key: str
    action: PreviewAction
    incoming: dict[str, JsonValue]
    changed_fields: tuple[str, ...]
    conflict_fields: tuple[str, ...]

    def signature(self) -> tuple[object, ...]:
        """What must still hold when the run is applied (an insert's new key aside)."""
        return (
            self.table_name,
            self.key,
            self.action,
            None if self.action == "insert" else self.record_id,
            json.dumps(self.incoming, sort_keys=True, ensure_ascii=False),
            self.changed_fields,
            self.conflict_fields,
        )

    def incoming_row(self) -> dict[str, Any]:
        """What the run writes for this record, as stored at preview (`import_items.incoming_row`):
        the values, and the match key, changed fields and conflicts the plan found."""
        return {
            "key": self.key,
            "values": self.incoming,
            "changed": list(self.changed_fields),
            "conflicts": list(self.conflict_fields),
        }


def item_from_incoming(
    table: str, record_id: str, external_id: str | None, action: str, stored: dict[str, Any]
) -> PlannedItem:
    """A planned item back from its stored `incoming_row`."""
    return PlannedItem(
        table_name=table,
        record_id=record_id,
        external_id=external_id,
        key=stored["key"],
        action=cast(PreviewAction, action),
        incoming=stored["values"],
        changed_fields=tuple(stored["changed"]),
        conflict_fields=tuple(stored["conflicts"]),
    )


def synced_at(state: LocalState, table: str, record_id: str) -> datetime | None:
    """When the record was last imported without leaving a conflict (applied, not undone)."""
    times = [
        a.applied_at
        for a in state.applied
        if a.table_name == table and a.record_id == record_id and a.action != "conflict"
    ]
    return max(times, default=None)


def detect_conflicts(
    target_kind: str,
    target_ids: Iterable[str | None],
    changed_fields: Sequence[str],
    changes: Sequence[LocalChange],
    since: datetime | None,
) -> list[str]:
    """The changed fields edited here: an active change of the target (by any of its ids) and
    field, later than `since` (any, if the record was never imported)."""
    ids = {i for i in target_ids if i is not None}
    edited = {
        c.field
        for c in changes
        if c.target_kind == target_kind and c.target_id in ids and (since is None or c.at > since)
    }
    return [f for f in changed_fields if f in edited]


def _new_record_id(table: str, row: dict[str, JsonValue], new_id: Callable[[], str]) -> str:
    if table in ("outcomes", "kpis"):
        return str(row["code"])
    if table == "cycles":
        return str(row["cycle_no"])
    return new_id()


def _find(table: str, row: dict[str, JsonValue], state: LocalState) -> LocalRecord | None:
    records = state.of(table)
    if table == "outcomes" and row.get("external_id"):
        found = next((r for r in records if r.external_id == row["external_id"]), None)
        if found is not None:
            return found
    key = match_key(table, row)
    return next((r for r in records if r.key == key), None)


def plan(
    rows: dict[str, list[dict[str, JsonValue]]],
    state: LocalState,
    new_id: Callable[[], str],
) -> list[PlannedItem]:
    """One item per record: insert, update, skip (all fields equal) or conflict."""
    items: list[PlannedItem] = []
    for table in DATA_TABLES:
        for row in rows.get(table, []):
            key = match_key(table, row)
            external_id = row.get("external_id") if table in TARGET_KINDS else None
            local = _find(table, row, state)
            if local is None:
                items.append(
                    PlannedItem(
                        table_name=table,
                        record_id=_new_record_id(table, row, new_id),
                        external_id=external_id or (key if table == "outcomes" else None),
                        key=key,
                        action="insert",
                        incoming=row,
                        changed_fields=tuple(sorted(FIELDS[table])),
                        conflict_fields=(),
                    )
                )
                continue
            changed = sorted(f for f in FIELDS[table] if not same(f, row[f], local.values[f]))
            conflicts: list[str] = []
            if changed and table in TARGET_KINDS:
                conflicts = detect_conflicts(
                    TARGET_KINDS[table],
                    (local.record_id, local.external_id),
                    changed,
                    state.changes,
                    synced_at(state, table, local.record_id),
                )
            action: PreviewAction = "skip"
            if conflicts:
                action = "conflict"
            elif changed:
                action = "update"
            items.append(
                PlannedItem(
                    table_name=table,
                    record_id=local.record_id,
                    external_id=external_id or (key if table == "outcomes" else None),
                    key=key,
                    action=action,
                    incoming=row,
                    changed_fields=tuple(changed),
                    conflict_fields=tuple(conflicts),
                )
            )
    return items


def diff_bundle(
    bundle: ImportBundle, state: LocalState, new_id: Callable[[], str]
) -> tuple[list[PlannedItem], list[ImportWarning]]:
    """The plan of a bundle against the local state, and its warnings."""
    rows, warnings = normalize_bundle(bundle, state)
    return plan(rows, state, new_id), warnings


def replan(stored: Sequence[PlannedItem], state: LocalState) -> list[PlannedItem]:
    """The plan of the stored items' records against the state now (to apply a preview)."""
    rows: dict[str, list[dict[str, JsonValue]]] = {table: [] for table in DATA_TABLES}
    for item in stored:
        rows[item.table_name].append(item.incoming)
    return plan(rows, state, lambda: "")


def check_still_holds(stored: Sequence[PlannedItem], state: LocalState) -> None:
    """`ImportConflictError` unless the preview's plan is still the plan now."""
    now = [i.signature() for i in replan(stored, state)]
    if now != [i.signature() for i in stored]:
        raise ImportConflictError("stale preview: the local goals changed since it was made")


def build_preview(
    run_id: UUID,
    source: ImportSource,
    started_at: datetime,
    items: Sequence[PlannedItem],
    warnings: Sequence[ImportWarning],
) -> ImportPreviewOut:
    return ImportPreviewOut(
        run_id=run_id,
        source=source,
        started_at=started_at,
        items=[
            ImportPreviewItem(
                table_name=cast(ImportTable, i.table_name),
                record_id=i.record_id,
                external_id=i.external_id,
                action=i.action,
                changed_fields=list(i.changed_fields),
                conflict_fields=list(i.conflict_fields),
            )
            for i in items
        ],
        counts=count_actions([i.action for i in items]),
        warnings=list(warnings),
    )


def sort_items(items: Iterable[PlannedItem]) -> list[PlannedItem]:
    """Stored items in plan order: by table (parents first), then by key."""
    order = {table: n for n, table in enumerate(DATA_TABLES)}
    return sorted(items, key=lambda i: (order[i.table_name], i.key))


# ---------------------------------------------------------------------------
# Applying and undoing
# ---------------------------------------------------------------------------


def fields_to_write(
    item: PlannedItem, resolutions: dict[str, ConflictResolution]
) -> tuple[list[str], bool]:
    """The fields the import writes, and whether any conflict keeps its local value."""
    kept = {
        f
        for f in item.conflict_fields
        if resolutions.get(f"{item.table_name}:{item.record_id}:{f}") != "take_import"
    }
    return [f for f in item.changed_fields if f not in kept], bool(kept)


def applied_action(item: PlannedItem, kept_local: bool) -> PreviewAction:
    """What the run did to the record: a conflict resolved in full is an update."""
    if item.action == "conflict" and not kept_local:
        return "update"
    return item.action


def merged_values(
    item: PlannedItem, local: LocalRecord | None, written: Sequence[str]
) -> dict[str, JsonValue]:
    """The record's values after the import: the local ones with the written fields replaced
    (every field of an insert)."""
    if local is None:
        return dict(item.incoming)
    values: dict[str, JsonValue] = {**dict(item.incoming), **local.values}
    for name in written:
        values[name] = item.incoming[name]
    return values


def applied_values(table: str, values: dict[str, JsonValue]) -> dict[str, JsonValue]:
    """What a run left in a record (its fields after the apply), kept in `incoming_row` as
    `applied` for the undo's value guard."""
    return {name: values[name] for name in FIELDS[table]}


def moved_since_apply(
    touched: Iterable[tuple[str, str, dict[str, JsonValue] | None]], state: LocalState
) -> bool:
    """Any touched record `(table, record_id, applied values)` that no longer holds what the
    run left in it (or is gone): a write since the apply that left no newer change row, such
    as an undone change, would otherwise be overwritten by the undo. A record without its
    applied values (a run applied before they were kept) is not compared."""
    records = {(r.table_name, r.record_id): r for t in DATA_TABLES for r in state.of(t)}
    for table, record_id, applied in touched:
        if applied is None:
            continue
        local = records.get((table, record_id))
        if local is None:
            return True
        for name in FIELDS[table]:
            if not same(name, to_json(name, local.values[name]), to_json(name, applied[name])):
                return True
    return False


def ref_map_entries(items: Sequence[PlannedItem]) -> list[tuple[str, str, str]]:
    """`(old_ref, target_kind, new_ref)` for every record that has a reference of its own:
    an outcome's code (and external id) to its code, a card's or a milestone's external id to
    its uuid."""
    out: dict[str, tuple[str, str, str]] = {}
    for item in items:
        kind = TARGET_KINDS.get(item.table_name)
        if kind is None:
            continue
        refs = [item.record_id] if item.table_name == "outcomes" else []
        if item.external_id:
            refs.append(item.external_id)
        for ref in refs:
            out.setdefault(ref, (ref, kind, item.record_id))
    return list(out.values())


def edit_incoming_row(edit: ImportGoalEdit) -> dict[str, Any]:
    """The `incoming_row` of a goal edit carried over: the `goal_changes` row to write."""
    return {"edit": edit.model_dump()}


def check_apply(applied_at: datetime | None, undone_at: datetime | None) -> None:
    if undone_at is not None:
        raise ImportConflictError("the run was undone")
    if applied_at is not None:
        raise ImportConflictError("the run is already applied")


def check_undo(
    run_id: UUID,
    applied_at: datetime | None,
    undone_at: datetime | None,
    latest_applied: UUID | None,
    edited_since: bool,
) -> None:
    if applied_at is None:
        raise ImportConflictError("the run is not applied")
    if undone_at is not None:
        raise ImportConflictError("the run is already undone")
    if latest_applied != run_id:
        raise ImportConflictError("only the latest applied run can be undone")
    if edited_since:
        raise ImportConflictError("rows of the run were edited here after it was applied")


def edited_since(
    touched: Iterable[tuple[str, str, str | None]],
    changes: Iterable[tuple[str, str, datetime]],
    applied_at: datetime,
) -> bool:
    """Any change (undone or not) of a touched row `(table, record_id, external_id)` later
    than `applied_at`; `changes` are `(target_kind, target_id, at)`."""
    ids = {
        (TARGET_KINDS[t], i)
        for t, record_id, external_id in touched
        if t in TARGET_KINDS
        for i in (record_id, external_id)
        if i is not None
    }
    return any((kind, target) in ids and at > applied_at for kind, target, at in changes)
