"""`GET /v1/journal/log`: the day log with a fixed number, search, a mood filter and cursor paging
(W5, H-13: T10-T17, T21, T22). Both backends run the same tests; every test is a user of its own.
"""

from typing import Any

import pytest
from world_harness import Me, event, journal, mood

pytestmark = pytest.mark.asyncio(loop_scope="module")

LOG = "/v1/journal/log"


def at(day: int, hour: int = 4) -> str:
    return f"2026-11-{day:02d}T{hour:02d}:00:00Z"


async def log(me: Me, **params: Any) -> dict[str, Any]:
    resp = await me.get(LOG, **params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def keys(page: dict[str, Any]) -> list[tuple[str, str]]:
    return [(i["day"], i["part"]) for i in page["items"]]


async def five_days(me: Me) -> None:
    await me.post_events(*[journal("morning", at(d)) for d in (2, 3, 4, 5, 6)])


async def test_log_seq_anchored_at_oldest(me: Me) -> None:  # T10
    await me.post_events(*[journal("morning", at(d)) for d in (3, 4, 5)])
    page = await log(me)
    assert [(i["day"], i["seq"]) for i in page["items"]] == [
        ("2026-11-05", 3),
        ("2026-11-04", 2),
        ("2026-11-03", 1),
    ]
    await me.post_events(journal("morning", at(6)))
    page = await log(me)
    assert [i["seq"] for i in page["items"]] == [4, 3, 2, 1]


async def test_a_users_numbering_starts_at_one_whatever_the_others_hold(me: Me) -> None:
    other = await me.world.new_user("O")
    await other.post_events(*[journal("morning", at(d)) for d in (1, 2, 3, 4)])
    await me.post_events(journal("morning", at(5)))
    mine = await log(me)
    assert [(i["day"], i["seq"]) for i in mine["items"]] == [("2026-11-05", 1)]
    theirs = await log(other)
    assert [i["seq"] for i in theirs["items"]] == [4, 3, 2, 1]


async def test_log_newest_first_evening_before_morning(me: Me) -> None:  # T11
    await me.post_events(
        journal("morning", at(10, 4)),
        journal("evening", at(10, 17)),
        journal("morning", at(9, 4)),
    )
    page = await log(me)
    assert keys(page) == [
        ("2026-11-10", "evening"),
        ("2026-11-10", "morning"),
        ("2026-11-09", "morning"),
    ]
    # the number follows the day's own order: the morning is the earlier entry
    assert [i["seq"] for i in page["items"]] == [3, 2, 1]


async def test_log_cursor_pages_without_gap_or_repeat(me: Me) -> None:  # T12
    await five_days(me)
    seen: list[tuple[str, str]] = []
    cursor: str | None = None
    pages = 0
    while True:
        page = await log(me, limit=2, **({"cursor": cursor} if cursor else {}))
        seen += keys(page)
        pages += 1
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert pages == 3 and len(seen) == 5 and len(set(seen)) == 5
    assert seen == sorted(seen, reverse=True)
    assert len(page["items"]) == 1  # the last page holds the remainder


async def test_a_full_last_page_has_no_next_cursor(me: Me) -> None:
    await me.post_events(journal("morning", at(2)), journal("morning", at(3)))
    page = await log(me, limit=2)
    assert len(page["items"]) == 2 and page["next_cursor"] is None


async def test_the_cursor_can_fall_between_the_parts_of_one_day(me: Me) -> None:
    await me.post_events(journal("morning", at(10, 4)), journal("evening", at(10, 17)))
    first = await log(me, limit=1)
    assert keys(first) == [("2026-11-10", "evening")]
    assert first["next_cursor"] == "2026-11-10:evening"
    second = await log(me, limit=1, cursor=first["next_cursor"])
    assert keys(second) == [("2026-11-10", "morning")] and second["next_cursor"] is None


@pytest.mark.parametrize(
    "cursor",
    [
        "2026-11-01",
        "2026-11-01:noon",
        "x",
        "2026-13-01:morning",
        "1999-01-01:morning",
        ":morning",
        "",
    ],
)
async def test_log_bad_cursor_422(me: Me, cursor: str) -> None:  # T13
    resp = await me.get(LOG, cursor=cursor)
    assert resp.status_code == 422, resp.text
    body = resp.json()
    assert body["detail"] == "طلب غير صالح"
    assert body["errors"][0]["loc"] == ["query", "cursor"]
    assert body["errors"][0]["type"] == "invalid_cursor"


async def test_log_search_matches_note_and_escapes_wildcards(me: Me) -> None:  # T14
    await me.post_events(
        journal("morning", at(3), {"note": "خطة السفر إلى الجبل"}),
        journal("morning", at(4), {"note": "يوم عادي"}),
        journal("evening", at(5, 17), {"win": "نسبة الإنجاز 100% اليوم"}),
        journal("morning", at(6), {"note": "اسم_ملف"}),
    )
    assert keys(await log(me, q="السفر")) == [("2026-11-03", "morning")]
    assert keys(await log(me, q="%")) == [("2026-11-05", "evening")]  # a literal percent sign
    assert keys(await log(me, q="_")) == [("2026-11-06", "morning")]  # a literal underscore
    assert (await log(me, q="لا شيء هنا"))["items"] == []
    assert keys(await log(me, q="100%")) == [("2026-11-05", "evening")]


async def test_search_reads_every_written_field_and_never_a_field_name(me: Me) -> None:
    await me.post_events(
        journal("morning", at(2), {"enthusiasm": "حماس كبير"}),
        journal("morning", at(3), {"gratitude": ["شكر للجيران", "شكر ثانٍ"]}),
        journal("morning", at(4), {"priorities": [{"title": "كتابة التقرير"}]}),
        journal("evening", at(5, 17), {"learned": "درس مفيد"}),
        journal("evening", at(6, 17), {"win": "إنجاز صغير", "note": "ملاحظة"}),
    )
    assert keys(await log(me, q="حماس")) == [("2026-11-02", "morning")]
    assert keys(await log(me, q="للجيران")) == [("2026-11-03", "morning")]
    assert keys(await log(me, q="ثانٍ")) == [("2026-11-03", "morning")]
    assert keys(await log(me, q="التقرير")) == [("2026-11-04", "morning")]
    assert keys(await log(me, q="مفيد")) == [("2026-11-05", "evening")]
    # a key of the stored answers is not text the person wrote
    for name in ("note", "win", "learned", "gratitude", "priorities", "title", "enthusiasm"):
        assert (await log(me, q=name))["items"] == [], name


async def test_search_is_case_insensitive_and_trims_its_text(me: Me) -> None:
    await me.post_events(journal("morning", at(3), {"note": "Trip to the Mountains"}))
    assert len((await log(me, q="  mountains "))["items"]) == 1
    assert len((await log(me, q="MOUNTAINS"))["items"]) == 1


async def test_log_mood_filter_excludes_days_without_mood(me: Me) -> None:  # T15
    await me.post_events(
        journal("morning", at(3)),
        mood(1, at(3, 8)),
        journal("morning", at(4)),
        mood(2, at(4, 8)),
        journal("morning", at(5)),  # no mood
        journal("morning", at(6)),
        mood(5, at(6, 8)),
    )
    page = await log(me, mood=[1, 2])
    assert keys(page) == [("2026-11-04", "morning"), ("2026-11-03", "morning")]
    assert [i["mood"]["score"] for i in page["items"]] == [2, 1]
    assert [i["seq"] for i in page["items"]] == [2, 1]
    every = await log(me)
    assert [i["mood"] for i in every["items"] if i["day"] == "2026-11-05"] == [None]


async def test_log_search_and_mood_intersect(me: Me) -> None:  # T16
    await me.post_events(
        journal("morning", at(3), {"note": "عمل كثير"}),
        mood(5, at(3, 8)),
        journal("morning", at(4), {"note": "عمل قليل"}),
        mood(2, at(4, 8)),
        journal("morning", at(5), {"note": "راحة"}),
        mood(5, at(5, 8)),
    )
    assert keys(await log(me, q="عمل", mood=5)) == [("2026-11-03", "morning")]
    assert keys(await log(me, q="عمل", mood=[2, 5])) == [
        ("2026-11-04", "morning"),
        ("2026-11-03", "morning"),
    ]


async def test_filtered_pages_keep_the_original_numbers_and_page_on(me: Me) -> None:
    await me.post_events(
        *[journal("morning", at(d), {"note": "ثابت"}) for d in range(2, 8)],
        journal("morning", at(8), {"note": "غير ذلك"}),
    )
    first = await log(me, q="ثابت", limit=4)
    assert [i["seq"] for i in first["items"]] == [6, 5, 4, 3]
    second = await log(me, q="ثابت", limit=4, cursor=first["next_cursor"])
    assert [i["seq"] for i in second["items"]] == [2, 1] and second["next_cursor"] is None


async def test_the_mood_comes_with_its_feelings_and_null_without_one(me: Me) -> None:
    await me.post_events(
        journal("evening", at(3, 17), {"note": "ختام"}),
        event("mood_logged", {"score": 3, "feelings": ["calm", "tired"]}, at(3, 18), "Asia/Riyadh"),
    )
    [item] = (await log(me))["items"]
    assert item["mood"] == {"score": 3, "feelings": ["calm", "tired"]}
    assert item["answers"]["note"] == "ختام"
    assert item["logged_at"]


async def test_log_q_too_long_422(me: Me) -> None:  # T17
    assert (await me.get(LOG, q="x" * 80)).status_code == 200
    for q in ("x" * 81, "", "   "):
        resp = await me.get(LOG, q=q)
        assert resp.status_code == 422, (q, resp.text)
        assert resp.json()["errors"][0]["loc"] == ["query", "q"]


@pytest.mark.parametrize(
    "params",
    [{"limit": 0}, {"limit": 51}, {"limit": -1}, {"mood": 0}, {"mood": 6}, {"mood": "x"}],
)
async def test_other_bad_parameters_are_422(me: Me, params: dict[str, Any]) -> None:
    assert (await me.get(LOG, **params)).status_code == 422


async def test_more_than_five_moods_is_422(me: Me) -> None:
    assert (await me.get(LOG, mood=[1, 2, 3, 4, 5, 5])).status_code == 422
    assert (await me.get(LOG, mood=[1, 2, 3, 4, 5])).status_code == 200


async def test_the_default_page_is_twenty_and_the_cap_is_fifty(me: Me) -> None:
    await me.post_events(*[journal("morning", f"2026-10-{d:02d}T04:00:00Z") for d in range(1, 29)])
    await me.post_events(*[journal("morning", at(d)) for d in range(1, 10)])
    first = await log(me)
    assert len(first["items"]) == 20 and first["next_cursor"] is not None
    wide = await log(me, limit=50)
    assert len(wide["items"]) == 37 and wide["next_cursor"] is None


async def test_an_empty_log_is_an_empty_page(me: Me) -> None:
    assert await log(me) == {"items": [], "next_cursor": None}


async def test_stats_and_log_agree_on_days(me: Me) -> None:  # T22
    await me.post_events(
        journal("morning", at(2)),
        journal("evening", at(2, 17)),
        journal("morning", at(5)),
        mood(3, at(7)),
        journal("evening", at(9, 17)),
    )
    stats = (await me.get("/v1/journal/stats", month="2026-11")).json()
    page = await log(me, limit=50)
    assert set(stats["written_days"]) == {i["day"] for i in page["items"]}
    assert stats["days_written"] == 3 and len(page["items"]) == 4


async def test_log_reads_require_device_kind(me: Me) -> None:  # T21
    await me.post_events(journal("morning", at(2), {"note": "سر"}))
    resp = await me.world.client.get(LOG, headers=me.headers_of("service"))
    assert resp.status_code == 403 and "سر" not in resp.text
    assert (await me.world.client.get(LOG)).status_code == 401


async def test_one_user_never_reads_the_entries_of_another(me: Me) -> None:
    other = await me.world.new_user("O")
    await other.post_events(
        journal("morning", at(3), {"note": "شيء خاص بالآخر"}), mood(2, at(3, 8))
    )
    await me.post_events(journal("morning", at(4), {"note": "شيء لي"}))
    assert [i["day"] for i in (await log(me))["items"]] == ["2026-11-04"]
    assert (await log(me, q="الآخر"))["items"] == []
    assert (await log(me, mood=2))["items"] == []
    stats = (await me.get("/v1/journal/stats", month="2026-11")).json()
    assert stats["written_days"] == ["2026-11-04"]


# --- the log SQL on a role that sees every user's rows (the owner has no row filter) ---------------

FAR = "2026-03-{day:02d}T04:00:00Z"  # days no other test of this module writes


async def owner_log(me: Me, sql: str, q: str | None = None) -> list[Any]:
    """`SELECT_LOG` run by the owner pool, whose reads are not narrowed to one user."""
    if me.world.kind != "postgres":
        pytest.skip("the memory backend has no SQL")
    pool = me.world.backend.admin
    rows = await pool.fetch(sql, q, None, None, False, 500)
    return [r for r in rows if (r["day"].year, r["day"].month) == (2026, 3)]


async def test_log_seq_stays_per_user_on_a_role_that_sees_every_user(me: Me) -> None:
    from yawmi.journal.store import SELECT_LOG

    other = await me.world.new_user("O")
    await me.post_events(*[journal("morning", FAR.format(day=d)) for d in (1, 2, 3)])
    await other.post_events(*[journal("morning", FAR.format(day=d)) for d in (11, 12)])
    rows = await owner_log(me, SELECT_LOG)
    by_day = {r["day"].day: int(r["seq"]) for r in rows}
    # a numbering over the whole table would run the second user's days on from the first user's
    assert (by_day[1], by_day[2], by_day[3]) == (1, 2, 3)
    assert (by_day[11], by_day[12]) == (1, 2)


async def test_log_search_separator_does_not_depend_on_the_line_endings_of_the_source(
    me: Me,
) -> None:
    from yawmi.journal.log import like_pattern
    from yawmi.journal.store import SELECT_LOG

    await me.post_events(
        journal("evening", FAR.format(day=21), {"note": "first", "win": "second"}),
    )
    pattern = like_pattern("first\nsecond")  # the fields are joined by one line feed
    assert [r["day"].day for r in await owner_log(me, SELECT_LOG, pattern)] == [21]
    crlf = SELECT_LOG.replace("\n", "\r\n")  # the same file checked out with Windows line endings
    assert [r["day"].day for r in await owner_log(me, crlf, pattern)] == [21]
