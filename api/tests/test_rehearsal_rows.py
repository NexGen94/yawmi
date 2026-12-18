"""The acceptance-row functions of `rehearsal_rows`, each on a text that holds and on a doctored one.

The dress rehearsal asserts these rows on what the steps print; a row function that never fails
would let a wrong rehearsal pass, so each is shown red here on a text with one thing changed.
"""

import rehearsal_rows as rows

from yawmi.db.migrate import BASELINE_UPTO

HASH = "d41d8cd98f00b204e9800998ecf8427e"


def _counts(tables: dict[str, int], hashes: dict[str, str] | None = None, tail: str = "") -> str:
    lines = [f"{t}|{n}" for t, n in tables.items()]
    lines += [
        f"{t}|md5={(hashes or {}).get(t, HASH)}" for t in tables if t != "yawmi.schema_migrations"
    ]
    return "\n".join(lines) + "\n" + tail


# ---- row 9 -----------------------------------------------------------------------------------

COUNTS = _counts(
    {"yawmi.habits": 2, "yawmi.users": 1, "yawmi.schema_migrations": 5},
    tail="habits|owner=1|other=1\noutcomes_unmapped|0\ncards_unmapped|0\nmilestones_unmapped|0\n"
    "outcomes_left_with_O_code|0\ngoals|3\ncards|4\nm5=0\nledger=a.sql,b.sql\n",
)
P11 = (
    "yawmi.habits|2\nyawmi.users|1\nyawmi.schema_migrations|5\n"
    "mirror|raqib.goals|3|synced=none\nmirror|raqib.notion_cards|4|synced=2026-12-09\n"
    "habits|owner=1|other=1\noutcomes_unmapped|0\ncards_unmapped|0\nmilestones_unmapped|0\n"
    "outcomes_left_with_O_code|0\nusers=1\nm5=0\nledger=a.sql,b.sql\n"
)


def test_row9_holds_when_the_two_jobs_agree() -> None:
    assert rows.row9_problems(P11, COUNTS) == []


def test_row9_names_each_disagreement() -> None:
    cases = {
        "per-table": P11.replace("yawmi.habits|2", "yawmi.habits|3"),
        "Q2": P11.replace("other=1", "other=2"),
        "Q4": P11.replace("cards_unmapped|0", "cards_unmapped|1"),
        "mirror": P11.replace("raqib.goals|3", "raqib.goals|4"),
        "m5": P11.replace("m5=0", "m5=1"),
        "ledger": P11.replace("a.sql,b.sql", "a.sql"),
    }
    for word, text in cases.items():
        found = rows.row9_problems(text, COUNTS)
        assert found and any(word.lower() in p.lower() for p in found), (word, found)


def test_row9_before_the_tenancy_and_on_a_database_without_the_mirror() -> None:
    early = _counts({"yawmi.habits": 2}, tail="q2=skipped no user_id\nq4=skipped no raqib or user_id\n"
                    "q5=skipped no raqib\nm5=n/a\nledger=a.sql\n")  # fmt: skip
    p11 = "yawmi.habits|2\nmirror=n/a\nq2=skipped no user_id\nq4=n/a\nusers=n/a\nm5=n/a\nledger=a.sql\n"
    assert rows.row9_problems(p11, early) == []
    assert rows.row9_problems(p11.replace("q4=n/a", "outcomes_unmapped|0"), early)
    assert rows.row9_problems(p11.replace("mirror=n/a", "mirror|raqib.goals|3|synced=none"), early)
    assert rows.row9_problems(p11.replace("q2=skipped no user_id", "habits|owner=1|other=0"), early)


# ---- L5 --------------------------------------------------------------------------------------

L5 = (
    "diff yawmi.admin_audit q1 4 7\ndiff yawmi.admin_audit q6 eee fff\n"
    "diff yawmi.devices q1 2 3\ndiff yawmi.devices q6 aaa bbb\ndiff yawmi.users q6 ccc ddd\n"
)


def test_l5_holds_for_the_expected_differences() -> None:
    """users Q6, devices +1, and one `admin_audit` row (0022) for each of L2, L3 and L4."""
    assert rows.l5_problems(L5) == []


def test_l5_names_each_deviation() -> None:
    cases = {
        "synthetic row": L5 + "diff yawmi.users q1 1 2\n",
        "unchanged": L5.replace("diff yawmi.users q6 ccc ddd\n", ""),
        "+1": L5.replace("q1 2 3", "q1 2 4"),
        "devices Q6": L5.replace("diff yawmi.devices q6 aaa bbb\n", ""),
        "unexpected": L5 + "diff yawmi.habits q1 2 3\n",
        "admin_audit count": L5.replace("q1 4 7", "q1 4 6"),
        "admin_audit Q6": L5.replace("diff yawmi.admin_audit q6 eee fff\n", ""),
    }
    for word, text in cases.items():
        assert any(word in p for p in rows.l5_problems(text)), (word, rows.l5_problems(text))
    assert rows.l5_problems("diff=none\n")  # nothing changed at all is not L5


# ---- rows 2, 3, 4, 5 -------------------------------------------------------------------------


def _tables(prefix: str, names: set[str]) -> dict[str, int]:
    return {name: 0 for name in sorted(names)} | {f"{prefix}.keep": 7}


def test_row2_holds_and_names_a_lost_row_or_an_unexplained_table() -> None:
    new = rows.created_by("0005", "0009")
    assert "yawmi.users" in new and len(new) >= 3
    before_t = {"yawmi.habits": 2, "yawmi.schema_migrations": 4, "raqib.goals": 3}
    before = _counts(before_t, tail="ledger=a.sql\n")
    after_t = {**before_t, "yawmi.schema_migrations": 9, **dict.fromkeys(sorted(new), 0)}
    after = _counts(
        after_t, {"yawmi.habits": "changed"}, tail="habits|owner=2|other=0\nledger=a.sql,b.sql\n"
    )
    assert rows.row2_problems(before, after) == []
    assert any(
        "habits" in p for p in rows.row2_problems(before, after.replace("habits|2", "habits|1"))
    )
    extra = after.replace("yawmi.users|0", "yawmi.users|0\nyawmi.surprise|0")
    assert any("new tables" in p for p in rows.row2_problems(before, extra))
    assert any(
        "Q6" in p
        for p in rows.row2_problems(
            before, after.replace("raqib.goals|md5=" + HASH, "raqib.goals|md5=zz")
        )
    )
    assert any("Q2" in p for p in rows.row2_problems(before, after.replace("other=0", "other=1")))


def test_row3_holds_and_names_a_table_the_conversion_does_not_write() -> None:
    before = _counts(
        {"yawmi.outcomes": 0, "yawmi.cards": 0, "yawmi.card_outcomes": 0, "yawmi.habits": 2, "raqib.goals": 3},
        tail="goals|3\n",
    )  # fmt: skip
    after_t = {
        "yawmi.outcomes": 3,
        "yawmi.cards": 4,
        "yawmi.card_outcomes": 4,
        "yawmi.habits": 2,
        "raqib.goals": 3,
    }
    after_h = {"yawmi.outcomes": "x", "yawmi.cards": "y", "yawmi.card_outcomes": "z"}
    tail = ("habits|owner=2|other=0\noutcomes_unmapped|0\ncards_unmapped|0\nmilestones_unmapped|0\n"
            "outcomes_left_with_O_code|0\ngoals|3\n")  # fmt: skip
    after = _counts(after_t, after_h, tail)
    convert = "outcomes.created=3\ncards.created=4\nkept.habits.ac_ref=0\n"
    source = "card_outcomes user_settings milestone_cards"
    assert rows.row3_problems(before, after, convert, source) == []
    assert rows.row3_problems(
        before, after.replace("yawmi.cards|4", "yawmi.cards|5"), convert, source
    )
    assert rows.row3_problems(
        before, after.replace("yawmi.habits|2", "yawmi.habits|3"), convert, source
    )
    assert rows.row3_problems(before, after, convert, "nothing")
    assert rows.row3_problems(before, after.replace("goals|3\n", "goals|4\n"), convert, source)
    assert rows.row3_problems(
        before, after.replace("cards_unmapped|0", "cards_unmapped|2"), convert, source
    )
    assert rows.row3_problems(before, after, "", source)


def test_row4_holds_and_names_a_changed_table_count() -> None:
    gone = rows.dropped_by("0010", BASELINE_UPTO)
    new = rows.created_by("0010", BASELINE_UPTO) - gone
    assert gone and new
    before = _counts(
        {"yawmi.habits": 2, "yawmi.schema_migrations": 9, **dict.fromkeys(sorted(gone), 3)}
    )
    after = _counts(
        {"yawmi.habits": 2, "yawmi.schema_migrations": 12, **dict.fromkeys(sorted(new), 0)}
    )
    assert rows.row4_problems(before, after) == []
    assert rows.row4_problems(before, after.replace("yawmi.habits|2", "yawmi.habits|1"))
    assert rows.row4_problems(before, before)  # the dropped tables are still there


def test_row5_holds_and_names_a_difference_between_the_databases() -> None:
    c3 = _counts({"yawmi.habits": 2, "yawmi.schema_migrations": 3}, tail="ledger=a,b,c\n")
    c4 = c3 + "q7 sequences=0 behind=0\n"
    assert rows.row5_problems(c3, c4, "diff=none\n") == []
    assert any(
        "Q6" in p
        for p in rows.row5_problems(
            c3, c4.replace("yawmi.habits|md5=" + HASH, "yawmi.habits|md5=zz"), "diff=none\n"
        )
    )
    assert any(
        "Q1" in p
        for p in rows.row5_problems(
            c3, c4.replace("yawmi.habits|2", "yawmi.habits|3"), "diff=none\n"
        )
    )
    assert any(
        "ledger" in p for p in rows.row5_problems(c3, c4.replace("a,b,c", "a,b"), "diff=none\n")
    )
    assert any(
        "Q7" in p for p in rows.row5_problems(c3, c4.replace("behind=0", "behind=1"), "diff=none\n")
    )
    assert any("diff=none" in p for p in rows.row5_problems(c3, c4, "diff yawmi.habits q1 2 3\n"))
