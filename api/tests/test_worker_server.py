"""The database server a pytest-xdist worker runs its tests on (`worker_server.pick_server`)."""

import pytest
from worker_server import pick_server

URLS = "postgresql://postgres@localhost:5432/raqib,postgresql://postgres@localhost:5433/raqib"


def test_worker_n_takes_the_nth_server_of_the_list() -> None:
    assert pick_server(URLS, "gw0") == "postgresql://postgres@localhost:5432/raqib"
    assert pick_server(URLS, "gw1") == "postgresql://postgres@localhost:5433/raqib"


def test_no_list_or_no_worker_picks_nothing() -> None:
    assert pick_server(None, "gw0") is None
    assert pick_server("", "gw0") is None
    assert pick_server(URLS, None) is None


def test_more_workers_than_servers_is_refused_with_the_numbers() -> None:
    with pytest.raises(pytest.UsageError, match=r"worker gw2.*2 server"):
        pick_server(URLS, "gw2")
