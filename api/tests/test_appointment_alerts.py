"""The alerts of appointments and timed tasks as push notices (V2-P10).

The provider is tested over the in-memory stores (the Postgres reads are the API tests'), and once
through `tick` to show it is wired in: sent once, claimed, and never without a subscription. The
push loop itself only starts with `YAWMI_PUSH_ENABLED` (off in production); nothing here turns it on.
"""

from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from yawmi.appointments.models import AppointmentIn
from yawmi.appointments.store import InMemoryAppointmentStore
from yawmi.goals.memory import InMemoryGoalTaskStore
from yawmi.journal.memory import InMemoryJournalReader
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.push.notices import MAX_ALERTS_PER_TICK, PROVIDERS, NoticeContext, alert_notices
from yawmi.push.scheduler import tick
from yawmi.push.store import Subscription

TZ = "Asia/Riyadh"
RIYADH = ZoneInfo(TZ)
CREATED = datetime(2026, 11, 1, 6, 0, tzinfo=UTC)


def riyadh(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 11, day, hour, minute, tzinfo=RIYADH).astimezone(UTC)


async def appointment(
    store: InMemoryAppointmentStore,
    start: datetime,
    alerts: list[int],
    *,
    end: datetime | None = None,
    all_day: bool = False,
    title: str = "طبيب",
) -> str:
    made = await store.create(
        AppointmentIn(
            id=uuid4(),
            title=title,
            starts_at=start,
            ends_at=end or start + timedelta(hours=1),
            all_day=all_day,
            alert_minutes=alerts,
        ),
        TZ,
        CREATED,
    )
    assert made is not None
    return str(made.id)


def context(
    now: datetime,
    appointments: Any = None,
    tasks: Any = None,
    claimed: Any = None,
) -> NoticeContext:
    return NoticeContext(
        local=now.astimezone(RIYADH),
        prefs=None,
        journal=None,
        week_start="sun",
        appointments=appointments,
        tasks=tasks,
        claimed=claimed,
    )


async def fired(ctx: NoticeContext, now: datetime) -> list[tuple[str, str, date, str, str]]:
    return [(n.kind, n.ref, n.day, n.body, n.navigate) for n in await alert_notices(ctx, now)]


def test_the_alert_provider_is_registered() -> None:
    assert alert_notices in PROVIDERS


async def test_each_alert_fires_in_its_window_and_not_outside_it() -> None:
    store = InMemoryAppointmentStore()
    ident = await appointment(store, riyadh(12, 9), [0, 30])
    # 30 minutes before: 08:30, inside its ten-minute window until 08:40; said at 08:35 it is the
    # 25 minutes left, not the 30 of the alert (V2-F10)
    early = await fired(context(riyadh(12, 8, 35), store), riyadh(12, 8, 35))
    assert [(k, d, b, nav) for k, _, d, b, nav in early] == [
        (
            "appointment_alert",
            date(2026, 11, 12),
            "موعد بعد 25 دقيقة: طبيب",
            "/calendar?day=2026-11-12",
        )
    ]
    assert early[0][1].startswith(f"{ident}:30:")
    assert await fired(context(riyadh(12, 8, 45), store), riyadh(12, 8, 45)) == []
    at_time = await fired(context(riyadh(12, 9, 2), store), riyadh(12, 9, 2))
    assert [b for *_, b, _ in at_time] == ["موعد الآن: طبيب"]
    assert await fired(context(riyadh(12, 8, 20), store), riyadh(12, 8, 20)) == []


async def test_a_claimed_alert_is_not_said_again() -> None:
    store = InMemoryAppointmentStore()
    await appointment(store, riyadh(12, 9), [0])
    seen: set[tuple[str, str, date]] = set()

    async def claimed(kind: str, ref: str, day: date) -> bool:
        return (kind, ref, day) in seen

    first = await alert_notices(context(riyadh(12, 9, 1), store, claimed=claimed), riyadh(12, 9, 1))
    assert len(first) == 1
    seen.add((first[0].kind, first[0].ref, first[0].day))
    again = await alert_notices(context(riyadh(12, 9, 4), store, claimed=claimed), riyadh(12, 9, 4))
    assert again == []


async def test_a_moved_appointment_alerts_again_and_a_deleted_one_never() -> None:
    store = InMemoryAppointmentStore()
    ident = await appointment(store, riyadh(12, 9), [0])
    before = await alert_notices(context(riyadh(12, 9, 1), store), riyadh(12, 9, 1))
    from uuid import UUID

    await store.patch(
        UUID(ident), {"starts_at": riyadh(12, 11), "ends_at": riyadh(12, 12)}, CREATED
    )
    after = await alert_notices(context(riyadh(12, 11, 1), store), riyadh(12, 11, 1))
    assert len(before) == len(after) == 1 and before[0].ref != after[0].ref
    await store.delete(UUID(ident), CREATED)
    assert await alert_notices(context(riyadh(12, 11, 1), store), riyadh(12, 11, 1)) == []


async def test_a_tick_says_at_most_a_few_alerts_earliest_first_and_the_rest_next_tick() -> None:
    """A user's alerts are capped per tick, so moving appointments again and again cannot flood
    the push provider; an alert left over still fires in the next tick of its window."""
    assert MAX_ALERTS_PER_TICK == 5
    store = InMemoryAppointmentStore()
    for minute in range(8):
        await appointment(store, riyadh(12, 9, minute), [0], title=f"موعد {minute}")
    seen: set[tuple[str, str, date]] = set()

    async def claimed(kind: str, ref: str, day: date) -> bool:
        return (kind, ref, day) in seen

    first = await alert_notices(context(riyadh(12, 9, 8), store, claimed=claimed), riyadh(12, 9, 8))
    assert [n.body for n in first] == [f"موعد الآن: موعد {m}" for m in range(5)]
    seen.update((n.kind, n.ref, n.day) for n in first)
    rest = await alert_notices(context(riyadh(12, 9, 9), store, claimed=claimed), riyadh(12, 9, 9))
    assert [n.body for n in rest] == [f"موعد الآن: موعد {m}" for m in range(5, 8)]


async def test_a_long_custom_alert_fires_days_ahead() -> None:
    store = InMemoryAppointmentStore()
    await appointment(store, riyadh(20, 9), [7 * 24 * 60])  # a week before
    found = await fired(context(riyadh(13, 9, 3), store), riyadh(13, 9, 3))
    assert [(d, b) for _, _, d, b, _ in found] == [(date(2026, 11, 13), "موعد بعد أسبوع: طبيب")]


async def test_an_all_day_appointment_alerts_from_nine_in_the_morning() -> None:
    store = InMemoryAppointmentStore()
    start = datetime(2026, 11, 14, tzinfo=RIYADH)
    await appointment(store, start, [0, 1440], end=start + timedelta(days=1), all_day=True)
    on_day = await fired(context(riyadh(14, 9, 2), store), riyadh(14, 9, 2))
    day_before = await fired(context(riyadh(13, 9, 2), store), riyadh(13, 9, 2))
    assert [b for *_, b, _ in on_day] == ["موعد اليوم: طبيب"]
    assert [b for *_, b, _ in day_before] == ["موعد بعد يوم: طبيب"]
    assert await fired(context(riyadh(14, 0, 2), store), riyadh(14, 0, 2)) == []


async def test_a_task_alerts_at_its_time_or_at_nine_and_never_once_done() -> None:
    tasks = InMemoryGoalTaskStore()
    timed = await tasks.create(
        None, "تقرير", date(2026, 11, 12), CREATED, due_time="15:00", alert_minutes=[60]
    )
    untimed = await tasks.create(None, "اتصال", date(2026, 11, 12), CREATED, alert_minutes=[0])
    await tasks.create(None, "بلا تنبيه", date(2026, 11, 12), CREATED, due_time="15:00")
    at_two = await fired(context(riyadh(12, 14, 1), tasks=tasks), riyadh(12, 14, 1))
    assert [(k, b) for k, _, _, b, _ in at_two] == [("task_alert", "مهمة بعد ساعة: تقرير")]
    assert at_two[0][1].startswith(f"{timed.id}:60:")
    at_nine = await fired(context(riyadh(12, 9, 1), tasks=tasks), riyadh(12, 9, 1))
    assert [b for *_, b, _ in at_nine] == ["مهمة اليوم: اتصال"]
    await tasks.patch(untimed.id, {"done": True}, CREATED)
    assert await fired(context(riyadh(12, 9, 1), tasks=tasks), riyadh(12, 9, 1)) == []


async def test_without_the_stores_the_provider_says_nothing() -> None:
    assert await alert_notices(context(riyadh(12, 9)), riyadh(12, 9)) == []


class FakeSender:
    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    async def send(self, sub: Subscription, payload: dict[str, Any], *, now: datetime) -> Any:
        self.sent.append(payload)

        class _Res:
            outcome = "sent"
            status = 201
            retry_after = None

        return _Res()


@pytest.mark.parametrize("subscribed", [True, False])
async def test_tick_sends_an_alert_once_and_only_to_a_subscription(subscribed: bool) -> None:
    push = InMemoryPushStore()
    if subscribed:
        sub = Subscription(
            endpoint="https://push.example/a", p256dh="k", auth="a", device_id=uuid4()
        )
        push.subs[sub.endpoint] = sub
    store = InMemoryAppointmentStore()
    await appointment(store, riyadh(12, 9), [0], title="اجتماع")
    sender = FakeSender()
    for minute in (1, 4):
        await tick(
            push,
            sender,  # type: ignore[arg-type]
            riyadh(12, 9, minute),
            tz=TZ,
            week_start="sun",
            prefs=InMemoryPrefsStore(),
            journal=InMemoryJournalReader(),
            appointments=store,
        )
    bodies = [p["notification"]["body"] for p in sender.sent]
    assert bodies == (["موعد الآن: اجتماع"] if subscribed else [])


def test_an_alert_counts_back_in_real_time_on_a_daylight_saving_day() -> None:
    """«بعد ساعتين» is two hours of real time, also across the clocks going forward."""
    from yawmi.push.alerts import Alertable, due_alerts

    los_angeles = ZoneInfo("America/Los_Angeles")
    anchor = datetime(2026, 3, 8, 3, 30, tzinfo=los_angeles)  # just after 02:00 became 03:00
    item = Alertable("task_alert", "t", "مهمة", anchor, True, (120,), "/calendar?day=2026-03-08")
    window = timedelta(minutes=10)
    real = datetime(2026, 3, 8, 8, 30, tzinfo=UTC)  # 10:30 UTC less two hours
    assert [m for m, _ in due_alerts(item, real, window)] == [120]
    wall = datetime(2026, 3, 8, 9, 30, tzinfo=UTC)  # 01:30 on the clock, which is three hours
    assert list(due_alerts(item, wall, window)) == []


@pytest.mark.parametrize(
    ("alert", "late", "said"),
    [
        (30, timedelta(seconds=20), "موعد بعد 30 دقيقة: طبيب"),  # on time: the alert itself
        (30, timedelta(minutes=8), "موعد بعد 22 دقيقة: طبيب"),  # under an hour: to the minute
        (60, timedelta(minutes=3), "موعد بعد 55 دقيقة: طبيب"),  # under a day: to five minutes
        (60, timedelta(minutes=2), "موعد بعد 55 دقيقة: طبيب"),  # 58 left is not «بعد ساعة»
        (60, timedelta(seconds=90), "موعد بعد ساعة: طبيب"),  # a tick late is still on time
        (120, timedelta(minutes=7), "موعد بعد ساعة و50 دقيقة: طبيب"),  # rounded down
        (180, timedelta(minutes=10), "موعد بعد ساعتين و50 دقيقة: طبيب"),
        (1440, timedelta(minutes=10), "موعد بعد يوم: طبيب"),  # from a day on: to the hour
        (2880, timedelta(minutes=5), "موعد بعد يومين: طبيب"),
        (5, timedelta(minutes=8), "موعد الآن: طبيب"),  # the start passed while it waited
    ],
)
async def test_a_late_alert_says_the_time_left_not_the_alerts_duration(
    alert: int, late: timedelta, said: str
) -> None:
    """A tick that catches up (the server was down, or the per-tick limit held it) says how long is
    really left; the ref keeps the alert's own minutes, so it is still said once."""
    store = InMemoryAppointmentStore()
    ident = await appointment(store, riyadh(20, 9), [alert])
    now = riyadh(20, 9) - timedelta(minutes=alert) + late
    out = await fired(context(now, store), now)
    assert [b for *_, b, _ in out] == [said]
    assert out[0][1].startswith(f"{ident}:{alert}:")


async def test_a_late_alert_of_a_day_without_a_time_says_today_once_its_morning_is_past() -> None:
    store = InMemoryAppointmentStore()
    await appointment(store, riyadh(21, 0), [0], end=riyadh(22, 0), all_day=True, title="سفر")
    now = riyadh(21, 9, 6)
    assert [b for *_, b, _ in await fired(context(now, store), now)] == ["موعد اليوم: سفر"]
