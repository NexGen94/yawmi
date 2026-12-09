"""Where the fresh-cluster steps (baseline, migrate, backup round trip) run in CI (W16, round 2).

They used to be a job of their own. That job repeated `uv sync --locked` (SonarCloud flags a sync
without `--no-build`, which this project cannot use: http-ece ships as an sdist only and the api
project is an editable hatchling build), so they now run in the `test` job, which already installs
the dependencies and the PostgreSQL 16 tools once. They need a cluster with no yawmi roles, so
`test` gets a fifth Postgres service for them, and the two variables that say so are set on those
steps only: the main suite keeps its four servers and its environment.
"""

import re
from pathlib import Path

import pytest

yaml = pytest.importorskip("yaml")

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "api-tests.yml"
FRESH_URL = "postgresql://postgres@localhost:5436/raqib"
ROLES_STEP = "Baseline creates the missing roles (first, on a cluster with none)"
MIGRATE_STEP = "Baseline and migrate"
BACKUP_STEP = "Encrypted backup round trip"
FRESH_STEPS = [ROLES_STEP, MIGRATE_STEP, BACKUP_STEP]


def _doc() -> dict:
    return yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))


def _test_job() -> dict:
    return _doc()["jobs"]["test"]


def _names() -> list[str]:
    return [s.get("name", "") for s in _test_job()["steps"]]


def _step(name: str) -> dict:
    (step,) = [s for s in _test_job()["steps"] if s.get("name") == name]
    return step


def test_there_is_no_separate_baseline_job() -> None:
    assert "baseline" not in _doc()["jobs"]


def test_the_workflow_syncs_dependencies_exactly_once() -> None:
    runs = [
        step.get("run", "")
        for job in _doc()["jobs"].values()
        for step in job.get("steps", [])
        if "uv sync" in step.get("run", "")
    ]
    assert runs == ["uv sync --locked"]


def test_the_postgres_tools_are_installed_once_and_before_the_fresh_steps() -> None:
    installs = [
        i
        for job in _doc()["jobs"].values()
        for i, step in enumerate(job.get("steps", []))
        if "apt.postgresql.org.sh" in step.get("run", "")
    ]
    assert len(installs) == 1  # the test job's step, none repeated for the fresh-cluster steps
    names = _names()
    tools = names.index("PostgreSQL 16 client tools")
    assert names.index("Install dependencies") < tools
    for name in FRESH_STEPS:
        assert tools < names.index(name)


def test_a_fifth_service_holds_the_empty_cluster() -> None:
    services = _test_job()["services"]
    assert list(services) == ["postgres", "postgres2", "postgres3", "postgres4", "postgres5"]
    fifth, first = services["postgres5"], services["postgres"]
    assert fifth["image"] == first["image"] == "postgres:16-alpine"
    assert fifth["env"] == first["env"]
    assert fifth["options"] == first["options"]  # the same health check
    assert fifth["ports"] == ["5436:5432"]
    ports = [s["ports"][0] for s in services.values()]
    assert len(set(ports)) == len(ports)  # no host port used twice


def test_the_main_suite_environment_is_unchanged() -> None:
    env = _test_job()["env"]
    assert "YAWMI_FRESH_CLUSTER" not in env
    assert env["TEST_DATABASE_URL"] == "postgresql://postgres@localhost:5432/raqib"
    urls = env["TEST_DATABASE_URLS"].split(",")
    assert urls == [f"postgresql://postgres@localhost:{p}/raqib" for p in (5432, 5433, 5434, 5435)]
    assert not any("5436" in u for u in urls)  # the fifth server is not a worker's
    tests_step = _step("Tests")
    assert "env" not in tests_step  # it reads the job's variables only


def test_the_fresh_cluster_is_set_on_the_fresh_steps_only() -> None:
    for name in FRESH_STEPS:
        assert _step(name)["env"] == {
            "TEST_DATABASE_URL": FRESH_URL,
            "YAWMI_FRESH_CLUSTER": "1",
        }, name
    for step in _test_job()["steps"]:
        if step.get("name") not in FRESH_STEPS:
            assert "YAWMI_FRESH_CLUSTER" not in step.get("env", {}), step.get("name")
            assert FRESH_URL not in step.get("env", {}).values(), step.get("name")


def test_the_fresh_steps_run_in_their_order_before_the_main_suite() -> None:
    """The role test needs a cluster nothing has touched, so it runs first on the fifth server,
    then the baseline and migrate tests, then the backup round trip."""
    names = _names()
    positions = [names.index(n) for n in FRESH_STEPS]
    assert positions == sorted(positions)
    assert positions[-1] < names.index("Tests")


def test_each_fresh_step_runs_the_same_command_as_the_old_job() -> None:
    pytest_cmd = "uv run --locked --no-sync --no-build pytest -q -ra"
    roles = _step(ROLES_STEP)
    assert roles["working-directory"] == "api"
    assert (
        roles["run"] == f"{pytest_cmd} tests/test_baseline.py::test_baseline_creates_missing_roles"
    )
    migrate = _step(MIGRATE_STEP)
    assert migrate["working-directory"] == "api"
    assert " ".join(migrate["run"].split()) == (
        f"{pytest_cmd} tests/test_baseline.py tests/test_migrate_command.py tests/test_migrate_cli.py"
        " --deselect tests/test_baseline.py::test_baseline_creates_missing_roles"
    )
    backup = _step(BACKUP_STEP)
    assert backup["working-directory"] == "api"
    assert backup["run"] == f"{pytest_cmd} tests/test_backup_job.py"


def test_the_pg_tools_step_still_checks_for_age_and_sixteen() -> None:
    run = _step("PostgreSQL 16 client tools")["run"]
    assert "age-keygen" in run and r"pg_dump --version | grep -q ' 16\." in run
    assert re.search(r"GITHUB_PATH", run)


def test_the_job_timeout_covers_the_suite_and_the_added_steps() -> None:
    """The suite took 14 minutes 18 and the fresh-cluster steps about three more."""
    assert _test_job()["timeout-minutes"] == 30
