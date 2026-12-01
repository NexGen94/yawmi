"""The mirror source of the import (`yawmi.imports.mirror`) and the `yawmi-admin` commands of Phase A.

`read_mirror_bundle` reads the Notion mirror (`raqib.*`, `yawmi_ro.notion_card_fields`) with
named columns and lays the goal edits over it as the mirror source shows them: a pending edit and
an applied edit the mirror has not caught up with become the local value, and each is carried
over as one `yawmi.goal_changes` row. Re-importing the same mirror changes nothing. Postgres
only, except the parser and the exit codes. The server's day is 2026-11-10.
"""

import argparse
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta

import asyncpg
import pytest
from goals_harness import PREFIX, PostgresGoals
from test_parity_phase_a import NOW, open_parity_pool, seed_full_fixture

from yawmi import admin
from yawmi.db.tenant import OWNER_ID
from yawmi.imports.mirror import OUTCOME_DOMAINS, read_mirror_bundle
from yawmi.imports.parity import ParityDiff, run_parity_check
from yawmi.imports.store import AsyncpgImportStore
from yawmi.prefs.memory import InMemoryPrefsStore


@pytest.fixture
async def pg_pool() -> AsyncIterator[asyncpg.Pool]:
    async with open_parity_pool() as pool:
        yield pool


async def test_import_mirror_populates_goal_ref_map_and_reapply_is_idempotent(
    pg_pool: asyncpg.Pool,
) -> None:
    # Seed raqib.goals (including O6, O7), cycles, notion_cards, notion_milestones, kpis, kpi_readings
    await seed_full_fixture(pg_pool)
    bundle = await read_mirror_bundle(pg_pool)
    assert {o.code: o.domain for o in bundle.outcomes if o.code in {"O6", "O7"}} == {
        "O6": "science",
        "O7": "science",
    }
    assert len(bundle.outcomes) == 12 and len(bundle.cycles) == 2
    assert len(bundle.cards) == 3 and len(bundle.milestones) == 5
    assert {k.code for k in bundle.kpis} == {"workshops_total", "books_total"}
    assert len(bundle.kpi_readings) == 3
    card = next(c for c in bundle.cards if c.external_id == PREFIX + "c1")
    assert card.target_date == date(2027, 3, 1) and card.next_step == "المشي يومياً"
    assert card.outcome_codes == ["O1", "O2"]
    store = AsyncpgImportStore(pg_pool)
    p1 = await store.create_preview("mirror", bundle, NOW)
    assert p1.warnings == []
    await store.apply_run(p1.run_id, {}, NOW)

    mapped = await pg_pool.fetch("SELECT old_ref, target_kind, new_ref FROM yawmi.goal_ref_map")
    assert {r["old_ref"] for r in mapped} >= {"O1", "t13_c1", "t13_m1"}
    domains = dict(await pg_pool.fetch("SELECT code, domain FROM yawmi.outcomes"))
    assert domains == {f"O{n}": OUTCOME_DOMAINS.get(f"O{n}") for n in range(1, 13)}
    assert domains["O3"] is None and domains["O1"] == "health" and domains["O4"] == "career"

    # Second run is completely idempotent
    p2 = await store.create_preview(
        "mirror", await read_mirror_bundle(pg_pool), NOW + timedelta(minutes=1)
    )
    assert p2.counts["insert"] == 0 and p2.counts["update"] == 0
    assert p2.counts["conflict"] == 0 and p2.counts["skip"] == len(p2.items)


async def test_import_mirror_migrates_pending_and_unlagged_goal_edits_for_zero_parity(
    pg_pool: asyncpg.Pool,
) -> None:
    # Seed raqib milestone due_date=2026-11-10 + unlagged applied goal_edit due_date=2026-11-15
    # + pending goal_edit evidence="دليل جديد"
    g = PostgresGoals(pg_pool)
    await g.outcome("O1")
    edited = datetime(2026, 11, 9, 6, 0, tzinfo=UTC)
    m1 = await g.milestone("m1", "O1", due=date(2026, 11, 10), evidence="دليل", edited=edited)
    await g.edit(
        "milestone",
        m1,
        "due_date",
        date(2026, 11, 10),
        date(2026, 11, 15),
        applied_at=datetime(2026, 11, 11, 9, 0, tzinfo=UTC),
    )
    await g.edit("milestone", m1, "evidence", "دليل", "دليل جديد")
    # an applied edit the mirror has caught up with (edited in Notion after it): the mirror wins
    m2 = await g.milestone("m2", "O1", done=False, edited=datetime(2026, 11, 12, tzinfo=UTC))
    await g.edit(
        "milestone", m2, "done", False, True, applied_at=datetime(2026, 11, 11, tzinfo=UTC)
    )
    c1 = await g.card("c1", status="لم تبدأ", outcomes=["O1"])
    await g.edit("card", c1, "status", "لم تبدأ", "جارية")

    bundle = await read_mirror_bundle(pg_pool)
    milestone = next(m for m in bundle.milestones if m.external_id == m1)
    assert milestone.due_date == date(2026, 11, 15) and milestone.evidence == "دليل جديد"
    assert next(m for m in bundle.milestones if m.external_id == m2).done is False
    assert next(c for c in bundle.cards if c.external_id == c1).status == "جارية"
    assert sorted((e.target_ref, e.field, e.old_value, e.new_value) for e in bundle.goal_edits) == [
        (c1, "status", "لم تبدأ", "جارية"),
        (m1, "due_date", "2026-11-10", "2026-11-15"),
        (m1, "evidence", "دليل", "دليل جديد"),
    ]
    store = AsyncpgImportStore(pg_pool)
    p = await store.create_preview("mirror", bundle, NOW)
    await store.apply_run(p.run_id, {}, NOW)

    local = await pg_pool.fetchrow(
        "SELECT due_date, evidence FROM yawmi.milestones WHERE external_id = $1", m1
    )
    assert (local["due_date"], local["evidence"]) == (date(2026, 11, 15), "دليل جديد")
    changes = await pg_pool.fetch(
        "SELECT target_kind, target_id, field, note FROM yawmi.goal_changes ORDER BY field"
    )
    assert [(r["target_kind"], r["target_id"], r["field"]) for r in changes] == [
        ("milestone", m1, "due_date"),
        ("milestone", m1, "evidence"),
        ("card", c1, "status"),
    ]
    assert all("يومي:" in r["note"] for r in changes)

    diffs = await run_parity_check(pg_pool)
    assert diffs == []

    # a second import carries nothing over again
    again = await store.create_preview("mirror", await read_mirror_bundle(pg_pool), NOW)
    await store.apply_run(again.run_id, {}, NOW + timedelta(minutes=1))
    assert again.counts["insert"] == 0 and again.counts["update"] == 0
    assert await pg_pool.fetchval("SELECT count(*) FROM yawmi.goal_changes") == 3


async def test_import_dry_run_writes_nothing(pg_pool: asyncpg.Pool) -> None:
    await seed_full_fixture(pg_pool)
    preview, run = await admin.import_from_mirror(pg_pool, apply=False, now=NOW)
    assert run is None
    assert preview.counts["insert"] == len(preview.items) > 0
    for table in ("import_runs", "import_items", "outcomes", "milestones", "goal_ref_map"):
        assert await pg_pool.fetchval(f"SELECT count(*) FROM yawmi.{table}") == 0, table
    lines = admin.format_preview(preview, run)
    assert lines[0].startswith("تشغيل تجريبي")
    assert any("milestones" in line and "insert=5" in line for line in lines)


async def test_import_apply_prints_the_run(pg_pool: asyncpg.Pool) -> None:
    await seed_full_fixture(pg_pool)
    preview, run = await admin.import_from_mirror(pg_pool, apply=True, now=NOW)
    assert run is not None and run.applied_at == NOW
    lines = admin.format_preview(preview, run)
    assert str(run.id) in lines[0]
    assert await pg_pool.fetchval("SELECT count(*) FROM yawmi.import_runs") == 1


# --- the parser and the exit codes ----------------------------------------------------------------


def test_parser_accepts_the_phase_a_commands() -> None:
    parser = admin.build_parser()
    args = parser.parse_args(["import", "--from", "mirror", "--dry-run"])
    assert (args.command, args.source, args.apply) == ("import", "mirror", False)
    args = parser.parse_args(["import", "--from", "mirror", "--apply"])
    assert args.apply is True
    args = parser.parse_args(["import", "--from", "mirror"])
    assert args.apply is False  # a dry run unless --apply is given
    assert parser.parse_args(["parity"]).command == "parity"
    args = parser.parse_args(["goals-source", "--get"])
    assert (args.command, args.get, args.set) == ("goals-source", True, None)
    args = parser.parse_args(["goals-source", "--set", "local"])
    assert (args.get, args.set) == (False, "local")


@pytest.mark.parametrize(
    "argv",
    [
        ["import"],
        ["import", "--from", "notion"],
        ["import", "--from", "mirror", "--dry-run", "--apply"],
        ["goals-source"],
        ["goals-source", "--get", "--set", "local"],
        ["goals-source", "--set", "notion"],
    ],
)
def test_parser_rejects_bad_phase_a_arguments(argv: list[str]) -> None:
    with pytest.raises(SystemExit):
        admin.build_parser().parse_args(argv)


def test_parser_is_still_an_argparse_parser() -> None:
    assert isinstance(admin.build_parser(), argparse.ArgumentParser)


async def test_goals_source_command_gets_and_sets() -> None:
    prefs = InMemoryPrefsStore()
    assert await admin.goals_source_command(prefs, None) == "mirror"
    assert await admin.goals_source_command(prefs, "local") == "local"
    assert await prefs.get_goals_source() == "local"
    assert await admin.goals_source_command(prefs, None) == "local"


@pytest.fixture
def fake_parity(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[list[ParityDiff]]:
    found: list[ParityDiff] = []

    async def parity() -> list[ParityDiff]:
        return found

    monkeypatch.setattr(admin, "_parity", parity)
    yield found


def test_parity_exits_zero_without_diffs(
    fake_parity: list[ParityDiff], capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin.main(["parity", "--user", str(OWNER_ID)]) == 0
    assert "لا فروق" in capsys.readouterr().out


def test_parity_exits_one_and_prints_each_diff(
    fake_parity: list[ParityDiff], capsys: pytest.CaptureFixture[str]
) -> None:
    fake_parity.append(ParityDiff("/v1/goals", "milestones[t13_m1].title", "أ", "ب"))
    fake_parity.append(ParityDiff("/v1/today", "status", 200, 500))
    assert admin.main(["parity", "--user", str(OWNER_ID)]) == 1
    out = capsys.readouterr().out.splitlines()
    assert out[0] == '/v1/goals\tmilestones[t13_m1].title\t"أ"\t"ب"'
    assert out[1] == "/v1/today\tstatus\t200\t500"
    assert len(out) == 3 and "2" in out[2]


# ---------------------------------------------------------------------------
# `goals-source --set local` checks parity first (Minor 4); `--set mirror` never waits
# ---------------------------------------------------------------------------


@pytest.fixture
def switched(monkeypatch: pytest.MonkeyPatch) -> list[object]:
    """The values `goals-source` was asked to set (`None` for `--get`)."""
    calls: list[object] = []

    async def goals_source(new: object) -> object:
        calls.append(new)
        return new or "mirror"

    monkeypatch.setattr(admin, "_goals_source", goals_source)
    return calls


class FakeParity:
    def __init__(self) -> None:
        self.found: list[ParityDiff] = []  # the diffs each run finds
        self.runs = 0


@pytest.fixture
def parity_runs(monkeypatch: pytest.MonkeyPatch) -> FakeParity:
    fake = FakeParity()

    async def parity() -> list[ParityDiff]:
        fake.runs += 1
        return fake.found

    monkeypatch.setattr(admin, "_parity", parity)
    return fake


def test_set_local_is_refused_while_parity_finds_diffs(
    parity_runs: FakeParity, switched: list[object], capsys: pytest.CaptureFixture[str]
) -> None:
    parity_runs.found.append(ParityDiff("/v1/goals", "milestones[t13_m1].title", "أ", "ب"))
    assert admin.main(["goals-source", "--set", "local", "--user", str(OWNER_ID)]) == 1
    captured = capsys.readouterr()
    assert captured.out.splitlines()[0] == '/v1/goals\tmilestones[t13_m1].title\t"أ"\t"ب"'
    assert "لم يُبدَّل" in captured.err and "--force" in captured.err
    assert switched == []


def test_set_local_switches_when_parity_finds_none(
    parity_runs: FakeParity, switched: list[object], capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin.main(["goals-source", "--set", "local", "--user", str(OWNER_ID)]) == 0
    assert capsys.readouterr().out.splitlines()[-1] == "local"
    assert switched == ["local"] and parity_runs.runs == 1


def test_set_local_with_force_skips_the_parity_check(
    parity_runs: FakeParity, switched: list[object]
) -> None:
    parity_runs.found.append(ParityDiff("/v1/today", "status", 200, 500))
    assert admin.main(["goals-source", "--set", "local", "--force", "--user", str(OWNER_ID)]) == 0
    assert switched == ["local"] and parity_runs.runs == 0


def test_set_mirror_never_runs_the_parity_check(
    parity_runs: FakeParity, switched: list[object]
) -> None:
    """Rolling back is never blocked: no parity check, whatever it would find."""
    parity_runs.found.append(ParityDiff("/v1/today", "status", 200, 500))
    assert admin.main(["goals-source", "--set", "mirror", "--user", str(OWNER_ID)]) == 0
    assert admin.main(["goals-source", "--get", "--user", str(OWNER_ID)]) == 0
    assert switched == ["mirror", None] and parity_runs.runs == 0


def test_set_local_is_refused_when_the_parity_check_fails(
    monkeypatch: pytest.MonkeyPatch, switched: list[object], capsys: pytest.CaptureFixture[str]
) -> None:
    async def broken() -> list[ParityDiff]:
        raise OSError("connection details that must not be printed")

    monkeypatch.setattr(admin, "_parity", broken)
    assert admin.main(["goals-source", "--set", "local", "--user", str(OWNER_ID)]) == 1
    err = capsys.readouterr().err
    assert "OSError" in err and "connection details" not in err
    assert switched == []


def test_parser_takes_force_only_with_goals_source() -> None:
    args = admin.build_parser().parse_args(["goals-source", "--set", "local", "--force"])
    assert (args.set, args.force) == ("local", True)
    assert admin.build_parser().parse_args(["goals-source", "--get"]).force is False
