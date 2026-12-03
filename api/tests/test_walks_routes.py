"""SEC-3: the responses are the same bytes as before, over a DST matrix (S1 to S3), and the goal
writes and the reminder texts say what the reference says (S4, S5).

Each combination runs the routes twice on one app: first the new code, then, after
`apply_reference`, every consumer rebound to the reference behaviour (the reference domain
functions, the frozen copies of c978bd6, the work on the loop). `response.content` must be equal.
`use_reference` also proves once per module that the swap took effect (`_prove_swap`).
"""

import json
import random
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from api_harness import auth_header, build_app, http_client
from fastapi import FastAPI
from goals_harness import PREFIX, MemoryGoals, PostgresGoals
from test_bounded_walks import headers, pg_world  # noqa: F401  (the fixture)
from walks_reference import FIRST_DAY, apply_reference, prove_swap_once

from yawmi.habits.memory import InMemoryHabitStore
from yawmi.habits.store import StoredHabit
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.push.scheduler import tick
from yawmi.push.store import Reminder, Subscription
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


# ------------------------------------------------------------------------- S4 goal writes


def same(a: object, b: object) -> bool:
    return json.dumps(a, sort_keys=True, ensure_ascii=False) == json.dumps(
        b, sort_keys=True, ensure_ascii=False
    )


async def test_s4_goal_write_responses_are_the_object_the_goals_read_gives(
    proven: None,
    pg_world: tuple[PostgresGoals, str],  # noqa: F811
) -> None:
    """Each write answers with the object `GET /v1/goals` gives right after it under the
    reference. The card edited carries a linked count habit of target 1e-12 and no logs: its
    adherence is 1.0 in the reference, and 0.0 where an untouched period is taken as missed."""
    pg, page = pg_world
    await pg.habit(
        "tiny", start=FIRST_DAY, goal_ref=page, outcome="G-00000001", kind="count", unit="session",
        target=1e-12,
    )  # fmt: skip

    async def reference_goals(client: object) -> dict[str, list[dict[str, object]]]:
        with pytest.MonkeyPatch.context() as patch:
            apply_reference(patch)
            response = await client.get("/v1/goals", headers=headers())  # type: ignore[attr-defined]
        assert response.status_code == 200, response.text
        return response.json()  # type: ignore[no-any-return]

    def entry(goals: dict[str, list[dict[str, object]]], kind: str, page_id: str) -> object:
        return next(o for o in goals[kind] if o["page_id"] == page_id)

    async with http_client(build_app(lambda app: None)) as client:
        card = await client.post(
            "/v1/cards", json={"title": "جديدة", "outcome_codes": ["G-00000001"]}, headers=headers()
        )
        assert card.status_code == 201, card.text
        goals = await reference_goals(client)
        assert same(card.json(), entry(goals, "cards", card.json()["page_id"]))

        milestone = await client.post(
            "/v1/milestones",
            json={"title": "محطة", "outcome_code": "G-00000001", "card_page_ids": [page]},
            headers=headers(),
        )
        assert milestone.status_code == 201, milestone.text
        goals = await reference_goals(client)
        assert same(milestone.json(), entry(goals, "milestones", milestone.json()["page_id"]))

        edited = await client.patch(f"/v1/cards/{page}", json={"title": "معدّلة"}, headers=headers())
        assert edited.status_code == 200, edited.text
        assert [h["code"] for h in edited.json()["habits"]].count(PREFIX + "tiny") == 1
        goals = await reference_goals(client)
        assert same(edited.json(), entry(goals, "cards", page))

        moved = await client.patch(
            f"/v1/milestones/{milestone.json()['page_id']}",
            json={"title": "معدّلة"},
            headers=headers(),
        )
        assert moved.status_code == 200, moved.text
        goals = await reference_goals(client)
        assert same(moved.json(), entry(goals, "milestones", milestone.json()["page_id"]))


# --------------------------------------------------------------------- S5 reminder texts

NOTICE_DAY = date(2026, 11, 10)  # a Tuesday
NOTICE_AT = datetime(2026, 11, 10, 20, 3, tzinfo=ZoneInfo("Asia/Riyadh")).astimezone(UTC)


class Recorder:
    """A sender stub that keeps what would be pushed."""

    def __init__(self) -> None:
        self.payloads: list[dict[str, object]] = []

    async def send(self, sub: Subscription, payload: dict[str, object], *, now: datetime) -> object:
        self.payloads.append(payload)

        class _Result:
            outcome = "sent"
            status = 201
            retry_after = None

        return _Result()


async def pushed_payloads() -> list[dict[str, object]]:
    """The payloads one tick pushes for a goal whose two linked count habits are at 1.5 times
    and 0.2 times their target (a habit reminder due too), on the code now bound."""
    backend = MemoryGoals()
    await backend.outcome(CODE)
    page = await backend.card("c1", outcomes=(CODE,))
    store = InMemoryPushStore()
    store.subs["https://push.example.com/s"] = Subscription(
        endpoint="https://push.example.com/s", p256dh="k", auth="a", device_id=DEVICE
    )
    for name, value in (("over", 3.0), ("under", 0.4)):  # of a target of 2 a day
        row = habit(
            name, kind="count", unit="session", target=2, goal_ref=page, outcome=CODE,
            start=date(2026, 10, 31),
        )  # fmt: skip
        backend.today.habits.append(row)
        store.habits.append(row)
        log = LogRow(row.code, NOTICE_DAY, Decimal(str(value)), "done")
        backend.today.logs.append(log)
        store.logs.append(log)
    store.reminders.append(
        Reminder(
            id=UUID("00000000-0000-7000-8000-0000000005a5"),
            habit_code=PREFIX + "under",
            at_time=NOTICE_AT.astimezone(ZoneInfo("Asia/Riyadh")).time().replace(minute=0),
            weekday_mask=127,
        )
    )
    await backend.put_indicator(
        subject_ref=CODE,
        source="linked_habits",
        reminder={"time": "20:00", "days_mask": 127},
    )
    sender = Recorder()
    await tick(
        store,
        sender,  # type: ignore[arg-type]
        NOTICE_AT,
        tz="Asia/Riyadh",
        week_start="sun",
        prefs=InMemoryPrefsStore(),
        goal_sources=backend.sources(),
    )
    return sender.payloads


async def test_s5_the_reminder_payloads_are_the_references(
    proven: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    new = await pushed_payloads()
    apply_reference(monkeypatch)
    old = await pushed_payloads()
    bodies = [json.dumps(p, ensure_ascii=False) for p in old]
    # the goal notice is there on the reference side: two habits averaged, the over-target one at 1
    assert any("60 من 100" in body for body in bodies), bodies
    assert [json.dumps(p, sort_keys=True) for p in new] == [
        json.dumps(p, sort_keys=True) for p in old
    ]
