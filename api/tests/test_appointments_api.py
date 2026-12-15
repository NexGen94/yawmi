"""`/v1/appointments` and the appointments of `GET /v1/calendar` (V2-P10).

Both backends run the same tests; every test is a user of its own (`world_harness`). The pinned
server clock is 2026-11-10 12:00 UTC, and a new user's zone is Asia/Riyadh (UTC+3).
"""

from typing import Any
from uuid import uuid4

import pytest
from world_harness import Me

pytestmark = pytest.mark.asyncio(loop_scope="module")

PATH = "/v1/appointments"


def body(title: str = "طبيب", **extra: Any) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "title": title,
        "starts_at": "2026-11-12T06:00:00Z",
        "ends_at": "2026-11-12T07:00:00Z",
        **extra,
    }


async def create(me: Me, **extra: Any) -> dict[str, Any]:
    resp = await me.send("POST", PATH, **body(**extra))
    assert resp.status_code == 201, resp.text
    return resp.json()


async def listed(me: Me, **params: Any) -> list[dict[str, Any]]:
    query = {"from": "2026-11-01", "to": "2026-11-30", **params}
    resp = await me.get(PATH, **query)
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


async def agenda(me: Me, first: str, last: str, kinds: str = "appointment") -> list[dict]:
    resp = await me.get("/v1/calendar", **{"from": first, "to": last, "kinds": kinds})
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


# --- create, replay, list --------------------------------------------------------------------


async def test_create_returns_the_appointment_in_the_users_zone(me: Me) -> None:
    sent = body(note="أحضر التقرير", alert_minutes=[0, 30])
    resp = await me.send("POST", PATH, **sent)
    assert resp.status_code == 201, resp.text
    got = resp.json()
    assert got["id"] == sent["id"]
    assert got["title"] == "طبيب"
    assert got["starts_at"].startswith("2026-11-12T06:00:00")
    assert got["ends_at"].startswith("2026-11-12T07:00:00")
    assert got["all_day"] is False
    assert got["tz"] == "Asia/Riyadh"
    assert got["note"] == "أحضر التقرير"
    assert got["alert_minutes"] == [0, 30]
    assert [a["id"] for a in await listed(me)] == [sent["id"]]


async def test_a_resent_create_is_a_no_op_that_returns_the_stored_row(me: Me) -> None:
    sent = body()
    first = await me.send("POST", PATH, **sent)
    again = await me.send("POST", PATH, **{**sent, "title": "عنوان آخر"})
    assert first.status_code == 201 and again.status_code == 201, again.text
    assert again.json()["title"] == "طبيب"
    assert len(await listed(me)) == 1


@pytest.mark.parametrize(
    "bad",
    [
        {"title": "   "},
        {"title": "م" * 121},
        {"ends_at": "2026-11-12T06:00:00Z"},  # ends at its start
        {"ends_at": "2026-11-12T05:00:00Z"},  # ends before it starts
        {"alert_minutes": [0, 5, 10]},
        {"alert_minutes": [15, 15]},
        {"alert_minutes": [-1]},
        {"alert_minutes": [40321]},
        {"alert_minutes": [True]},
        {"alert_minutes": None},
        {"starts_at": "2026-11-12T06:00:00"},  # no offset
        {"user_id": str(uuid4())},  # unknown field
    ],
)
async def test_invalid_appointments_are_422(me: Me, bad: dict[str, Any]) -> None:
    resp = await me.send("POST", PATH, **{**body(), **bad})
    assert resp.status_code == 422, resp.text
    assert await listed(me) == []


async def test_the_list_selects_by_overlap_and_pages_by_start(me: Me) -> None:
    late = await create(me, starts_at="2026-11-20T06:00:00Z", ends_at="2026-11-20T07:00:00Z")
    early = await create(me, starts_at="2026-11-05T06:00:00Z", ends_at="2026-11-05T07:00:00Z")
    # starts before the range and ends inside it (local days, Asia/Riyadh)
    spill = await create(me, starts_at="2026-10-31T20:00:00Z", ends_at="2026-10-31T22:00:00Z")
    await create(me, starts_at="2026-12-02T06:00:00Z", ends_at="2026-12-02T07:00:00Z")  # outside
    ids, cursor = [], None
    while True:
        params: dict[str, Any] = {"from": "2026-11-01", "to": "2026-11-30", "limit": 1}
        if cursor:
            params["cursor"] = cursor
        resp = await me.get(PATH, **params)
        assert resp.status_code == 200, resp.text
        page = resp.json()
        assert len(page["items"]) <= 1
        ids += [a["id"] for a in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert ids == [spill["id"], early["id"], late["id"]]


async def test_a_bad_cursor_or_range_is_422(me: Me) -> None:
    assert (
        await me.get(PATH, **{"from": "2026-11-01", "to": "2026-11-30", "cursor": "x"})
    ).status_code == 422
    assert (await me.get(PATH, **{"from": "2026-11-30", "to": "2026-11-01"})).status_code == 422
    assert (await me.get(PATH, **{"from": "2026-01-01", "to": "2027-06-01"})).status_code == 422


# --- patch and delete ------------------------------------------------------------------------


async def test_patch_changes_only_the_sent_fields(me: Me) -> None:
    made = await create(me, note="قديمة", alert_minutes=[15])
    resp = await me.send(
        "PATCH", f"{PATH}/{made['id']}", title="طبيب الأسنان", alert_minutes=[60, 1440]
    )
    assert resp.status_code == 200, resp.text
    got = resp.json()
    assert (got["title"], got["alert_minutes"], got["note"]) == (
        "طبيب الأسنان",
        [60, 1440],
        "قديمة",
    )
    cleared = await me.send("PATCH", f"{PATH}/{made['id']}", note=None, alert_minutes=[])
    assert cleared.status_code == 200, cleared.text
    assert (cleared.json()["note"], cleared.json()["alert_minutes"]) == (None, [])


async def test_patch_refuses_an_empty_body_a_null_title_and_a_bad_span(me: Me) -> None:
    made = await create(me)
    url = f"{PATH}/{made['id']}"
    assert (await me.send("PATCH", url)).status_code == 422
    assert (await me.send("PATCH", url, title=None)).status_code == 422
    # the merged span is checked: a new end before the stored start
    assert (await me.send("PATCH", url, ends_at="2026-11-12T05:00:00Z")).status_code == 422
    assert (await me.send("PATCH", url, alert_minutes=[1, 2, 3])).status_code == 422
    assert (await listed(me))[0]["title"] == "طبيب"


async def test_patch_of_an_unknown_id_is_404(me: Me) -> None:
    resp = await me.send("PATCH", f"{PATH}/{uuid4()}", title="x")
    assert resp.status_code == 404, resp.text


async def test_delete_hides_it_and_a_resent_create_does_not_bring_it_back(me: Me) -> None:
    sent = body()
    assert (await me.send("POST", PATH, **sent)).status_code == 201
    url = f"{PATH}/{sent['id']}"
    assert (await me.send("DELETE", url)).status_code == 204
    assert (await me.send("DELETE", url)).status_code == 204  # deleting again changes nothing
    assert await listed(me) == []
    assert (await me.send("PATCH", url, title="x")).status_code == 404
    replay = await me.send("POST", PATH, **sent)
    assert replay.status_code == 409, replay.text
    assert await listed(me) == []
    assert await agenda(me, "2026-11-12", "2026-11-12") == []
    assert (await me.send("DELETE", f"{PATH}/{uuid4()}")).status_code == 404


async def test_upcoming_appointments_are_capped_and_past_ones_are_free(me: Me) -> None:
    for _ in range(3):  # ended before the server clock: they do not count
        await create(me, starts_at="2026-11-01T06:00:00Z", ends_at="2026-11-01T07:00:00Z")
    for _ in range(50):
        await create(me)
    resp = await me.send("POST", PATH, **body())
    assert resp.status_code == 409, resp.text
    assert resp.headers["X-Yawmi-Error"] == "appointment_limit"
    past = await me.send(
        "POST", PATH, **body(starts_at="2026-11-02T06:00:00Z", ends_at="2026-11-02T07:00:00Z")
    )
    assert past.status_code == 201, past.text


async def test_moving_a_past_appointment_into_the_future_counts_against_the_cap(me: Me) -> None:
    past = await create(me, starts_at="2026-11-01T06:00:00Z", ends_at="2026-11-01T07:00:00Z")
    upcoming = [await create(me) for _ in range(50)]
    moved = await me.send(
        "PATCH",
        f"{PATH}/{past['id']}",
        starts_at="2026-11-20T06:00:00Z",
        ends_at="2026-11-20T07:00:00Z",
    )
    assert moved.status_code == 409, moved.text
    assert moved.headers["X-Yawmi-Error"] == "appointment_limit"
    # refused means unchanged: it is still in the past
    assert [a["ends_at"] for a in await listed(me, to="2026-11-01")] == ["2026-11-01T07:00:00Z"]
    # an appointment that is already upcoming can still be moved and renamed at the cap
    again = await me.send(
        "PATCH",
        f"{PATH}/{upcoming[0]['id']}",
        starts_at="2026-11-21T06:00:00Z",
        ends_at="2026-11-21T07:00:00Z",
        title="نُقل",
    )
    assert again.status_code == 200, again.text
    # and a past one can still be edited while it stays in the past
    renamed = await me.send("PATCH", f"{PATH}/{past['id']}", title="قديم")
    assert renamed.status_code == 200, renamed.text


# --- isolation -------------------------------------------------------------------------------


async def test_another_user_cannot_see_change_or_delete_an_appointment(me: Me) -> None:
    mine = await create(me, title="سري")
    other = await me.world.new_user("O")
    url = f"{PATH}/{mine['id']}"
    assert (await other.send("PATCH", url, title="مسروق")).status_code == 404
    assert (await other.send("DELETE", url)).status_code == 404
    assert await listed(other) == []
    assert await agenda(other, "2026-11-12", "2026-11-12") == []
    # the same client id under the other user is the other user's own row
    reuse = await other.send("POST", PATH, **{**body(title="لي"), "id": mine["id"]})
    assert reuse.status_code == 201, reuse.text
    assert reuse.json()["title"] == "لي"
    assert [a["title"] for a in await listed(me)] == ["سري"]
    assert [a["title"] for a in await listed(other)] == ["لي"]


# --- the calendar ----------------------------------------------------------------------------


async def test_the_calendar_draws_an_appointment_at_its_local_time(me: Me) -> None:
    made = await create(me, title="اجتماع")
    items = await agenda(me, "2026-11-12", "2026-11-12")
    assert len(items) == 1
    item = items[0]
    assert (item["kind"], item["day"], item["start"], item["end"]) == (
        "appointment",
        "2026-11-12",
        "09:00",
        "10:00",
    )
    assert (item["title"], item["source_ref"], item["status"]) == ("اجتماع", made["id"], "open")
    assert item["id"] == f"appointment:{made['id']}:2026-11-12"
    # the default kinds include appointments
    resp = await me.get("/v1/calendar", **{"from": "2026-11-12", "to": "2026-11-12"})
    assert [i["kind"] for i in resp.json()["items"]] == ["appointment"]


async def test_an_appointment_crossing_local_midnight_is_drawn_on_both_days(me: Me) -> None:
    # 23:00 to 01:30 in Riyadh; on the UTC calendar it is one day
    made = await create(me, starts_at="2026-11-10T20:00:00Z", ends_at="2026-11-10T22:30:00Z")
    items = await agenda(me, "2026-11-09", "2026-11-12")
    assert [(i["day"], i["start"], i["end"]) for i in items] == [
        ("2026-11-10", "23:00", None),
        ("2026-11-11", "00:00", "01:30"),
    ]
    assert {i["source_ref"] for i in items} == {made["id"]}
    # a range that holds only its second day still shows it
    assert [i["day"] for i in await agenda(me, "2026-11-11", "2026-11-11")] == ["2026-11-11"]
    assert [a["id"] for a in await listed(me, **{"from": "2026-11-11", "to": "2026-11-11"})] == [
        made["id"]
    ]


async def test_an_appointment_across_a_dst_change_keeps_its_wall_times(me: Me) -> None:
    await me.set_zone("America/Los_Angeles")
    # 2026-11-01: clocks go back at 02:00 PDT. 00:30 PDT to 02:00 PST is 2.5 hours
    await create(me, starts_at="2026-11-01T07:30:00Z", ends_at="2026-11-01T10:00:00Z")
    items = await agenda(me, "2026-10-31", "2026-11-02")
    assert [(i["day"], i["start"], i["end"]) for i in items] == [("2026-11-01", "00:30", "02:00")]


async def test_an_all_day_appointment_covers_its_local_days(me: Me) -> None:
    made = await create(
        me,
        title="سفر",
        all_day=True,
        starts_at="2026-11-12T00:00:00+03:00",
        ends_at="2026-11-14T00:00:00+03:00",
    )
    assert made["all_day"] is True
    items = await agenda(me, "2026-11-10", "2026-11-16")
    assert [(i["day"], i["start"], i["end"]) for i in items] == [
        ("2026-11-12", None, None),
        ("2026-11-13", None, None),
    ]


async def test_an_all_day_appointment_keeps_its_days_after_a_zone_change(me: Me) -> None:
    await create(
        me, all_day=True, starts_at="2026-11-12T00:00:00+03:00", ends_at="2026-11-13T00:00:00+03:00"
    )
    await me.set_zone("America/Los_Angeles")
    items = await agenda(me, "2026-11-10", "2026-11-16")
    assert [(i["day"], i["start"]) for i in items] == [("2026-11-12", None)]


# --- export ----------------------------------------------------------------------------------


async def test_the_export_carries_the_users_appointments_and_no_one_elses(me: Me) -> None:
    made = await create(me, title="للتصدير", alert_minutes=[10])
    other = await me.world.new_user("X")
    await create(other, title="لغيري")
    resp = await me.get("/v1/export")
    assert resp.status_code == 200, resp.text
    rows = resp.json()["tables"]["appointments"]
    if me.world.kind == "memory":
        assert rows == []  # the memory export lists the tables only
        return
    assert [(r["id"], r["title"], r["alert_minutes"]) for r in rows] == [
        (made["id"], "للتصدير", [10])
    ]
    assert "user_id" not in rows[0]


async def test_moving_an_all_day_appointment_reads_its_days_in_the_zone_it_was_moved_in(
    me: Me,
) -> None:
    made = await create(
        me, all_day=True, starts_at="2026-11-12T00:00:00+03:00", ends_at="2026-11-13T00:00:00+03:00"
    )
    await me.set_zone("America/Los_Angeles")
    moved = await me.send(
        "PATCH",
        f"{PATH}/{made['id']}",
        starts_at="2026-11-15T00:00:00-08:00",
        ends_at="2026-11-16T00:00:00-08:00",
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["tz"] == "America/Los_Angeles"
    items = await agenda(me, "2026-11-10", "2026-11-20")
    assert [(i["day"], i["start"]) for i in items] == [("2026-11-15", None)]
    # a change of the title alone keeps the zone it has
    renamed = await me.send("PATCH", f"{PATH}/{made['id']}", title="سفر")
    assert renamed.json()["tz"] == "America/Los_Angeles"


# --- all-day bounds and the years' edges ------------------------------------------------------


@pytest.mark.parametrize(
    ("starts", "ends"),
    [
        ("2026-11-12T06:00:00Z", "2026-11-13T06:00:00Z"),  # 09:00 in Riyadh, not midnight
        ("2026-11-12T00:00:00+03:00", "2026-11-12T12:00:00+03:00"),  # ends at noon
    ],
)
async def test_an_all_day_appointment_off_local_midnight_is_422(
    me: Me, starts: str, ends: str
) -> None:
    resp = await me.send("POST", PATH, **body(all_day=True, starts_at=starts, ends_at=ends))
    assert resp.status_code == 422, resp.text
    assert await listed(me) == []


async def test_a_patch_to_all_day_needs_local_midnight_bounds(me: Me) -> None:
    made = await create(me)  # timed: 09:00 to 10:00 in Riyadh
    url = f"{PATH}/{made['id']}"
    assert (await me.send("PATCH", url, all_day=True)).status_code == 422
    noon = await me.send(
        "PATCH",
        url,
        all_day=True,
        starts_at="2026-11-12T00:00:00+03:00",
        ends_at="2026-11-12T12:00:00+03:00",
    )
    assert noon.status_code == 422
    whole = await me.send(
        "PATCH",
        url,
        all_day=True,
        starts_at="2026-11-12T00:00:00+03:00",
        ends_at="2026-11-13T00:00:00+03:00",
    )
    assert whole.status_code == 200, whole.text
    # an all-day appointment moved off midnight is refused; a new title alone is not a move
    late = await me.send("PATCH", url, ends_at="2026-11-13T12:00:00+03:00")
    assert late.status_code == 422
    assert (await me.send("PATCH", url, title="سفر")).status_code == 200


async def test_the_first_and_the_last_local_day_of_the_years_are_accepted(me: Me) -> None:
    first = await me.send(
        "POST",
        PATH,
        **body(
            all_day=True, starts_at="2000-01-01T00:00:00+03:00", ends_at="2000-01-02T00:00:00+03:00"
        ),
    )
    assert first.status_code == 201, first.text
    await me.set_zone("UTC")
    last = await me.send(
        "POST",
        PATH,
        **body(all_day=True, starts_at="2099-12-31T00:00:00Z", ends_at="2100-01-01T00:00:00Z"),
    )
    assert last.status_code == 201, last.text
    for starts, ends in [
        ("1999-12-30T00:00:00Z", "1999-12-31T00:00:00Z"),
        ("2100-01-01T00:00:00Z", "2100-01-02T00:00:00Z"),
    ]:
        out = await me.send("POST", PATH, **body(starts_at=starts, ends_at=ends))
        assert out.status_code == 422, (starts, out.text)


@pytest.mark.parametrize(
    ("zone", "starts", "ends"),
    [
        # Cairo: 2026-04-24 starts at 01:00 (00:00 jumps to 01:00); the day before ends there
        ("Africa/Cairo", "2026-04-23T00:00:00+02:00", "2026-04-24T01:00:00+03:00"),
        ("Africa/Cairo", "2026-04-24T01:00:00+03:00", "2026-04-25T00:00:00+03:00"),
        # Santiago: 2026-09-06 starts at 01:00
        ("America/Santiago", "2026-09-06T01:00:00-03:00", "2026-09-07T00:00:00-03:00"),
    ],
)
async def test_an_all_day_appointment_on_a_day_without_midnight_is_accepted(
    me: Me, zone: str, starts: str, ends: str
) -> None:
    """The bounds are each the first instant of a local day, which is 01:00 where the clock jumps
    at midnight."""
    await me.set_zone(zone)
    resp = await me.send("POST", PATH, **body(all_day=True, starts_at=starts, ends_at=ends))
    assert resp.status_code == 201, resp.text


async def test_the_all_day_bounds_422_has_its_own_marker(me: Me) -> None:
    resp = await me.send(
        "POST",
        PATH,
        **body(all_day=True, starts_at="2026-11-12T06:00:00Z", ends_at="2026-11-13T06:00:00Z"),
    )
    assert resp.status_code == 422
    assert [e["type"] for e in resp.json()["errors"]] == ["all_day_bounds"]


# --- V2-F10: the years are local days, and a start the clock jumps over --------------------------


@pytest.mark.parametrize(
    ("zone", "starts", "ends"),
    [
        # 22:00 on 1999-12-31 in Riyadh is inside UTC's margin but not inside the local years
        ("Asia/Riyadh", "1999-12-31T22:00:00+03:00", "1999-12-31T23:00:00+03:00"),
        ("Asia/Riyadh", "1999-12-31T23:30:00+03:00", "2000-01-01T00:30:00+03:00"),
        # an end after the local 2100-01-01 00:00 of UTC, still inside the old 14-hour margin
        ("UTC", "2099-12-31T23:00:00Z", "2100-01-01T00:30:00Z"),
    ],
)
async def test_a_timed_appointment_outside_the_local_years_is_422(
    me: Me, zone: str, starts: str, ends: str
) -> None:
    await me.set_zone(zone)
    resp = await me.send("POST", PATH, **body(starts_at=starts, ends_at=ends))
    assert resp.status_code == 422, resp.text
    assert [e["type"] for e in resp.json()["errors"]] == ["datetime_out_of_range"]


@pytest.mark.parametrize(
    ("zone", "starts", "ends"),
    [
        # the zones at the ends of the clock: UTC+14 and UTC-12
        ("Pacific/Kiritimati", "2000-01-01T00:00:00+14:00", "2000-01-02T00:00:00+14:00"),
        ("Etc/GMT+12", "2099-12-31T00:00:00-12:00", "2100-01-01T00:00:00-12:00"),
    ],
)
async def test_the_first_and_last_local_day_hold_at_both_ends_of_the_clock(
    me: Me, zone: str, starts: str, ends: str
) -> None:
    await me.set_zone(zone)
    resp = await me.send("POST", PATH, **body(all_day=True, starts_at=starts, ends_at=ends))
    assert resp.status_code == 201, resp.text


async def test_a_move_outside_the_local_years_is_422(me: Me) -> None:
    made = await create(me)
    url = f"{PATH}/{made['id']}"
    resp = await me.send(
        "PATCH", url, starts_at="1999-12-31T22:00:00+03:00", ends_at="1999-12-31T23:00:00+03:00"
    )
    assert resp.status_code == 422, resp.text
    assert [e["type"] for e in resp.json()["errors"]] == ["datetime_out_of_range"]
    # a title alone is not a move: it is never checked against the years again
    assert (await me.send("PATCH", url, title="سفر")).status_code == 200


@pytest.mark.parametrize(
    ("zone", "starts", "ends", "drawn"),
    [
        # Los Angeles 2026-03-08: 02:30 does not happen, the web sends 03:30 to 04:15
        (
            "America/Los_Angeles",
            "2026-03-08T03:30:00-07:00",
            "2026-03-08T04:15:00-07:00",
            "2026-03-08",
        ),
        # Cairo 2026-04-24 and Santiago 2026-09-06: 00:30 does not happen, it is 01:30
        ("Africa/Cairo", "2026-04-24T01:30:00+03:00", "2026-04-24T01:45:00+03:00", "2026-04-24"),
        (
            "America/Santiago",
            "2026-09-06T01:30:00-03:00",
            "2026-09-06T01:45:00-03:00",
            "2026-09-06",
        ),
    ],
)
async def test_a_start_moved_past_the_jump_is_drawn_where_it_was_saved(
    me: Me, zone: str, starts: str, ends: str, drawn: str
) -> None:
    """The server keeps the instants the web sends: the calendar draws the shifted start and the
    end the duration gives, so the day, the row and the alert all agree."""
    await me.set_zone(zone)
    made = await create(me, starts_at=starts, ends_at=ends, alert_minutes=[30])
    items = await agenda(me, drawn, drawn)
    assert [(i["day"], i["start"], i["end"]) for i in items] == [
        (drawn, starts[11:16], ends[11:16])
    ]
    assert made["alert_minutes"] == [30]


@pytest.mark.parametrize(
    ("zone", "starts", "ends"),
    [
        # one minute before the first local day in UTC+14, one minute after the last in UTC-12
        ("Pacific/Kiritimati", "1999-12-31T23:59:00+14:00", "2000-01-01T01:00:00+14:00"),
        ("Etc/GMT+12", "2099-12-31T23:00:00-12:00", "2100-01-01T00:01:00-12:00"),
    ],
)
async def test_a_minute_past_the_years_at_the_ends_of_the_clock_is_422(
    me: Me, zone: str, starts: str, ends: str
) -> None:
    await me.set_zone(zone)
    resp = await me.send("POST", PATH, **body(starts_at=starts, ends_at=ends))
    assert resp.status_code == 422, resp.text
    assert [e["type"] for e in resp.json()["errors"]] == ["datetime_out_of_range"]


async def test_a_move_past_the_last_local_day_is_422(me: Me) -> None:
    made = await create(me)
    resp = await me.send(
        "PATCH",
        f"{PATH}/{made['id']}",
        starts_at="2099-12-31T23:00:00+03:00",
        ends_at="2100-01-01T00:30:00+03:00",
    )
    assert resp.status_code == 422, resp.text
    assert [e["type"] for e in resp.json()["errors"]] == ["datetime_out_of_range"]


async def test_another_users_id_moved_out_of_the_years_is_404_not_422(me: Me) -> None:
    mine = await create(me)
    other = await me.world.new_user("Y")
    resp = await other.send(
        "PATCH",
        f"{PATH}/{mine['id']}",
        starts_at="1999-12-31T22:00:00+03:00",
        ends_at="1999-12-31T23:00:00+03:00",
    )
    assert resp.status_code == 404, resp.text


@pytest.mark.parametrize(
    ("first", "extra"),
    [
        # saved in Riyadh; in UTC-12 its start is a local day of 1999
        (
            "Asia/Riyadh",
            {"starts_at": "2000-01-01T00:30:00+03:00", "ends_at": "2000-01-01T01:30:00+03:00"},
        ),
        # an all-day one saved in Riyadh; its bounds are not midnights in Tokyo
        (
            "Asia/Riyadh",
            {
                "all_day": True,
                "starts_at": "2026-11-12T00:00:00+03:00",
                "ends_at": "2026-11-13T00:00:00+03:00",
            },
        ),
    ],
)
async def test_a_create_resent_after_a_zone_change_returns_the_stored_row(
    me: Me, first: str, extra: dict[str, Any]
) -> None:
    await me.set_zone(first)
    sent = body(**extra)
    assert (await me.send("POST", PATH, **sent)).status_code == 201
    await me.set_zone("Etc/GMT+12" if not extra.get("all_day") else "Asia/Tokyo")
    again = await me.send("POST", PATH, **sent)
    assert again.status_code in (200, 201), again.text
    assert again.json()["id"] == sent["id"]
    assert again.json()["tz"] == first
