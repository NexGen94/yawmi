"""المتجهات المشتركة `contracts/domain-vectors/v1/*.json` تطابق التنفيذ المرجعي، والمولّد يحرس ثباتها.

كل ملف من الخمسة عشر يُحمَّل، وتُفحص صيغته وفرادة معرّفاته، ثم تُطبَّق الدالة المرجعية على كل
`input` وتُقارن النتيجة بـ`expect` بقواعد الاتفاق: تطابق تام للأعداد الصحيحة والنصوص والقيم
المنطقية، و`|Δ| ≤ tol` (أو `1e-9` إن لم يُحدَّد) للكسور. ثم يُفحص حارس المولّد: تغيير `expect`
لمعرّف ملتزَم دون رفع `rulesVersion` يفشل، وكذلك تغيير `input` أو حذف معرّف أو غياب ملف ملتزَم
(إلا بـ`--init`)، والكتابة ذرّية فلا يترك فشل الحارس ملفاً مكتوباً جزئياً.

`gen_domain_vectors` يُستورد استيراداً عادياً: `pythonpath = ["tools"]` في `pyproject.toml`.
"""

import hashlib
import json
import math
import re
import shutil
from datetime import date
from pathlib import Path

import gen_domain_vectors as gen
import pytest

API_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = API_DIR.parent
VECTORS_DIR = REPO_DIR / "contracts" / "domain-vectors" / "v1"
V1_EXPECT = API_DIR / "tests" / "fixtures" / "vectors_v1_expect.json"
V2_EXPECT = API_DIR / "tests" / "fixtures" / "vectors_v2_expect.json"

FUNCTIONS: tuple[str, ...] = gen.FUNCTIONS
RULES_VERSION: int = gen.RULES_VERSION
close = gen.close  # قاعدة المقارنة الواحدة في الاتفاق، من المولّد نفسه

# `<fn>-NNN`، وحالات الامتناع الأربع لكل دالة من الخمس (`rulesVersion` 2، التصميم §9.6).
ABSTAIN_SUFFIXES = ("clean", "slip-mid", "slip-today", "skip-neutral")
ABSTAIN_FUNCTIONS = ("period_progress", "strength", "streak", "challenge_progress", "adherence")
_ID = re.compile(
    r"^(?P<fn>[a-z_]+)-(?:(?P<n>\d{3})|abstain-(?P<abstain>" + "|".join(ABSTAIN_SUFFIXES) + r"))$"
)
WEEK_START_FUNCTIONS = (
    "period_bounds",
    "period_progress",
    "strength",
    "streak",
    "challenge_progress",
    "adherence",
    "goal_prefill",
)


def _read(fn: str) -> dict:
    return json.loads((VECTORS_DIR / f"{fn}.json").read_text(encoding="utf-8"))


def _all_cases() -> list[tuple[str, dict]]:
    out: list[tuple[str, dict]] = []
    for fn in FUNCTIONS:
        path = VECTORS_DIR / f"{fn}.json"
        if not path.exists():
            continue
        out.extend((fn, case) for case in _read(fn)["cases"])
    return out


def _is_primitive_json(value: object) -> bool:
    """بدائيات JSON فقط: نصوص وأعداد منتهية وقيم منطقية وnull، ومصفوفات وكائنات منها."""
    if value is None or isinstance(value, (str, bool)):
        return True
    if isinstance(value, int):
        return True
    if isinstance(value, float):
        return math.isfinite(value)
    if isinstance(value, list):
        return all(_is_primitive_json(v) for v in value)
    if isinstance(value, dict):
        return all(isinstance(k, str) and _is_primitive_json(v) for k, v in value.items())
    return False


# ---------------------------------------------------------------- قاعدة المقارنة


@pytest.mark.parametrize(
    ("actual", "expect", "ok"),
    [
        (3, 3, True),
        (3.0, 3, False),  # الصحيح يحتاج صحيحاً
        (True, 1, False),  # المنطقي ليس صحيحاً
        (3, 3.0, True),  # الكسر يقبل صحيحاً ضمن الهامش
        (True, 1.0, False),  # ولا يقبل منطقياً
        (3.0 + 5e-10, 3.0, True),
        (3.0 + 2e-9, 3.0, False),
        ("a", "a", True),
        (None, None, True),
        ({"a": 1}, {"a": 1, "b": 2}, False),
    ],
)
def test_close_rules(actual, expect, ok):
    assert close(actual, expect, 1e-9) is ok


# ---------------------------------------------------------------- الصيغة


def test_fifteen_vector_files_exist():
    """أربعة عشر ملفاً حتى `rulesVersion` 2، والخامس عشر `kept_streak` في الإصدار 3 (V2-P9)."""
    assert len(FUNCTIONS) == 15
    assert FUNCTIONS[-1] == "kept_streak"
    missing = [fn for fn in FUNCTIONS if not (VECTORS_DIR / f"{fn}.json").exists()]
    assert missing == []


@pytest.mark.parametrize("fn", FUNCTIONS)
def test_file_format(fn):
    doc = _read(fn)
    assert doc.keys() == {"rulesVersion", "function", "cases"}
    assert doc["rulesVersion"] == RULES_VERSION
    assert doc["function"] == fn
    assert isinstance(doc["cases"], list)
    assert doc["cases"]
    required = {"id", "input", "expect", "source"}
    for case in doc["cases"]:
        assert required <= case.keys()
        assert case.keys() <= required | {"tol"}
        match = _ID.match(case["id"])
        assert match is not None, case["id"]
        assert match.group("fn") == fn, case["id"]
        assert isinstance(case["input"], dict)
        assert _is_primitive_json(case["input"])
        assert set(case["expect"].keys()) == {"value"}
        assert _is_primitive_json(case["expect"])
        assert isinstance(case["source"], str)
        assert case["source"]
        if "tol" in case:
            assert isinstance(case["tol"], float)
            assert case["tol"] > 0
            assert case["tol"] < 1
        for key in case["input"]:
            assert re.fullmatch(r"[a-z][a-z0-9_]*", key), key


def test_ids_are_unique_across_all_files():
    ids = [case["id"] for _, case in _all_cases()]
    assert len(ids) == len(set(ids))


@pytest.mark.parametrize("fn", FUNCTIONS)
def test_file_is_canonical_text(fn):
    """مفاتيح مرتبة ومسافتان وLF وسطر أخير فارغ: ما يكتبه المولّد حرفياً."""
    raw = (VECTORS_DIR / f"{fn}.json").read_bytes()
    assert b"\r" not in raw
    text = raw.decode("utf-8")
    assert text == gen.render(json.loads(text))


# ---------------------------------------------------------------- المطابقة مع المرجع


@pytest.mark.parametrize(
    ("fn", "case"), _all_cases(), ids=lambda c: c["id"] if isinstance(c, dict) else c
)
def test_case_matches_reference(fn, case):
    actual = gen.apply(fn, case["input"])
    tol = case.get("tol", 1e-9)
    assert close(actual, case["expect"]["value"], tol), (actual, case["expect"]["value"])


def test_pinned_reference_values_hold():
    """القيم المعلنة في المواصفة (Loop 0.7980 @30 ...) تطابق ما في الملفات ضمن هامشها."""
    by_id = {case["id"]: case for _, case in _all_cases()}
    pinned = [(fn, c) for fn, cases in gen.vector_cases.CASES.items() for c in cases if c.pin]
    assert pinned
    for fn, c in pinned:
        value, tol = c.pin
        got = by_id[c.id]["expect"]["value"]
        assert close(got, value, tol), (c.id, got, value)


# ---------------------------------------------------------------- الحالات الإلزامية


def _inputs(fn: str) -> list[dict]:
    return [case["input"] for case in _read(fn)["cases"]]


def _text(fn: str) -> str:
    return json.dumps(_inputs(fn), ensure_ascii=False)


def test_mandatory_cases_are_present():
    day_key_instants = {i["instant"] for i in _inputs("day_key")}
    assert {"2026-11-09T20:59:59Z", "2026-11-09T21:00:00Z"} <= day_key_instants
    assert any(re.search(r"\d{2}:\d{2}:\d{2}\.\d+Z$", i) for i in day_key_instants)  # أجزاء الثانية
    assert "2028-02-29" in _text("period_bounds")
    for fn in WEEK_START_FUNCTIONS:
        assert {i["week_start"] for i in _inputs(fn)} == {"sat", "sun", "mon"}, fn
    assert {"2026-11-30", "2026-12-31", "2028-02-29", "2027-02-28"} <= {
        str(v) for i in _inputs("period_bounds") for v in (i["day"],)
    } | {
        case["expect"]["value"]["end"]
        for case in _read("period_bounds")["cases"]
        if isinstance(case["expect"]["value"], dict)
    }
    statuses = {
        log["status"] for fn in ("strength", "streak") for i in _inputs(fn) for log in i["logs"]
    }
    assert {"skip", "vacation", "missed"} <= statuses
    assert any(i["habit"]["schedule_kind"] == "every_n_days" for i in _inputs("is_scheduled"))
    assert any(
        i["habit"]["end_day"] is not None and i["today"] > i["habit"]["end_day"]
        for i in _inputs("challenge_progress")
    )
    assert any(
        i["habit"]["end_day"] is not None and i["today"] == i["habit"]["end_day"]
        for i in _inputs("challenge_progress")
    )
    assert {c.pin[0] for c in gen.vector_cases.CASES["strength"] if c.pin} >= {
        0.7980,
        0.9592,
        0.9918,
    }


# ---------------------------------------------------------------- خط الأساس (D-065)

# الكتل الأربع بعدد الأيام قبل اليوم المقيَّم: [day−28..day−22] ... [day−7..day−1]
_BASELINE_BLOCKS = ((22, 28), (15, 21), (8, 14), (1, 7))


def _offsets(inp: dict) -> list[int]:
    """كم يوماً تسبق كلُّ ليلة اليومَ المقيَّم (0 = اليوم نفسه)."""
    day = date.fromisoformat(inp["day"])
    return [(day - date.fromisoformat(night["day"])).days for night in inp["nights"]]


def _expected_quality(offsets: list[int]) -> str | None:
    """قاعدة D-065 مكتوبة هنا مستقلة عن `scores.py`: نافذة 1..28، و7 للحد الأدنى، و4 في كل كتلة."""
    inside = [k for k in offsets if 1 <= k <= 28]
    if len(inside) < 7:
        return None
    full = all(sum(lo <= k <= hi for k in inside) >= 4 for lo, hi in _BASELINE_BLOCKS)
    return "full" if full else "provisional"


def _baseline_cases() -> list[tuple[str, dict, dict | None]]:
    return [(c["id"], c["input"], c["expect"]["value"]) for c in _read("baseline")["cases"]]


def test_baseline_inputs_are_dated_nights_without_duplicates():
    for case_id, inp, _ in _baseline_cases():
        assert inp.keys() == {"nights", "day", "log"}, case_id
        assert all(night.keys() == {"day", "value"} for night in inp["nights"]), case_id
        days = [night["day"] for night in inp["nights"]]
        assert len(days) == len(set(days)), case_id


def test_baseline_expectations_follow_the_calendar_window_rule():
    """`quality` و`n` في كل حالة يطابقان القاعدة محسوبةً هنا من التواريخ وحدها."""
    seen = set()
    for case_id, inp, value in _baseline_cases():
        offsets = _offsets(inp)
        quality = _expected_quality(offsets)
        seen.add(quality)
        if quality is None:
            assert value is None, case_id
        else:
            assert value is not None, case_id
            assert value["quality"] == quality, case_id
            assert value["n"] == sum(1 <= k <= 28 for k in offsets), case_id
    assert seen == {None, "provisional", "full"}


def test_baseline_cases_cover_the_rule_edges():
    cases = [(frozenset(_offsets(inp)), inp, value) for _, inp, value in _baseline_cases()]
    by_offsets = {offsets: value for offsets, _, value in cases}

    def quality(offsets) -> str | None:
        value = by_offsets.get(frozenset(offsets), {"quality": "no such case"})
        return None if value is None else value["quality"]

    assert any(len(o) == 6 and v is None for o, _, v in cases)  # 6 ليالٍ: null
    assert quality(range(1, 8)) == "provisional"  # 7 ليالٍ
    assert quality(range(1, 25)) == "provisional"  # 24 متتالية
    assert quality(range(1, 26)) == "full"  # 25 متتالية
    full_16 = [o for o, _, v in cases if len(o) == 16 and v is not None and v["quality"] == "full"]
    assert full_16
    for a, b in ((22, 21), (15, 14), (8, 7)):  # ليلة تعبر حداً داخلياً بين كتلتين
        assert any(
            a in o and b not in o and quality((o - {a}) | {b}) == "provisional" for o in full_16
        ), (a, b)
    assert any(0 in o for o, _, _ in cases)  # ليلة في اليوم المقيَّم نفسه: تُهمل
    assert any(29 in o for o, _, _ in cases)  # وليلة قبل النافذة بيوم: تُهمل
    assert any({1, 28} <= o for o, _, _ in cases)  # وطرفا النافذة يُحسبان
    assert any(inp["log"] for _, inp, _ in cases)
    assert any(len(o) > 28 and v is not None and v["n"] == 28 for o, _, v in cases)  # n للنافذة


# ---------------------------------------------------------------- حارس المولّد


@pytest.fixture
def committed(tmp_path: Path) -> Path:
    out = tmp_path / "v1"
    shutil.copytree(VECTORS_DIR, out)
    return out


def _rewrite(path: Path, mutate) -> None:
    doc = json.loads(path.read_text(encoding="utf-8"))
    mutate(doc)
    path.write_text(gen.render(doc), encoding="utf-8", newline="\n")


def _snapshot(folder: Path) -> dict[str, bytes]:
    """ملفات المتجهات (ومخلّفات `.tmp` إن وُجدت) دون `.gitkeep`."""
    return {
        p.name: p.read_bytes() for p in sorted(folder.iterdir()) if p.suffix in {".json", ".tmp"}
    }


def test_generator_is_idempotent_against_committed_files(committed):
    before = _snapshot(committed)
    assert gen.generate(committed, check=True) == []
    assert gen.generate(committed) == []
    assert _snapshot(committed) == before


def test_generator_refuses_changed_expect_without_version_bump(committed):
    def mutate(doc):
        doc["cases"][0]["expect"]["value"] = "1999-01-01"

    _rewrite(committed / "end_day.json", mutate)
    with pytest.raises(gen.VectorError, match="تغيّر expect دون رفع rulesVersion"):
        gen.generate(committed)


def test_generator_accepts_changed_expect_when_version_was_bumped(committed):
    def mutate(doc):
        doc["rulesVersion"] = RULES_VERSION - 1
        doc["cases"][0]["expect"]["value"] = "1999-01-01"

    _rewrite(committed / "end_day.json", mutate)
    assert gen.generate(committed) == ["end_day.json"]
    assert json.loads((committed / "end_day.json").read_text("utf-8")) == _read("end_day")


def test_generator_refuses_changed_input_for_committed_id(committed):
    def mutate(doc):
        doc["cases"][0]["input"]["duration_days"] = 999

    _rewrite(committed / "end_day.json", mutate)
    with pytest.raises(gen.VectorError, match="تغيّر input لمعرّف ملتزَم"):
        gen.generate(committed)


def test_generator_refuses_dropped_committed_id(committed):
    def mutate(doc):
        doc["cases"].append(
            {
                "id": "end_day-999",
                "input": {"start": "2026-01-01", "duration_days": 1},
                "expect": {"value": "2026-01-01"},
                "source": "معرّف ملتزَم لم يعد في vector_cases",
            }
        )

    _rewrite(committed / "end_day.json", mutate)
    with pytest.raises(gen.VectorError, match="حُذف معرّف ملتزَم"):
        gen.generate(committed)


def test_missing_committed_file_is_a_dropped_baseline(committed):
    """حذف ملف ملتزَم ثم التوليد لا يعيد ضبط الحارس بصمت: يفشل في الوضعين إلا بـ`--init`."""
    (committed / "strain.json").unlink()
    before = _snapshot(committed)
    with pytest.raises(gen.VectorError, match="لا ملف ملتزَم"):
        gen.generate(committed, check=True)
    with pytest.raises(gen.VectorError, match="لا ملف ملتزَم"):
        gen.generate(committed)
    assert _snapshot(committed) == before  # لا كتابة قبل اكتمال الحارس
    assert gen.generate(committed, init=True) == ["strain.json"]
    assert (committed / "strain.json").read_bytes() == (VECTORS_DIR / "strain.json").read_bytes()


def test_init_creates_an_empty_folder_from_scratch(tmp_path):
    out = tmp_path / "fresh" / "v1"
    with pytest.raises(gen.VectorError, match="لا ملف ملتزَم"):
        gen.generate(out)
    assert not out.exists()
    assert gen.generate(out, init=True) == [f"{fn}.json" for fn in FUNCTIONS]
    assert _snapshot(out) == _snapshot(VECTORS_DIR)


def test_guard_failure_leaves_no_partial_writes(committed):
    """الحارس يفحص الملفات كلها قبل أن يكتب أيّها: فشل ملف متأخر لا يعيد كتابة ملف مبكر."""

    def drift_source(doc):
        doc["cases"][0]["source"] = "مصدر مختلف"

    def drift_expect(doc):
        doc["cases"][0]["expect"]["value"] = 0.5

    _rewrite(committed / "adherence.json", drift_source)  # أول ملف يختلف: كان سيُكتب
    _rewrite(committed / "strain.json", drift_expect)  # آخر ملف: يُسقط الحارس
    before = _snapshot(committed)
    with pytest.raises(gen.VectorError, match="strain-001"):
        gen.generate(committed)
    assert _snapshot(committed) == before
    assert not list(committed.glob("*.tmp"))


def test_check_mode_reports_any_drift_without_writing(committed):
    def mutate(doc):
        doc["cases"][0]["source"] = "مصدر مختلف"

    _rewrite(committed / "strain.json", mutate)
    before = (committed / "strain.json").read_bytes()
    assert gen.generate(committed, check=True) == ["strain.json"]
    assert (committed / "strain.json").read_bytes() == before
    assert gen.generate(committed) == ["strain.json"]
    assert (committed / "strain.json").read_bytes() == (VECTORS_DIR / "strain.json").read_bytes()
    assert not list(committed.glob("*.tmp"))


def test_main_exit_codes(committed, capsys):
    assert gen.main(["--check"], out_dir=committed) == 0
    (committed / "trimp.json").unlink()
    assert gen.main(["--check"], out_dir=committed) == 1
    assert "trimp.json" in capsys.readouterr().out
    assert gen.main([], out_dir=committed) == 1  # إعادة التوليد لا تنشئه بصمت
    assert not (committed / "trimp.json").exists()
    assert gen.main(["--init"], out_dir=committed) == 0
    assert (committed / "trimp.json").read_bytes() == (VECTORS_DIR / "trimp.json").read_bytes()


def test_main_has_no_output_path_option():
    """مجلد الإخراج ثابت من موقع السكربت، لا من سطر الأوامر."""
    with pytest.raises(SystemExit):
        gen.main(["--out", "x"])


# ---------------------------------------------------------------- rulesVersion 2 (المهمة 5)


def _expect_fingerprint(case: dict) -> str:
    """SHA-256 للصيغة القانونية لـ`expect` و`tol` بعد فكّهما (مفاتيح مرتبة وفواصل ثابتة وASCII)."""
    canonical = json.dumps(
        {"expect": case["expect"], "tol": case.get("tol")},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
        allow_nan=False,
    )
    return hashlib.sha256(canonical.encode("ascii")).hexdigest()


def test_rules_v2_keeps_every_v1_expectation():
    """كل توقع من الـ312 الملتزَمة في `rulesVersion` 1 باقٍ كما هو بعد رفع الإصدار.

    حارس المولّد يسكت عن تغيّر `expect` بعد رفع `rulesVersion`، فهذا الاختبار هو الدليل أن
    قاعدة الامتناع لم تغيّر ناتجاً قائماً. البصمة وُلّدت من ملفات `main` (88b29cb) قبل أي تعديل،
    بالدالة `_expect_fingerprint` نفسها.
    """
    v1 = json.loads(V1_EXPECT.read_text(encoding="utf-8"))
    assert len(v1) == 312
    current = {case["id"]: _expect_fingerprint(case) for _, case in _all_cases()}
    missing = sorted(set(v1) - set(current))
    changed = sorted(
        case_id for case_id in v1 if case_id in current and current[case_id] != v1[case_id]
    )
    assert missing == []
    assert changed == []


def test_rules_version_two_adds_exactly_twenty_abstain_cases():
    """356 حالة في `rulesVersion` 2: الـ312 الملتزَمة وأربع حالات امتناع لكل دالة من الخمس (332)،
    و24 حالة لـ`day_key` في W4 بمناطق المستخدمين (لوس أنجلوس ولندن وغيرهما)؛ و`polarity` في حالات
    الامتناع وحدها. ومنذ الإصدار 3 تُقرأ هذه الشروط على حالات الإصدار 2 (بصمتها الملتزَمة)، والحالات
    الجديدة يحرسها `test_rules_version_three_adds_only_kept_streak_cases`."""
    v2_ids = set(json.loads(V2_EXPECT.read_text(encoding="utf-8")))
    cases = [(fn, case) for fn, case in _all_cases() if case["id"] in v2_ids]
    assert RULES_VERSION >= 2
    assert len(cases) == 356
    abstain = sorted(case["id"] for _, case in cases if _ID.match(case["id"]).group("abstain"))
    assert abstain == sorted(
        f"{fn}-abstain-{suffix}" for fn in ABSTAIN_FUNCTIONS for suffix in ABSTAIN_SUFFIXES
    )
    for _, case in cases:
        habit = case["input"].get("habit")
        if case["id"] in abstain:
            assert habit["polarity"] == "abstain", case["id"]
            assert (habit["kind"], habit["period"], habit["target_per_period"]) == (
                "boolean",
                "day",
                1.0,
            )
        elif habit is not None:
            assert "polarity" not in habit, case["id"]


# ---------------------------------------------------------------- rulesVersion 3 (V2-P9)


def test_rules_v3_keeps_every_v2_expectation():
    """كل توقع من الـ356 الملتزَمة في `rulesVersion` 2 باقٍ كما هو بعد رفع الإصدار إلى 3.

    البصمة وُلّدت من ملفات `main` (14dc71ef) قبل أي تعديل، بالدالة `_expect_fingerprint` نفسها.
    """
    v2 = json.loads(V2_EXPECT.read_text(encoding="utf-8"))
    assert len(v2) == 356
    current = {case["id"]: _expect_fingerprint(case) for _, case in _all_cases()}
    assert sorted(set(v2) - set(current)) == []
    assert sorted(i for i in v2 if i in current and current[i] != v2[i]) == []


def test_rules_version_three_adds_only_kept_streak_cases():
    """الإصدار 3 يضيف حالات `kept_streak` وحدها، بمدخلات `habit` و`logs` و`today` و`rest`."""
    v2 = set(json.loads(V2_EXPECT.read_text(encoding="utf-8")))
    cases = _all_cases()
    assert RULES_VERSION == 3
    added = [(fn, case) for fn, case in cases if case["id"] not in v2]
    assert {fn for fn, _ in added} == {"kept_streak"}
    assert len(added) == len(_read("kept_streak")["cases"]) >= 20
    for _, case in added:
        assert set(case["input"]) == {"habit", "logs", "today", "rest"}, case["id"]
        assert case["input"]["habit"]["period"] == "day", case["id"]
        for change in case["input"]["rest"]:
            assert set(change) == {"weekday", "from"}, case["id"]
            assert change["weekday"] is None or 0 <= change["weekday"] <= 6, case["id"]
