"""`yawmi-admin import`, `parity`, `goals-source` and `seed` take `--user` (design T3 section 5).

The user defaults to the owner. The four commands are the owner's: they read or switch the
legacy mirror, or write the system habits, and a user who is not the owner has neither. A `--user`
that is not in `yawmi.users` is refused as unknown (exit 1), for every command, `goals-source
--get` included. For an existing user who is not the owner they refuse with a message (exit 1)
before the command's own work, except `goals-source --get`, which says what is true for them,
`local`, without a further query. The only database read before that is the user's existence.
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
from yawmi.db.seed import SeedRefused, seed_habits
from yawmi.db.tenant import OWNER_ID, MirrorUnavailable, Tenant, TenantPool
from yawmi.imports.parity import run_parity_check

OTHER = UUID("00000000-0000-7000-8000-0000000000b7")
NOW = datetime(2026, 11, 27, 9, 0, tzinfo=UTC)
COMMANDS = {
    "import": ["import", "--from", "mirror"],
    "parity": ["parity"],
    "goals-source-set": ["goals-source", "--set", "local"],
    "seed": ["seed"],
}


def test_every_command_takes_a_user_that_defaults_to_the_owner() -> None:
    parser = admin.build_parser()
    for argv in COMMANDS.values():
        assert parser.parse_args(argv).user == OWNER_ID
        assert parser.parse_args([*argv, "--user", str(OTHER)]).user == OTHER
    assert parser.parse_args(["goals-source", "--get"]).user == OWNER_ID


@pytest.mark.parametrize("name", list(COMMANDS))
def test_a_user_that_is_not_a_uuid_is_refused(name: str) -> None:
    with pytest.raises(SystemExit):
        admin.build_parser().parse_args([*COMMANDS[name], "--user", "someone"])


def test_the_seed_command_exists_and_takes_nothing_else() -> None:
    assert admin.build_parser().parse_args(["seed"]).command == "seed"
    with pytest.raises(SystemExit):
        admin.build_parser().parse_args(["seed", "--force"])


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

    for name in ("_import", "_parity", "_goals_source", "_seed", "create_pool"):
        monkeypatch.setattr(admin, name, forbid(name))
    return lambda: called


@pytest.mark.parametrize("name", list(COMMANDS))
def test_an_existing_user_who_is_not_the_owner_is_refused_before_the_commands_own_work(
    name: str, no_pool: Callable[[], list[str]], capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin.main([*COMMANDS[name], "--user", str(OTHER)]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert admin.NOT_THE_OWNER in captured.err
    assert "للمالك وحده" in captured.err
    assert str(OTHER) not in captured.err
    assert no_pool() == []


@pytest.mark.parametrize(
    "argv", [*COMMANDS.values(), ["goals-source", "--get"]], ids=[*COMMANDS, "goals-source-get"]
)
def test_a_user_that_does_not_exist_is_refused_as_unknown_by_every_command(
    argv: list[str], no_pool: Callable[[], list[str]], capsys: pytest.CaptureFixture[str]
) -> None:
    ghost = uuid4()
    assert admin.main([*argv, "--user", str(ghost)]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""  # not even `local`
    assert admin.UNKNOWN_USER in captured.err and "غير موجود" in captured.err
    assert str(ghost) not in captured.err
    assert no_pool() == []


def test_the_existence_check_names_only_the_exception_class_when_it_fails(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def broken(user_id: UUID) -> bool:
        raise ConnectionRefusedError("detail-that-must-not-leak")

    monkeypatch.setattr(admin, "_user_exists", broken)
    assert admin.main(["goals-source", "--get", "--user", str(OTHER)]) == 1
    err = capsys.readouterr().err
    assert "ConnectionRefusedError" in err and "detail-that-must-not-leak" not in err


def test_the_owner_needs_no_existence_check(monkeypatch: pytest.MonkeyPatch) -> None:
    async def never(user_id: UUID) -> bool:
        raise AssertionError("the owner was looked up")

    async def parity() -> list[Any]:
        return []

    monkeypatch.setattr(admin, "_user_exists", never)
    monkeypatch.setattr(admin, "_parity", parity)
    assert admin.main(["parity", "--user", str(OWNER_ID)]) == 0


def test_goals_source_get_says_local_for_anyone_who_is_not_the_owner(
    no_pool: Callable[[], list[str]], capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin.main(["goals-source", "--get", "--user", str(OTHER)]) == 0
    assert capsys.readouterr().out.strip() == "local"
    assert no_pool() == []


def test_the_owner_is_served_whether_named_or_not(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[object] = []

    async def parity() -> list[Any]:
        seen.append("parity")
        return []

    async def seeded(user_id: UUID) -> int:
        seen.append(user_id)
        return 10

    monkeypatch.setattr(admin, "_parity", parity)
    monkeypatch.setattr(admin, "_seed", seeded)
    assert admin.main(["parity"]) == 0
    assert admin.main(["parity", "--user", str(OWNER_ID)]) == 0
    assert admin.main(["seed", "--user", str(OWNER_ID)]) == 0
    assert seen == ["parity", "parity", OWNER_ID]


def test_the_seed_command_prints_how_many_habits_and_names_only_the_class_on_failure(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def seeded(user_id: UUID) -> int:
        return 10

    monkeypatch.setattr(admin, "_seed", seeded)
    assert admin.main(["seed"]) == 0
    assert "10" in capsys.readouterr().out

    async def broken(user_id: UUID) -> int:
        raise ConnectionRefusedError("detail-that-must-not-leak")

    monkeypatch.setattr(admin, "_seed", broken)
    assert admin.main(["seed"]) == 1
    err = capsys.readouterr().err
    assert "ConnectionRefusedError" in err and "detail-that-must-not-leak" not in err


# --- the functions behind the commands refuse a user who is not the owner ----------------------


class NoPool:
    """A pool nobody may touch: asking it for anything fails the test."""

    def __getattr__(self, name: str) -> Any:
        raise AssertionError(f"the pool was used ({name})")


async def test_the_import_and_the_parity_check_refuse_before_touching_the_pool() -> None:
    with pytest.raises(MirrorUnavailable):
        await admin.import_from_mirror(NoPool(), apply=False, now=NOW, user_id=OTHER)  # type: ignore[arg-type]
    with pytest.raises(MirrorUnavailable):
        await run_parity_check(NoPool(), user_id=OTHER)  # type: ignore[arg-type]


class Recorder:
    def __init__(self) -> None:
        self.statements: list[str] = []

    async def execute(self, query: str, /) -> str:
        self.statements.append(query)
        return "INSERT 0 10"


async def test_the_seed_refuses_a_user_who_is_not_the_owner_without_a_statement() -> None:
    recorder = Recorder()
    with pytest.raises(SeedRefused):
        await seed_habits(recorder, tenant=Tenant(OTHER))
    assert recorder.statements == []
    assert await seed_habits(recorder, tenant=Tenant(OWNER_ID)) == 10
    assert len(recorder.statements) == 1
    assert await seed_habits(recorder) == 10  # no tenant named: the loader's own run, as before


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


async def test_the_seed_command_writes_the_system_habits_as_the_owner_role(
    pools: tuple[asyncpg.Pool, asyncpg.Pool], monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, api = pools
    made: list[asyncpg.Pool] = []

    async def pool_for_the_command(dsn: str, **_: Any) -> asyncpg.Pool:
        made.append(await create_api_pool(os.environ["TEST_DATABASE_URL"]))
        return made[-1]

    monkeypatch.setattr(admin, "create_pool", pool_for_the_command)
    monkeypatch.setattr(admin, "settings", lambda: argparse.Namespace(database_url="unused"))

    assert await admin._seed(OWNER_ID) == 10
    assert await owner.fetchval("SELECT count(*) FROM yawmi.habits WHERE system") == 10
    owners = await owner.fetch("SELECT DISTINCT user_id FROM yawmi.habits WHERE system")
    assert [r["user_id"] for r in owners] == [OWNER_ID]
    assert await TenantPool(api, Tenant(uuid4())).fetchval("SELECT count(*) FROM habits") == 0
    assert await admin._seed(OWNER_ID) == 10  # idempotent
    assert await owner.fetchval("SELECT count(*) FROM yawmi.habits WHERE system") == 10
    with pytest.raises(SeedRefused):
        await admin._seed(OTHER)
    assert await owner.fetchval("SELECT count(*) FROM yawmi.habits WHERE system") == 10
    assert len(made) == 2  # one pool per owner run, and none for the refused one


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
