# ruff: noqa: F811  (the fixtures `api_pw`, `conn` and `migrated` are imported from test_migrations)
"""Migration 0024 (V2-P9): yawmi.rest_days and yawmi.achievements.

On a populated database: the checks, the one-change-a-day rule, what yawmi_user may do (an earned
milestone can be neither changed nor removed through the API's role), the account-deletion and
backup grants, then the down file and the up file again with the older rows intact.
"""

import uuid
from datetime import date

import asyncpg
import pytest
from test_migrations import (  # noqa: F401  (pytest fixtures)
    DSN,
    MIGRATIONS_DIR,
    api_pw,
    conn,
    insert_habit,
    migrated,
    needs_db,
)

from yawmi.db.migrate import migrate
from yawmi.db.tenant import OWNER_ID
from yawmi.domain.kept import RestChange
from yawmi.habits.kept_store import AsyncpgKeptStore, Earned

UP = "0024_rest_days_achievements.sql"


async def as_user(conn: asyncpg.Connection, user: uuid.UUID = OWNER_ID) -> None:
    await conn.execute("SET ROLE yawmi_user")
    await conn.execute("SELECT set_config('yawmi.user_id', $1, false)", str(user))


async def add_rest(conn: asyncpg.Connection, weekday: int | None, day: date) -> None:
    await conn.execute(
        "INSERT INTO yawmi.rest_days (id, weekday, effective_from) VALUES ($1, $2, $3)",
        uuid.uuid4(),
        weekday,
        day,
    )


async def add_milestone(conn: asyncpg.Connection, code: str, kind: str, day: date) -> None:
    await conn.execute(
        "INSERT INTO yawmi.achievements (habit_code, kind, earned_on) VALUES ($1, $2, $3)",
        code,
        kind,
        day,
    )


@needs_db
@pytest.mark.parametrize(
    ("weekday", "day"),
    [(7, date(2026, 11, 1)), (-1, date(2026, 11, 1)), (5, date(1999, 12, 31))],
)
async def test_rest_day_checks(migrated: asyncpg.Connection, weekday: int, day: date) -> None:
    with pytest.raises(asyncpg.CheckViolationError):
        await add_rest(migrated, weekday, day)


@needs_db
async def test_one_rest_change_a_day(migrated: asyncpg.Connection) -> None:
    await add_rest(migrated, 6, date(2026, 11, 10))
    await add_rest(migrated, None, date(2026, 11, 11))
    with pytest.raises(asyncpg.UniqueViolationError):
        await add_rest(migrated, 0, date(2026, 11, 10))


@needs_db
@pytest.mark.parametrize(
    ("code", "kind", "day"),
    [
        ("h1", "decade", date(2026, 11, 1)),
        ("", "week", date(2026, 11, 1)),
        ("h1", "week", date(2100, 1, 1)),
    ],
)
async def test_achievement_checks(
    migrated: asyncpg.Connection, code: str, kind: str, day: date
) -> None:
    await insert_habit(migrated)  # a milestone names a habit of its user
    with pytest.raises(asyncpg.CheckViolationError):
        await add_milestone(migrated, code, kind, day)


@needs_db
async def test_a_milestone_is_kept_once_with_its_first_date(migrated: asyncpg.Connection) -> None:
    await insert_habit(migrated)  # a milestone names a habit of its user
    await as_user(migrated)
    await add_milestone(migrated, "h1", "week", date(2026, 11, 7))
    await migrated.execute(
        "INSERT INTO yawmi.achievements (habit_code, kind, earned_on) VALUES ('h1', 'week', $1)"
        " ON CONFLICT DO NOTHING",
        date(2026, 12, 7),
    )
    rows = await migrated.fetch("SELECT kind, earned_on FROM yawmi.achievements")
    assert [(r["kind"], r["earned_on"]) for r in rows] == [("week", date(2026, 11, 7))]


@needs_db
async def test_a_return_is_kept_once_per_break_and_the_other_kinds_once(
    migrated: asyncpg.Connection,
) -> None:
    await insert_habit(migrated)  # a milestone names a habit of its user
    await as_user(migrated)
    await add_milestone(migrated, "h1", "return", date(2026, 11, 9))
    await add_milestone(migrated, "h1", "return", date(2026, 11, 20))
    with pytest.raises(asyncpg.UniqueViolationError):
        await add_milestone(migrated, "h1", "return", date(2026, 11, 20))
    for kind in ("week", "month", "hundred", "goal"):
        await add_milestone(migrated, "h1", kind, date(2026, 11, 7))
        with pytest.raises(asyncpg.UniqueViolationError):
            await add_milestone(migrated, "h1", kind, date(2026, 12, 7))
    rows = await migrated.fetch(
        "SELECT earned_on FROM yawmi.achievements WHERE kind = 'return' ORDER BY earned_on"
    )
    assert [r["earned_on"] for r in rows] == [date(2026, 11, 9), date(2026, 11, 20)]


@needs_db
async def test_a_milestone_names_a_habit_of_its_own_user(migrated: asyncpg.Connection) -> None:
    other = uuid.uuid4()
    await migrated.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
    await insert_habit(migrated)  # the owner's h1
    await as_user(migrated)
    with pytest.raises(asyncpg.ForeignKeyViolationError):
        await add_milestone(migrated, "nope", "week", date(2026, 11, 7))
    await add_milestone(migrated, "h1", "week", date(2026, 11, 7))
    await migrated.execute("RESET ROLE")
    await as_user(migrated, other)  # h1 is the owner's, not this user's
    with pytest.raises(asyncpg.ForeignKeyViolationError):
        await add_milestone(migrated, "h1", "week", date(2026, 11, 7))


@needs_db
async def test_the_api_role_can_neither_change_nor_remove_a_milestone(
    migrated: asyncpg.Connection,
) -> None:
    await insert_habit(migrated)  # a milestone names a habit of its user
    await as_user(migrated)
    await add_milestone(migrated, "h1", "week", date(2026, 11, 7))
    with pytest.raises(asyncpg.InsufficientPrivilegeError):
        await migrated.execute("UPDATE yawmi.achievements SET earned_on = '2026-11-08'")
    with pytest.raises(asyncpg.InsufficientPrivilegeError):
        await migrated.execute("DELETE FROM yawmi.achievements")
    with pytest.raises(asyncpg.InsufficientPrivilegeError):
        await migrated.execute("DELETE FROM yawmi.rest_days")


@needs_db
async def test_one_users_rows_are_not_anothers(migrated: asyncpg.Connection) -> None:
    await insert_habit(migrated)  # a milestone names a habit of its user
    other = uuid.uuid4()
    await migrated.execute("INSERT INTO yawmi.users (id) VALUES ($1)", other)
    await as_user(migrated)
    await add_rest(migrated, 6, date(2026, 11, 10))
    await add_milestone(migrated, "h1", "week", date(2026, 11, 7))
    await migrated.execute("RESET ROLE")
    await as_user(migrated, other)
    for table in ("rest_days", "achievements"):
        assert await migrated.fetchval(f"SELECT count(*) FROM yawmi.{table}") == 0, table
    # writing a row in the owner's name is refused, and the owner's rows stay as they were
    with pytest.raises(asyncpg.InsufficientPrivilegeError):
        await migrated.execute(
            "INSERT INTO yawmi.achievements (user_id, habit_code, kind, earned_on)"
            " VALUES ($1, 'h1', 'month', '2026-11-08')",
            OWNER_ID,
        )
    assert await migrated.execute("UPDATE yawmi.rest_days SET weekday = 0") == "UPDATE 0"
    await migrated.execute("RESET ROLE")
    assert await migrated.fetch("SELECT user_id, weekday FROM yawmi.rest_days") == [(OWNER_ID, 6)]
    assert await migrated.fetchval("SELECT count(*) FROM yawmi.achievements") == 1


@needs_db
async def test_the_same_day_change_replaces_that_day_only(migrated: asyncpg.Connection) -> None:
    await as_user(migrated)
    await add_rest(migrated, 6, date(2026, 11, 3))
    upsert = (
        "INSERT INTO yawmi.rest_days (id, weekday, effective_from) VALUES ($1, $2, $3)"
        " ON CONFLICT (user_id, effective_from) DO UPDATE SET weekday = EXCLUDED.weekday"
    )
    await migrated.execute(upsert, uuid.uuid4(), 1, date(2026, 11, 10))
    await migrated.execute(upsert, uuid.uuid4(), None, date(2026, 11, 10))
    rows = await migrated.fetch(
        "SELECT weekday, effective_from FROM yawmi.rest_days ORDER BY effective_from"
    )
    assert [(r["weekday"], r["effective_from"]) for r in rows] == [
        (6, date(2026, 11, 3)),
        (None, date(2026, 11, 10)),
    ]


@needs_db
async def test_deletion_and_backup_roles_hold_their_grants(migrated: asyncpg.Connection) -> None:
    for table in ("rest_days", "achievements"):
        for role, privilege in (
            ("yawmi_account_delete", "DELETE"),
            ("yawmi_backup", "SELECT"),
        ):
            assert await migrated.fetchval(
                "SELECT has_table_privilege($1, $2, $3)", role, f"yawmi.{table}", privilege
            ), (role, table, privilege)
        assert not await migrated.fetchval(
            "SELECT has_table_privilege('yawmi_api', $1, 'SELECT')", f"yawmi.{table}"
        )


@needs_db
async def test_down_then_up_on_a_populated_database(
    migrated: asyncpg.Connection, api_pw: str
) -> None:
    await insert_habit(migrated)
    await add_rest(migrated, 6, date(2026, 11, 3))
    await add_milestone(migrated, "h1", "week", date(2026, 11, 7))
    down_sql = (MIGRATIONS_DIR / "down" / "0024_down.sql").read_text(encoding="utf-8")
    await migrated.execute(down_sql)
    for table in ("rest_days", "achievements"):
        assert await migrated.fetchval("SELECT to_regclass($1)", f"yawmi.{table}") is None
    assert (
        await migrated.fetchval(
            "SELECT count(*) FROM yawmi.schema_migrations WHERE filename = $1", UP
        )
        == 0
    )
    assert await migrated.fetchval("SELECT count(*) FROM yawmi.habits") == 1  # older rows stay
    await migrated.execute(down_sql)  # safe to run twice
    assert DSN
    assert await migrate(DSN, {"yawmi_api_pw": api_pw}) == [UP]
    assert await migrated.fetchval("SELECT count(*) FROM yawmi.rest_days") == 0
    await add_rest(migrated, None, date(2026, 11, 3))


@needs_db
async def test_the_store_keeps_first_dates_and_replaces_a_same_day_change(
    migrated: asyncpg.Connection,
) -> None:
    """`AsyncpgKeptStore`'s own statements, as the tenant role."""
    await insert_habit(migrated)  # a milestone names a habit of its user
    await as_user(migrated)
    store = AsyncpgKeptStore(migrated)
    first = uuid.uuid4()
    await store.set_rest(first, 6, date(2026, 11, 3))
    await store.set_rest(uuid.uuid4(), 1, date(2026, 11, 10))
    await store.set_rest(uuid.uuid4(), None, date(2026, 11, 10))
    # a replayed id, on another day or the same one, changes nothing (and is no primary key error)
    await store.set_rest(first, 2, date(2026, 11, 12))
    await store.set_rest(first, 2, date(2026, 11, 3))
    assert await store.rest_changes() == [
        RestChange(6, date(2026, 11, 3)),
        RestChange(None, date(2026, 11, 10)),
    ]
    # when the change of a day was last written: none for a day without one, later once replaced
    assert await store.rest_written_at(date(2026, 11, 4)) is None
    written = await store.rest_written_at(date(2026, 11, 10))
    assert written is not None and written.tzinfo is not None
    await migrated.execute("SELECT pg_sleep(0.01)")
    await store.set_rest(uuid.uuid4(), 3, date(2026, 11, 10))
    rewritten = await store.rest_written_at(date(2026, 11, 10))
    assert rewritten is not None and rewritten > written
    await store.set_rest(uuid.uuid4(), None, date(2026, 11, 10))
    await store.keep([Earned("h1", "week", date(2026, 11, 7))])
    await store.keep(
        [Earned("h1", "week", date(2026, 11, 9)), Earned("h1", "return", date(2026, 11, 2))]
    )
    await store.keep([Earned("h1", "return", date(2026, 11, 20))])
    await store.keep([Earned("h1", "return", date(2026, 11, 2))])
    await store.keep([])
    assert await store.earned() == [
        Earned("h1", "return", date(2026, 11, 2)),
        Earned("h1", "week", date(2026, 11, 7)),
        Earned("h1", "return", date(2026, 11, 20)),
    ]
