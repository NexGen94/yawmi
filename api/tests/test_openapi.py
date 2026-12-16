"""`api/tools/export_openapi.py` and the committed `openapi/openapi.json`.

The committed file is the contract the web client (`openapi-typescript`) and the Swift client
are built against, so it must match the app exactly: `--check` fails on any difference.
"""

import importlib.util
import json
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from yawmi.ai.schema import insight_json_schema

API_DIR = Path(__file__).resolve().parents[1]
EXPORTER = API_DIR / "tools" / "export_openapi.py"


def load_exporter() -> ModuleType:
    spec = importlib.util.spec_from_file_location("export_openapi", EXPORTER)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def exporter() -> ModuleType:
    return load_exporter()


def test_export_writes_every_required_path(exporter: ModuleType, tmp_path: Path) -> None:
    out = tmp_path / "openapi.json"
    assert exporter.main([], output=out) == 0
    spec = json.loads(out.read_text(encoding="utf-8"))
    assert spec["openapi"].startswith("3.1")
    for path in exporter.REQUIRED_PATHS:
        assert path in spec["paths"], path


def test_required_and_pending_paths_are_the_final_list(exporter: ModuleType) -> None:
    """Together they are the 22 paths of the spec; none is listed twice."""
    final = {
        "/v1/devices/pair",
        "/v1/auth/pair",
        "/v1/auth/refresh",
        "/v1/auth/logout",
        "/v1/devices/{device_id}/revoke",
        "/v1/events",
        "/v1/health/live",
        "/v1/health/daily",
        "/v1/today",
        "/v1/overview",
        "/v1/day/close",
        "/v1/ask",
        "/v1/reviews",
        "/v1/habits",
        "/v1/habits/{code}",
        "/v1/habits/{code}/progress",
        "/v1/habit-categories",
        "/v1/habit-categories/{category_id}",
        "/v1/habit-logs",
        "/v1/journal",
        "/v1/journal/log",
        "/v1/journal/stats",
        "/v1/mood",
        "/v1/goals",
        "/v1/goals/{ref}/to-habit",
        "/v1/goals/{ref}/pace",
        "/v1/goals/{ref}/tasks",
        "/v1/goals/{parent_ref}/children/{child_ref}",
        "/v1/goal-tasks/{task_id}",
        "/v1/tasks",
        "/v1/tasks/{task_id}",
        "/v1/push/subscribe",
        "/v1/push/vapid-public-key",
        "/v1/settings",
        "/v1/indicators",
        "/v1/indicators/{subject_kind}/{subject_ref}",
        "/v1/milestones/{page_id}",
        "/v1/cards/{page_id}",
        "/v1/outcomes",
        "/v1/outcomes/{code}",
        "/v1/cards",
        "/v1/milestones",
        "/v1/goal-changes",
        "/v1/goal-changes/{change_id}/undo",
        "/v1/ai/consent",
        "/v1/insights/morning",
        "/v1/insights/weekly",
        "/v1/insights/deeper",
        "/v1/ai/memory",
        "/v1/ai/memory/{memory_id}",
        "/v1/focus/plans",
        "/v1/focus/plans/{plan_id}",
        "/v1/focus/sessions",
        "/v1/breath/sessions",
        "/v1/calendar",
        "/v1/auth/session",  # step T3 (accounts)
        "/v1/me",
    }
    required, pending = exporter.REQUIRED_PATHS, exporter.PENDING_PATHS
    assert len(final) == 57
    assert set(required).isdisjoint(pending)
    assert len(set(required)) == len(required) and len(set(pending)) == len(pending)
    assert set(required) | set(pending) == final


def test_output_is_deterministic_sorted_lf_with_a_trailing_newline(
    exporter: ModuleType, tmp_path: Path
) -> None:
    first, second = tmp_path / "a.json", tmp_path / "b.json"
    exporter.main([], output=first)
    exporter.main([], output=second)
    raw = first.read_bytes()
    assert raw == second.read_bytes()
    assert b"\r" not in raw
    assert raw.endswith(b"}\n") and not raw.endswith(b"\n\n")
    text = raw.decode("utf-8")
    assert text == json.dumps(json.loads(text), sort_keys=True, indent=2, ensure_ascii=False) + "\n"


def test_check_passes_on_the_committed_file(exporter: ModuleType) -> None:
    """Regenerate with `uv run python -I tools/export_openapi.py` when this fails."""
    assert exporter.main(["--check"]) == 0


def test_the_command_line_takes_no_path(exporter: ModuleType) -> None:
    """The output path is fixed: a path from argv would let the tool read or write anywhere."""
    with pytest.raises(SystemExit):
        exporter.main(["--output", "elsewhere.json"])


def test_check_fails_on_a_stale_or_missing_file(exporter: ModuleType, tmp_path: Path) -> None:
    stale = tmp_path / "openapi.json"
    stale.write_text("{}\n", encoding="utf-8", newline="\n")
    assert exporter.main(["--check"], output=stale) == 1
    assert stale.read_text(encoding="utf-8") == "{}\n"  # --check never writes
    assert exporter.main(["--check"], output=tmp_path / "missing.json") == 1


def test_a_missing_required_path_fails_the_export(
    exporter: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(exporter, "REQUIRED_PATHS", (*exporter.REQUIRED_PATHS, "/v1/nowhere"))
    out = tmp_path / "openapi.json"
    with pytest.raises(SystemExit, match="/v1/nowhere"):
        exporter.main([], output=out)
    assert not out.exists()


def test_422_is_documented_with_the_app_shape(exporter: ModuleType) -> None:
    spec = exporter.build_spec()
    for path in ("/v1/health/daily", "/v1/events", "/v1/devices/pair", "/v1/auth/pair"):
        ref = spec["paths"][path]["post"]["responses"]["422"]["content"]["application/json"]
        assert ref["schema"]["$ref"].endswith("/ValidationErrorBody")
    body = spec["components"]["schemas"]["ValidationErrorBody"]
    assert set(body["required"]) == {"detail", "errors"}
    # FastAPI's default `{detail: [...]}` body is never what the app sends: it must not appear
    for path, operations in spec["paths"].items():
        for method, operation in operations.items():
            assert "HTTPValidationError" not in json.dumps(operation), (method, path)


def _refs(node: Any) -> list[str]:
    if isinstance(node, dict):
        found = [node["$ref"]] if "$ref" in node else []
        return found + [r for v in node.values() for r in _refs(v)]
    if isinstance(node, list):
        return [r for v in node for r in _refs(v)]
    return []


def _assert_closed(schema: dict[str, Any]) -> None:
    """No `$ref`, and every object requires all of its properties."""
    assert _refs(schema) == []

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            if node.get("type") == "object" and "properties" in node:
                assert set(node.get("required", [])) == set(node["properties"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(schema)


def test_insight_response_has_no_ref_and_requires_every_property(exporter: ModuleType) -> None:
    """The provider-facing schema, and the spec's copy that `/v1/day/close` and `/v1/ask` return."""
    _assert_closed(insight_json_schema())
    schemas = exporter.build_spec()["components"]["schemas"]
    response = schemas["InsightResponse"]
    assert set(response["required"]) == set(response["properties"])
    for prop in response["properties"].values():
        for ref in _refs(prop):  # the only reference allowed is to Priority, itself closed
            assert ref == "#/components/schemas/Priority"
    priority = schemas["Priority"]
    assert set(priority["required"]) == set(priority["properties"])
    assert _refs(priority) == []


def test_insight_response_stays_in_the_spec_without_a_path_using_it(exporter: ModuleType) -> None:
    """R-2: no path returns `InsightResponse` any more (it is the provider's contract), so it is
    kept in `components.schemas` on purpose through `EXTRA_SCHEMAS`."""
    from yawmi.ai.schema import InsightResponse
    from yawmi.openapi_extra import EXTRA_SCHEMAS

    spec = exporter.build_spec()
    assert "InsightResponse" in spec["components"]["schemas"]
    assert EXTRA_SCHEMAS.count(InsightResponse) == 1
    assert "#/components/schemas/InsightResponse" not in json.dumps(spec["paths"])


def _enum(schema: dict[str, Any]) -> list[str]:
    """The string values of an enum property, nullable or not."""
    options = schema.get("anyOf", [schema])
    return sorted(v for o in options for v in o.get("enum", []))


def test_closed_value_sets_are_enums_in_the_contract(exporter: ModuleType) -> None:
    schemas = exporter.build_spec()["components"]["schemas"]
    due = schemas["HabitDue"]["properties"]
    assert _enum(due["kind"]) == ["boolean", "count", "duration"]
    assert _enum(due["period"]) == ["day", "month", "week"]
    assert _enum(due["unit"]) == ["", "hour", "min", "session"]  # '' = no unit, as in /v1/habits
    quality = ["low", "missing", "ok"]
    assert _enum(schemas["TodayHealth"]["properties"]["data_quality"]) == quality
    assert _enum(schemas["DailyScoresOut"]["properties"]["data_quality"]) == quality


def test_the_time_zone_limit_is_in_the_contract(exporter: ModuleType) -> None:
    # the API refuses a name longer than 64 characters (and the 0012 CHECK with it): a client must
    # be able to read that limit from the spec
    schemas = exporter.build_spec()["components"]["schemas"]
    for name in ("SettingsOut", "SettingsPatch"):
        zone = schemas[name]["properties"]["time_zone"]
        branches = zone.get("anyOf") or [zone]
        assert any(b.get("maxLength") == 64 for b in branches), (name, zone)


def test_the_today_description_does_not_address_a_gender(exporter: ModuleType) -> None:
    description = exporter.build_spec()["paths"]["/v1/today"]["get"]["description"]
    assert "يضبط" not in description
    assert "الرياض" in description


def test_health_bodies_refuse_unknown_fields(exporter: ModuleType) -> None:
    schemas = exporter.build_spec()["components"]["schemas"]
    assert schemas["DailyMetricsIn"]["additionalProperties"] is False
    assert schemas["ExertionSegment"]["additionalProperties"] is False
    assert "hrv_samples" in schemas["DailyMetricsIn"]["required"]


def test_event_types_and_named_payload_schemas_in_components(exporter: ModuleType) -> None:
    schemas = exporter.build_spec()["components"]["schemas"]
    event_in = schemas["EventIn"]["properties"]
    assert event_in["type"]["enum"][-5:] == [
        "journal_saved",
        "goal_task_set",
        "task_saved",
        "meditation_ended",
        "prefs_saved",
    ]
    assert event_in["payload"]["type"] == "object"
    for name in (
        "HabitLoggedPayload",
        "HabitMarkPayload",
        "FocusStartedPayload",
        "FocusEndedPayload",
        "BreathEndedPayload",
        "MeditationEndedPayload",
        "JournalSavedPayload",
        "MorningAnswers",
        "EveningAnswers",
        "MoodLoggedPayload",
        "GoalTaskSetPayload",
        "TaskSavedPayload",
    ):
        assert name in schemas, name


def test_first_screen_contract_requires_all_fields_server_sends(exporter: ModuleType) -> None:
    schemas = exporter.build_spec()["components"]["schemas"]
    habit_due = schemas["HabitDue"]
    for prop in ("anchor", "goal_ref", "outcome", "status_today", "value_today"):
        assert prop in habit_due.get("required", []), f"{prop} not in HabitDue.required"

    outcome = schemas["OutcomeOut"]
    for prop in ("habits", "track"):
        assert prop in outcome.get("required", []), f"{prop} not in OutcomeOut.required"

    card_habit = schemas["CardHabit"]
    assert "total_done" in card_habit.get("required", []), "total_done not in CardHabit.required"


def test_goal_schemas_and_methods_are_in_the_contract(exporter: ModuleType) -> None:
    spec = exporter.build_spec()
    schemas = spec["components"]["schemas"]
    for name in ("GoalsOut", "GoalOutcome", "MilestoneFull", "CardFull", "GoalIndicatorValue"):
        assert name in schemas, name
    for name in ("PaceOut", "GoalTaskIn", "GoalTaskPatch", "GoalTaskOut", "GoalTaskList"):
        assert name in schemas, name
    paths = spec["paths"]
    assert set(paths["/v1/goals"]) == {"get"}
    assert set(paths["/v1/goals/{ref}/tasks"]) == {"get", "post"}
    assert set(paths["/v1/goal-tasks/{task_id}"]) == {"patch"}  # no deletion
    assert set(paths["/v1/goals/{ref}/pace"]) == {"get"}
    assert set(schemas["GoalTaskPatch"]["properties"]) == {
        "title",
        "due_day",
        "done",
        "archived",
        "position",
    }
    assert (
        paths["/v1/tasks/{task_id}"]["patch"]["responses"]["404"]["description"]
        == "المهمة غير موجودة"
    )


# --- SEC-2: paging, caps and the event quota are part of the contract --------------------------

PAGED_LISTS = (
    "/v1/tasks",
    "/v1/goals/{ref}/tasks",
    "/v1/focus/sessions",
    "/v1/breath/sessions",
)
CAPPED_ROUTES = (
    ("post", "/v1/habits"),
    ("post", "/v1/tasks"),
    ("post", "/v1/goals/{ref}/tasks"),
    ("put", "/v1/indicators/{subject_kind}/{subject_ref}"),
    ("post", "/v1/focus/plans"),
    ("post", "/v1/habit-categories"),
    ("post", "/v1/cards"),
    ("post", "/v1/milestones"),
    # an update that grows a capped collection answers the same 409
    ("patch", "/v1/milestones/{page_id}"),
    ("post", "/v1/goal-changes/{change_id}/undo"),
    ("patch", "/v1/tasks/{task_id}"),
    ("patch", "/v1/goal-tasks/{task_id}"),
)


def committed_spec() -> dict[str, Any]:
    path = API_DIR.parent / "openapi" / "openapi.json"
    return json.loads(path.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


def test_the_four_lists_document_limit_cursor_and_next_cursor() -> None:
    from yawmi import limits

    spec = committed_spec()
    for path in PAGED_LISTS:
        params = {p["name"]: p for p in spec["paths"][path]["get"]["parameters"]}
        assert params["limit"]["schema"]["maximum"] == limits.LIST_PAGE_MAX, path
        assert params["limit"]["schema"]["default"] == limits.LIST_PAGE_DEFAULT, path
        assert "cursor" in params, path
        ref = spec["paths"][path]["get"]["responses"]["200"]["content"]["application/json"][
            "schema"
        ]["$ref"]
        schema = spec["components"]["schemas"][ref.rsplit("/", 1)[-1]]
        assert "next_cursor" in schema["properties"], path


def test_the_capped_routes_document_409_and_events_document_429() -> None:
    spec = committed_spec()
    for method, path in CAPPED_ROUTES:
        responses = spec["paths"][path][method]["responses"]
        assert "409" in responses, (method, path)
        assert "X-Yawmi-Error" in responses["409"]["description"], (method, path)
    events = spec["paths"]["/v1/events"]["post"]["responses"]
    assert "429" in events
    assert "Retry-After" in events["429"]["headers"]


def test_an_appointment_patch_shows_null_only_where_it_clears(exporter: ModuleType) -> None:
    """Like `TaskPatch`: a field left out keeps its value, so only `note` admits null (V2-P10)."""
    props = exporter.build_spec()["components"]["schemas"]["AppointmentPatch"]["properties"]

    def nullable(prop: dict) -> bool:
        return prop.get("type") == "null" or any(
            alt.get("type") == "null" for alt in prop.get("anyOf", [])
        )

    assert {name for name, prop in props.items() if nullable(prop)} == {"note"}
