"""`yawmi-admin service-token` and `convert-mirror` take `--user` (design T3 section 5).

No command defaults to the owner. `service-token` is the owner's: for an existing user who is not
the owner it refuses with a message (exit 1) before the command's own work, and a `--user` that is
not in `yawmi.users` is refused as unknown (exit 1). `convert-mirror` checks the owner itself, in
its own transaction (`tests/test_convert_mirror.py`). The only database read before the refusal
is the user's existence.
"""

import argparse
import os
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import pytest
from db_schema import create_api_pool, create_owner_pool, ensure_latest_schema

from yawmi import admin
from yawmi.db.tenant import OWNER_ID

OTHER = UUID("00000000-0000-7000-8000-0000000000b7")
NOW = datetime(2026, 11, 27, 9, 0, tzinfo=UTC)
COMMANDS = {
    "service-token": ["service-token", "--name", "n8n"],
    "convert-mirror": ["convert-mirror"],
}
OWNER_ONLY = {"service-token": COMMANDS["service-token"]}


def test_every_command_takes_a_user_and_none_defaults_to_the_owner() -> None:
    parser = admin.build_parser()
    for argv in COMMANDS.values():
        assert parser.parse_args(argv).user is None  # `main` refuses it before anything runs
        assert parser.parse_args([*argv, "--user", str(OTHER)]).user == OTHER


@pytest.mark.parametrize("name", list(COMMANDS))
def test_a_user_that_is_not_a_uuid_is_refused(name: str) -> None:
    with pytest.raises(SystemExit):
        admin.build_parser().parse_args([*COMMANDS[name], "--user", "someone"])


def test_the_seed_command_is_gone() -> None:
    """The system habits are not seeded any more (W1, D-102): a fresh account starts empty."""
    with pytest.raises(SystemExit):
        admin.build_parser().parse_args(["seed"])


@pytest.fixture
def no_pool(monkeypatch: pytest.MonkeyPatch) -> Callable[[], list[str]]:
    """Every command's own step fails the test; `OTHER` is an existing user. It lists what was
    called."""
    called: list[str] = []

    async def exists(user_id: UUID) -> bool:
        return user_id == OTHER

    monkeypatch.setattr(admin, "_user_exists", exists)

    def forbid(name: str) -> Callable[..., Any]:
        async def refuse(*args: Any, **kwargs: Any) -> Any:
            called.append(name)
            raise AssertionError(f"{name} reached the database for a user who is not the owner")

        return refuse

    for name in ("_convert_mirror", "create_pool"):
        monkeypatch.setattr(admin, name, forbid(name))
    return lambda: called


@pytest.mark.parametrize("name", list(OWNER_ONLY))
def test_an_existing_user_who_is_not_the_owner_is_refused_before_the_commands_own_work(
    name: str, no_pool: Callable[[], list[str]], capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin.main([*OWNER_ONLY[name], "--user", str(OTHER)]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert admin.NOT_THE_OWNER in captured.err
    assert "للمالك وحده" in captured.err
    assert str(OTHER) not in captured.err
    assert no_pool() == []


def test_service_token_is_owner_only_even_as_a_dry_run(
    no_pool: Callable[[], list[str]], capsys: pytest.CaptureFixture[str]
) -> None:
    """Service devices are scoped to the owner (`POST /v1/devices/{id}/revoke`): a token for anyone
    else is refused, with the reason that names service devices, before a device or token exists."""
    for extra in ([], ["--dry-run"]):
        assert admin.main(["service-token", "--name", "n8n", *extra, "--user", str(OTHER)]) == 1
        captured = capsys.readouterr()
        assert captured.out == ""
        assert admin.SERVICE_OWNER_ONLY in captured.err
        assert str(OTHER) not in captured.err
    assert no_pool() == []


def test_service_token_for_the_owner_needs_no_existence_check(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def never(user_id: UUID) -> bool:
        raise AssertionError("the owner was looked up")

    monkeypatch.setattr(admin, "_user_exists", never)
    monkeypatch.setattr(
        admin,
        "settings",
        lambda: argparse.Namespace(
            database_url="unused", jwt_secret=argparse.Namespace(get_secret_value=lambda: "t" * 40)
        ),
    )
    assert admin.main(["service-token", "--name", "n8n", "--dry-run", "--user", str(OWNER_ID)]) == 0
    assert len(capsys.readouterr().out.splitlines()) == 1


@pytest.mark.parametrize("argv", list(OWNER_ONLY.values()), ids=list(OWNER_ONLY))
def test_a_user_that_does_not_exist_is_refused_as_unknown(
    argv: list[str], no_pool: Callable[[], list[str]], capsys: pytest.CaptureFixture[str]
) -> None:
    ghost = uuid4()
    assert admin.main([*argv, "--user", str(ghost)]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert admin.UNKNOWN_USER in captured.err and "غير موجود" in captured.err
    assert str(ghost) not in captured.err


def test_the_existence_check_names_only_the_exception_class_when_it_fails(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def broken(user_id: UUID) -> bool:
        raise RuntimeError("password=hunter2 host=db.internal")

    monkeypatch.setattr(admin, "_user_exists", broken)
    assert admin.main(["service-token", "--name", "n8n", "--user", str(OTHER)]) == 1
    err = capsys.readouterr().err
    assert "RuntimeError" in err and "hunter2" not in err and "db.internal" not in err


def test_the_owner_is_served_when_named_and_nobody_is_when_not(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[str] = []

    async def convert(user_id: UUID, *, dry_run: bool) -> Any:
        seen.append("convert")
        return admin.ConversionReport(dry_run=dry_run, already_converted=True)

    monkeypatch.setattr(admin, "_convert_mirror", convert)
    assert admin.main(["convert-mirror"]) == 2  # no silent default to the owner
    assert seen == []
    assert admin.main(["convert-mirror", "--user", str(OWNER_ID)]) == 0
    assert seen == ["convert"]


# --- on Postgres, as the real roles -----------------------------------------------------------


@pytest.fixture
async def pools() -> AsyncIterator[tuple[asyncpg.Pool, asyncpg.Pool]]:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if os.environ.get("CI"):
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    owner = await create_owner_pool(url)
    await ensure_latest_schema(owner)
    api = await create_api_pool(url)
    await owner.execute("DELETE FROM yawmi.habits WHERE system")
    try:
        yield owner, api
    finally:
        await owner.execute("DELETE FROM yawmi.habits WHERE system")
        await api.close()
        await owner.close()


async def test_the_existence_check_reads_yawmi_users_as_the_api_login(
    pools: tuple[asyncpg.Pool, asyncpg.Pool], monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, _ = pools

    async def pool_for_the_command(dsn: str, **_: Any) -> asyncpg.Pool:
        return await create_api_pool(os.environ["TEST_DATABASE_URL"])

    monkeypatch.setattr(admin, "create_pool", pool_for_the_command)
    monkeypatch.setattr(admin, "settings", lambda: argparse.Namespace(database_url="unused"))
    known = uuid4()
    await owner.execute("INSERT INTO yawmi.users (id) VALUES ($1)", known)
    try:
        assert await admin._user_exists(known) is True
        assert await admin._user_exists(uuid4()) is False
    finally:
        await owner.execute("DELETE FROM yawmi.users WHERE id = $1", known)
