"""The goals source: the goal reads of `GoalsSource` over the user's own tables (migration 0004).

Rows come out in the shapes and orders of `yawmi.goals.rows`:

* A card's or a milestone's `page_id` is its uuid as text (`coalesce(external_id, id::text)`: a
  row that still carries the external id of a record imported before the conversion shows it).
  `card_page_ids` of a milestone are its cards' page ids, the same way.
* `outcome_codes` of a card (from `card_outcomes`) and `card_page_ids` of a milestone (from
  `milestone_cards`) have no stored order; they come sorted.
* `updated_at` is the row's own: when it last changed.

A reference (`resolve_ref`, `milestone`, `card`) may be the local uuid or an old reference that
`yawmi.goal_ref_map` maps to it; it resolves to the page id above. The free-text `note` of a
reading is never read.
"""

import secrets
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import asyncpg

from yawmi import caps, limits
from yawmi.caps import LOCK_USER_CAPS
from yawmi.goals.changes_store import (
    ChangeValue,
    FieldChange,
    GoalChangeOut,
    GoalChangeStore,
    TargetKind,
    day_of,
    same_value,
)
from yawmi.goals.rows import (
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.habits.store import CardRef, KpiRef, MilestoneRef
from yawmi.prefs.calendar import read_calendar
from yawmi.today.reader import CardRow, CycleRow, GoalRow, MilestoneRow

OUTCOMES = """
SELECT code, title, track, target_date, acceptance, status, description, domain, position
FROM yawmi.outcomes
ORDER BY position, code
"""

CYCLES = """
SELECT cycle_no, stage_no, start_date, end_date, review_start, review_end, theme, gate
FROM yawmi.cycles
ORDER BY cycle_no
"""

MILESTONES = """
SELECT coalesce(m.external_id, m.id::text) AS page_id, m.title, m.outcome AS outcome_code,
       coalesce(
         (SELECT array_agg(coalesce(c.external_id, c.id::text)
                           ORDER BY coalesce(c.external_id, c.id::text))
          FROM yawmi.milestone_cards mc JOIN yawmi.cards c ON c.id = mc.card_id
          WHERE mc.milestone_id = m.id),
         '{}'::text[]
       ) AS card_page_ids,
       m.cycle_no, m.due_date, m.done, m.criterion, m.evidence,
       m.updated_at
FROM yawmi.milestones m
ORDER BY m.due_date NULLS LAST, m.cycle_no NULLS LAST, m.title, page_id
"""

CARDS = """
SELECT coalesce(c.external_id, c.id::text) AS page_id, c.title, c.status,
       coalesce(
         (SELECT array_agg(co.outcome ORDER BY co.outcome)
          FROM yawmi.card_outcomes co WHERE co.card_id = c.id),
         '{}'::text[]
       ) AS outcome_codes,
       c.updated_at
FROM yawmi.cards c
ORDER BY c.title, page_id
"""

CARD_FIELDS = """
SELECT coalesce(external_id, id::text) AS page_id, target_date, next_step, why
FROM yawmi.cards
"""

KPIS = """
SELECT code, name, unit, direction, target, frequency, goal_code
FROM yawmi.kpis
ORDER BY code
"""

_READINGS = """(
  SELECT l.kpi_code, l.reading_date, l.value, l.created_at, l.id::text AS row_id
  FROM yawmi.kpi_readings AS l
) AS readings"""


def _latest_readings(readings: str) -> str:
    return f"""
SELECT DISTINCT ON (kpi_code) kpi_code, reading_date AS day, value
FROM {readings}
ORDER BY kpi_code, reading_date DESC, created_at DESC, row_id DESC
"""


def _readings(readings: str) -> str:
    return f"""
SELECT kpi_code, reading_date AS day, value
FROM {readings}
WHERE kpi_code = $1 AND reading_date BETWEEN $2 AND $3
ORDER BY reading_date, created_at, row_id
"""


LATEST_READINGS = _latest_readings(_READINGS)
READINGS = _readings(_READINGS)

# the references `$1` stands for: itself, and what `goal_ref_map` maps it to for that kind; an
# exact match on the row's own keys comes before one through the map
MILESTONE_BY_REF = """
WITH wanted AS (
  SELECT $1::text AS ref
  UNION
  SELECT new_ref FROM yawmi.goal_ref_map WHERE old_ref = $1::text AND target_kind = 'milestone'
)
SELECT coalesce(m.external_id, m.id::text) AS page_id, m.title, m.outcome AS outcome_code,
       m.due_date
FROM yawmi.milestones m
WHERE m.external_id IN (SELECT ref FROM wanted) OR m.id::text IN (SELECT ref FROM wanted)
ORDER BY (m.external_id = $1::text OR m.id::text = $1::text) IS TRUE DESC
LIMIT 1
"""

CARD_BY_REF = """
WITH wanted AS (
  SELECT $1::text AS ref
  UNION
  SELECT new_ref FROM yawmi.goal_ref_map WHERE old_ref = $1::text AND target_kind = 'card'
)
SELECT coalesce(c.external_id, c.id::text) AS page_id, c.title,
       coalesce(
         (SELECT array_agg(co.outcome ORDER BY co.outcome)
          FROM yawmi.card_outcomes co WHERE co.card_id = c.id),
         '{}'::text[]
       ) AS outcome_codes
FROM yawmi.cards c
WHERE c.external_id IN (SELECT ref FROM wanted) OR c.id::text IN (SELECT ref FROM wanted)
ORDER BY (c.external_id = $1::text OR c.id::text = $1::text) IS TRUE DESC
LIMIT 1
"""

OUTCOME_BY_REF = """
SELECT code
FROM yawmi.outcomes
WHERE code = $1::text
   OR code IN (
     SELECT new_ref FROM yawmi.goal_ref_map WHERE old_ref = $1::text AND target_kind = 'outcome'
   )
ORDER BY (code = $1::text) DESC
LIMIT 1
"""

OUTCOME_DEADLINE = "SELECT target_date FROM yawmi.outcomes WHERE code = $1"
KPI = "SELECT target, direction, unit, frequency FROM yawmi.kpis WHERE code = $1"


def _latest_reading(readings: str) -> str:
    return f"""
SELECT value
FROM {readings}
WHERE kpi_code = $1 AND reading_date <= $2
ORDER BY reading_date DESC, created_at DESC, row_id DESC
LIMIT 1
"""


def _latest_reading_since(readings: str) -> str:
    return f"""
SELECT value
FROM {readings}
WHERE kpi_code = $1 AND reading_date <= $2 AND reading_date >= $3
ORDER BY reading_date DESC, created_at DESC, row_id DESC
LIMIT 1
"""


LATEST_READING = _latest_reading(_READINGS)
LATEST_READING_SINCE = _latest_reading_since(_READINGS)

ALL_SQL = (
    OUTCOMES,
    CYCLES,
    MILESTONES,
    CARDS,
    CARD_FIELDS,
    KPIS,
    LATEST_READINGS,
    READINGS,
    MILESTONE_BY_REF,
    CARD_BY_REF,
    OUTCOME_BY_REF,
    OUTCOME_DEADLINE,
    KPI,
    LATEST_READING,
    LATEST_READING_SINCE,
)


def _texts(raw: object) -> tuple[str, ...]:
    return tuple(str(item) for item in raw) if isinstance(raw, list | tuple) else ()


class LocalGoalsSource:
    """The goals of the user's own tables."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    # --- the reads of `GoalsReader` ---------------------------------------------------------

    async def outcomes(self) -> list[OutcomeRow]:
        return [OutcomeRow(**dict(r)) for r in await self._pool.fetch(OUTCOMES)]

    async def cycles(self) -> list[CycleFullRow]:
        return [CycleFullRow(**dict(r)) for r in await self._pool.fetch(CYCLES)]

    async def milestones(self) -> list[MilestoneFullRow]:
        return [
            MilestoneFullRow(**{**dict(r), "card_page_ids": _texts(r["card_page_ids"])})
            for r in await self._pool.fetch(MILESTONES)
        ]

    async def cards(self) -> list[CardFullRow]:
        return [
            CardFullRow(**{**dict(r), "outcome_codes": _texts(r["outcome_codes"])})
            for r in await self._pool.fetch(CARDS)
        ]

    async def card_fields(self) -> list[CardFieldsRow]:
        return [CardFieldsRow(**dict(r)) for r in await self._pool.fetch(CARD_FIELDS)]

    async def kpis(self) -> list[KpiRow]:
        return [KpiRow(**dict(r)) for r in await self._pool.fetch(KPIS)]

    async def latest_readings(self) -> dict[str, ReadingRow]:
        return {
            r["kpi_code"]: ReadingRow(**dict(r)) for r in await self._pool.fetch(LATEST_READINGS)
        }

    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]:
        rows = await self._pool.fetch(READINGS, kpi_code, first, last)
        return [ReadingRow(**dict(r)) for r in rows]

    # --- the goal reads of `TodayReader`: the same rows, shorter ------------------------------

    async def today_cycles(self) -> list[CycleRow]:
        return [
            CycleRow(c.cycle_no, c.start_date, c.end_date, c.review_end)
            for c in await self.cycles()
        ]

    async def today_milestones(self) -> list[MilestoneRow]:
        return [
            MilestoneRow(
                page_id=m.page_id,
                title=m.title,
                outcome_code=m.outcome_code,
                cycle_no=m.cycle_no,
                due_date=m.due_date,
                done=m.done,
                card_page_ids=m.card_page_ids,
                updated_at=m.updated_at,
            )
            for m in await self.milestones()
        ]

    async def today_goals(self) -> list[GoalRow]:
        return [
            GoalRow(o.code, o.title, o.target_date, o.status, o.track)
            for o in await self.outcomes()
        ]

    async def today_cards(self) -> list[CardRow]:
        return [
            CardRow(c.page_id, c.title, c.status, c.outcome_codes, c.updated_at)
            for c in await self.cards()
        ]

    # --- the reads of `GoalLookup` --------------------------------------------------------

    async def milestone(self, page_id: str) -> MilestoneRef | None:
        row = await self._pool.fetchrow(MILESTONE_BY_REF, page_id)
        return (
            None
            if row is None
            else MilestoneRef(row["title"], row["outcome_code"], row["due_date"])
        )

    async def card(self, page_id: str) -> CardRef | None:
        row = await self._pool.fetchrow(CARD_BY_REF, page_id)
        return None if row is None else CardRef(row["title"], _texts(row["outcome_codes"]))

    async def outcome_deadline(self, code: str) -> date | None:
        return await self._pool.fetchval(OUTCOME_DEADLINE, code)

    async def kpi(self, code: str) -> KpiRef | None:
        row = await self._pool.fetchrow(KPI, code)
        return None if row is None else KpiRef(**dict(row))

    async def latest_reading(
        self, code: str, today: date, since: date | None = None
    ) -> Decimal | None:
        if since is None:
            return await self._pool.fetchval(LATEST_READING, code, today)
        return await self._pool.fetchval(LATEST_READING_SINCE, code, today, since)

    async def resolve_ref(self, ref: str) -> str | None:
        for statement in (MILESTONE_BY_REF, CARD_BY_REF):
            row = await self._pool.fetchrow(statement, ref)
            if row is not None:
                return str(row["page_id"])
        return await self._pool.fetchval(OUTCOME_BY_REF, ref)


# ---------------------------------------------------------------------------
# Direct local writes (Task 3)
# ---------------------------------------------------------------------------
#
# Every write reads its row `FOR UPDATE`, checks the relations it is given, writes the whole
# row back with the changed fields, and returns one `FieldChange` per field whose value changed
# (an equal value writes nothing), all inside the transaction of
# `GoalChangeStore.record_and_apply`, which logs them. A relation is rewritten as a set
# (`card_outcomes`, `milestone_cards`); nothing else is ever deleted, and there is no delete
# route: a card closes by its status, a milestone with `done`, an outcome by its status.

LOCK_OUTCOME = """
SELECT code, title, track, target_date, acceptance, status, description, domain, position
FROM yawmi.outcomes
WHERE code = $1
FOR UPDATE
"""

OUTCOME_ROW = """
SELECT code, title, track, target_date, acceptance, status, description, domain, position
FROM yawmi.outcomes
WHERE code = $1
"""

UPDATE_OUTCOME = """
UPDATE yawmi.outcomes
SET title = $2, track = $3, target_date = $4, acceptance = $5, status = $6, description = $7,
    domain = $8, position = $9, updated_at = $10
WHERE code = $1
"""

LOCK_CUSTOM_OUTCOME_CAP = LOCK_USER_CAPS  # one per-user lock for every capped writer
COUNT_CUSTOM_OUTCOMES = "SELECT count(*) FROM yawmi.outcomes WHERE code LIKE 'G-%'"
NEXT_OUTCOME_POSITION = "SELECT COALESCE(MAX(position), -1) + 1 FROM yawmi.outcomes"
INSERT_OUTCOME = """
INSERT INTO yawmi.outcomes (
    code, title, track, target_date, acceptance, status, description, domain, position, updated_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
ON CONFLICT (user_id, code) DO NOTHING
RETURNING code
"""

LOCK_CARD = """
SELECT id, title, status, target_date, next_step, why
FROM yawmi.cards
WHERE coalesce(external_id, id::text) = $1
FOR UPDATE
"""

READ_CARD = """
SELECT id, title, status, target_date, next_step, why
FROM yawmi.cards
WHERE coalesce(external_id, id::text) = $1
"""

CARD_OUTCOME_CODES = """
SELECT coalesce(array_agg(outcome ORDER BY outcome), '{}'::text[])
FROM yawmi.card_outcomes
WHERE card_id = $1
"""

COUNT_CARDS = "SELECT count(*) FROM yawmi.cards"
# the most milestones any of the named cards (page ids) holds; a milestone with no card is counted
# against the cardless ones, so it cannot dodge the cap
COUNT_CARD_MILESTONES = """
SELECT coalesce(max(per_card.n), 0)
FROM (
  SELECT count(*) AS n
  FROM yawmi.cards AS c
  JOIN yawmi.milestone_cards AS mc ON mc.card_id = c.id
  WHERE coalesce(c.external_id, c.id::text) = ANY($1::text[])
  GROUP BY c.id
) AS per_card
"""
COUNT_CARDLESS_MILESTONES = """
SELECT count(*) FROM yawmi.milestones AS m
WHERE NOT EXISTS (SELECT 1 FROM yawmi.milestone_cards AS mc WHERE mc.milestone_id = m.id)
"""

INSERT_CARD = """
INSERT INTO yawmi.cards (id, title, status, target_date, next_step, why, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7)
"""

UPDATE_CARD = """
UPDATE yawmi.cards
SET title = $2, status = $3, target_date = $4, next_step = $5, why = $6, updated_at = $7
WHERE id = $1
"""

CLEAR_CARD_OUTCOMES = "DELETE FROM yawmi.card_outcomes WHERE card_id = $1"

DROP_CARD_WEIGHTS = """
DELETE FROM yawmi.goal_child_weights
WHERE card_id = $1 AND NOT (outcome = ANY($2::text[]))
"""

ADD_CARD_OUTCOMES = """
INSERT INTO yawmi.card_outcomes (card_id, outcome)
SELECT $1, code FROM unnest($2::text[]) AS code
"""

LOCK_MILESTONE = """
SELECT id, title, outcome AS outcome_code, cycle_no, due_date, done, done_at, criterion, evidence
FROM yawmi.milestones
WHERE coalesce(external_id, id::text) = $1
FOR UPDATE
"""

READ_MILESTONE = """
SELECT id, title, outcome AS outcome_code, cycle_no, due_date, done, done_at, criterion, evidence
FROM yawmi.milestones
WHERE coalesce(external_id, id::text) = $1
"""

MILESTONE_CARD_PAGE_IDS = """
SELECT coalesce(
  array_agg(coalesce(c.external_id, c.id::text) ORDER BY coalesce(c.external_id, c.id::text)),
  '{}'::text[]
)
FROM yawmi.milestone_cards mc JOIN yawmi.cards c ON c.id = mc.card_id
WHERE mc.milestone_id = $1
"""

INSERT_MILESTONE = """
INSERT INTO yawmi.milestones
  (id, title, outcome, cycle_no, due_date, done, done_at, criterion, evidence, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
"""

UPDATE_MILESTONE = """
UPDATE yawmi.milestones
SET title = $2, outcome = $3, cycle_no = $4, due_date = $5, done = $6, done_at = $7,
    criterion = $8, evidence = $9, updated_at = $10
WHERE id = $1
"""

CLEAR_MILESTONE_CARDS = "DELETE FROM yawmi.milestone_cards WHERE milestone_id = $1"

ADD_MILESTONE_CARDS = """
INSERT INTO yawmi.milestone_cards (milestone_id, card_id)
SELECT $1, id FROM yawmi.cards WHERE coalesce(external_id, id::text) = ANY($2::text[])
"""

KNOWN_OUTCOMES = """
SELECT coalesce(array_agg(code), '{}'::text[]) FROM yawmi.outcomes WHERE code = ANY($1::text[])
"""

KNOWN_CARDS = """
SELECT coalesce(array_agg(coalesce(external_id, id::text)), '{}'::text[])
FROM yawmi.cards
WHERE coalesce(external_id, id::text) = ANY($1::text[])
"""

KNOWN_CYCLE = "SELECT EXISTS (SELECT 1 FROM yawmi.cycles WHERE cycle_no = $1)"

WRITE_SQL = (
    LOCK_OUTCOME,
    OUTCOME_ROW,
    UPDATE_OUTCOME,
    LOCK_CARD,
    READ_CARD,
    CARD_OUTCOME_CODES,
    INSERT_CARD,
    UPDATE_CARD,
    CLEAR_CARD_OUTCOMES,
    DROP_CARD_WEIGHTS,
    ADD_CARD_OUTCOMES,
    LOCK_MILESTONE,
    READ_MILESTONE,
    MILESTONE_CARD_PAGE_IDS,
    INSERT_MILESTONE,
    UPDATE_MILESTONE,
    CLEAR_MILESTONE_CARDS,
    ADD_MILESTONE_CARDS,
    KNOWN_OUTCOMES,
    KNOWN_CARDS,
    KNOWN_CYCLE,
)

OUTCOME_FIELDS = (
    "title",
    "track",
    "target_date",
    "acceptance",
    "status",
    "description",
    "domain",
    "position",
)
CARD_PLAIN_FIELDS = ("title", "status", "target_date", "next_step", "why")
CARD_FIELDS_LOCAL = (*CARD_PLAIN_FIELDS, "outcome_codes")
MILESTONE_PLAIN_FIELDS = (
    "title",
    "done",
    "due_date",
    "criterion",
    "evidence",
    "outcome_code",
    "cycle_no",
)
MILESTONE_FIELDS = (*MILESTONE_PLAIN_FIELDS, "card_page_ids")
DATE_FIELDS = frozenset({"target_date", "due_date"})
LIST_FIELDS = frozenset({"outcome_codes", "card_page_ids"})

FIELD_LABELS = {
    "title": "العنوان",
    "track": "المسار",
    "target_date": "التاريخ المستهدف",
    "acceptance": "معيار القبول",
    "description": "الوصف",
    "status": "الحالة",
    "domain": "المجال",
    "position": "الترتيب",
    "next_step": "الخطوة التالية",
    "why": "السبب",
    "outcome_codes": "المخرجات",
    "done": "الإنجاز",
    "due_date": "الموعد",
    "criterion": "المعيار",
    "evidence": "الدليل",
    "outcome_code": "المخرج",
    "cycle_no": "الدورة",
    "card_page_ids": "البطاقات",
}
KIND_LABELS = {"outcome": "المخرج", "card": "البطاقة", "milestone": "المحطة"}
EMPTY = "—"
RELATION_UNKNOWN = "مرجع غير موجود في الأهداف المحلية"


MAX_CUSTOM_OUTCOMES = limits.MAX_CUSTOM_OUTCOMES  # moved to `yawmi.limits`; old imports work
CODE_ATTEMPTS = 5
CUSTOM_OUTCOME_LIMIT = "الحد الأقصى 50 هدفاً مخصصاً"
CUSTOM_OUTCOME_TRACK = "مخصص"


class CustomOutcomeLimitExceeded(Exception):
    """Per-user limit of 50 custom outcomes reached (`422`)."""

    def __init__(self) -> None:
        super().__init__(CUSTOM_OUTCOME_LIMIT)


class LocalWriteInvalid(Exception):
    """A field the local tables refuse (an unknown outcome, card or cycle): a 422 whose
    `errors` are in the shape of `RequestValidationError`."""

    def __init__(self, errors: list[dict[str, object]]) -> None:
        super().__init__("local goal write refused")
        self.errors = errors


@dataclass
class _Row:
    """A locked row: its key, the JSON value of each field, and `done_at` of a milestone."""

    key: object
    values: dict[str, ChangeValue]
    done_at: datetime | None = None


def _to_json(field: str, value: object) -> ChangeValue:
    """The JSON form of a field value: a day as ISO text, a relation as a sorted set."""
    if field in LIST_FIELDS:
        return sorted({str(item) for item in value}) if isinstance(value, list | tuple) else []
    if isinstance(value, date):
        return value.isoformat()
    if value is None or isinstance(value, bool | int | str):
        return value
    raise TypeError(f"not a goal value: {type(value).__name__}")


def _from_json(field: str, value: ChangeValue) -> object:
    if field in DATE_FIELDS and isinstance(value, str):
        return date.fromisoformat(value)
    return value


def _shown(field: str, value: ChangeValue) -> str:
    if field == "done":
        return "منجزة" if value else "مفتوحة"
    if isinstance(value, list):
        return "، ".join(value) if value else EMPTY
    if value is None or value == "":
        return EMPTY
    return str(value)


def change_note(field: str, old: ChangeValue, new: ChangeValue, today: date) -> str:
    """`{YYYY-MM-DD} · يومي: {label} من «{old}» إلى «{new}»`, as the goal edits write it."""
    return (
        f"{today.isoformat()} · يومي: {FIELD_LABELS[field]}"
        f" من «{_shown(field, old)}» إلى «{_shown(field, new)}»"
    )


def creation_note(kind: TargetKind, field: str, new: ChangeValue, today: date) -> str:
    """`{YYYY-MM-DD} · يومي: إنشاء {kind}، {label} «{new}»`."""
    return (
        f"{today.isoformat()} · يومي: إنشاء {KIND_LABELS[kind]}،"
        f" {FIELD_LABELS[field]} «{_shown(field, new)}»"
    )


def _unknown(field: str) -> dict[str, object]:
    return {"loc": ("body", field), "type": "relation_unknown", "msg": RELATION_UNKNOWN}


async def _check_relations(conn: asyncpg.Connection, values: dict[str, ChangeValue]) -> None:
    """Every outcome, card and cycle named in `values` exists locally; else `LocalWriteInvalid`
    naming each field that does not."""
    errors = []
    for field in ("outcome_code", "outcome_codes"):
        value = values.get(field)
        codes = value if isinstance(value, list) else [value] if isinstance(value, str) else []
        if codes and set(await conn.fetchval(KNOWN_OUTCOMES, codes)) != set(codes):
            errors.append(_unknown(field))
    cycle = values.get("cycle_no")
    if isinstance(cycle, int) and not await conn.fetchval(KNOWN_CYCLE, cycle):
        errors.append(_unknown("cycle_no"))
    cards = values.get("card_page_ids")
    known = await conn.fetchval(KNOWN_CARDS, cards) if isinstance(cards, list) and cards else []
    if isinstance(cards, list) and set(known) != set(cards):
        errors.append(_unknown("card_page_ids"))
    if errors:
        raise LocalWriteInvalid(errors)


async def check_milestone_room(
    conn: asyncpg.Connection, before: ChangeValue, after: ChangeValue
) -> None:
    """Refuse a milestone whose card set grows a full goal (D-118: 50 per goal), under the caps lock.

    `before` is the card page ids the milestone has (none for a new one) and `after` the ones it
    will have. Only the goals it newly joins are counted, so leaving a goal, or keeping the ones it
    has, is never refused; a milestone left with no goal joins the cardless ones, which have one
    shared bucket of the same size. A create, a PATCH and an undo all pass through here, so moving
    milestones around cannot empty a goal and refill it past the cap (F30, F54).
    """
    had = {str(c) for c in before or []}  # type: ignore[union-attr]
    wanted = [str(c) for c in after or []]  # type: ignore[union-attr]
    joining = [c for c in dict.fromkeys(wanted) if c not in had]
    cardless = not wanted and bool(had or before is None)
    if not joining and not cardless:
        return
    await conn.execute(caps.LOCK_USER_CAPS)
    if joining:
        crowded = await conn.fetchval(COUNT_CARD_MILESTONES, joining)
    else:
        crowded = await conn.fetchval(COUNT_CARDLESS_MILESTONES)
    if int(crowded) >= limits.MAX_GOAL_MILESTONES_PER_CARD:
        raise caps.CapReached(
            "milestone",
            limits.MAX_GOAL_MILESTONES_PER_CARD,
            noun=None if joining else caps.CARDLESS_MILESTONES,
        )


async def _load(
    conn: asyncpg.Connection, kind: TargetKind, target_id: str, *, lock: bool = True
) -> _Row:
    """The target's row, locked unless `lock` is false; `LookupError` if there is none."""
    if kind == "outcome":
        row = await conn.fetchrow(LOCK_OUTCOME if lock else OUTCOME_ROW, target_id)
        if row is None:
            raise LookupError(target_id)
        return _Row(row["code"], {f: _to_json(f, row[f]) for f in OUTCOME_FIELDS})
    if kind == "card":
        row = await conn.fetchrow(LOCK_CARD if lock else READ_CARD, target_id)
        if row is None:
            raise LookupError(target_id)
        values = {f: _to_json(f, row[f]) for f in CARD_PLAIN_FIELDS}
        codes = await conn.fetchval(CARD_OUTCOME_CODES, row["id"])
        values["outcome_codes"] = _to_json("outcome_codes", codes)
        return _Row(row["id"], values)
    row = await conn.fetchrow(LOCK_MILESTONE if lock else READ_MILESTONE, target_id)
    if row is None:
        raise LookupError(target_id)
    values = {f: _to_json(f, row[f]) for f in MILESTONE_PLAIN_FIELDS}
    pages = await conn.fetchval(MILESTONE_CARD_PAGE_IDS, row["id"])
    values["card_page_ids"] = _to_json("card_page_ids", pages)
    return _Row(row["id"], values, row["done_at"])


async def _store(
    conn: asyncpg.Connection,
    kind: TargetKind,
    old: _Row,
    new: dict[str, ChangeValue],
    now: datetime,
    *,
    done_at_back: datetime | None = None,
) -> None:
    """Write the row back with `new`, and rewrite a relation whose set changed. A milestone
    turning done gets `done_at = now`, or `done_at_back` when an undo puts a completion back;
    reopened, it gets none."""
    key = old.key
    if kind == "outcome":
        args = (_from_json(f, new[f]) for f in OUTCOME_FIELDS)
        await conn.execute(UPDATE_OUTCOME, key, *args, now)
        return
    if kind == "card":
        args = (_from_json(f, new[f]) for f in CARD_PLAIN_FIELDS)
        await conn.execute(UPDATE_CARD, key, *args, now)
        if new["outcome_codes"] != old.values["outcome_codes"]:
            await conn.execute(CLEAR_CARD_OUTCOMES, key)
            await conn.execute(ADD_CARD_OUTCOMES, key, new["outcome_codes"])
            await conn.execute(DROP_CARD_WEIGHTS, key, new["outcome_codes"])
        return
    done_at = old.done_at
    if new["done"] != old.values["done"]:
        done_at = (done_at_back or now) if new["done"] else None
    await conn.execute(
        UPDATE_MILESTONE,
        key,
        new["title"],
        new["outcome_code"],
        new["cycle_no"],
        _from_json("due_date", new["due_date"]),
        new["done"],
        done_at,
        new["criterion"],
        new["evidence"],
        now,
    )
    if new["card_page_ids"] != old.values["card_page_ids"]:
        await check_milestone_room(conn, old.values["card_page_ids"], new["card_page_ids"])
        await conn.execute(CLEAR_MILESTONE_CARDS, key)
        await conn.execute(ADD_MILESTONE_CARDS, key, new["card_page_ids"])


async def write_field(
    conn: asyncpg.Connection,
    kind: TargetKind,
    target_id: str,
    field: str,
    value: ChangeValue,
    now: datetime,
    *,
    done_at: datetime | None = None,
) -> None:
    """The `FieldWriter` of the change store: put one field back (an undo); `done_at`: when the
    milestone whose `done` is put back to true was done.

    A relation that names a row no longer there (a card an undone import removed) is a
    `LookupError`, which the change store answers with 409: putting back only part of the old
    value would report an undo that did not happen (R-handover M-11).
    """
    try:
        await _check_relations(conn, {field: value})
    except LocalWriteInvalid as exc:
        raise LookupError(field) from exc
    old = await _load(conn, kind, target_id)
    await _store(conn, kind, old, {**old.values, field: value}, now, done_at_back=done_at)


async def read_fields(
    conn: asyncpg.Connection, kind: TargetKind, target_id: str, *, lock: bool
) -> dict[str, ChangeValue]:
    """The `FieldReader` of the change store: the JSON value of every field of the target."""
    return (await _load(conn, kind, target_id, lock=lock)).values


async def _patch(
    conn: asyncpg.Connection,
    kind: TargetKind,
    target_id: str,
    changes: dict[str, object],
    now: datetime,
) -> list[FieldChange]:
    old = await _load(conn, kind, target_id)
    wanted = {field: _to_json(field, value) for field, value in changes.items()}
    await _check_relations(conn, wanted)
    today = day_of(now, await read_calendar(conn))
    new = dict(old.values)
    out = []
    for field in sorted(wanted):
        before, after = old.values[field], wanted[field]
        if same_value(after, before):
            continue
        new[field] = after
        reopened = field == "done" and before is True and after is not True
        out.append(
            FieldChange(
                field,
                before,
                after,
                change_note(field, before, after, today),
                old_done_at=old.done_at if reopened else None,
            )
        )
    if out:
        await _store(conn, kind, old, new, now)
    return out


def _created(kind: TargetKind, values: dict[str, ChangeValue], today: date) -> list[FieldChange]:
    """One row per field given a value at creation (an empty one, or `done: false`, is none)."""
    return [
        FieldChange(field, None, value, creation_note(kind, field, value, today), created=True)
        for field, value in sorted(values.items())
        if value not in (None, "", [], False)
    ]


class LocalGoalsWriter:
    """The direct writes of the local goals, each logged field by field in `changes`."""

    def __init__(self, pool: asyncpg.Pool, changes: GoalChangeStore) -> None:
        self._pool = pool
        self._changes = changes

    async def outcome(self, code: str) -> dict[str, object] | None:
        """The stored outcome, every column a client may write."""
        row = await self._pool.fetchrow(OUTCOME_ROW, code)
        return None if row is None else dict(row)

    async def _patch(
        self,
        kind: TargetKind,
        target_id: str,
        changes: dict[str, object],
        device_id: UUID | None,
        now: datetime,
    ) -> list[GoalChangeOut]:
        async def apply(conn: asyncpg.Connection) -> tuple[str, list[FieldChange]]:
            return target_id, await _patch(conn, kind, target_id, changes, now)

        return await self._changes.record_and_apply(kind, device_id, now, apply)

    async def create_outcome(
        self, values: dict[str, object], device_id: UUID | None, now: datetime
    ) -> str:
        """A new custom outcome (`G-<8 hex>`); rejects with 422 beyond 50 per user."""
        wanted: dict[str, ChangeValue] = {
            "title": _to_json("title", values.get("title")),
            "track": CUSTOM_OUTCOME_TRACK,
            "target_date": _to_json("target_date", values.get("target_date")),
            "acceptance": "",
            "status": "active",
            "description": _to_json("description", values.get("description")),
            "domain": _to_json("domain", values.get("domain")),
            "position": 0,
        }
        created_code = ""

        async def apply(conn: asyncpg.Connection) -> tuple[str, list[FieldChange]]:
            nonlocal created_code
            await conn.execute(LOCK_CUSTOM_OUTCOME_CAP)
            if await conn.fetchval(COUNT_CUSTOM_OUTCOMES) >= limits.MAX_CUSTOM_OUTCOMES:
                raise CustomOutcomeLimitExceeded()
            position = int(await conn.fetchval(NEXT_OUTCOME_POSITION))
            row_values = {**wanted, "position": position}
            for _ in range(CODE_ATTEMPTS):
                candidate = f"G-{secrets.token_hex(4)}"
                inserted = await conn.fetchval(
                    INSERT_OUTCOME,
                    candidate,
                    row_values["title"],
                    row_values["track"],
                    _from_json("target_date", row_values["target_date"]),
                    row_values["acceptance"],
                    row_values["status"],
                    row_values["description"],
                    row_values["domain"],
                    position,
                    now,
                )
                if inserted is not None:
                    created_code = str(inserted)
                    return created_code, _created(
                        "outcome", row_values, day_of(now, await read_calendar(conn))
                    )
            raise RuntimeError("could not pick a free outcome code")

        async with caps.user_gate(self._pool):
            await self._changes.record_and_apply("outcome", device_id, now, apply)
        return created_code

    async def patch_outcome(
        self, code: str, changes: dict[str, object], device_id: UUID | None, now: datetime
    ) -> list[GoalChangeOut]:
        """`LookupError` for an unknown code, `LocalWriteInvalid` for a refused field."""
        return await self._patch("outcome", code, changes, device_id, now)

    async def patch_card(
        self, page_id: str, changes: dict[str, object], device_id: UUID | None, now: datetime
    ) -> list[GoalChangeOut]:
        return await self._patch("card", page_id, changes, device_id, now)

    async def patch_milestone(
        self, page_id: str, changes: dict[str, object], device_id: UUID | None, now: datetime
    ) -> list[GoalChangeOut]:
        if "card_page_ids" in changes:  # it may grow a goal: wait in asyncio, not on the pool
            async with caps.user_gate(self._pool):
                return await self._patch("milestone", page_id, changes, device_id, now)
        return await self._patch("milestone", page_id, changes, device_id, now)

    async def create_card(
        self, values: dict[str, object], device_id: UUID | None, now: datetime
    ) -> str:
        """A new card (its page id is its uuid); every field given is logged."""
        card_id = uuid4()
        wanted = {f: _to_json(f, values.get(f)) for f in CARD_FIELDS_LOCAL}

        async def apply(conn: asyncpg.Connection) -> tuple[str, list[FieldChange]]:
            await caps.check_cap(conn, COUNT_CARDS, limits.MAX_GOAL_CARDS, "card")
            await _check_relations(conn, wanted)
            args = (_from_json(f, wanted[f]) for f in CARD_PLAIN_FIELDS)
            await conn.execute(INSERT_CARD, card_id, *args, now)
            await conn.execute(ADD_CARD_OUTCOMES, card_id, wanted["outcome_codes"])
            return str(card_id), _created("card", wanted, day_of(now, await read_calendar(conn)))

        async with caps.user_gate(self._pool):
            await self._changes.record_and_apply("card", device_id, now, apply)
        return str(card_id)

    async def create_milestone(
        self, values: dict[str, object], device_id: UUID | None, now: datetime
    ) -> str:
        """A new milestone (its page id is its uuid); every field given is logged."""
        milestone_id = uuid4()
        wanted = {f: _to_json(f, values.get(f)) for f in MILESTONE_FIELDS}
        wanted["done"] = wanted["done"] is True

        async def apply(conn: asyncpg.Connection) -> tuple[str, list[FieldChange]]:
            await check_milestone_room(conn, None, wanted["card_page_ids"])
            await _check_relations(conn, wanted)
            await conn.execute(
                INSERT_MILESTONE,
                milestone_id,
                wanted["title"],
                wanted["outcome_code"],
                wanted["cycle_no"],
                _from_json("due_date", wanted["due_date"]),
                wanted["done"],
                now if wanted["done"] else None,
                wanted["criterion"],
                wanted["evidence"],
                now,
            )
            await conn.execute(ADD_MILESTONE_CARDS, milestone_id, wanted["card_page_ids"])
            return str(milestone_id), _created(
                "milestone", wanted, day_of(now, await read_calendar(conn))
            )

        async with caps.user_gate(self._pool):
            await self._changes.record_and_apply("milestone", device_id, now, apply)
        return str(milestone_id)
