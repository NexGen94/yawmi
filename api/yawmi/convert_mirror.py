"""`yawmi-admin convert-mirror`: the one-off conversion of the owner's Notion mirror.

Until now the owner's goals lived in two places: the read-only Notion mirror (schema `raqib`,
the view `yawmi_ro.notion_card_fields`) and, once imported, the local tables. This command turns
the mirror into ordinary local data of the owner's row, in ONE transaction, so that a later
migration (0010) can take the mirror grants and the owner role away:

* each mirror outcome (`O1`..`O12`) becomes a custom outcome `G-<8 hex>` (a local outcome that
  still has an `O` code is re-keyed the same way); the code is derived from the user and the old
  code, so a rolled-back run picks the same one again;
* each mirror card and milestone becomes a local card or milestone (a new uuid, or the uuid of
  the local copy an earlier import made), cycles, KPIs and readings are copied when missing, and
  the Notion page id is cleared from the local row;
* EVERY reference held outside the goal tables is re-mapped from the old reference (outcome code,
  Notion page id) to the new one: `habits.goal_ref`, `habits.outcome`, `goal_tasks.goal_ref`,
  `focus_plans.goal_ref`, `focus_sessions.goal_ref`, `indicators.subject_ref` (goal indicators),
  `notice_sends.ref` (goal notices), `goal_changes.target_id` and the references inside its
  `old_value` and `new_value`, `journal_entries.answers.win_outcome` (the outcome an evening
  answer names), `goal_child_weights.outcome`, and the relations of the goal tables
  themselves (`card_outcomes`, `milestones.outcome`, `milestone_cards`, `kpis.goal_code`). The old
  to new pairs are kept in `goal_ref_map`;
* it refuses (nothing is written) while a reference would be left dangling.

Stop the Raqib sync (n8n) BEFORE running it: the sync writes to the mirror until it is stopped,
and a row written after the conversion is in no local table. The marker records what the mirror
held (row counts, newest `synced_at`) and migration 0010 refuses to run over a mirror that has
grown since; the remedy then is to restore the backup taken before the command and convert again,
because a conversion cannot be repeated over its own result.

`habits.ac_ref` is a criterion label (`AC1.2`) that no table resolves: it is kept as it is, and
the report counts it.

Which role runs it, and why it can read the mirror: the connection is the operator's one, the
`yawmi_api` login of `YAWMI_DATABASE_URL`, like every other `yawmi-admin` command (and
`link-user`). The login holds nothing on the owned tables and, since 0006, nothing on the mirror.
It may read `users` (to check that `--user` is the owner), and it is a member of `yawmi_owner`
(`SET TRUE`, 0005): the transaction switches to `yawmi_owner` (`SET LOCAL ROLE`) with the owner as
tenant. That role is `yawmi_user` plus the column-level reads of the mirror that 0005 gave it and
0006 left it, so it reads exactly the mirror columns the API read before and nothing else (never
`notion_cards.props` nor `kpi_readings.note`), and row-level security limits what it writes to
the owner's rows. It is why the command must run BEFORE migration 0010, which revokes those grants
and drops the role.

Where an earlier import left a local copy of a record (matched by its Notion page id or its `O`
code) the winner is the side the owner was on: the mirror when `goals_source` is `mirror` (or was
never set), the local rows when it is `local`. Goal edits not yet in Notion (pending, or applied
and not yet seen in the mirror) are laid over the mirror values first, as the app showed them.
A record the mirror has and the local tables lack is always created. A run that finds a record
already converted does nothing: the marker `mirror_converted_at` in the owner's settings says the
conversion was made (with the time, and what the mirror held then), and a second run is a no-op. So is a run after migration 0010, which drops
the role the command would switch to.
"""

import hashlib
import json
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid5

import asyncpg

OWNER_ROLE = "yawmi_owner"
MARKER_KEY = "mirror_converted_at"
GOALS_SOURCE_KEY = "goals_source"
_NAMESPACE = UUID("6b0f2c3e-5a71-4c1d-9e0a-3d6f8a4b7c21")
_MAX_LISTED_REFS = 20
DOMAINS = frozenset({"career", "health", "mind", "science"})

# the outcome code of a user's own goal (migration 0005, 0008)
LOCAL_OUTCOME = "G-"
_OLD_OUTCOME_PREFIX = "O"

REFUSALS: dict[str, str] = {
    "not_found": "لا مستخدم بهذا المعرّف؛ المعرّف من أمر users",
    "not_owner": "المرآة للمالك وحده، ولا تحويل لغيره",
    "dangling": "تبقى مراجع لا يقابلها هدف أو بطاقة أو محطة، فلم يُكتب شيء",
}


class ConversionRefused(Exception):
    """The conversion did not run, and nothing was written. `reason` is a key of `REFUSALS`;
    `found` names, per table and column, the references that would have been left dangling."""

    def __init__(self, reason: str, found: dict[str, list[str]] | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.found = found or {}


@dataclass
class ConversionReport:
    """What a run did (or, with `dry_run`, would do): a count per table and step, then warnings."""

    dry_run: bool
    counts: dict[str, int] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    already_converted: bool = False

    def add(self, name: str, n: int = 1) -> None:
        self.counts[name] = self.counts.get(name, 0) + n

    @property
    def changed(self) -> bool:
        return any(n for name, n in self.counts.items() if not name.startswith("kept."))


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


def natural_key(code: str) -> tuple[str, int, str]:
    """`O2` before `O10`: the letters, then the number, then the rest."""
    head = code.rstrip("0123456789")
    tail = code[len(head) :]
    return (head, int(tail) if tail else 0, code)


def new_outcome_code(user_id: UUID, old: str, taken: Iterable[str]) -> str:
    """`G-<8 hex>` for the outcome `old` of `user_id`: derived, so the same inputs give the same
    code; a code already taken is skipped by hashing again."""
    used = set(taken)
    n = 0
    while True:
        digest = hashlib.sha256(f"{user_id}:{old}:{n}".encode()).hexdigest()[:8]
        code = f"{LOCAL_OUTCOME}{digest}"
        if code not in used:
            return code
        n += 1


def stable_uuid(user_id: UUID, kind: str, key: str) -> UUID:
    return uuid5(_NAMESPACE, f"{user_id}:{kind}:{key}")


def as_list(value: Any) -> list[str]:
    """A jsonb array of text as a list (asyncpg gives jsonb back as text)."""
    if value is None:
        return []
    if isinstance(value, str):
        value = json.loads(value)
    return [str(v) for v in value] if isinstance(value, list) else []


def as_day(value: Any) -> date | None:
    """A mirror date: a `date`, or the first ten characters of an ISO text; anything else None."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str) and len(value) >= 10:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


@dataclass(frozen=True)
class GoalEdit:
    target_kind: str
    page_id: str
    field: str
    new_value: Any
    status: str
    applied_at: datetime | None
    created_at: datetime


def chosen_edit(mirror_edited_at: datetime | None, edits: Sequence[GoalEdit]) -> GoalEdit | None:
    """The edit whose value the app showed over the mirror's: the latest pending one, else the
    latest applied one while the mirror row was not edited after it was applied; none otherwise."""
    pending = [e for e in edits if e.status == "pending"]
    chosen: GoalEdit | None = max(pending, key=lambda e: e.created_at, default=None)
    if chosen is None:
        applied = [e for e in edits if e.status == "applied" and e.applied_at is not None]
        latest = max(applied, key=lambda e: (e.applied_at, e.created_at), default=None)  # type: ignore[arg-type,return-value]
        if (
            latest is not None
            and latest.applied_at is not None
            and (mirror_edited_at is None or mirror_edited_at <= latest.applied_at)
        ):
            chosen = latest
    return chosen


def shown_value(
    base: Any, mirror_edited_at: datetime | None, edits: Sequence[GoalEdit], *, is_day: bool = False
) -> Any:
    """The value the app showed for a mirror field: the latest pending edit, else the latest
    applied one while the mirror row was not edited after it was applied, else the mirror's."""
    chosen = chosen_edit(mirror_edited_at, edits)
    if chosen is None:
        return base
    return as_day(chosen.new_value) if is_day else chosen.new_value


def done_moment(
    mirror_edited_at: datetime | None, edits: Sequence[GoalEdit], fallback: datetime
) -> datetime:
    """When a milestone shown as done was completed: the edit that made it so (applied: when it was
    applied; pending: when it was made), else the mirror row's last edit, else `fallback`."""
    chosen = chosen_edit(mirror_edited_at, edits)
    if chosen is not None:
        return chosen.applied_at if chosen.applied_at is not None else chosen.created_at
    return mirror_edited_at or fallback


def remap_json(value: Any, mapping: dict[str, str]) -> Any:
    """A jsonb value (text, list of text, or null) with every reference of `mapping` replaced."""
    if isinstance(value, str):
        return mapping.get(value, value)
    if isinstance(value, list):
        return [mapping.get(v, v) if isinstance(v, str) else v for v in value]
    return value


# ---------------------------------------------------------------------------
# SQL: the mirror (read as yawmi_owner, named columns only)
# ---------------------------------------------------------------------------

MIRROR_GOALS = """
SELECT code, title, track, target_date, acceptance, status, notion_page_id
FROM raqib.goals
"""
MIRROR_CYCLES = """
SELECT cycle_no, stage_no, start_date, end_date, review_start, review_end, theme, gate
FROM raqib.cycles
ORDER BY cycle_no
"""
MIRROR_CARDS = """
SELECT c.page_id, c.title, c.status, c.outcome_codes, c.notion_edited_at,
       f.target_date, f.next_step
FROM raqib.notion_cards AS c
LEFT JOIN yawmi_ro.notion_card_fields AS f ON c.page_id = f.page_id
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
MIRROR_READINGS = """
SELECT kpi_code, reading_date, value, source
FROM raqib.kpi_readings
ORDER BY kpi_code, reading_date, source
"""

# ---------------------------------------------------------------------------
# SQL: the local tables of the owner (row-level security gives the tenant's rows)
# ---------------------------------------------------------------------------

LOCAL_OUTCOMES = """
SELECT code, title, track, target_date, acceptance, status, domain, position, description,
       external_id
FROM yawmi.outcomes
"""
LOCAL_CARDS = "SELECT id, external_id FROM yawmi.cards"
LOCAL_MILESTONES = "SELECT id, external_id FROM yawmi.milestones"
LOCAL_CYCLES = "SELECT cycle_no FROM yawmi.cycles"
LOCAL_KPIS = "SELECT code FROM yawmi.kpis"
LOCAL_READINGS = "SELECT kpi_code, reading_date, source FROM yawmi.kpi_readings"
LOCAL_REF_MAP = "SELECT old_ref, target_kind, new_ref FROM yawmi.goal_ref_map"
LOCAL_EDITS = """
SELECT target_kind, page_id, field, new_value, status, applied_at, created_at
FROM yawmi.goal_edits
WHERE status IN ('pending', 'applied')
"""
# What the mirror holds when the conversion starts. Migration 0010 compares the mirror with this
# (as the marker's `mirror`), so a row the Raqib sync wrote afterwards is not dropped unseen.
MIRROR_STATS = """
SELECT
  (SELECT count(*) FROM raqib.goals) AS goals,
  (SELECT count(*) FROM raqib.notion_cards) AS cards,
  (SELECT count(*) FROM raqib.notion_milestones) AS milestones,
  greatest(
    (SELECT max(synced_at) FROM raqib.notion_cards),
    (SELECT max(synced_at) FROM raqib.notion_milestones)
  ) AS max_synced_at
"""
SETTING = "SELECT value FROM yawmi.user_settings WHERE key = $1"
UPSERT_SETTING = """
INSERT INTO yawmi.user_settings (key, value) VALUES ($1, $2::jsonb)
ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value
"""

INSERT_OUTCOME = """
INSERT INTO yawmi.outcomes
  (code, title, track, target_date, acceptance, status, domain, position, description)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
"""
INSERT_CYCLE = """
INSERT INTO yawmi.cycles
  (cycle_no, stage_no, start_date, end_date, review_start, review_end, theme, gate)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
"""
UPDATE_CYCLE = """
UPDATE yawmi.cycles
SET stage_no = $2, start_date = $3, end_date = $4, review_start = $5, review_end = $6,
    theme = $7, gate = $8, updated_at = now()
WHERE cycle_no = $1
  AND (stage_no, start_date, end_date, review_start, review_end, theme, gate)
      IS DISTINCT FROM ($2::smallint, $3::date, $4::date, $5::date, $6::date, $7::text, $8::text)
"""
INSERT_CARD = """
INSERT INTO yawmi.cards (id, title, status, target_date, next_step, position)
VALUES ($1, $2, $3, $4, $5, $6)
"""
UPDATE_CARD = """
UPDATE yawmi.cards
SET title = $2, status = $3, target_date = $4, next_step = $5, position = $6,
    external_id = NULL, updated_at = now()
WHERE id = $1
"""
DETACH_CARD = "UPDATE yawmi.cards SET external_id = NULL WHERE id = $1"
INSERT_MILESTONE = """
INSERT INTO yawmi.milestones
  (id, title, outcome, cycle_no, due_date, done, done_at, criterion, evidence)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
"""
UPDATE_MILESTONE = """
UPDATE yawmi.milestones
SET title = $2, outcome = $3, cycle_no = $4, due_date = $5, done = $6,
    done_at = CASE WHEN $6 THEN COALESCE(done_at, $7) END, criterion = $8, evidence = $9,
    external_id = NULL, updated_at = now()
WHERE id = $1
"""
DETACH_MILESTONE = "UPDATE yawmi.milestones SET external_id = NULL WHERE id = $1"
INSERT_KPI = """
INSERT INTO yawmi.kpis
  (code, name, unit, direction, target, target_low, target_high, frequency, goal_code)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
"""
UPDATE_KPI = """
UPDATE yawmi.kpis
SET name = $2, unit = $3, direction = $4, target = $5, target_low = $6, target_high = $7,
    frequency = $8, goal_code = $9, updated_at = now()
WHERE code = $1
  AND (name, unit, direction, target, target_low, target_high, frequency, goal_code)
      IS DISTINCT FROM ($2::text, $3::text, $4::text, $5::numeric, $6::numeric, $7::numeric,
                        $8::text, $9::text)
"""
INSERT_READING = """
INSERT INTO yawmi.kpi_readings (id, kpi_code, reading_date, value, source)
VALUES ($1, $2, $3, $4, $5)
"""
UPDATE_READING = """
UPDATE yawmi.kpi_readings SET value = $4
WHERE kpi_code = $1 AND reading_date = $2 AND source = $3 AND value IS DISTINCT FROM $4::numeric
"""
INSERT_CARD_OUTCOME = """
INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2) ON CONFLICT DO NOTHING
"""
INSERT_MILESTONE_CARD = """
INSERT INTO yawmi.milestone_cards (milestone_id, card_id) VALUES ($1, $2) ON CONFLICT DO NOTHING
"""
UPSERT_REF = """
INSERT INTO yawmi.goal_ref_map (old_ref, target_kind, new_ref) VALUES ($1, $2, $3)
ON CONFLICT (user_id, old_ref) DO UPDATE SET target_kind = excluded.target_kind,
  new_ref = excluded.new_ref
"""

# Re-keying a local outcome whose code is an `O` one: the children first, then the old row goes.
# Each statement's rows are counted under its `remapped.<table>.<column>` name (W19 S9: a child
# table that changes with no count line naming it reads as an unexplained difference).
REPOINT_OUTCOME: tuple[tuple[str, str], ...] = (
    (
        "remapped.card_outcomes.outcome",
        "UPDATE yawmi.card_outcomes SET outcome = $2 WHERE outcome = $1",
    ),
    ("remapped.milestones.outcome", "UPDATE yawmi.milestones SET outcome = $2 WHERE outcome = $1"),
    ("remapped.kpis.goal_code", "UPDATE yawmi.kpis SET goal_code = $2 WHERE goal_code = $1"),
    (
        "remapped.goal_child_weights.outcome",
        "UPDATE yawmi.goal_child_weights SET outcome = $2 WHERE outcome = $1",
    ),
)
DELETE_OUTCOME = "DELETE FROM yawmi.outcomes WHERE code = $1"

# `(table, column, extra filter, uniqueness guard, bumps updated_at)`: every reference held
# outside the goal tables. A guard is the `NOT EXISTS` that keeps a re-mapped row from colliding
# with a row that already has the new reference (the row is then left and found by the check).
_NO_INDICATOR_AT_NEW = (
    "NOT EXISTS (SELECT 1 FROM yawmi.indicators AS i WHERE i.subject_kind = t.subject_kind"
    " AND i.subject_ref = m.new)"
)
_NO_NOTICE_AT_NEW = (
    "NOT EXISTS (SELECT 1 FROM yawmi.notice_sends AS s WHERE s.kind = t.kind"
    " AND s.ref = m.new AND s.day = t.day)"
)
REF_COLUMNS: tuple[tuple[str, str, str, str, bool], ...] = (
    ("habits", "goal_ref", "TRUE", "TRUE", True),
    ("goal_tasks", "goal_ref", "TRUE", "TRUE", True),
    ("focus_plans", "goal_ref", "TRUE", "TRUE", True),
    ("focus_sessions", "goal_ref", "TRUE", "TRUE", False),
    (
        "indicators",
        "subject_ref",
        "t.subject_kind = 'goal'",
        _NO_INDICATOR_AT_NEW,
        True,
    ),
    (
        "notice_sends",
        "ref",
        "t.kind = 'goal_indicator'",
        _NO_NOTICE_AT_NEW,
        False,
    ),
)
# live configuration must resolve to a local goal, card or milestone; the logs only must not
# keep an old reference
STRICT = frozenset(
    {"habits.goal_ref", "goal_tasks.goal_ref", "focus_plans.goal_ref", "indicators.subject_ref"}
)

_VALID_REFS = (
    "SELECT code AS ref FROM yawmi.outcomes UNION ALL SELECT id::text FROM yawmi.cards"
    " UNION ALL SELECT id::text FROM yawmi.milestones"
)


def _remap_sql(table: str, column: str, where: str, guard: str, touch: bool) -> str:
    bump = ", updated_at = now()" if touch else ""
    return (
        f"UPDATE yawmi.{table} AS t SET {column} = m.new{bump}"
        f" FROM unnest($1::text[], $2::text[]) AS m(old, new)"
        f" WHERE t.{column} = m.old AND {where} AND {guard}"
    )


def _affected(tag: str) -> int:
    return int(tag.rsplit(" ", 1)[-1])


async def _repoint_outcome(
    conn: asyncpg.Connection, report: ConversionReport, old: str, new: str
) -> None:
    """Move the children of the outcome `old` to `new`, counting each table's rows."""
    for name, statement in REPOINT_OUTCOME:
        if n := _affected(await conn.execute(statement, old, new)):
            report.add(name, n)


@dataclass
class _Maps:
    """Old reference to new, by kind (a card's page id never meets an outcome's code)."""

    outcomes: dict[str, str] = field(default_factory=dict)
    cards: dict[str, str] = field(default_factory=dict)
    milestones: dict[str, str] = field(default_factory=dict)

    def all(self) -> dict[str, str]:
        return {**self.cards, **self.milestones, **self.outcomes}


async def _sync_ref_map(
    conn: asyncpg.Connection, maps: _Maps, existing: list[asyncpg.Record], report: ConversionReport
) -> None:
    """Write the old to new pairs that are not stored as they are; a pair that an earlier import
    stored with an `O` code as its target is pointed at the new code."""
    stored = {r["old_ref"]: (r["target_kind"], r["new_ref"]) for r in existing}
    wanted: dict[str, tuple[str, str]] = {}
    for kind, mapping in (
        ("outcome", maps.outcomes),
        ("card", maps.cards),
        ("milestone", maps.milestones),
    ):
        for old, new in mapping.items():
            wanted[old] = (kind, new)
    for old, (kind, new) in stored.items():
        if kind == "outcome" and new in maps.outcomes:
            wanted.setdefault(old, (kind, maps.outcomes[new]))
    for old, pair in wanted.items():
        if stored.get(old) != pair:
            await conn.execute(UPSERT_REF, old, pair[0], pair[1])
            report.add("goal_ref_map.written")


async def convert_mirror(
    pool: asyncpg.Pool, user_id: UUID, *, dry_run: bool = False, now: datetime | None = None
) -> ConversionReport:
    """Convert the mirror of the owner `user_id` (see the module docstring); `dry_run` runs every
    step in the transaction and rolls it back, so its counts are those of the real run.

    Raises `ConversionRefused`; nothing is written then."""
    report = ConversionReport(dry_run=dry_run)
    stamp = (now or datetime.now(UTC)).isoformat()
    async with pool.acquire() as conn:
        transaction = conn.transaction()
        await transaction.start()
        try:
            await _run(conn, user_id, report, stamp)
        except BaseException:
            await transaction.rollback()
            raise
        if dry_run:
            await transaction.rollback()
        else:
            await transaction.commit()
    return report


async def _run(conn: asyncpg.Connection, user_id: UUID, report: ConversionReport, stamp: str):
    # the operator's own login: the accounts table is the one thing it reads before the switch
    account = await conn.fetchrow(
        "SELECT is_owner FROM yawmi.users WHERE id = $1 FOR UPDATE", user_id
    )
    if account is None:
        raise ConversionRefused("not_found")
    if not account["is_owner"]:
        raise ConversionRefused("not_owner")
    if not await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1"
        " AND pg_has_role(current_user, oid, 'SET'))",
        OWNER_ROLE,
    ):
        # migration 0010 dropped the role, or revoked the login's right to switch to it and kept
        # the role only because another database of the server still grants it something: either
        # way it ran after a conversion (or on a database that never had a mirror), there is
        # nothing left to convert, and a re-run is a no-op
        report.already_converted = True
        return
    await conn.execute(
        "SELECT set_config('yawmi.user_id', $1, true), set_config('role', $2, true)",
        str(user_id),
        OWNER_ROLE,
    )

    if await conn.fetchval(SETTING, MARKER_KEY) is not None:
        report.already_converted = True
        return

    stats = await conn.fetchrow(MIRROR_STATS)
    assert stats is not None
    mirror = {
        "goals": stats["goals"],
        "cards": stats["cards"],
        "milestones": stats["milestones"],
        "max_synced_at": stats["max_synced_at"].isoformat() if stats["max_synced_at"] else None,
    }
    source = await conn.fetchval(SETTING, GOALS_SOURCE_KEY)
    mirror_wins = source is None or json.loads(source) != "local"
    edits = [
        GoalEdit(
            target_kind=r["target_kind"],
            page_id=r["page_id"],
            field=r["field"],
            new_value=json.loads(r["new_value"]),
            status=r["status"],
            applied_at=r["applied_at"],
            created_at=r["created_at"],
        )
        for r in await conn.fetch(LOCAL_EDITS)
    ]
    maps = _Maps()
    ref_rows = await conn.fetch(LOCAL_REF_MAP)

    await _outcomes(conn, user_id, report, maps, mirror_wins)
    await _cycles(conn, report, mirror_wins)
    card_ids = await _cards(conn, user_id, report, maps, mirror_wins, edits)
    await _milestones(
        conn, user_id, report, maps, mirror_wins, edits, card_ids, datetime.fromisoformat(stamp)
    )
    await _kpis(conn, user_id, report, maps, mirror_wins)
    await _sync_ref_map(conn, maps, ref_rows, report)
    await _remap(conn, report, maps, ref_rows)
    report.counts["kept.habits.ac_ref"] = await conn.fetchval(
        "SELECT count(*) FROM yawmi.habits WHERE ac_ref IS NOT NULL"
    )
    await _check(conn, maps, ref_rows)
    await conn.execute(UPSERT_SETTING, MARKER_KEY, json.dumps({"at": stamp, "mirror": mirror}))


# ---------------------------------------------------------------------------
# The goal tables
# ---------------------------------------------------------------------------


def _domain(track: str | None) -> str | None:
    return track if track in DOMAINS else None


async def _outcomes(
    conn: asyncpg.Connection,
    user_id: UUID,
    report: ConversionReport,
    maps: _Maps,
    mirror_wins: bool,
) -> None:
    local = {r["code"]: r for r in await conn.fetch(LOCAL_OUTCOMES)}
    mirror = {r["code"]: r for r in await conn.fetch(MIRROR_GOALS)}
    taken = set(local)
    old_codes = sorted(
        {*mirror, *(c for c in local if not c.startswith(LOCAL_OUTCOME))}, key=natural_key
    )
    for position, old in enumerate(old_codes):
        new = new_outcome_code(user_id, old, taken)
        taken.add(new)
        theirs, mine = mirror.get(old), local.get(old)
        # the side that wins; the local row supplies what the mirror has no column for
        use = theirs if (theirs is not None and (mine is None or mirror_wins)) else mine
        assert use is not None
        row = (
            new,
            use["title"],
            use["track"],
            use["target_date"],
            use["acceptance"],
            use["status"],
            (mine["domain"] if mine is not None else None) or _domain(use["track"]),
            mine["position"] if mine is not None else position,
            mine["description"] if mine is not None else None,
        )
        await conn.execute(INSERT_OUTCOME, *row)
        if mine is not None:
            await _repoint_outcome(conn, report, old, new)
            await conn.execute(DELETE_OUTCOME, old)
            report.add("outcomes.converted")
        else:
            report.add("outcomes.created")
        maps.outcomes[old] = new
        page = (theirs["notion_page_id"] if theirs is not None else None) or (
            mine["external_id"] if mine is not None else None
        )
        if page:
            maps.outcomes[page] = new


async def _cycles(conn: asyncpg.Connection, report: ConversionReport, mirror_wins: bool) -> None:
    have = {r["cycle_no"] for r in await conn.fetch(LOCAL_CYCLES)}
    for r in await conn.fetch(MIRROR_CYCLES):
        values = tuple(
            r[k]
            for k in (
                "cycle_no",
                "stage_no",
                "start_date",
                "end_date",
                "review_start",
                "review_end",
                "theme",
                "gate",
            )
        )
        if r["cycle_no"] not in have:
            await conn.execute(INSERT_CYCLE, *values)
            report.add("cycles.created")
        elif mirror_wins and _affected(await conn.execute(UPDATE_CYCLE, *values)):
            report.add("cycles.updated")


def _edits_of(edits: Sequence[GoalEdit], kind: str, page: str, name: str) -> list[GoalEdit]:
    return [e for e in edits if (e.target_kind, e.page_id, e.field) == (kind, page, name)]


async def _cards(
    conn: asyncpg.Connection,
    user_id: UUID,
    report: ConversionReport,
    maps: _Maps,
    mirror_wins: bool,
    edits: Sequence[GoalEdit],
) -> dict[str, UUID]:
    local = {r["external_id"]: r["id"] for r in await conn.fetch(LOCAL_CARDS) if r["external_id"]}
    ids: dict[str, UUID] = {}
    for position, r in enumerate(await conn.fetch(MIRROR_CARDS)):
        page = r["page_id"]
        existing = local.get(page)
        card_id = existing or stable_uuid(user_id, "card", page)
        ids[page] = card_id
        maps.cards[page] = str(card_id)
        status = shown_value(
            r["status"], r["notion_edited_at"], _edits_of(edits, "card", page, "status")
        )
        values = (card_id, r["title"], status, as_day(r["target_date"]), r["next_step"], position)
        if existing is None:
            await conn.execute(INSERT_CARD, *values)
            report.add("cards.created")
        else:
            await conn.execute(
                UPDATE_CARD if mirror_wins else DETACH_CARD,
                *(values if mirror_wins else values[:1]),
            )
            report.add("cards.converted")
        if existing is None or mirror_wins:
            await conn.execute("DELETE FROM yawmi.card_outcomes WHERE card_id = $1", card_id)
            for code in as_list(r["outcome_codes"]):
                new = maps.outcomes.get(code)
                if new is None:
                    report.warnings.append("outcome_of_card_unknown")
                    continue
                await conn.execute(INSERT_CARD_OUTCOME, card_id, new)
    # a local copy whose page the mirror no longer has: only detached from Notion
    for page, card_id in local.items():
        if page not in ids:
            await conn.execute(DETACH_CARD, card_id)
            maps.cards[page] = str(card_id)
            report.add("cards.converted")
    return ids


async def _milestones(
    conn: asyncpg.Connection,
    user_id: UUID,
    report: ConversionReport,
    maps: _Maps,
    mirror_wins: bool,
    edits: Sequence[GoalEdit],
    card_ids: dict[str, UUID],
    ran_at: datetime,
) -> None:
    local = {
        r["external_id"]: r["id"] for r in await conn.fetch(LOCAL_MILESTONES) if r["external_id"]
    }
    cycles = {r["cycle_no"] for r in await conn.fetch(LOCAL_CYCLES)}
    seen: set[str] = set()
    for r in await conn.fetch(MIRROR_MILESTONES):
        page = r["page_id"]
        seen.add(page)
        existing = local.get(page)
        milestone_id = existing or stable_uuid(user_id, "milestone", page)
        maps.milestones[page] = str(milestone_id)
        edited = r["notion_edited_at"]
        done_edits = _edits_of(edits, "milestone", page, "done")
        done = shown_value(r["done"], edited, done_edits)
        due = shown_value(
            r["due_date"], edited, _edits_of(edits, "milestone", page, "due_date"), is_day=True
        )
        evidence = shown_value(
            r["evidence"], edited, _edits_of(edits, "milestone", page, "evidence")
        )
        outcome = maps.outcomes.get(r["outcome_code"]) if r["outcome_code"] else None
        if r["outcome_code"] and outcome is None:
            report.warnings.append("outcome_of_milestone_unknown")
        cycle = r["cycle_no"] if r["cycle_no"] in cycles else None
        if r["cycle_no"] is not None and cycle is None:
            report.warnings.append("cycle_of_milestone_unknown")
        values = (
            milestone_id,
            r["title"],
            outcome,
            cycle,
            due,
            bool(done),
            done_moment(edited, done_edits, ran_at) if done else None,
            r["criterion"],
            evidence,
        )
        if existing is None:
            await conn.execute(INSERT_MILESTONE, *values)
            report.add("milestones.created")
        else:
            await conn.execute(
                UPDATE_MILESTONE if mirror_wins else DETACH_MILESTONE,
                *(values if mirror_wins else values[:1]),
            )
            report.add("milestones.converted")
        if existing is None or mirror_wins:
            await conn.execute(
                "DELETE FROM yawmi.milestone_cards WHERE milestone_id = $1", milestone_id
            )
            for page_id in as_list(r["card_page_ids"]):
                card = card_ids.get(page_id)
                if card is None:
                    report.warnings.append("card_of_milestone_unknown")
                    continue
                await conn.execute(INSERT_MILESTONE_CARD, milestone_id, card)
    for page, milestone_id in local.items():
        if page not in seen:
            await conn.execute(DETACH_MILESTONE, milestone_id)
            maps.milestones[page] = str(milestone_id)
            report.add("milestones.converted")


async def _kpis(
    conn: asyncpg.Connection,
    user_id: UUID,
    report: ConversionReport,
    maps: _Maps,
    mirror_wins: bool,
) -> None:
    have = {r["code"] for r in await conn.fetch(LOCAL_KPIS)}
    for r in await conn.fetch(MIRROR_KPIS):
        goal = maps.outcomes.get(r["goal_code"]) if r["goal_code"] else None
        if r["goal_code"] and goal is None:
            report.warnings.append("outcome_of_kpi_unknown")
        values = (
            r["code"],
            r["name"],
            r["unit"],
            r["direction"],
            r["target"],
            r["target_low"],
            r["target_high"],
            r["frequency"],
            goal,
        )
        if r["code"] not in have:
            await conn.execute(INSERT_KPI, *values)
            report.add("kpis.created")
        elif mirror_wins and _affected(await conn.execute(UPDATE_KPI, *values)):
            report.add("kpis.updated")
    readings = {
        (r["kpi_code"], r["reading_date"], r["source"]) for r in await conn.fetch(LOCAL_READINGS)
    }
    kpis = {r["code"] for r in await conn.fetch(LOCAL_KPIS)}
    for r in await conn.fetch(MIRROR_READINGS):
        key = (r["kpi_code"], r["reading_date"], r["source"])
        if r["kpi_code"] not in kpis:
            report.warnings.append("kpi_of_reading_unknown")
            continue
        if key not in readings:
            reading_id = stable_uuid(user_id, "reading", "|".join(map(str, key)))
            await conn.execute(
                INSERT_READING,
                reading_id,
                r["kpi_code"],
                r["reading_date"],
                r["value"],
                r["source"],
            )
            report.add("kpi_readings.created")
        elif mirror_wins and _affected(
            await conn.execute(
                UPDATE_READING, r["kpi_code"], r["reading_date"], r["source"], r["value"]
            )
        ):
            report.add("kpi_readings.updated")


# ---------------------------------------------------------------------------
# The references held outside the goal tables
# ---------------------------------------------------------------------------

_CHANGE_FIELDS = {
    "outcome_code": "outcomes",
    "outcome_codes": "outcomes",
    "card_page_ids": "cards",
}


async def _remap(
    conn: asyncpg.Connection, report: ConversionReport, maps: _Maps, ref_rows: list[asyncpg.Record]
) -> None:
    everything = maps.all()
    # a pair stored by an earlier import (old reference -> local key) also re-maps what holds it
    for r in ref_rows:
        if r["old_ref"] not in everything:
            everything[r["old_ref"]] = maps.outcomes.get(r["new_ref"], r["new_ref"])
    if everything:
        olds, news = list(everything), list(everything.values())
        for table, column, where, guard, touch in REF_COLUMNS:
            tag = await conn.execute(_remap_sql(table, column, where, guard, touch), olds, news)
            if n := _affected(tag):
                report.add(f"remapped.{table}.{column}", n)
    if maps.outcomes:
        tag = await conn.execute(
            "UPDATE yawmi.habits AS t SET outcome = m.new, updated_at = now()"
            " FROM unnest($1::text[], $2::text[]) AS m(old, new) WHERE t.outcome = m.old",
            list(maps.outcomes),
            list(maps.outcomes.values()),
        )
        if n := _affected(tag):
            report.add("remapped.habits.outcome", n)
    await _remap_changes(conn, report, maps)
    await _remap_journal(conn, report, maps)


async def _remap_journal(conn: asyncpg.Connection, report: ConversionReport, maps: _Maps) -> None:
    """The outcome an evening journal answer names as the day's win (`answers.win_outcome`)."""
    if not maps.outcomes:
        return
    tag = await conn.execute(
        "UPDATE yawmi.journal_entries AS t"
        " SET answers = jsonb_set(t.answers, '{win_outcome}', to_jsonb(m.new))"
        " FROM unnest($1::text[], $2::text[]) AS m(old, new)"
        " WHERE t.answers->>'win_outcome' = m.old",
        list(maps.outcomes),
        list(maps.outcomes.values()),
    )
    if n := _affected(tag):
        report.add("remapped.journal_entries.answers.win_outcome", n)


async def _remap_changes(conn: asyncpg.Connection, report: ConversionReport, maps: _Maps) -> None:
    for kind, mapping in (
        ("outcome", maps.outcomes),
        ("card", maps.cards),
        ("milestone", maps.milestones),
    ):
        if not mapping:
            continue
        tag = await conn.execute(
            "UPDATE yawmi.goal_changes AS t SET target_id = m.new"
            " FROM unnest($1::text[], $2::text[]) AS m(old, new)"
            " WHERE t.target_kind = $3 AND t.target_id = m.old",
            list(mapping),
            list(mapping.values()),
            kind,
        )
        if n := _affected(tag):
            report.add("remapped.goal_changes.target_id", n)
    rows = await conn.fetch(
        "SELECT id, field, old_value, new_value FROM yawmi.goal_changes WHERE field = ANY($1)",
        list(_CHANGE_FIELDS),
    )
    for r in rows:
        mapping = getattr(maps, _CHANGE_FIELDS[r["field"]])
        before = [
            json.loads(v) if v is not None else None for v in (r["old_value"], r["new_value"])
        ]
        after = [remap_json(v, mapping) for v in before]
        if after != before:
            await conn.execute(
                "UPDATE yawmi.goal_changes SET old_value = $2::jsonb, new_value = $3::jsonb"
                " WHERE id = $1",
                r["id"],
                None if after[0] is None else json.dumps(after[0], ensure_ascii=False),
                json.dumps(after[1], ensure_ascii=False),
            )
            report.add("remapped.goal_changes.values")


async def _check(conn: asyncpg.Connection, maps: _Maps, ref_rows: list[asyncpg.Record]) -> None:
    """Refuse while a reference would stay behind: live configuration must resolve to a local
    goal, card or milestone; a log (the change log, the sent notices, the focus sessions) must
    not keep a reference that was converted."""
    found: dict[str, list[str]] = {}

    def keep(name: str, rows: Iterable[asyncpg.Record]) -> None:
        refs = sorted({str(r["ref"]) for r in rows})
        if refs:
            found[name] = refs[:_MAX_LISTED_REFS]

    old = list({*maps.all(), *(r["old_ref"] for r in ref_rows)})
    for table, column, where, _guard, _touch in REF_COLUMNS:
        name = f"{table}.{column}"
        if name in STRICT:
            rows = await conn.fetch(
                f"SELECT t.{column} AS ref FROM yawmi.{table} AS t"
                f" WHERE t.{column} IS NOT NULL AND {where}"
                f" AND t.{column} NOT IN ({_VALID_REFS})"
            )
        else:
            rows = await conn.fetch(
                f"SELECT t.{column} AS ref FROM yawmi.{table} AS t"
                f" WHERE t.{column} = ANY($1) AND {where}",
                old,
            )
        keep(name, rows)
    keep(
        "goal_changes.target_id",
        await conn.fetch(
            "SELECT target_id AS ref FROM yawmi.goal_changes WHERE target_id = ANY($1)", old
        ),
    )
    keep(
        "journal_entries.answers.win_outcome",
        await conn.fetch(
            "SELECT answers->>'win_outcome' AS ref FROM yawmi.journal_entries"
            " WHERE answers->>'win_outcome' = ANY($1)",
            old,
        ),
    )
    keep(
        "habits.outcome",
        await conn.fetch(
            "SELECT outcome AS ref FROM yawmi.habits"
            " WHERE outcome IS NOT NULL AND outcome NOT IN (SELECT code FROM yawmi.outcomes)"
        ),
    )
    keep(
        "outcomes.code",
        await conn.fetch("SELECT code AS ref FROM yawmi.outcomes WHERE code !~ '^G-[0-9a-f]{8}$'"),
    )
    if found:
        raise ConversionRefused("dangling", found)
