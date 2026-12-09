"""Shared fixtures."""

import os
from datetime import UTC, datetime

import local_pg
import pytest
from account_backends import backend  # noqa: F401  (the users backends of W15's tests)
from ai_harness import ai, ai_client  # noqa: F401  (the fixtures of the AI tests)
from focus_harness import focus_app, focus_backend, focus_client  # noqa: F401  (focus tests)
from goals_harness import goals_backend  # noqa: F401  (the fixture of the goals tests)
from worker_server import pick_server, start_local_server
from world_harness import me, world  # noqa: F401  (the world of the W5 feature tests)

_local_port: int | None = None


def pytest_configure() -> None:
    """Under pytest-xdist (`-n`) every worker runs on a database server of its own (see
    tests/worker_server.py). Done here, not in a fixture: some modules read `TEST_DATABASE_URL`
    when they are imported."""
    # W16: the global rate limits (120 a minute by default) would throttle suites that send
    # hundreds of requests through one app; their own tests (`test_rate_limits.py`) pass explicit
    # values and the default test removes these two variables. Set here, never by a raised timeout.
    os.environ.setdefault("YAWMI_RATE_IP_PER_MIN", "1000000")
    os.environ.setdefault("YAWMI_RATE_USER_PER_MIN", "1000000")
    global _local_port
    worker = os.environ.get("PYTEST_XDIST_WORKER")
    if not worker or not os.environ.get("TEST_DATABASE_URL"):
        return
    url = pick_server(os.environ.get("TEST_DATABASE_URLS"), worker)
    if url is None:
        url, _local_port = start_local_server()
    os.environ["TEST_DATABASE_URL"] = url


@pytest.hookimpl(tryfirst=True)
def pytest_sessionfinish() -> None:
    # Before the worker reports it has finished: the controller ends the workers right after,
    # and `pytest_unconfigure` would be cut off with the server still running.
    if _local_port is not None:
        local_pg.stop(_local_port)


# The server's "now" for event validation. Fixed so that tests which date events in November
# 2026 do not depend on the day they run; a test that needs another "now" patches it again.
SERVER_NOW = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def server_now(monkeypatch: pytest.MonkeyPatch) -> datetime:
    """Pin `yawmi.events.models.server_now` (the clock behind the 24 h future limit)."""
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: SERVER_NOW)
    return SERVER_NOW
