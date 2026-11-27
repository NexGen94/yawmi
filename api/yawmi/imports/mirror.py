"""The mirror source of an import: the Notion mirror as an `ImportBundle` (Task 5).

`read_mirror_bundle` reads `raqib.goals`, `raqib.cycles`, `raqib.notion_cards` with
`yawmi_ro.notion_card_fields`, `raqib.notion_milestones`, `raqib.kpis` and `raqib.kpi_readings`,
every statement with named columns: never `notion_cards.props` nor `kpi_readings.note` (personal
free text that `yawmi_api` is not granted), so the reader runs as the API's role.

The goal edits of `yawmi.goal_edits` are laid over the mirror's milestones and cards through the
same `overlay` the mirror source uses (`AsyncpgEditStore.current()`), so the bundle holds the
values the app shows today: a pending edit, and an applied edit the mirror has not caught up with,
become the local value. Each field the overlay changes is carried over as one `ImportGoalEdit`
(the mirror's value as `old_value`, the edit's dated note), which the import writes to
`yawmi.goal_changes` when the run is applied, once.

The domain of an outcome comes from the four domains of the web app (`web/src/goals/domains.ts`
on `main`), whose key `learning` is `science` here, the name the CHECK of migration 0004 takes.
An outcome outside the four has no domain.
"""

from collections import defaultdict
from collections.abc import Sequence
from typing import Any, cast

import asyncpg

from yawmi.db.tenant import OWNER_ID, Tenant, bind_tenant, require_owner
from yawmi.goals.assemble import overlay
from yawmi.goals.edits_store import AsyncpgEditStore
from yawmi.goals.reader import CardFullRow, MilestoneFullRow, card_target_date
from yawmi.imports.models import (
    ImportBundle,
    ImportCard,
    ImportCycle,
    ImportGoalEdit,
    ImportKpi,
    ImportKpiReading,
    ImportMilestone,
    ImportOutcome,
    OutcomeDomain,
)
from yawmi.notion.changes import EDITABLE, GoalEditOut, latest_applied, to_json
from yawmi.today.reader import _codes

# `web/src/goals/domains.ts` on `main`: its domains by key, and the outcomes of each
WEB_DOMAIN_OUTCOMES: dict[str, tuple[str, ...]] = {
    "career": ("O4", "O5"),
    "health": ("O1",),
    "mind": ("O2",),
    "learning": ("O6", "O7"),
}
# a web key that the CHECK of 0004 names otherwise
DOMAIN_KEYS: dict[str, OutcomeDomain] = {"learning": "science"}

OUTCOME_DOMAINS: dict[str, OutcomeDomain] = {
    code: DOMAIN_KEYS.get(key, key)  # type: ignore[misc]  # the other keys are 0004's names
    for key, codes in WEB_DOMAIN_OUTCOMES.items()
    for code in codes
}

MIRROR_OUTCOMES = """
SELECT code, title, track, target_date, acceptance, status, notion_page_id
FROM raqib.goals
ORDER BY code
"""

MIRROR_CYCLES = """
SELECT cycle_no, stage_no, start_date, end_date, review_start, review_end, theme, gate
FROM raqib.cycles
ORDER BY cycle_no
"""

# column-level grant: never `props`; the target date and next step through the read-only view
MIRROR_CARDS = """
SELECT c.page_id, c.title, c.status, c.outcome_codes, c.notion_edited_at,
       f.target_date, f.next_step
FROM raqib.notion_cards c
LEFT JOIN yawmi_ro.notion_card_fields f ON f.page_id = c.page_id
ORDER BY c.title, c.page_id
"""

MIRROR_MILESTONES = """
SELECT page_id, title, outcome_code, card_page_ids, cycle_no, due_date, done, criterion,
       evidence, notion_edited_at
FROM raqib.notion_milestones
ORDER BY due_date NULLS LAST, cycle_no NULLS LAST, title, page_id
"""

MIRROR_KPIS = """
SELECT code, name, unit, direction, target, target_low, target_high, frequency, goal_code
FROM raqib.kpis
ORDER BY code
"""

# column-level grant: never the free-text `note`
MIRROR_READINGS = """
SELECT kpi_code, reading_date, value, source
FROM raqib.kpi_readings
ORDER BY kpi_code, reading_date, source
"""

ALL_SQL = (
    MIRROR_OUTCOMES,
    MIRROR_CYCLES,
    MIRROR_CARDS,
    MIRROR_MILESTONES,
    MIRROR_KPIS,
    MIRROR_READINGS,
)


def carried_edits[Row: (MilestoneFullRow, CardFullRow)](
    kind: str, mirror_rows: Sequence[Row], shown_rows: Sequence[Row], edits: Sequence[GoalEditOut]
) -> list[ImportGoalEdit]:
    """One `ImportGoalEdit` per editable field whose shown value is not the mirror's: the edit
    behind it is the pending one, else the latest applied one (the overlay's rules)."""
    by_key: dict[tuple[str, str], list[GoalEditOut]] = defaultdict(list)
    for e in edits:
        if e.target_kind == kind:
            by_key[(e.page_id, e.field)].append(e)
    out: list[ImportGoalEdit] = []
    for raw, shown in zip(mirror_rows, shown_rows, strict=True):
        for field in sorted(EDITABLE[kind]):
            before, after = getattr(raw, field), getattr(shown, field)
            if before == after:
                continue
            mine = by_key[(raw.page_id, field)]
            edit = next((e for e in mine if e.status == "pending"), None) or latest_applied(mine)
            if edit is None:  # the overlay changed nothing without an edit: never happens
                continue
            out.append(
                ImportGoalEdit(
                    target_kind=kind,  # type: ignore[arg-type]  # `milestone` or `card`
                    target_ref=raw.page_id,
                    field=field,
                    old_value=to_json(before),
                    new_value=to_json(after),
                    note=edit.note,
                )
            )
    return out


def _milestone_row(r: asyncpg.Record) -> MilestoneFullRow:
    return MilestoneFullRow(**{**dict(r), "card_page_ids": _codes(r["card_page_ids"])})


def _card_row(r: asyncpg.Record) -> CardFullRow:
    return CardFullRow(
        page_id=r["page_id"],
        title=r["title"],
        status=r["status"],
        outcome_codes=_codes(r["outcome_codes"]),
        notion_edited_at=r["notion_edited_at"],
    )


async def read_mirror_bundle(pool: asyncpg.Pool, *, tenant: Tenant | None = None) -> ImportBundle:
    """The mirror as a bundle, with the goal edits laid over it as the mirror source shows them,
    and the edits that changed a value carried over. The mirror is the owner's: any other
    `tenant` raises `MirrorUnavailable` before a connection is taken."""
    tenant = tenant or Tenant(OWNER_ID)
    require_owner(tenant)
    # one snapshot: the edits and the mirror as they stood together
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
        # the goal edits are the owner's rows: the tenant is set for them (the `raqib.*` reads
        # below need none); a transaction-local setting is allowed in a read-only transaction
        await bind_tenant(conn, tenant)
        edits = await AsyncpgEditStore(cast(asyncpg.Pool, conn)).current()
        outcome_rows = await conn.fetch(MIRROR_OUTCOMES)
        cycle_rows = await conn.fetch(MIRROR_CYCLES)
        card_rows = await conn.fetch(MIRROR_CARDS)
        milestone_rows = await conn.fetch(MIRROR_MILESTONES)
        kpi_rows = await conn.fetch(MIRROR_KPIS)
        reading_rows = await conn.fetch(MIRROR_READINGS)

    mirror_cards = [_card_row(r) for r in card_rows]
    shown_cards, _ = overlay(mirror_cards, edits)
    mirror_milestones = [_milestone_row(r) for r in milestone_rows]
    shown_milestones, _ = overlay(mirror_milestones, edits)
    fields: dict[str, dict[str, Any]] = {r["page_id"]: dict(r) for r in card_rows}

    return ImportBundle(
        outcomes=[
            ImportOutcome(
                code=r["code"],
                title=r["title"],
                track=r["track"],
                target_date=r["target_date"],
                acceptance=r["acceptance"],
                status=r["status"],
                domain=OUTCOME_DOMAINS.get(r["code"]),
                position=n,
                external_id=r["notion_page_id"],
            )
            for n, r in enumerate(outcome_rows)
        ],
        cycles=[ImportCycle(**dict(r)) for r in cycle_rows],
        cards=[
            ImportCard(
                external_id=c.page_id,
                title=c.title,
                status=c.status,
                target_date=card_target_date(fields[c.page_id]["target_date"]),
                next_step=fields[c.page_id]["next_step"],
                position=n,
                outcome_codes=list(c.outcome_codes),
            )
            for n, c in enumerate(shown_cards)
        ],
        milestones=[
            ImportMilestone(
                external_id=m.page_id,
                title=m.title,
                outcome_code=m.outcome_code,
                cycle_no=m.cycle_no,
                due_date=m.due_date,
                done=m.done,
                criterion=m.criterion,
                evidence=m.evidence,
                card_external_ids=list(m.card_page_ids),
            )
            for m in shown_milestones
        ],
        kpis=[ImportKpi(**dict(r)) for r in kpi_rows],
        kpi_readings=[ImportKpiReading(**dict(r)) for r in reading_rows],
        goal_edits=[
            *carried_edits("milestone", mirror_milestones, shown_milestones, edits),
            *carried_edits("card", mirror_cards, shown_cards, edits),
        ],
    )
