"""The local server of the end-to-end suite (`web/e2e`). A test tool: never deployed.

    python api/tools/e2e_server.py [--port 8000]

On start it resets the local test database (`YAWMI_E2E_DATABASE_URL`, default the database that
`local_pg.py start` creates), applies the empty `raqib` stub (the migrations up to 0009 grant on it)
and the migrations with a `yawmi_api` role whose credential is
generated for this run, and seeds:

* four habits of the suite: one tick habit and one minutes habit for each Playwright project
  (`e2e_tick_desktop`, `e2e_tick_mobile`, `e2e_minutes_desktop`, `e2e_minutes_mobile`), so the two
  projects never share a value. No habit is seeded for any account: a fresh account starts empty;
* a synthetic plan in the owner's own goal tables, none of it anyone's real plan: 12 outcomes
  (`G-00000001` to `G-0000000c`) with generic titles, 6 cycles that start a few days before the
  day the server starts, 6 milestones (one two days late) and 3 cards with a target date and a
  next step.

The app is `create_app()` with the fake insight provider injected into `app.state.insights` and one
extra route, `POST /__e2e/pair-code`, that exists on this app only: outside `/v1`, hidden from the
schema, loopback callers only. It calls the same `issue_pairing_code` that `yawmi-admin pair-code`
does, so the suite can pair a fresh device for every test without a stored session. The route is
defined here, not in `yawmi/routes`: `create_app()`, `openapi.json` and the container image never
contain it. The signing key and the role credential are made at start and written nowhere. The tool
listens on loopback only and refuses a database that is not local.
"""

import argparse
import asyncio
import os
import secrets
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit
from uuid import UUID, uuid4

import asyncpg
from fake_provider import FakeProvider
from fastapi import APIRouter, FastAPI, HTTPException, Request
from pydantic import BaseModel, SecretStr

from yawmi.admin import issue_pairing_code
from yawmi.ai.consent import InMemoryConsentStore
from yawmi.ai.memory import InMemoryMemoryStore
from yawmi.ai.quota import InMemoryAiUsageStore
from yawmi.ai.reader import InMemorySessionReader
from yawmi.ai.service import InsightService
from yawmi.ai.store import InMemoryInsightStore
from yawmi.auth.deps import DevicesDep, DeviceStore
from yawmi.auth.users import UsersDep
from yawmi.db.migrate import migrate
from yawmi.db.tenant import OWNER_ID, PerUser
from yawmi.domain.days import DEFAULT_TZ, day_key
from yawmi.journal.memory import InMemoryJournalReader
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings
from yawmi.today.memory import InMemoryTodayReader
from yawmi.today.reader import CardRow, CycleRow, GoalRow, HabitRow, MilestoneRow

LOOPBACK_HOSTS = ("127.0.0.1", "localhost")
# The trust-authenticated admin user of the throwaway database `local_pg.py start` creates.
DEFAULT_ADMIN_DSN = urlunsplit(("postgresql", "postgres@localhost:55432", "/raqib", "", ""))
ADMIN_DSN_ENV = "YAWMI_E2E_DATABASE_URL"
API_ROLE = "yawmi_api"
STUB_SQL = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "raqib_stub.sql"
PROJECTS = ("desktop", "mobile")

# Twelve synthetic outcomes (G-00000001 to G-0000000c): each needs a code, a title and a track. The
# words are the suite's own and name no one's plan; the ordinal makes every title unique, so a spec
# finds one by its heading.
_ORDINALS = (
    "الأول",
    "الثاني",
    "الثالث",
    "الرابع",
    "الخامس",
    "السادس",
    "السابع",
    "الثامن",
    "التاسع",
    "العاشر",
    "الحادي عشر",
    "الثاني عشر",
)
OUTCOME_TITLES = tuple(f"الهدف التجريبي {ordinal}" for ordinal in _ORDINALS)
_TRACKS = ("المسار أ", "المسار ب", "المسار ج", "المسار د") * 3
CYCLE_COUNT = 6
CYCLE_WEEKS = 12
LEAD_DAYS = 10  # cycle 1 starts this many days before the day the server starts


@dataclass(frozen=True)
class Plan:
    """The synthetic plan the suite reads: rows for the in-memory reader and for Postgres alike."""

    goals: list[GoalRow]
    cycles: list[dict[str, Any]]
    milestones: list[MilestoneRow]
    cards: list[CardRow]
    card_props: dict[str, dict[str, Any]] = field(default_factory=dict)  # target date, next step


def _cycles(today: date) -> list[dict[str, Any]]:
    """6 cycles of 12 weeks and a review week each; cycle 1 holds `today` from its 11th day."""
    rows: list[dict[str, Any]] = []
    start = today - timedelta(days=LEAD_DAYS)
    for n in range(1, CYCLE_COUNT + 1):
        if n > 1:
            start = rows[-1]["review_end"] + timedelta(days=1)
        end = start + timedelta(days=CYCLE_WEEKS * 7 - 1)
        rows.append(
            {
                "cycle_no": n,
                "stage_no": 1 + (n - 1) // 2,
                "start_date": start,
                "end_date": end,
                "review_start": end + timedelta(days=1),
                "review_end": end + timedelta(days=7),
                "theme": f"دورة {n}",
                "gate": "none",
            }
        )
    return rows


def _card_fields(target: str, next_step: str) -> dict[str, Any]:
    """A card's target date and next step."""
    return {"المستهدف": {"start": target}, "الخطوة التالية": next_step}


def plan(today: date) -> Plan:
    """12 outcomes, 6 cycles, 6 milestones (one two days late) and 3 cards for `today`."""
    cycles = _cycles(today)
    end = cycles[-1]["review_end"]
    goals = [
        GoalRow(
            code=f"G-{n:08x}",
            title=title,
            target_date=end,
            status="active",
            track=_TRACKS[n - 1],
        )
        for n, title in enumerate(OUTCOME_TITLES, start=1)
    ]
    cards = [
        CardRow("e2e-card-1", "البطاقة التجريبية الأولى", "🔄 قيد التنفيذ", ("G-00000001",)),
        CardRow("e2e-card-2", "البطاقة التجريبية الثانية", "📋 مخطط", ("G-00000007",)),
        CardRow("e2e-card-3", "البطاقة التجريبية الثالثة", "🔄 قيد التنفيذ", ("G-00000003",)),
    ]
    day = timedelta(days=1)
    card_props = {
        "e2e-card-1": _card_fields((today + 40 * day).isoformat(), "الخطوة التجريبية الأولى"),
        "e2e-card-2": _card_fields((today + 120 * day).isoformat(), "الخطوة التجريبية الثانية"),
        "e2e-card-3": _card_fields((today + 40 * day).isoformat(), "الخطوة التجريبية الثالثة"),
    }

    def milestone(
        n: int, title: str, outcome: str, cycle: int, due: date, done: bool, card: str
    ) -> MilestoneRow:
        return MilestoneRow(f"e2e-ms-{n}", title, outcome, cycle, due, done, (card,))

    milestones = [
        milestone(
            1, "المحطة التجريبية الأولى", "G-00000001", 1, today - 2 * day, False, "e2e-card-1"
        ),
        milestone(
            2, "المحطة التجريبية الثانية", "G-00000001", 1, today - 5 * day, True, "e2e-card-1"
        ),
        milestone(
            3, "المحطة التجريبية الثالثة", "G-00000007", 1, today + 20 * day, False, "e2e-card-2"
        ),
        milestone(
            4, "المحطة التجريبية الرابعة", "G-00000007", 1, today - 9 * day, True, "e2e-card-2"
        ),
        milestone(
            5, "المحطة التجريبية الخامسة", "G-00000003", 1, today + 30 * day, False, "e2e-card-3"
        ),
        milestone(
            6, "المحطة التجريبية السادسة", "G-00000003", 2, today + 100 * day, False, "e2e-card-3"
        ),
    ]
    return Plan(goals, cycles, milestones, cards, card_props)


def _habit_dict(code: str, title: str, kind: str, unit: str | None, target: int) -> dict[str, Any]:
    return {
        "code": code,
        "title_ar": title,
        "goal_ref": None,
        "outcome": None,
        "ac_ref": None,
        "kind": kind,
        "unit": unit,
        "target_per_period": target,
        "period": "day",
        "schedule_kind": "every_day",
        "weekday_mask": None,
        "every_n": None,
        "anchor_day": None,
        "anchor": "free",
        "end_day": None,
        "system": False,
        "created_by": "user",
        "active": True,
    }


def e2e_habits() -> list[dict[str, Any]]:
    """Per project: a tick habit (a daily yes or no) and a minutes habit (a daily duration)."""
    out: list[dict[str, Any]] = []
    for project in PROJECTS:
        label = "الحاسوب" if project == "desktop" else "الجوال"
        out.append(
            _habit_dict(f"e2e_tick_{project}", f"تأشير تجريبي ({label})", "boolean", None, 1)
        )
        title = f"دقائق تجريبية ({label})"
        out.append(_habit_dict(f"e2e_minutes_{project}", title, "duration", "min", 180))
    return out


def _habit_row(habit: dict[str, Any], today: date) -> HabitRow:
    return HabitRow(
        code=habit["code"],
        title_ar=habit["title_ar"],
        kind=habit["kind"],
        unit=habit["unit"],
        target_per_period=Decimal(habit["target_per_period"]),
        period=habit["period"],
        schedule_kind=habit["schedule_kind"],
        weekday_mask=habit["weekday_mask"],
        every_n=habit["every_n"],
        anchor_day=habit["anchor_day"],
        start_day=today,
        end_day=None,
        goal_ref=habit["goal_ref"],
        outcome=habit["outcome"],
        anchor=habit["anchor"],
    )


# --- the pair-code route (this app only) -------------------------------------------------------


class PairCode(BaseModel):
    code: str
    # whose device the code pairs: `?user=` pairs another device of the same person
    user_id: str


e2e_router = APIRouter(include_in_schema=False)

_LOOPBACK_CLIENTS = frozenset({"127.0.0.1", "::1", "localhost"})


@e2e_router.post("/__e2e/pair-code")
async def pair_code(
    request: Request,
    devices: DevicesDep,
    users: UsersDep,
    fresh: bool = False,
    user: UUID | None = None,
) -> PairCode:
    """A fresh one-time web pairing code, for callers on this machine only. It pairs a device of the
    owner; with `?fresh=true` it first makes a new ordinary user (no data, not the owner) and pairs a
    device of that user, which is what the account-deletion spec needs. With `?user=` it pairs another
    device of a user that exists (the sync spec's second browser of one person, V2-P8)."""
    client = request.client
    if client is None or client.host not in _LOOPBACK_CLIENTS:
        raise HTTPException(status_code=403)
    if user is not None:
        if await users.get(user) is None:
            raise HTTPException(status_code=404)
        user_id = user
    else:
        user_id = (await users.ensure(uuid4(), None)).id if fresh else OWNER_ID
    code = await issue_pairing_code(devices, "web", user_id=user_id)
    return PairCode(code=code, user_id=str(user_id))


def build_app(settings: Settings, devices: DeviceStore | None = None) -> FastAPI:
    """`create_app()` plus the fake provider and the pair-code route. With `devices` the app is
    in memory (tests); without, it opens the Postgres pool in its lifespan."""
    app = create_app(settings=settings, devices=devices)
    app.state.insights = InsightService(FakeProvider(), settings)
    app.include_router(e2e_router)
    return app


# --- seeding -----------------------------------------------------------------------------------


def seed_memory(app: FastAPI, today: date) -> None:
    """Fill an in-memory app: the habits and the plan behind `/v1/today` and `/v1/overview`,
    and the empty stores the server-built AI grounding and the consent read (task 18)."""
    data = plan(today)
    habits = e2e_habits()
    app.state.today = InMemoryTodayReader(
        habits=[_habit_row(h, today) for h in habits],
        cycle_rows=[
            CycleRow(c["cycle_no"], c["start_date"], c["end_date"], c["review_end"])
            for c in data.cycles
        ],
        milestone_rows=list(data.milestones),
        goal_rows=list(data.goals),
        card_rows=list(data.cards),
    )
    app.state.insights_store = InMemoryInsightStore()
    app.state.journal = InMemoryJournalReader()
    app.state.sessions = InMemorySessionReader()
    app.state.prefs = InMemoryPrefsStore()
    app.state.ai_consent = InMemoryConsentStore()
    app.state.ai_memory = InMemoryMemoryStore()
    # one meter store per user: the dependency is resolved on every AI request, the owner's too
    app.state.ai_usage = PerUser(InMemoryAiUsageStore)


_HABIT_COLUMNS = (
    *("code", "title_ar", "goal_ref", "outcome", "ac_ref", "kind", "unit", "target_per_period"),
    *("period", "schedule_kind", "weekday_mask", "every_n", "anchor_day", "anchor", "start_day"),
    *("end_day", "system", "created_by", "active"),
)
_CYCLE_COLUMNS = (
    *("cycle_no", "stage_no", "start_date", "end_date", "review_start", "review_end", "theme"),
    "gate",
)


async def seed_postgres(conn: asyncpg.Connection, today: date) -> None:
    """Write the habits and the plan as the admin role.

    The habits are the owner's: the session's tenant is set to the owner (migration 0005 gives
    every data table a `user_id` that defaults to the transaction's tenant)."""
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(OWNER_ID))
    marks = ", ".join(f"${i}" for i in range(1, len(_HABIT_COLUMNS) + 1))
    insert = f"INSERT INTO yawmi.habits ({', '.join(_HABIT_COLUMNS)}) VALUES ({marks})"
    for habit in e2e_habits():
        await conn.execute(
            insert, *(today if c == "start_day" else habit[c] for c in _HABIT_COLUMNS)
        )

    data = plan(today)
    await conn.executemany(
        "INSERT INTO yawmi.outcomes (code, title, track, target_date, acceptance, status, position)"
        " VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [
            (g.code, g.title, g.track, g.target_date, "نعم أو لا", g.status, n)
            for n, g in enumerate(data.goals)
        ],
    )
    cycle_marks = ", ".join(f"${i}" for i in range(1, len(_CYCLE_COLUMNS) + 1))
    await conn.executemany(
        f"INSERT INTO yawmi.cycles ({', '.join(_CYCLE_COLUMNS)}) VALUES ({cycle_marks})",
        [tuple(c[k] for k in _CYCLE_COLUMNS) for c in data.cycles],
    )
    cards: dict[str, UUID] = {c.page_id: uuid4() for c in data.cards}
    for c in data.cards:
        fields = data.card_props[c.page_id]
        await conn.execute(
            "INSERT INTO yawmi.cards (id, title, status, target_date, next_step, external_id)"
            " VALUES ($1, $2, $3, $4, $5, $6)",
            cards[c.page_id],
            c.title,
            c.status,
            date.fromisoformat(fields["المستهدف"]["start"]),
            fields["الخطوة التالية"],
            c.page_id,
        )
        for code in c.outcome_codes:
            await conn.execute(
                "INSERT INTO yawmi.card_outcomes (card_id, outcome) VALUES ($1, $2)",
                cards[c.page_id],
                code,
            )
    for m in data.milestones:
        milestone_id = uuid4()
        await conn.execute(
            "INSERT INTO yawmi.milestones (id, title, outcome, cycle_no, due_date, done,"
            " external_id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            milestone_id,
            m.title,
            m.outcome_code,
            m.cycle_no,
            m.due_date,
            m.done,
            m.page_id,
        )
        for page in m.card_page_ids:
            await conn.execute(
                "INSERT INTO yawmi.milestone_cards (milestone_id, card_id) VALUES ($1, $2)",
                milestone_id,
                cards[page],
            )


def riyadh_today() -> date:
    return day_key(datetime.now(UTC), DEFAULT_TZ)


def api_role_dsn(admin_dsn: str, role_secret: str) -> str:
    """The admin DSN with the API role (and its generated credential) in place of the admin user."""
    parts = urlsplit(admin_dsn)
    host = parts.hostname or "localhost"
    port = f":{parts.port}" if parts.port else ""
    userinfo = quote(API_ROLE, safe="") + ":" + quote(role_secret, safe="")
    return urlunsplit(("postgresql", f"{userinfo}@{host}{port}", parts.path, "", ""))


async def prepare_database(admin_dsn: str) -> str:
    """Reset the local test database to the suite's state; return the DSN of the `yawmi_api` role.

    Applies the migrations (the role credential is generated here and only
    lives in the returned DSN), then the suite's data. Calling it again resets to the same state.
    """
    check_local_dsn(admin_dsn)
    conn = await asyncpg.connect(admin_dsn)
    try:
        # the schema 0002 to 0009 name grants on (empty here: nothing is seeded into it)
        await conn.execute(STUB_SQL.read_text(encoding="utf-8"))
        await conn.execute("DROP SCHEMA IF EXISTS yawmi CASCADE")
        await conn.execute("DROP SCHEMA IF EXISTS yawmi_ro CASCADE")
        if await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = $1", API_ROLE):
            await conn.execute(f"DROP OWNED BY {API_ROLE}")
            await conn.execute(f"DROP ROLE {API_ROLE}")
    finally:
        await conn.close()
    role_secret = secrets.token_hex(16)
    await migrate(admin_dsn, {"yawmi_api_pw": role_secret})
    conn = await asyncpg.connect(admin_dsn)
    try:
        await seed_postgres(conn, riyadh_today())
    finally:
        await conn.close()
    return api_role_dsn(admin_dsn, role_secret)


# --- command line ------------------------------------------------------------------------------


def check_local_dsn(dsn: str) -> None:
    """Exit unless the database is on this machine: the tool resets whatever it connects to."""
    if urlsplit(dsn).hostname not in (*LOOPBACK_HOSTS, "::1"):
        raise SystemExit("the e2e server resets its database: it must be on this machine")


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="e2e_server", description="Local server for web/e2e")
    parser.add_argument("--host", choices=LOOPBACK_HOSTS, default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    return parser.parse_args(argv)


# The suite signs in as the owner for every spec on one server, four projects in turn, and a
# minute of it can hold more AI calls than the owner's technical guard allows (10, SEC-6): the
# guard is raised for this process only, never in `build_app` (tests share that import).
E2E_AI_OWNER_PER_MINUTE = 1000


def main(argv: Sequence[str] | None = None) -> int:
    import uvicorn

    from yawmi import limits

    limits.AI_OWNER_PER_MINUTE = E2E_AI_OWNER_PER_MINUTE
    args = parse_args(argv)
    admin_dsn = os.environ.get(ADMIN_DSN_ENV, DEFAULT_ADMIN_DSN)
    check_local_dsn(admin_dsn)
    dsn = asyncio.run(prepare_database(admin_dsn))
    settings = Settings(
        database_url=dsn,
        jwt_secret=SecretStr(secrets.token_urlsafe(48)),
        cookie_secure=False,  # the suite runs on http://localhost
        # W16: the browser suite sends far more than 120 requests a minute from one address; the
        # global limits get high values here, in the e2e server only (never a longer timeout)
        rate_ip_per_min=1_000_000,
        rate_user_per_min=1_000_000,
    )
    uvicorn.run(build_app(settings), host=args.host, port=args.port, log_level="info")
    return 0


if __name__ == "__main__":
    sys.exit(main())
