"""W2: the product owner is an ordinary user. `yawmi-admin link-user --user <supabase uuid>` is the
only way the reserved owner row is linked to a real account: one transaction, on the in-memory
store and on Postgres through a real `yawmi_api` login, and end to end through `admin.main`.

`--user` of this command is the Supabase user id (the `sub`), the one the account was made with;
the other commands take the id `yawmi-admin users` prints.
"""

import asyncio
import os
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import asyncpg
import pytest
from api_harness import open_api_login, open_pool
from owned_rows import SEED, seed_row

from yawmi import admin
from yawmi import settings as settings_module
from yawmi.auth.deps import StaleAccount
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import (
    OWNED_TABLES,
    AsyncpgUsersStore,
    InMemoryUsersStore,
    LinkRefused,
    UsersStore,
)
from yawmi.db.pool import get_pool
from yawmi.db.tenant import OWNER_ID

PREFIX = "w2-link-"
CODE_PREFIX = "w2link"
EMAIL = "person@example.test"


# ---------------------------------------------------------------------------
# Backends
# ---------------------------------------------------------------------------


class MemoryBackend:
    kind = "memory"

    def __init__(self) -> None:
        self.devices = InMemoryDeviceStore()
        self._data: set[UUID] = set()
        self.users: UsersStore = InMemoryUsersStore(
            devices=self.devices, has_data=self._data.__contains__
        )

    async def account(self, email: str | None = EMAIL) -> tuple[UUID, UUID]:
        sub = uuid4()
        user = await self.users.ensure(sub, email)
        return sub, user.id

    async def device(self, user_id: UUID) -> UUID:
        return await self.devices.create_device(PREFIX + "d", "web", "hash", user_id)

    async def pairing_code(self, user_id: UUID) -> str:
        code = CODE_PREFIX + secrets.token_hex(4)
        from datetime import UTC, datetime, timedelta

        await self.devices.add_pairing_code(
            code, "web", datetime.now(UTC) + timedelta(minutes=10), user_id
        )
        return code

    async def give_data(self, user_id: UUID, table: str = "user_settings") -> None:
        self._data.add(user_id)

    async def used_pairing_code(self, user_id: UUID) -> None:
        code = await self.pairing_code(user_id)
        assert await self.devices.consume_pairing_code(code) is not None

    async def disable(self, user_id: UUID) -> None:
        self.users.set_status(user_id, "disabled")  # type: ignore[attr-defined]

    async def link_owner_elsewhere(self) -> UUID:
        other = uuid4()
        self.users._subs[other] = OWNER_ID  # type: ignore[attr-defined]
        return other

    async def owner(self) -> dict[str, Any]:
        owner = await self.users.get(OWNER_ID)
        assert owner is not None
        sub = self.users.auth_sub_of(OWNER_ID)  # type: ignore[attr-defined]
        return {"auth_sub": sub, "email": owner.email}

    async def exists(self, user_id: UUID) -> bool:
        return await self.users.get(user_id) is not None

    async def device_state(self, device_id: UUID) -> tuple[UUID, bool]:
        device = await self.devices.get_device(device_id)
        assert device is not None
        return device.user_id, device.revoked_at is not None


class PostgresBackend:
    kind = "postgres"

    def __init__(self, fixtures: asyncpg.Pool) -> None:
        self.fixtures = fixtures  # superuser: scenes and cleanup only
        pool = get_pool()  # a real yawmi_api login
        self.devices = AsyncpgDeviceStore(pool)
        self.users: UsersStore = AsyncpgUsersStore(pool)
        self.uids: list[UUID] = []
        self.subs: list[UUID] = []

    async def account(self, email: str | None = EMAIL) -> tuple[UUID, UUID]:
        sub = uuid4()
        self.subs.append(sub)
        user = await self.users.ensure(sub, email)
        self.uids.append(user.id)
        return sub, user.id

    async def device(self, user_id: UUID) -> UUID:
        return await self.devices.create_device(PREFIX + "d", "web", "hash", user_id)

    async def pairing_code(self, user_id: UUID) -> str:
        from datetime import UTC, datetime, timedelta

        code = CODE_PREFIX + secrets.token_hex(4)
        await self.devices.add_pairing_code(
            code, "web", datetime.now(UTC) + timedelta(minutes=10), user_id
        )
        return code

    async def give_data(self, user_id: UUID, table: str = "user_settings") -> None:
        await seed_row(self.fixtures, table, user_id)

    async def used_pairing_code(self, user_id: UUID) -> None:
        code = await self.pairing_code(user_id)
        assert await self.devices.consume_pairing_code(code) is not None

    async def disable(self, user_id: UUID) -> None:
        await self.fixtures.execute("UPDATE yawmi.users SET status='disabled' WHERE id=$1", user_id)

    async def link_owner_elsewhere(self) -> UUID:
        other = uuid4()
        self.subs.append(other)
        await self.fixtures.execute(
            "UPDATE yawmi.users SET auth_sub=$2, email='x@example.test' WHERE id=$1",
            OWNER_ID,
            other,
        )
        return other

    async def owner(self) -> dict[str, Any]:
        row = await self.fixtures.fetchrow(
            "SELECT auth_sub, email, claimed_at FROM yawmi.users WHERE id=$1", OWNER_ID
        )
        return dict(row)

    async def exists(self, user_id: UUID) -> bool:
        return bool(
            await self.fixtures.fetchval("SELECT count(*) FROM yawmi.users WHERE id=$1", user_id)
        )

    async def device_state(self, device_id: UUID) -> tuple[UUID, bool]:
        row = await self.fixtures.fetchrow(
            "SELECT user_id, revoked_at IS NOT NULL AS revoked, refresh_hash FROM yawmi.devices"
            " WHERE id=$1",
            device_id,
        )
        assert row["refresh_hash"] is None or not row["revoked"]
        return row["user_id"], row["revoked"]

    async def cleanup(self) -> None:
        db = self.fixtures
        for name in ("w2_boom", "w2_race"):
            await db.execute(f"DROP TRIGGER IF EXISTS {name} ON yawmi.users")
            await db.execute(f"DROP FUNCTION IF EXISTS yawmi.{name}()")
        async with db.acquire() as conn, conn.transaction():
            await conn.execute("SET LOCAL session_replication_role = replica")
            for table in OWNED_TABLES:
                await conn.execute(
                    f"DELETE FROM yawmi.{table} WHERE user_id = ANY($1::uuid[])", self.uids
                )
            await conn.execute(
                "DELETE FROM yawmi.owner_claims WHERE user_id = ANY($1::uuid[]) OR user_id = $2",
                self.uids,
                OWNER_ID,
            )
            await conn.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", PREFIX + "%")
            await conn.execute(
                "DELETE FROM yawmi.pairing_codes WHERE code LIKE $1", CODE_PREFIX + "%"
            )
            await conn.execute(
                "DELETE FROM yawmi.users WHERE id = ANY($1::uuid[]) AND NOT is_owner", self.uids
            )
            await conn.execute(
                "UPDATE yawmi.users SET auth_sub=NULL, email=NULL, claimed_at=NULL WHERE id=$1",
                OWNER_ID,
            )


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Any]:
    if request.param == "memory":
        yield MemoryBackend()
        return
    async with open_pool() as fixtures, open_api_login():
        pg = PostgresBackend(fixtures)
        await pg.cleanup()
        try:
            yield pg
        finally:
            await pg.cleanup()


@pytest.fixture
async def pg() -> AsyncIterator[PostgresBackend]:
    async with open_pool() as fixtures, open_api_login():
        backend = PostgresBackend(fixtures)
        await backend.cleanup()
        try:
            yield backend
        finally:
            await backend.cleanup()


# ---------------------------------------------------------------------------
# The store
# ---------------------------------------------------------------------------


async def test_link_user_binds_the_sub_to_the_owner_row_and_drops_the_empty_account(
    backend: Any,
) -> None:
    sub, uid = await backend.account("owner@example.test")
    result = await backend.users.link_user(sub)
    assert result.outcome == "linked"
    owner = await backend.owner()
    assert owner["auth_sub"] == sub
    assert owner["email"] == "owner@example.test"
    assert not await backend.exists(uid)
    found = await backend.users.find_by_sub(sub)
    assert found is not None and found.id == OWNER_ID and found.is_owner


async def test_link_user_moves_the_devices_and_revokes_them(backend: Any) -> None:
    sub, uid = await backend.account()
    first, second = await backend.device(uid), await backend.device(uid)
    result = await backend.users.link_user(sub)
    assert result.plan is not None and result.plan.devices == 2
    for device_id in (first, second):
        assert await backend.device_state(device_id) == (OWNER_ID, True)


async def test_link_user_expires_and_moves_the_unused_pairing_codes(backend: Any) -> None:
    sub, uid = await backend.account()
    code = await backend.pairing_code(uid)
    result = await backend.users.link_user(sub)
    assert result.plan is not None and result.plan.pairing_codes == 1
    assert await backend.devices.consume_pairing_code(code) is None  # expired at once


async def test_link_user_refuses_a_sub_with_no_account(backend: Any) -> None:
    with pytest.raises(LinkRefused) as refused:
        await backend.users.link_user(uuid4())
    assert refused.value.reason == "not_found"
    assert (await backend.owner())["auth_sub"] is None


async def test_link_user_refuses_when_the_owner_row_is_linked_to_another_account(
    backend: Any,
) -> None:
    sub, uid = await backend.account()
    device_id = await backend.device(uid)
    other = await backend.link_owner_elsewhere()
    with pytest.raises(LinkRefused) as refused:
        await backend.users.link_user(sub)
    assert refused.value.reason == "owner_linked"
    assert await backend.exists(uid)
    assert await backend.device_state(device_id) == (uid, False)
    assert (await backend.owner())["auth_sub"] == other


async def test_link_user_refuses_a_disabled_account(backend: Any) -> None:
    sub, uid = await backend.account()
    await backend.disable(uid)
    with pytest.raises(LinkRefused) as refused:
        await backend.users.link_user(sub)
    assert refused.value.reason == "disabled"
    assert await backend.exists(uid)
    assert (await backend.owner())["auth_sub"] is None


async def test_link_user_refuses_an_account_that_has_data(backend: Any) -> None:
    sub, uid = await backend.account()
    device_id = await backend.device(uid)
    await backend.give_data(uid)
    with pytest.raises(LinkRefused) as refused:
        await backend.users.link_user(sub)
    assert refused.value.reason == "has_data"
    assert await backend.exists(uid)
    assert await backend.device_state(device_id) == (uid, False)
    assert (await backend.owner())["auth_sub"] is None


@pytest.mark.parametrize("table", OWNED_TABLES)
async def test_a_single_row_in_any_owned_table_refuses_the_link(
    pg: PostgresBackend, table: str
) -> None:
    sub, uid = await pg.account()
    await pg.give_data(uid, table)
    with pytest.raises(LinkRefused) as refused:
        await pg.users.link_user(sub)
    assert refused.value.reason == "has_data"
    assert refused.value.tables == (table,)  # the operator learns which table, never a row
    assert await pg.exists(uid)
    assert (await pg.owner())["auth_sub"] is None


async def test_the_plan_counts_are_the_same_in_a_dry_run_and_the_real_run_on_both_stores(
    backend: Any,
) -> None:
    """One live device, one revoked, one unused pairing code and one already used: a dry run and
    the real run report the same numbers, and the used code is not counted (nothing to expire)."""
    sub, uid = await backend.account("owner@example.test")
    await backend.device(uid)
    revoked = await backend.device(uid)
    await backend.devices.revoke(revoked)
    await backend.pairing_code(uid)
    await backend.used_pairing_code(uid)
    dry = await backend.users.link_user(sub, dry_run=True)
    real = await backend.users.link_user(sub)
    assert dry.plan is not None and real.plan is not None
    assert (real.plan.devices, real.plan.active_devices, real.plan.pairing_codes) == (2, 1, 1)
    assert dry.plan == real.plan


async def test_the_plan_names_the_account_by_email_and_creation_time(backend: Any) -> None:
    sub, _ = await backend.account("owner@example.test")
    result = await backend.users.link_user(sub, dry_run=True)
    assert result.plan is not None
    assert result.plan.email == "owner@example.test"
    assert result.plan.created_at is not None


async def test_a_failing_rollback_does_not_mask_the_refusal(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Transaction:
        async def start(self) -> None: ...

        async def rollback(self) -> None:
            raise ConnectionResetError("rollback failed")

        async def commit(self) -> None: ...

    class Connection:
        def transaction(self) -> Transaction:
            return Transaction()

    class Pool:
        @asynccontextmanager
        async def acquire(self) -> AsyncIterator[Connection]:
            yield Connection()

    async def refuse(conn: Any, sub: UUID) -> None:
        raise LinkRefused("not_found")

    monkeypatch.setattr(AsyncpgUsersStore, "_link", staticmethod(refuse))
    store = AsyncpgUsersStore(Pool())  # type: ignore[arg-type]
    with pytest.raises(LinkRefused) as refused:
        await store.link_user(uuid4())
    assert refused.value.reason == "not_found"


def test_every_owned_table_has_a_seed_row() -> None:
    assert set(SEED) == set(OWNED_TABLES)


async def test_a_second_run_after_success_changes_nothing_and_says_so(backend: Any) -> None:
    sub, _ = await backend.account("owner@example.test")
    await backend.users.link_user(sub)
    before = await backend.owner()
    again = await backend.users.link_user(sub)
    assert again.outcome == "already_linked" and again.plan is None
    assert await backend.owner() == before


async def test_dry_run_reports_the_counts_and_changes_nothing(backend: Any) -> None:
    sub, uid = await backend.account()
    device_id = await backend.device(uid)
    code = await backend.pairing_code(uid)
    result = await backend.users.link_user(sub, dry_run=True)
    assert result.outcome == "dry_run"
    assert result.plan is not None
    assert (result.plan.devices, result.plan.active_devices, result.plan.pairing_codes) == (1, 1, 1)
    assert result.plan.user_id == uid
    assert await backend.exists(uid)
    assert await backend.device_state(device_id) == (uid, False)
    assert (await backend.owner())["auth_sub"] is None
    assert await backend.devices.consume_pairing_code(code) is not None  # still live
    assert (await backend.users.link_user(sub)).outcome == "linked"  # and the real run still works


async def test_dry_run_refuses_what_the_real_run_refuses(backend: Any) -> None:
    sub, uid = await backend.account()
    await backend.give_data(uid)
    with pytest.raises(LinkRefused) as refused:
        await backend.users.link_user(sub, dry_run=True)
    assert refused.value.reason == "has_data"


async def test_link_user_hands_a_stale_claim_row_of_the_account_to_the_owner(
    pg: PostgresBackend,
) -> None:
    """An old code issued for the account (the removed flow) must not block dropping the account:
    its row, kept as data, now names the owner."""
    sub, uid = await pg.account()
    await pg.fixtures.execute(
        "INSERT INTO yawmi.owner_claims (code_hash, user_id, expires_at)"
        " VALUES ($1, $2, now() + interval '1 hour')",
        "w2-" + secrets.token_hex(8),
        uid,
    )
    result = await pg.users.link_user(sub)
    assert result.plan is not None and result.plan.claim_rows == 1
    owners = await pg.fixtures.fetchval(
        "SELECT count(*) FROM yawmi.owner_claims WHERE user_id = $1", OWNER_ID
    )
    assert owners == 1
    assert not await pg.exists(uid)


async def test_link_user_is_atomic_when_its_last_step_fails(pg: PostgresBackend) -> None:
    sub, uid = await pg.account()
    device_id = await pg.device(uid)
    await pg.fixtures.execute(
        """
        CREATE FUNCTION yawmi.w2_boom() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$;
        CREATE TRIGGER w2_boom BEFORE UPDATE ON yawmi.users
        FOR EACH ROW WHEN (NEW.is_owner) EXECUTE FUNCTION yawmi.w2_boom();
        """
    )
    with pytest.raises(asyncpg.PostgresError):
        await pg.users.link_user(sub)
    assert await pg.exists(uid)  # the account was not deleted
    assert await pg.device_state(device_id) == (uid, False)  # the device was not moved
    assert (await pg.owner())["auth_sub"] is None


async def test_a_lost_race_is_a_stale_account_that_names_no_identity(pg: PostgresBackend) -> None:
    sub, _ = await pg.account()
    await pg.fixtures.execute(
        f"""
        CREATE FUNCTION yawmi.w2_race() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
        AS $$ BEGIN RAISE unique_violation USING MESSAGE = 'duplicate key value',
          DETAIL = 'Key (auth_sub)=({sub}) already exists.'; END $$;
        CREATE TRIGGER w2_race BEFORE UPDATE ON yawmi.users
        FOR EACH ROW WHEN (NEW.is_owner) EXECUTE FUNCTION yawmi.w2_race();
        """
    )
    with pytest.raises(StaleAccount) as raised:
        await pg.users.link_user(sub)
    assert str(sub) not in repr(raised.value) and raised.value.__cause__ is None


# ---------------------------------------------------------------------------
# The command, end to end on Postgres
# ---------------------------------------------------------------------------


@pytest.fixture
def cli_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """`yawmi-admin` as the operator runs it: a `yawmi_api` login, through `YAWMI_DATABASE_URL`."""
    target = urlsplit(os.environ["TEST_DATABASE_URL"])
    monkeypatch.setenv(
        "YAWMI_DATABASE_URL",
        f"postgresql://yawmi_api@{target.hostname}:{target.port or 5432}{target.path}",
    )
    monkeypatch.setenv("YAWMI_JWT_SECRET", secrets.token_urlsafe(32))
    settings_module.settings.cache_clear()
    yield
    settings_module.settings.cache_clear()


async def run_cli(*argv: str) -> int:
    return await asyncio.to_thread(admin.main, list(argv))


async def test_cli_link_user_links_the_owner_row_in_one_run(
    pg: PostgresBackend, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    sub, uid = await pg.account("owner@example.test")
    await pg.device(uid)
    assert await run_cli("link-user", "--user", str(sub)) == 0
    out = capsys.readouterr()
    assert "رُبط حساب المالك" in out.out
    assert str(sub) not in out.out + out.err  # the Supabase id is never echoed
    assert (await pg.owner())["auth_sub"] == sub
    assert not await pg.exists(uid)


async def test_cli_link_user_dry_run_prints_the_counts_and_changes_nothing(
    pg: PostgresBackend, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    sub, uid = await pg.account()
    await pg.device(uid)
    await pg.pairing_code(uid)
    assert await run_cli("link-user", "--user", str(sub), "--dry-run") == 0
    out = capsys.readouterr().out
    assert "تشغيل تجريبي" in out
    assert "devices=1" in out and "pairing_codes=1" in out and "claim_rows=0" in out
    assert EMAIL in out and "created_at=" in out  # which account it is, never a secret
    assert str(sub) not in out
    assert (await pg.owner())["auth_sub"] is None
    assert await pg.exists(uid)


async def test_cli_link_user_second_run_is_a_clear_no_op(
    pg: PostgresBackend, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    sub, _ = await pg.account()
    assert await run_cli("link-user", "--user", str(sub)) == 0
    capsys.readouterr()
    assert await run_cli("link-user", "--user", str(sub)) == 0
    assert "مربوط بهذا الحساب من قبل" in capsys.readouterr().out


async def test_cli_link_user_refusals_exit_one_with_an_arabic_reason(
    pg: PostgresBackend, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    assert await run_cli("link-user", "--user", str(uuid4())) == 1
    err = capsys.readouterr().err
    assert "معرّف Supabase" in err  # says which id the command takes
    sub, uid = await pg.account()
    await pg.give_data(uid, "habits")
    assert await run_cli("link-user", "--user", str(sub)) == 1
    err = capsys.readouterr().err
    assert "habits" in err and str(sub) not in err
    assert (await pg.owner())["auth_sub"] is None


async def test_cli_a_lost_race_prints_the_class_name_only(
    pg: PostgresBackend, cli_env: None, capsys: pytest.CaptureFixture[str]
) -> None:
    sub, _ = await pg.account("racer@example.test")
    await pg.fixtures.execute(
        f"""
        CREATE FUNCTION yawmi.w2_race() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
        AS $$ BEGIN RAISE unique_violation USING MESSAGE = 'duplicate key value',
          DETAIL = 'Key (auth_sub)=({sub}) already exists.'; END $$;
        CREATE TRIGGER w2_race BEFORE UPDATE ON yawmi.users
        FOR EACH ROW WHEN (NEW.is_owner) EXECUTE FUNCTION yawmi.w2_race();
        """
    )
    assert await run_cli("link-user", "--user", str(sub)) == 1
    out = capsys.readouterr()
    for secret in (str(sub), "racer@example.test"):
        assert secret not in out.out + out.err


# ---------------------------------------------------------------------------
# The RUNBOOK step that runs the command
# ---------------------------------------------------------------------------


def test_the_runbook_step_drains_the_old_app_first_and_says_the_owner_signs_in_again() -> None:
    """The pre-accounts browser store is not migrated (W2 decision): the old paired app sends
    everything while it still can, then the upgrade, then `link-user`."""
    from pathlib import Path

    runbook = (Path(__file__).resolve().parents[2] / "deploy" / "RUNBOOK.md").read_text(
        encoding="utf-8"
    )
    step = runbook.split("**9ب", 1)[1].split("## الخطوة 10", 1)[0]
    assert step.index("قبل الترقية") < step.index("link-user")
    assert "المتصفح القديم" in step and "يرسل كل ما فيه" in step
    assert "يدخل المالك من جديد" in step and "أجهزة الحساب الفارغ" in step
