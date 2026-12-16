"""The acceptance rows of W19 as functions over the printed text of the rehearsal steps.

Each `rowN_problems` takes the text a step printed (a counts file, a P11 count job, the
conversion's lines) and returns what is wrong: an empty list is a row that holds. The dress
rehearsal asserts them, and `test_rehearsal_rows` runs each on a doctored text, so a row that stops
checking is found. Rows 2r (`--to 0004`, a finding, not a stop) and 6 (files above the baseline)
are server-only: the dress does not take either step.
"""

import re

from yawmi.db.migrate import BASELINE_UPTO, MIGRATIONS_DIR

M = re.MULTILINE
Q1 = re.compile(r"^([a-z_0-9]+\.[a-z_0-9]+)\|(\d+)$", M)
Q6 = re.compile(r"^([a-z_0-9]+\.[a-z_0-9]+)\|md5=(\w+)$", M)
Q2 = re.compile(r"^(\w+)\|owner=(\d+)\|other=(\d+)$", M)
Q4 = re.compile(
    r"^(outcomes_unmapped|cards_unmapped|milestones_unmapped|outcomes_left_with_O_code)\|(\d+)$", M
)
Q5 = re.compile(r"^(goals|cards|milestones|cycles|kpis|kpi_readings)\|(\d+)$", M)
MIRROR = re.compile(r"^mirror\|raqib\.(?:notion_)?(\w+)\|(\d+)\|synced=", M)
LEDGER = re.compile(r"^ledger=(.*)$", M)
M5 = re.compile(r"^m5=(\S+)$", M)
CREATED = re.compile(r"^(\w+)\.(?:created|written)=(\d+)$", M)
DIFF = re.compile(r"^diff (\S+) (q\d+) (\S+) (\S+)$", M)
LINK_TABLES = ("yawmi.card_outcomes", "yawmi.milestone_cards", "yawmi.user_settings")


def q1(text: str) -> dict[str, int]:
    return {table: int(n) for table, n in Q1.findall(text)}


def q6(text: str) -> dict[str, str]:
    return dict(Q6.findall(text))


def q2(text: str) -> dict[str, tuple[int, int]]:
    return {t: (int(o), int(x)) for t, o, x in Q2.findall(text)}


def q4(text: str) -> dict[str, int]:
    return {name: int(n) for name, n in Q4.findall(text)}


def q5(text: str) -> dict[str, int]:
    return {name: int(n) for name, n in Q5.findall(text)}


def ledger(text: str) -> str | None:
    found = LEDGER.search(text)
    return found[1] if found else None


def _files(lo: str, hi: str) -> str:
    """The text of the migration files numbered lo..hi (inclusive)."""
    return "\n".join(
        p.read_text(encoding="utf-8")
        for p in sorted(MIGRATIONS_DIR.glob("*.sql"))
        if lo <= p.name[:4] <= hi
    )


def created_by(lo: str, hi: str) -> set[str]:
    """`yawmi.<table>` created by `CREATE TABLE` in the files lo..hi."""
    found = re.findall(r"CREATE TABLE (?:IF NOT EXISTS )?(yawmi\.\w+)", _files(lo, hi))
    return set(found)


def dropped_by(lo: str, hi: str) -> set[str]:
    found = re.findall(r"DROP TABLE (?:IF EXISTS )?(yawmi\.\w+)", _files(lo, hi))
    return set(found)


def named_in(lo: str, hi: str, table: str) -> bool:
    """Whether a file in lo..hi names the table: as `yawmi.<t>`, or quoted in a list of tables a
    loop alters (0005's `user_id` loop)."""
    name = table.split(".", 1)[1]
    return re.search(rf"yawmi\.{name}\b|'{name}'", _files(lo, hi)) is not None


def _changed(before: str, after: str, only: str) -> set[str]:
    hb, ha = q6(before), q6(after)
    return {t for t in hb.keys() & ha.keys() if t.startswith(only) and hb[t] != ha[t]}


def _all_other_zero(text: str) -> bool:
    return all(other == 0 for _, other in q2(text).values())


def row2_problems(c0: str, c1: str) -> list[str]:
    """Restored -> pre-conversion (S8 and S8b vs S5), the files 0005..0009."""
    problems = []
    b, a = q1(c0), q1(c1)
    for table, n in sorted(b.items()):
        if table != "yawmi.schema_migrations" and a.get(table) != n:
            problems.append(f"{table}: {n} rows in S5, {a.get(table)} after")
    new = {t for t in a if t not in b}
    explained = created_by("0005", "0009")
    if new != explained:
        problems.append(
            f"new tables {sorted(new)} are not the files' CREATE TABLEs {sorted(explained)}"
        )
    for table in sorted(_changed(c0, c1, "")):
        if not named_in("0005", "0009", table):
            problems.append(f"{table}: Q6 changed and no file in 0005..0009 names it")
    if not q2(c1) or not _all_other_zero(c1):
        problems.append("Q2 other is not 0 everywhere")
    old, now = ledger(c0), ledger(c1)
    if not (old and now and now.startswith(old)):
        problems.append("the ledger does not extend S5's")
    return problems


def row3_problems(before: str, after: str, convert: str, convert_source: str) -> list[str]:
    """Pre -> post conversion (S11 vs S8b). `convert` is the real run's printout, `convert_source`
    the text of `convert_mirror.py` (it names the link tables and the settings marker)."""
    problems = []
    if q5(before) != q5(after) or not q5(after):
        problems.append("Q5 (the mirror) changed or is missing")
    written = {f"yawmi.{name}": int(n) for name, n in CREATED.findall(convert)}
    if not written:
        problems.append("the conversion printed no created or written line")
    b, a, hb, ha = q1(before), q1(after), q6(before), q6(after)
    for table in sorted(set(a) | set(b)):
        delta = a.get(table, 0) - b.get(table, 0)
        if table in written:
            if delta != written[table]:
                problems.append(f"{table}: delta {delta}, the conversion printed {written[table]}")
        elif table in LINK_TABLES:
            if table.split(".")[1] not in convert_source:
                problems.append(f"{table}: delta {delta} is not written by convert_mirror.py")
        elif delta or hb.get(table) != ha.get(table):
            problems.append(f"{table}: the conversion does not write it but it changed")
    if len(q4(after)) != 4 or any(q4(after).values()):
        problems.append("Q4 is not 0 on all four lines")
    if not _all_other_zero(after):
        problems.append("Q2 other is not 0")
    return problems


def row4_problems(c2: str, c3: str) -> list[str]:
    """Post-conversion migrations (S13 vs S11), the files 0010..BASELINE_UPTO."""
    problems = []
    b, a = q1(c2), q1(c3)
    gone = {t for t in b if t not in a}
    if gone != dropped_by("0010", BASELINE_UPTO):
        problems.append(f"tables gone {sorted(gone)} are not the files' DROP TABLEs")
    new = {t for t in a if t not in b}
    if new != created_by("0010", BASELINE_UPTO) - gone:
        problems.append(f"new tables {sorted(new)} are not the files' CREATE TABLEs")
    for table in sorted(set(a) & set(b)):
        if table != "yawmi.schema_migrations" and a[table] != b[table]:
            problems.append(f"{table}: {b[table]} rows before, {a[table]} after")
    for table in sorted(_changed(c2, c3, "")):
        if not named_in("0010", BASELINE_UPTO, table):
            problems.append(f"{table}: Q6 changed and no file in 0010..{BASELINE_UPTO} names it")
    return problems


def row5_problems(c3: str, c4: str, printed: str) -> list[str]:
    """The move (S17 on `yawmi` vs S13 on `raqib`): every `yawmi.*` table equal on Q1 and Q6, the
    ledger equal as a filename set, Q7 behind=0, and the script's own `diff=none`."""
    problems = []
    pick = lambda d: {k: v for k, v in d.items() if k.startswith("yawmi.")}
    if pick(q1(c3)) != pick(q1(c4)):
        problems.append("Q1 differs between the databases")
    if pick(q6(c3)) != pick(q6(c4)):
        problems.append("Q6 differs between the databases")
    if set((ledger(c3) or "").split(",")) != set((ledger(c4) or "").split(",")) or not ledger(c4):
        problems.append("the ledgers differ as filename sets")
    if not re.search(r"q7 sequences=\d+ behind=0\b", c4):
        problems.append("Q7 is not behind=0")
    if "diff=none" not in printed:
        problems.append("the counts script did not print diff=none")
    return problems


def row9_problems(p11: str, counts: str) -> list[str]:
    """The P11 (c) count job against W19's counts (S5p/S11p/S17p vs S5/S11/S17)."""
    problems = []
    pick = lambda d: {k: v for k, v in d.items() if k.startswith("yawmi.")}
    if pick(q1(p11)) != pick(q1(counts)):
        problems.append("per-table counts differ")
    skipped = "q2=skipped" in counts
    if skipped != ("q2=skipped" in p11) or (not skipped and q2(p11) != q2(counts)):
        problems.append("Q2 lines differ")
    if ("q4=skipped" in counts) != ("q4=n/a" in p11) or q4(p11) != q4(counts):
        problems.append("Q4 lines differ")
    if "q5=skipped" in counts:
        if "mirror=n/a" not in p11:
            problems.append("mirror is not n/a where schema raqib is absent")
    elif {m[0]: int(m[1]) for m in MIRROR.findall(p11)} != q5(counts):
        problems.append("mirror lines differ from Q5")
    five = lambda t: (M5.search(t) or [None, None])[1]
    if five(p11) != five(counts):
        problems.append(f"m5 {five(p11)} is not Q10 {five(counts)}")
    if ledger(p11) != ledger(counts):
        problems.append("the ledger differs")
    return problems


# L2, L3 and L4 run `yawmi-admin link-user` once each, and every `yawmi-admin` command stores one
# row in `yawmi.admin_audit` (0022, applied to `yawmi` at S17m)
LINK_USER_RUNS = 3


def l5_problems(printed: str) -> list[str]:
    """L5 (c5 vs c4e): users equal in count and different in hash, devices one more and different
    in hash, `admin_audit` one row more per link-user run (L2..L4) and different in hash, every
    other table without a diff line."""
    seen = {(t, q): (int(b) if b.isdigit() else b, int(a) if a.isdigit() else a)
            for t, q, b, a in DIFF.findall(printed)}  # fmt: skip
    problems = []
    if ("yawmi.users", "q1") in seen:
        problems.append("users changed in count (the synthetic row was not dropped)")
    if ("yawmi.users", "q6") not in seen:
        problems.append("users Q6 is unchanged (the owner row does not carry the account)")
    devices = seen.get(("yawmi.devices", "q1"))
    if not devices or devices[1] - devices[0] != 1:
        problems.append(f"devices count is not +1: {devices}")
    if ("yawmi.devices", "q6") not in seen:
        problems.append("devices Q6 is unchanged")
    audit = seen.get(("yawmi.admin_audit", "q1"))
    if not audit or audit[1] - audit[0] != LINK_USER_RUNS:
        problems.append(f"admin_audit count is not +{LINK_USER_RUNS}: {audit}")
    if ("yawmi.admin_audit", "q6") not in seen:
        problems.append("admin_audit Q6 is unchanged")
    expected = {
        ("yawmi.users", "q6"),
        ("yawmi.devices", "q1"),
        ("yawmi.devices", "q6"),
        ("yawmi.admin_audit", "q1"),
        ("yawmi.admin_audit", "q6"),
    }
    problems += [f"unexpected diff {key}" for key in sorted(set(seen) - expected)]
    return problems
