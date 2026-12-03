"""A database server of its own for every pytest-xdist worker.

Why a server and not a database: the roles (`yawmi_api`, `yawmi_user`, `yawmi_owner`) belong to the
whole server, and several test modules drop and re-create them, the migrations alter them, and
`yawmi_api` may hold five logins at a time. Workers that shared a server would break one another.

Without `-n` nothing here does anything: the tests run on `TEST_DATABASE_URL`, as before. Under `-n`
a worker `gwN` gets its server from one of two places, and the conftest points `TEST_DATABASE_URL`
at it before any test module is imported (several modules read the variable at import time):

* `TEST_DATABASE_URLS`: a comma-separated list of servers, one per worker (CI starts four);
* else a throwaway server of its own, started with `tools/local_pg.py` (`start_local_server`).
"""

import socket

import local_pg
import pytest


def pick_server(urls: str | None, worker: str | None) -> str | None:
    """The server of `worker` (`gw3` is the fourth) in the comma-separated `urls`; `None` when
    there is no list or no worker."""
    if not urls or not worker:
        return None
    servers = urls.split(",")
    index = int(worker.removeprefix("gw"))
    if index >= len(servers):
        raise pytest.UsageError(
            f"worker {worker} has no server: TEST_DATABASE_URLS lists {len(servers)} server(s); "
            "run with `-n` at most that many (or `--maxprocesses`)"
        )
    return servers[index]


def start_local_server() -> tuple[str, int]:
    """Start a throwaway Postgres on a free port; return its URL and the port (for `stop`)."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    if local_pg.start(port) != 0:
        raise pytest.UsageError(f"could not start a local Postgres for this worker on port {port}")
    return f"postgresql://postgres@127.0.0.1:{port}/{local_pg.DATABASE}", port
