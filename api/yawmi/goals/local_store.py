"""The local goals source: the goal reads of `GoalsSource` over the tables of migration 0004.

Rows come out in the mirror's shapes and orders (`yawmi.goals.reader`), so with the same plan in
both stores `load_goals` gives the same `GoalsOut` from either (a test holds the two together):

* A card's or a milestone's `page_id` is `coalesce(external_id, id::text)`: the Notion page id
  of an imported row, so habits, tasks and indicators keyed by it still match, and the uuid of a
  row made here. `card_page_ids` of a milestone are its cards' page ids, the same way.
* `outcome_codes` of a card (from `card_outcomes`) and `card_page_ids` of a milestone (from
  `milestone_cards`) have no stored order; they come sorted.
* `notion_edited_at` is the row's `updated_at`: when it last changed, here or by an import.
* `last_synced` is the newest of the applied, not undone, imports and the newest change of a card
  or milestone; `None` only while the local tables have neither.

A reference (`resolve_ref`, `milestone`, `card`) may be the external id, the local uuid, or an
old reference that `yawmi.goal_ref_map` maps to either; it resolves to the page id above. The
free-text `note` of a reading is never read.
"""

from datetime import date, datetime
from decimal import Decimal

import asyncpg

from yawmi.goals.reader import (
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.habits.store import CardRef, KpiRef, MilestoneRef
from yawmi.prefs.store import GoalsSourceName
from yawmi.today.reader import CardRow, CycleRow, GoalRow, MilestoneRow

OUTCOMES = """
SELECT code, title, track, target_date, acceptance, status
FROM yawmi.outcomes
ORDER BY code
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
       m.updated_at AS notion_edited_at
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
       c.updated_at AS notion_edited_at
FROM yawmi.cards c
ORDER BY c.title, page_id
"""

CARD_FIELDS = """
SELECT coalesce(external_id, id::text) AS page_id, target_date, next_step
FROM yawmi.cards
"""

KPIS = """
SELECT code, name, unit, direction, target, frequency, goal_code
FROM yawmi.kpis
ORDER BY code
"""

# never the free-text `note`
LATEST_READINGS = """
SELECT DISTINCT ON (kpi_code) kpi_code, reading_date AS day, value
FROM yawmi.kpi_readings
ORDER BY kpi_code, reading_date DESC, created_at DESC, id DESC
"""

READINGS = """
SELECT kpi_code, reading_date AS day, value
FROM yawmi.kpi_readings
WHERE kpi_code = $1 AND reading_date BETWEEN $2 AND $3
ORDER BY reading_date, created_at, id
"""

LAST_SYNCED = """
SELECT greatest(
  (SELECT max(applied_at) FROM yawmi.import_runs WHERE undone_at IS NULL),
  (SELECT max(updated_at) FROM yawmi.cards),
  (SELECT max(updated_at) FROM yawmi.milestones)
)
"""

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
# never the free-text `note`
LATEST_READING = """
SELECT value
FROM yawmi.kpi_readings
WHERE kpi_code = $1 AND reading_date <= $2
ORDER BY reading_date DESC, created_at DESC, id DESC
LIMIT 1
"""
LATEST_READING_SINCE = """
SELECT value
FROM yawmi.kpi_readings
WHERE kpi_code = $1 AND reading_date <= $2 AND reading_date >= $3
ORDER BY reading_date DESC, created_at DESC, id DESC
LIMIT 1
"""

ALL_SQL = (
    OUTCOMES,
    CYCLES,
    MILESTONES,
    CARDS,
    CARD_FIELDS,
    KPIS,
    LATEST_READINGS,
    READINGS,
    LAST_SYNCED,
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
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    @property
    def source_name(self) -> GoalsSourceName:
        return "local"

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

    async def last_synced(self) -> datetime | None:
        return await self._pool.fetchval(LAST_SYNCED)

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
                notion_edited_at=m.notion_edited_at,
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
            CardRow(c.page_id, c.title, c.status, c.outcome_codes, c.notion_edited_at)
            for c in await self.cards()
        ]

    # --- the reads of `MirrorReader` --------------------------------------------------------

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
