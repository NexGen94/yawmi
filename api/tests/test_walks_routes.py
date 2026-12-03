"""SEC-3: the responses are the same bytes as before, over a DST matrix (S1 to S3).

Each combination runs the routes twice on one app: first the new code, then, after
`apply_reference`, every consumer rebound to the reference behaviour (the reference domain
functions, the frozen copies of c978bd6, the work on the loop). `response.content` must be equal.
`use_reference` also proves once per module that the swap took effect (`_prove_swap`).
"""

import random
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from api_harness import auth_header, build_app, http_client
from fastapi import FastAPI
from goals_harness import PREFIX, MemoryGoals
from walks_reference import FIRST_DAY, apply_reference, prove_swap_once

from yawmi.habits.memory import InMemoryHabitStore
from yawmi.habits.store import StoredHabit
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.today.reader import HabitRow, LogRow

DEVICE = UUID("00000000-0000-7000-8000-000000000413")
CODE = "G-00000001"
ZONES = {
    "America/Los_Angeles": [date(2026, 3, 8), date(2026, 11, 1)],
    "Europe/London": [date(2026, 3, 29), date(2026, 10, 25)],
    "Asia/Riyadh": [date(2026, 6, 15)],
}
WEEK_STARTS = ("sat", "sun", "mon")


def instants() -> list[tuple[str, datetime]]:
    """Local 23:59:59 the day before and 00:00:01 of each change day and of the day after it."""
    out: list[tuple[str, datetime]] = []
    for zone, changes in ZONES.items():
        tz = ZoneInfo(zone)
        for change in changes:
            for day in (change, change + timedelta(days=1)):
                before = datetime.combine(day - timedelta(days=1), datetime.max.time(), tz)
                out.append((zone, before.replace(microsecond=0).astimezone(UTC)))
                out.append(
                    (
                        zone,
                        datetime.combine(day, datetime.min.time(), tz)
                        .replace(second=1)
                        .astimezone(UTC),
                    )
                )
    return out


def habit(code: str, **kw: object) -> HabitRow:
    return HabitRow(
        code=PREFIX + code,
        title_ar="عادة " + code,
        kind=str(kw.get("kind", "boolean")),
        unit=kw.get("unit"),  # type: ignore[arg-type]
        target_per_period=Decimal(str(kw.get("target", 1))),
        period=str(kw.get("period", "day")),
        schedule_kind=str(kw.get("schedule_kind", "every_day")),
        weekday_mask=kw.get("weekday_mask"),  # type: ignore[arg-type]
        every_n=kw.get("every_n"),  # type: ignore[arg-type]
        anchor_day=kw.get("anchor_day"),  # type: ignore[arg-type]
        start_day=kw.get("start", date(2026, 1, 20)),  # type: ignore[arg-type]
        end_day=kw.get("end"),  # type: ignore[arg-type]
        goal_ref=kw.get("goal_ref"),  # type: ignore[arg-type]
        outcome=kw.get("outcome"),  # type: ignore[arg-type]
        anchor="free",
        polarity=str(kw.get("polarity", "build")),
    )


def seed(backend: MemoryGoals, page: str, *, start: date) -> list[str]:
    """Mixed habits and logs, every shape, linked to the card and the outcome."""
    rng = random.Random(5)
    shapes: dict[str, dict[str, object]] = {
        "build": {},
        "abstain": {"polarity": "abstain"},
        "slip": {"polarity": "abstain"},
        "weekdays": {"schedule_kind": "weekdays", "weekday_mask": 0b0111010},
        "every-n": {
            "schedule_kind": "every_n_days",
            "every_n": 3,
            "anchor_day": date(2025, 12, 30),
        },
        "weekly": {"period": "week", "target": 3},
        "monthly": {"kind": "count", "unit": "session", "period": "month", "target": 10},
        "tiny": {"kind": "count", "unit": "session", "target": 1e-12},
        "challenge": {"end": date(2026, 12, 31), "kind": "count", "unit": "session"},
        "duration": {"kind": "duration", "unit": "min", "period": "week", "target": 90},
    }
    codes = []
    for name, kw in shapes.items():
        backend.today.habits.append(habit(name, goal_ref=page, outcome=CODE, start=start, **kw))
        codes.append(PREFIX + name)
        for i in range(0, 700, 1 + rng.randint(0, 3)):
            day = date(2026, 12, 30) - timedelta(days=i)
            if day < start:
                continue
            status = rng.choices(("done", "skip", "vacation", "missed"), (60, 15, 10, 15))[0]
            value = (
                None
                if kw.get("kind", "boolean") == "boolean"
                else rng.choice((0.5, 1.0, 2.5, 30.0))
            )
            backend.today.logs.append(
                LogRow(PREFIX + name, day, None if value is None else Decimal(str(value)), status)
            )
    return codes


@pytest.fixture
async def proven() -> None:
    """The swap of `apply_reference` takes effect (once per module); nothing stays swapped."""
    await prove_swap_once(__name__)


async def make_world(start: date) -> tuple[FastAPI, list[str]]:
    backend = MemoryGoals()
    await backend.outcome(CODE)
    page = await backend.card("c1", outcomes=(CODE,))
    codes = seed(backend, page, start=start)
    app = build_app(backend.install)
    app.state.prefs = InMemoryPrefsStore()
    store = InMemoryHabitStore()
    for h in backend.today.habits:  # the habit routes read their own store
        store.habits[h.code] = StoredHabit(
            code=h.code,
            title_ar=h.title_ar,
            goal_ref=h.goal_ref,
            outcome=h.outcome,
            ac_ref=None,
            kind=h.kind,
            unit=h.unit,
            target_per_period=h.target_per_period,
            period=h.period,
            schedule_kind=h.schedule_kind,
            weekday_mask=h.weekday_mask,
            every_n=h.every_n,
            anchor_day=h.anchor_day,
            anchor="free",
            start_day=h.start_day,
            end_day=h.end_day,
            system=False,
            created_by="user",
            active=True,
            polarity=h.polarity,
        )
    store.log_rows = list(backend.today.logs)
    app.state.habits = store
    return app, codes


async def fetch(app: FastAPI, paths: list[str], zone: str, week_start: str) -> list[bytes]:
    out: list[bytes] = []
    await app.state.prefs.patch({"time_zone": zone, "week_start": week_start})
    async with http_client(app) as client:
        for path in paths:
            response = await client.get(path, headers=auth_header(DEVICE, "web"))
            assert response.status_code == 200, (path, response.text)
            out.append(response.content)
    return out


async def both_sides(
    app: FastAPI,
    paths: list[str],
    zone: str,
    instant: datetime,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: instant)
    new = {ws: await fetch(app, paths, zone, ws) for ws in WEEK_STARTS}
    apply_reference(monkeypatch)
    old = {ws: await fetch(app, paths, zone, ws) for ws in WEEK_STARTS}
    for ws in WEEK_STARTS:
        assert new[ws] == old[ws], (zone, instant, ws)


MATRIX = [pytest.param(zone, at, id=f"{zone}-{at:%m%d-%H%M%S}") for zone, at in instants()]


@pytest.mark.parametrize(("zone", "instant"), MATRIX)
async def test_s1_today_bytes(
    proven: None, monkeypatch: pytest.MonkeyPatch, zone: str, instant: datetime
) -> None:
    app, _ = await make_world(date(2026, 1, 20))
    await both_sides(app, ["/v1/today"], zone, instant, monkeypatch)


@pytest.mark.parametrize(("zone", "instant"), MATRIX)
async def test_s2_overview_and_goals_bytes(
    proven: None, monkeypatch: pytest.MonkeyPatch, zone: str, instant: datetime
) -> None:
    app, _ = await make_world(date(2026, 1, 20))
    await both_sides(app, ["/v1/overview", "/v1/goals"], zone, instant, monkeypatch)


@pytest.mark.parametrize(("zone", "instant"), MATRIX)
async def test_s3_progress_bytes(
    proven: None, monkeypatch: pytest.MonkeyPatch, zone: str, instant: datetime
) -> None:
    app, codes = await make_world(date(2026, 1, 20))
    paths = [f"/v1/habits/{c}/progress" for c in codes]
    paths += [f"/v1/habits/{c}/progress?today=2026-02-14" for c in codes]
    await both_sides(app, paths, zone, instant, monkeypatch)


@pytest.mark.parametrize("zone", ["Europe/London", "America/Los_Angeles"])
async def test_s_long_history_bytes(
    proven: None, monkeypatch: pytest.MonkeyPatch, zone: str
) -> None:
    app, _ = await make_world(FIRST_DAY)
    day = date(2026, 3, 29) if zone == "Europe/London" else date(2026, 3, 8)
    tz = ZoneInfo(zone)
    for instant in (
        datetime.combine(day - timedelta(days=1), datetime.max.time(), tz)
        .replace(microsecond=0)
        .astimezone(UTC),
        datetime.combine(day, datetime.min.time(), tz).replace(second=1).astimezone(UTC),
    ):
        await both_sides(
            app, ["/v1/today", "/v1/overview", "/v1/goals"], zone, instant, monkeypatch
        )
