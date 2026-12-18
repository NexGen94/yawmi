"""`GET /v1/calendar`: the dated things of a range in one list (W5, H-12 section 6).

The case names are those of the H-12 table so they trace back; the cases that belong to the
client (`test_web_right_arrow_moves_to_the_previous_day`, `test_web_month_cell_shows_gregorian_
period_and_western_digits`, the Hijri date gone since D-159) are the web task's. Both backends run the same tests; every test is a user of
its own (`world_harness`). The pinned server clock is 2026-11-10 12:00 UTC.
"""

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from world_harness import Me, event, journal

pytestmark = pytest.mark.asyncio(loop_scope="module")

CALENDAR = "/v1/calendar"
WEEK = {"from": "2026-11-08", "to": "2026-11-14"}  # Sunday to Saturday


def at(day: int, hour: int = 4) -> str:
    return f"2026-11-{day:02d}T{hour:02d}:00:00Z"


async def calendar(me: Me, **params: Any) -> dict[str, Any]:
    resp = await me.get(CALENDAR, **params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def of_kind(body: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    return [i for i in body["items"] if i["kind"] == kind]


def days_of(body: dict[str, Any], kind: str) -> list[str]:
    return [i["day"][-2:] for i in of_kind(body, kind)]


def task(title: str, due: str, *, done: bool = False, archived: bool = False) -> dict[str, Any]:
    payload = {"task_id": str(uuid4()), "title": title, "due_day": due, "done": done}
    return event("task_saved", {**payload, "archived": archived})


def focus(start: str, end: str, tz: str = "Asia/Riyadh", minutes: float = 25) -> dict[str, Any]:
    payload = {"started_at": start, "ended_at": end, "actual_minutes": minutes}
    return event("focus_ended", payload, end, tz)


def logged(code: str, status: str, at_: str) -> dict[str, Any]:
    return event("habit_logged", {"habit_code": code, "status": status}, at_)


async def test_calendar_week_has_items_from_all_six_kinds(me: Me) -> None:
    code = await me.add_habit("المشي")
    milestone = await me.add_milestone("محطة", "2026-11-10")
    await me.post_events(
        task("مهمة", "2026-11-10"),
        focus(at(10, 5), at(10, 6)),
        event("breath_ended", {"pattern": "box", "duration_seconds": 240}, at(10, 7)),
        event("meditation_ended", {"practice": "silent", "duration_seconds": 300}, at(10, 8)),
        journal("morning", at(10, 3)),
    )
    body = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10"})
    assert sorted(i["kind"] for i in body["items"]) == [
        "breath",
        "focus",
        "habit",
        "journal",
        "meditation",
        "milestone",
        "task",
    ]
    by_kind = {i["kind"]: i for i in body["items"]}
    assert by_kind["habit"]["source_ref"] == code
    assert by_kind["milestone"]["source_ref"] == milestone
    assert {i["day"] for i in body["items"]} == {"2026-11-10"}


async def test_the_items_have_one_shape_and_the_range_is_echoed(me: Me) -> None:
    await me.add_habit("المشي")
    body = await calendar(me, **WEEK)
    assert {k: body[k] for k in ("from", "to", "tz", "week_start", "days")} == {
        "from": "2026-11-08",
        "to": "2026-11-14",
        "tz": "Asia/Riyadh",
        "week_start": "sun",
        "days": 7,
    }
    for item in body["items"]:
        assert set(item) == {
            "kind",
            "id",
            "day",
            "start",
            "end",
            "title",
            "status",
            "part",
            "minutes",
            "category",
            "goal_ref",
            "source_ref",
            "rest",  # V3-06: the weekly rest day in force on the item's day, for its habit
        }
    assert body["rest_days"] == ["2026-11-13"]  # Friday, the default rest day


async def test_only_scheduled_habit_days_appear(me: Me) -> None:
    await me.add_habit("الأحد", schedule_kind="weekdays", weekday_mask=1)  # bit 0 is Sunday
    body = await calendar(me, **{"from": "2026-11-02", "to": "2026-11-08"})
    assert days_of(body, "habit") == ["08"]


async def test_every_n_days_habit_uses_its_anchor(me: Me) -> None:
    await me.add_habit("كل ثلاثة", schedule_kind="every_n_days", every_n=3, anchor_day="2026-11-02")
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-09"})
    assert days_of(body, "habit") == ["02", "05", "08"]


async def test_habit_outside_its_window_is_absent(me: Me) -> None:
    await me.add_habit("لاحقاً", start_day="2026-11-10")
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-12"})
    assert days_of(body, "habit") == ["10", "11", "12"]
    ended = await me.add_habit("منتهية", end_day="2026-11-03")
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-12"})
    assert [i["day"][-2:] for i in body["items"] if i["source_ref"] == ended] == ["01", "02", "03"]


async def test_an_archived_habit_is_absent(me: Me) -> None:
    code = await me.add_habit("للأرشفة")
    patched = await me.send("PATCH", f"/v1/habits/{code}", active=False)
    assert patched.status_code == 200, patched.text
    assert of_kind(await calendar(me, **WEEK), "habit") == []


async def test_month_boundaries_include_first_and_last_day(me: Me) -> None:
    await me.add_habit("يومية")
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-30"})
    days = days_of(body, "habit")
    assert days[0] == "01" and days[-1] == "30" and len(days) == 30
    assert body["days"] == 30


async def test_leap_february_has_29_days(me: Me) -> None:
    await me.add_habit("يومية")
    body = await calendar(me, **{"from": "2028-02-01", "to": "2028-02-29"})
    assert body["days"] == 29
    assert body["items"][-1]["day"] == "2028-02-29"


async def test_a_day_without_items_is_not_in_items(me: Me) -> None:
    await me.post_events(task("مهمة", "2026-11-03"))
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-05"})
    assert [i["day"] for i in body["items"]] == ["2026-11-03"]
    assert body["days"] == 5


async def test_range_longer_than_62_days_is_422(me: Me) -> None:
    resp = await me.get(CALENDAR, **{"from": "2026-10-01", "to": "2026-12-02"})
    assert resp.status_code == 422, resp.text
    body = resp.json()
    assert body["detail"] == "طلب غير صالح"
    assert body["errors"][0]["type"] == "range_too_large"


async def test_range_of_62_days_is_accepted(me: Me) -> None:
    body = await calendar(me, **{"from": "2026-10-01", "to": "2026-12-01"})
    assert body["days"] == 62


async def test_to_before_from_is_422(me: Me) -> None:
    resp = await me.get(CALENDAR, **{"from": "2026-11-10", "to": "2026-11-01"})
    assert resp.status_code == 422
    assert resp.json()["errors"][0]["type"] == "invalid_range"


async def test_day_before_earliest_is_422(me: Me) -> None:
    resp = await me.get(CALENDAR, **{"from": "1999-12-31", "to": "2000-01-05"})
    assert resp.status_code == 422
    assert resp.json()["errors"][0]["type"] == "day_out_of_range"
    late = await me.get(CALENDAR, **{"from": "2099-12-30", "to": "2100-01-02"})
    assert late.status_code == 422 and late.json()["errors"][0]["type"] == "day_out_of_range"


@pytest.mark.parametrize("params", [{}, {"from": "2026-11-01"}, {"to": "2026-11-01"}])
async def test_both_ends_are_required(me: Me, params: dict[str, str]) -> None:
    assert (await me.get(CALENDAR, **params)).status_code == 422


async def test_kinds_filter_narrows(me: Me) -> None:
    await me.add_habit("يومية")
    await me.post_events(task("مهمة", "2026-11-10"), focus(at(10, 5), at(10, 6)))
    body = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10", "kinds": "task,focus"})
    assert sorted(i["kind"] for i in body["items"]) == ["focus", "task"]
    only = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10", "kinds": "breath"})
    assert only["items"] == []


async def test_the_two_calm_kinds_are_told_apart(me: Me) -> None:
    await me.post_events(
        event("breath_ended", {"pattern": "box", "duration_seconds": 240}, at(10, 7)),
        event("meditation_ended", {"practice": "silent", "duration_seconds": 600}, at(10, 8)),
    )
    day = {"from": "2026-11-10", "to": "2026-11-10"}
    breath = await calendar(me, **day, kinds="breath")
    assert [(i["kind"], i["minutes"], i["status"]) for i in breath["items"]] == [
        ("breath", 4, "done")
    ]
    calm = await calendar(me, **day, kinds="meditation")
    assert [(i["kind"], i["minutes"]) for i in calm["items"]] == [("meditation", 10)]
    both = await calendar(me, **day, kinds="breath,meditation")
    assert [i["kind"] for i in both["items"]] == ["breath", "meditation"]


async def test_a_stopped_calm_session_is_stopped(me: Me) -> None:
    payload = {"practice": "silent", "duration_seconds": 60, "completed": False}
    await me.post_events(event("meditation_ended", payload, at(10, 7)))
    body = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10"})
    assert of_kind(body, "meditation")[0]["status"] == "stopped"


async def test_unknown_kind_is_422(me: Me) -> None:
    resp = await me.get(CALENDAR, **WEEK, kinds="task,meeting")
    assert resp.status_code == 422, resp.text
    error = resp.json()["errors"][0]
    assert error["type"] == "unknown_kind"
    assert error["loc"] == ["query", "kinds", 1]  # the place of `meeting`, never its text
    assert "meeting" not in resp.text
    for bad in ("", "task,", ",task"):
        assert (await me.get(CALENDAR, **WEEK, kinds=bad)).status_code == 422, bad


async def test_category_filter_keeps_only_its_habits(me: Me) -> None:
    made = await me.send("POST", "/v1/habit-categories", name_ar="الصحة")
    assert made.status_code == 201, made.text
    cat = made.json()["id"]
    health = await me.add_habit("المشي", category_id=cat)
    await me.add_habit("بلا فئة")
    await me.post_events(task("مهمة بلا فئة", "2026-11-10"))
    await me.add_milestone("محطة", "2026-11-10")
    day = {"from": "2026-11-10", "to": "2026-11-10"}
    body = await calendar(me, **day, category=cat)
    assert [i["source_ref"] for i in of_kind(body, "habit")] == [health]
    assert of_kind(body, "habit")[0]["category"] == {"id": cat, "name_ar": "الصحة"}
    assert len(of_kind(body, "task")) == 1 and len(of_kind(body, "milestone")) == 1
    everything = await calendar(me, **day)
    assert len(of_kind(everything, "habit")) == 2
    nobody = await calendar(me, **day, category=str(uuid4()))
    assert of_kind(nobody, "habit") == []


async def test_a_bad_category_is_422(me: Me) -> None:
    assert (await me.get(CALENDAR, **WEEK, category="not-a-uuid")).status_code == 422


async def test_archived_task_is_absent_and_done_task_is_present(me: Me) -> None:
    await me.post_events(
        task("مؤرشفة", "2026-11-10", archived=True),
        task("منجزة", "2026-11-10", done=True),
        task("مفتوحة", "2026-11-10"),
        task("مهمة ثانية", "2026-11-10"),
    )
    await me.post_events(
        event("task_saved", {"task_id": str(uuid4()), "title": "بلا استحقاق", "done": False})
    )
    body = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10"})
    tasks = {i["title"]: i["status"] for i in of_kind(body, "task")}
    assert tasks == {"منجزة": "done", "مفتوحة": "open", "مهمة ثانية": "open"}


async def test_a_done_task_stays_on_its_due_day(me: Me) -> None:
    await me.post_events(task("منجزة", "2026-11-03", done=True))
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-09"})
    assert [(i["day"], i["status"]) for i in of_kind(body, "task")] == [("2026-11-03", "done")]


async def test_focus_session_uses_riyadh_wall_clock(
    me: Me, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "yawmi.events.models.server_now", lambda: datetime(2026, 11, 26, tzinfo=UTC)
    )
    await me.post_events(focus("2026-11-24T21:30:00Z", "2026-11-24T22:00:00Z"))
    body = await calendar(me, **{"from": "2026-11-24", "to": "2026-11-26"})
    [item] = of_kind(body, "focus")
    assert (item["day"], item["start"], item["end"]) == ("2026-11-25", "00:30", "01:00")
    assert item["minutes"] == 25 and item["status"] == "done" and item["title"]


@pytest.mark.parametrize(
    ("zone", "day", "start", "end"),
    [
        ("Asia/Riyadh", "2026-11-25", "00:30", "01:00"),
        ("Pacific/Auckland", "2026-11-25", "10:30", "11:00"),
        ("America/Los_Angeles", "2026-11-24", "13:30", "14:00"),
    ],
)
async def test_two_zones_give_two_day_boundaries(
    me: Me, monkeypatch: pytest.MonkeyPatch, zone: str, day: str, start: str, end: str
) -> None:
    monkeypatch.setattr(
        "yawmi.events.models.server_now", lambda: datetime(2026, 11, 26, tzinfo=UTC)
    )
    await me.set_zone(zone, "mon")
    await me.post_events(focus("2026-11-24T21:30:00Z", "2026-11-24T22:00:00Z", tz=zone))
    body = await calendar(me, **{"from": "2026-11-23", "to": "2026-11-27"})
    [item] = of_kind(body, "focus")
    assert (item["day"], item["start"], item["end"]) == (day, start, end)
    assert body["tz"] == zone and body["week_start"] == "mon"


async def test_a_session_recorded_in_another_zone_has_no_clock_time(
    me: Me, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "yawmi.events.models.server_now", lambda: datetime(2026, 11, 26, tzinfo=UTC)
    )
    # filed on 24 November in Los Angeles; for a Riyadh reader it began on the 25th
    await me.post_events(
        focus("2026-11-24T21:30:00Z", "2026-11-24T22:00:00Z", tz="America/Los_Angeles")
    )
    body = await calendar(me, **{"from": "2026-11-23", "to": "2026-11-27"})
    [item] = of_kind(body, "focus")
    assert (item["day"], item["start"], item["end"]) == ("2026-11-24", None, None)


async def test_milestone_due_date_shows_a_pending_edit(me: Me) -> None:
    page = await me.add_milestone("محطة", "2026-11-12")
    assert days_of(await calendar(me, **WEEK), "milestone") == ["12"]
    await me.move_milestone(page, "2026-11-14")
    body = await calendar(me, **WEEK)  # the calendar reads the date the goals page shows
    assert [(i["day"], i["source_ref"]) for i in of_kind(body, "milestone")] == [
        ("2026-11-14", page)
    ]
    done = await me.add_milestone("منجزة", "2026-11-09", done=True)
    shown = {i["source_ref"]: i["status"] for i in of_kind(await calendar(me, **WEEK), "milestone")}
    assert shown == {page: "open", done: "done"}


async def test_items_are_ordered_by_day_then_time_then_kind(me: Me) -> None:
    await me.add_habit("عادة")
    await me.post_events(
        # inserted out of order on purpose
        focus(at(10, 7), at(10, 8)),
        event("breath_ended", {"pattern": "box", "duration_seconds": 120}, at(10, 4)),
        focus(at(10, 2), at(10, 3)),
        task("مهمة", "2026-11-10"),
        journal("evening", at(10, 16)),
        task("مهمة الأمس", "2026-11-09"),
    )
    day = {"from": "2026-11-09", "to": "2026-11-10"}
    first = await calendar(me, **day)
    order = [(i["day"][-2:], i["kind"], i["start"]) for i in first["items"]]
    assert order == [
        ("09", "habit", None),
        ("09", "task", None),
        ("10", "habit", None),
        ("10", "task", None),
        ("10", "journal", None),
        ("10", "focus", "05:00"),
        ("10", "breath", "06:58"),
        ("10", "focus", "10:00"),
    ]
    assert await calendar(me, **day) == first  # the same call draws the same grid


async def test_habit_day_with_no_log_is_none_not_missed(me: Me) -> None:
    code = await me.add_habit("يومية")
    await me.post_events(logged(code, "done", at(8)))
    body = await calendar(me, **{"from": "2026-11-08", "to": "2026-11-10"})
    assert [(i["day"][-2:], i["status"]) for i in of_kind(body, "habit")] == [
        ("08", "done"),
        ("09", "none"),
        ("10", "none"),
    ]


async def test_the_other_log_statuses_come_through(me: Me) -> None:
    skipped = await me.add_habit("تخطي")
    resting = await me.add_habit("إجازة")
    await me.post_events(
        event("habit_skipped", {"habit_code": skipped}, at(10)),
        event("habit_vacation", {"habit_code": resting}, at(10)),
    )
    body = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10"})
    assert {i["source_ref"]: i["status"] for i in of_kind(body, "habit")} == {
        skipped: "skip",
        resting: "vacation",
    }


async def test_a_habit_logged_on_a_day_it_is_not_scheduled_still_shows(me: Me) -> None:
    code = await me.add_habit("الأحد", schedule_kind="weekdays", weekday_mask=1)
    await me.post_events(logged(code, "done", at(9)))  # Monday
    body = await calendar(me, **{"from": "2026-11-08", "to": "2026-11-10"})
    assert [(i["day"][-2:], i["status"]) for i in of_kind(body, "habit")] == [
        ("08", "none"),
        ("09", "done"),
    ]


async def test_journal_yields_one_item_per_part(me: Me) -> None:
    await me.post_events(journal("morning", at(10, 3)), journal("evening", at(10, 16)))
    body = await calendar(me, **{"from": "2026-11-10", "to": "2026-11-10"})
    items = of_kind(body, "journal")
    assert [(i["part"], i["status"]) for i in items] == [
        ("morning", "written"),
        ("evening", "written"),
    ]
    assert len({i["id"] for i in items}) == 2
    assert items[0]["id"] == "journal:2026-11-10:morning" and items[0]["source_ref"] is None


async def test_calendar_needs_a_user_device(me: Me) -> None:
    await me.post_events(task("سر", "2026-11-10"))
    resp = await me.world.client.get(CALENDAR, params=WEEK, headers=me.headers_of("service"))
    assert resp.status_code == 403 and "سر" not in resp.text
    assert (await me.world.client.get(CALENDAR, params=WEEK)).status_code == 401


async def test_one_user_never_reads_the_items_of_another(me: Me) -> None:
    other = await me.world.new_user("O")
    code = await other.add_habit("عادة الآخر")
    await other.add_milestone("محطة الآخر", "2026-11-10")
    await other.post_events(
        task("مهمة الآخر", "2026-11-10"),
        focus(at(10, 5), at(10, 6)),
        journal("morning", at(10, 3)),
    )
    await me.post_events(task("مهمتي", "2026-11-10"))
    mine = await calendar(me, **WEEK)
    assert [i["title"] for i in mine["items"]] == ["مهمتي"]
    assert code not in str(mine)
    theirs = await calendar(other, **WEEK)
    assert len(theirs["items"]) >= 5


async def test_the_default_week_start_and_zone_are_echoed(me: Me) -> None:
    body = await calendar(me, **WEEK)
    assert (body["tz"], body["week_start"]) == ("Asia/Riyadh", "sun")
    await me.set_zone("Europe/London", "sat")
    body = await calendar(me, **WEEK)
    assert (body["tz"], body["week_start"]) == ("Europe/London", "sat")


# ---------- V3-06: the weekly rest day in force on each day (D-163, migration 0024) ----------
# The clock is pinned to Tuesday 2026-11-10, so a change made now is in force from the 10th on.


async def rest_from_today(me: Me, weekday: int | None) -> None:
    resp = await me.send("PUT", "/v1/rest-days", id=str(uuid4()), weekday=weekday)
    assert resp.status_code == 200, resp.text


def rest_of(body: dict[str, Any], code: str) -> list[tuple[str, bool]]:
    return [(i["day"][-2:], i["rest"]) for i in body["items"] if i["source_ref"] == code]


async def test_with_no_change_every_friday_is_a_rest_day(me: Me) -> None:
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-21"})
    assert body["rest_days"] == ["2026-11-06", "2026-11-13", "2026-11-20"]


async def test_a_rest_change_leaves_the_days_before_it_alone(me: Me) -> None:
    await rest_from_today(me, 6)  # Saturday from Tuesday the 10th
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-21"})
    # Friday the 6th stays a rest day and Saturday the 7th stays a working day: a past day never changes
    assert body["rest_days"] == ["2026-11-06", "2026-11-14", "2026-11-21"]


async def test_no_rest_day_from_a_change_on(me: Me) -> None:
    await rest_from_today(me, None)
    body = await calendar(me, **{"from": "2026-11-01", "to": "2026-11-21"})
    assert body["rest_days"] == ["2026-11-06"]


async def test_a_daily_build_habit_rests_on_the_rest_day_only(me: Me) -> None:
    code = await me.add_habit("يومية")
    body = await calendar(me, **{"from": "2026-11-05", "to": "2026-11-07"})
    assert rest_of(body, code) == [("05", False), ("06", True), ("07", False)]


async def test_an_abstain_habit_never_rests(me: Me) -> None:
    code = await me.add_habit("امتناع", polarity="abstain")
    body = await calendar(me, **{"from": "2026-11-05", "to": "2026-11-07"})
    assert rest_of(body, code) == [("05", False), ("06", False), ("07", False)]


async def test_a_habit_of_named_days_never_rests(me: Me) -> None:
    code = await me.add_habit("الجمعة", schedule_kind="weekdays", weekday_mask=1 << 5)  # Friday
    body = await calendar(me, **{"from": "2026-11-05", "to": "2026-11-07"})
    assert rest_of(body, code) == [("06", False)]


async def test_a_log_on_a_rest_day_keeps_its_status(me: Me) -> None:
    code = await me.add_habit("يومية")
    await me.post_events(logged(code, "done", at(6)))
    body = await calendar(me, **{"from": "2026-11-06", "to": "2026-11-06"})
    [item] = of_kind(body, "habit")
    assert (item["status"], item["rest"]) == ("done", True)


async def test_the_rest_follows_the_change_for_habit_items(me: Me) -> None:
    code = await me.add_habit("يومية")
    await rest_from_today(me, 6)
    body = await calendar(me, **{"from": "2026-11-06", "to": "2026-11-14"})
    rested = [day for day, rest in rest_of(body, code) if rest]
    assert rested == ["06", "14"]


async def test_only_habit_items_rest(me: Me) -> None:
    await me.post_events(task("مهمة الجمعة", "2026-11-06"))
    body = await calendar(me, **{"from": "2026-11-06", "to": "2026-11-06"})
    assert [(i["kind"], i["rest"]) for i in body["items"]] == [("task", False)]


async def test_the_rest_days_are_the_callers_own(me: Me) -> None:
    other = await me.world.new_user("O")
    await rest_from_today(other, 0)  # Sunday, for the other user only
    mine = await calendar(me, **{"from": "2026-11-15", "to": "2026-11-21"})
    theirs = await calendar(other, **{"from": "2026-11-15", "to": "2026-11-21"})
    assert mine["rest_days"] == ["2026-11-20"]
    assert theirs["rest_days"] == ["2026-11-15"]
