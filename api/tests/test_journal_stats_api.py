"""`GET /v1/journal/stats`: the writing days of a month and the streak (W5, H-13: T1-T9, T21).

Both backends run the same tests; every test is a user of its own (`world_harness`).
"""

from datetime import date, timedelta

import pytest
from world_harness import Me, journal, mood

from yawmi.journal.stats import STREAK_WINDOW_DAYS
from yawmi.limits import MAX_BATCH

pytestmark = pytest.mark.asyncio(loop_scope="module")

STATS = "/v1/journal/stats"
# the pinned server clock (conftest): 2026-11-10 12:00 UTC, which is 10 November in Riyadh


def at(day: str, hour: int = 4) -> str:
    return f"{day}T{hour:02d}:00:00Z"


async def stats(me: Me, **params: str) -> dict:
    resp = await me.get(STATS, **params)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_writing_days_counts_distinct_days(me: Me) -> None:  # T1, T2
    await me.post_events(
        journal("morning", at("2026-11-03")),
        journal("morning", at("2026-11-05")),
        journal("evening", at("2026-11-05", 17)),
        journal("morning", at("2026-11-07")),
        mood(4, at("2026-11-09")),
    )
    got = await stats(me, month="2026-11")
    assert got["days_written"] == 3
    assert got["written_days"] == ["2026-11-03", "2026-11-05", "2026-11-07"]
    assert "2026-11-09" not in got["written_days"]  # a mood alone is not writing
    assert got["month"] == "2026-11" and got["month_days"] == 30


async def test_the_default_month_is_the_current_one(me: Me) -> None:
    await me.post_events(journal("morning", at("2026-11-08")), journal("morning", at("2026-11-09")))
    got = await stats(me)
    assert got["month"] == "2026-11" and got["days_elapsed"] == 10
    assert got["days_written"] == 2 and got["streak_current"] == 2  # today is still open


async def test_an_open_today_keeps_yesterday_and_two_open_days_end_the_streak(me: Me) -> None:
    await me.post_events(journal("morning", at("2026-11-07")))  # 08 and 09 open, 10 is today
    assert (await stats(me))["streak_current"] == 0
    await me.post_events(journal("morning", at("2026-11-09")))
    assert (await stats(me))["streak_current"] == 2  # 07, (08 bridged), 09; today open


async def test_the_streak_bridges_one_missed_day_and_stops_at_two(me: Me) -> None:  # T3, T4
    await me.post_events(
        journal("morning", at("2026-11-02")),
        journal("morning", at("2026-11-03")),
        journal("morning", at("2026-11-06")),  # 04 and 05 missed: the streak starts again
        journal("morning", at("2026-11-07")),
        journal("morning", at("2026-11-09")),  # 08 missed: bridged
        journal("morning", at("2026-11-10")),
    )
    assert (await stats(me))["streak_current"] == 4


async def test_the_streak_crosses_the_month_it_is_asked_for(me: Me) -> None:
    await me.post_events(
        journal("morning", at("2026-10-31")),
        journal("morning", at("2026-11-01")),
        journal("morning", at("2026-11-02")),
    )
    october = await stats(me, month="2026-10")
    assert october["written_days"] == ["2026-10-31"] and october["days_elapsed"] == 31
    assert october["streak_current"] == 0  # 03..10 November are open: the streak is as of today
    await me.post_events(journal("morning", at("2026-11-09")), journal("morning", at("2026-11-10")))
    assert (await stats(me, month="2026-10"))["streak_current"] == 2


async def test_stats_month_boundary_riyadh(me: Me) -> None:  # T7
    await me.post_events(journal("morning", "2026-10-31T22:30:00Z"))  # 1 November in Riyadh
    assert (await stats(me, month="2026-11"))["written_days"] == ["2026-11-01"]
    assert (await stats(me, month="2026-10"))["written_days"] == []


async def test_stats_future_month_elapsed_zero(me: Me) -> None:  # T8
    got = await stats(me, month="2027-01")
    assert (got["days_elapsed"], got["days_written"], got["month_days"]) == (0, 0, 31)
    assert got["written_days"] == []


async def test_a_month_that_has_passed_is_whole(me: Me) -> None:
    got = await stats(me, month="2026-02")
    assert (got["days_elapsed"], got["month_days"]) == (28, 28)
    assert (await stats(me, month="2028-02"))["month_days"] == 29


@pytest.mark.parametrize(
    "month", ["2026-13", "2026-00", "2026-1", "2026", "abc", "2026-11-01", "1999-12", "2100-01", ""]
)
async def test_stats_bad_month_422(me: Me, month: str) -> None:  # T9
    resp = await me.get(STATS, month=month)
    assert resp.status_code == 422, resp.text
    body = resp.json()
    assert body["detail"] == "طلب غير صالح"
    assert body["errors"][0]["loc"] == ["query", "month"]
    assert body["errors"][0]["type"] == "invalid_month"


async def test_a_user_in_another_zone_has_another_today(me: Me) -> None:  # W4
    await me.set_zone("Pacific/Auckland")  # 01:00 on 11 November when it is 12:00 UTC on the 10th
    got = await stats(me)
    assert got["days_elapsed"] == 11 and got["month"] == "2026-11"
    await me.set_zone("America/Los_Angeles")  # 04:00 on 10 November
    assert (await stats(me))["days_elapsed"] == 10
    await me.set_zone("Pacific/Kiritimati")  # UTC+14: 02:00 on 11 November
    assert (await stats(me))["days_elapsed"] == 11


async def test_the_zone_decides_which_month_is_the_current_one(
    me: Me, monkeypatch: pytest.MonkeyPatch
) -> None:
    from datetime import UTC, datetime

    monkeypatch.setattr(
        "yawmi.events.models.server_now", lambda: datetime(2026, 11, 30, 21, 0, tzinfo=UTC)
    )
    assert (await stats(me))["month"] == "2026-12"  # Riyadh is already on 1 December at 00:00
    await me.set_zone("America/Los_Angeles")
    assert (await stats(me))["month"] == "2026-11"


async def test_the_streak_is_counted_over_the_window_only(me: Me) -> None:
    today = date(2026, 11, 10)
    days = [today - timedelta(days=i) for i in range(STREAK_WINDOW_DAYS + 50)]
    events = [journal("morning", at(d.isoformat())) for d in days]
    # a request carries at most MAX_BATCH events (D-119)
    for start in range(0, len(events), MAX_BATCH):
        await me.post_events(*events[start : start + MAX_BATCH])
    got = await stats(me)
    assert got["streak_current"] == STREAK_WINDOW_DAYS
    assert got["days_written"] == 10  # the month itself is read whole, whatever the window


async def test_journal_reads_require_device_kind(me: Me) -> None:  # T21
    await me.post_events(journal("morning", at("2026-11-09")))
    resp = await me.world.client.get(STATS, headers=me.headers_of("service"))
    assert resp.status_code == 403
    assert "written_days" not in resp.text
    assert (await me.world.client.get(STATS)).status_code == 401
