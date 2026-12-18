"""`yawmi-admin` and the asyncpg-backed `DeviceStore`: the SQL-free parts only.

The SQL itself is NOT exercised here (no Postgres locally): these tests cover code generation,
the CLI parser, row mapping, command-tag parsing and the wiring between store methods and the
pool. The statements are checked against a real database only once the schema (task 3) is loaded.
"""

import argparse
from datetime import UTC, datetime, timedelta
from typing import Any, Self
from uuid import UUID, uuid4

import pytest

from yawmi import admin
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore, affected_rows, device_from_row
from yawmi.auth.tokens import REFRESH_REUSE_GRACE, AuthError, verify_access
from yawmi.auth.users import InMemoryUsersStore
from yawmi.db.tenant import OWNER_ID
from yawmi.settings import Settings

NOW = datetime(2026, 11, 10, 9, 0, tzinfo=UTC)


# --- admin: code generation --------------------------------------------------------------------


def test_generate_code_is_eight_digits() -> None:
    for _ in range(50):
        code = admin.generate_code()
        assert len(code) == 8
        assert code.isascii()
        assert code.isdigit()


def test_generate_code_keeps_leading_zeros(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(admin.secrets, "randbelow", lambda _n: 5)
    assert admin.generate_code() == "00000005"


async def test_issue_pairing_code_is_valid_for_ten_minutes() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    code = await admin.issue_pairing_code(store, "watch", user_id=OWNER_ID, now=NOW)
    assert admin.CODE_TTL == timedelta(minutes=10)

    # still valid just before the ten minutes are over, and bound to the requested kind
    store.clock = lambda: NOW + timedelta(minutes=9, seconds=59)
    consumed = await store.consume_pairing_code(code)
    assert consumed is not None
    assert consumed.kind == "watch"
    assert consumed.expires_at == NOW + timedelta(minutes=10)


async def test_issued_pairing_code_expires_after_ten_minutes() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    code = await admin.issue_pairing_code(store, "iphone", user_id=OWNER_ID, now=NOW)
    store.clock = lambda: NOW + timedelta(minutes=10, seconds=1)
    assert await store.consume_pairing_code(code) is None


async def test_issue_pairing_code_retries_on_collision(monkeypatch: pytest.MonkeyPatch) -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    assert await store.add_pairing_code("11111111", "iphone", NOW + timedelta(minutes=5))
    draws = iter(["11111111", "11111111", "22222222"])
    monkeypatch.setattr(admin, "generate_code", lambda: next(draws))
    assert await admin.issue_pairing_code(store, "web", user_id=OWNER_ID, now=NOW) == "22222222"


async def test_issue_pairing_code_gives_up_after_too_many_collisions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    assert await store.add_pairing_code("11111111", "iphone", NOW + timedelta(minutes=5))
    monkeypatch.setattr(admin, "generate_code", lambda: "11111111")
    with pytest.raises(RuntimeError):
        await admin.issue_pairing_code(store, "web", user_id=OWNER_ID, now=NOW)


async def test_issue_pairing_code_rejects_service_kind() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    with pytest.raises(ValueError):
        await admin.issue_pairing_code(store, "service", user_id=OWNER_ID, now=NOW)


# --- admin: CLI --------------------------------------------------------------------------------


def test_parser_accepts_the_three_pairable_kinds() -> None:
    parser = admin.build_parser()
    for kind in ("iphone", "watch", "web"):
        args = parser.parse_args(["pair-code", "--kind", kind])
        assert args.command == "pair-code"
        assert args.kind == kind


@pytest.mark.parametrize(
    "argv",
    [["pair-code", "--kind", "service"], ["pair-code", "--kind", "toaster"], ["pair-code"], []],
)
def test_parser_rejects_bad_arguments(argv: list[str]) -> None:
    parser = admin.build_parser()
    with pytest.raises(SystemExit) as exc:
        parser.parse_args(argv)
    assert exc.value.code == 2


def test_parser_is_an_argparse_parser() -> None:
    assert isinstance(admin.build_parser(), argparse.ArgumentParser)


def test_parser_pair_code_takes_a_user_and_has_no_default() -> None:
    parser = admin.build_parser()
    assert parser.parse_args(["pair-code", "--kind", "web"]).user is None  # main refuses it
    user_id = uuid4()
    args = parser.parse_args(["pair-code", "--kind", "web", "--user", str(user_id)])
    assert args.user == user_id


def test_parser_pair_code_rejects_a_user_that_is_not_a_uuid() -> None:
    with pytest.raises(SystemExit) as exc:
        admin.build_parser().parse_args(["pair-code", "--kind", "web", "--user", "someone"])
    assert exc.value.code == 2


async def test_issue_pairing_code_binds_the_code_to_its_user() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    user_id = uuid4()
    code = await admin.issue_pairing_code(store, "web", user_id=user_id, now=NOW)
    consumed = await store.consume_pairing_code(code)
    assert consumed is not None and consumed.user_id == user_id


async def test_issue_pairing_code_needs_a_user_and_never_defaults_to_the_owner() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    with pytest.raises(TypeError):
        await admin.issue_pairing_code(store, "web", now=NOW)  # type: ignore[call-arg]


# --- pg store: row mapping and command tags ----------------------------------------------------


def test_device_from_row_maps_all_columns() -> None:
    device_id = uuid4()
    row = {
        "id": device_id,
        "name": "ساعة",
        "kind": "watch",
        "refresh_hash": "ab" * 32,
        "paired_at": NOW,
        "revoked_at": None,
        "user_id": OWNER_ID,
    }
    device = device_from_row(row)
    assert device.user_id == OWNER_ID
    assert device.id == device_id
    assert device.name == "ساعة"
    assert device.kind == "watch"
    assert device.refresh_hash == "ab" * 32
    assert device.paired_at == NOW
    assert device.revoked_at is None


@pytest.mark.parametrize(
    ("tag", "count"),
    [("UPDATE 1", 1), ("UPDATE 0", 0), ("INSERT 0 1", 1), ("INSERT 0 0", 0), ("DELETE 3", 3)],
)
def test_affected_rows_parses_command_tags(tag: str, count: int) -> None:
    assert affected_rows(tag) == count


# --- pg store: wiring to the pool (SQL text is not validated) ----------------------------------


class FakePool:
    """Records calls and answers with canned values; stands in for `asyncpg.Pool`."""

    def __init__(self, *, execute: str = "UPDATE 1", fetchrow: dict[str, Any] | None = None):
        self.calls: list[tuple[str, str, tuple[Any, ...]]] = []
        self._execute = execute
        self._fetchrow = fetchrow

    async def execute(self, sql: str, *args: Any) -> str:
        self.calls.append(("execute", sql, args))
        return self._execute

    async def fetchrow(self, sql: str, *args: Any) -> dict[str, Any] | None:
        self.calls.append(("fetchrow", sql, args))
        return self._fetchrow

    async def fetchval(self, sql: str, *args: Any) -> Any:
        self.calls.append(("fetchval", sql, args))
        return None if self._fetchrow is None else next(iter(self._fetchrow.values()))

    def acquire(self) -> "FakePool":
        """`async with pool.acquire() as conn`: the fake is its own connection."""
        return self

    def transaction(self) -> "FakePool":
        return self

    async def __aenter__(self) -> Self:
        self.calls.append(("begin", "", ()))
        return self

    async def __aexit__(self, *exc: object) -> None:
        self.calls.append(("end", "", ()))


async def test_pg_rotate_refresh_reports_whether_a_row_changed() -> None:
    device_id = uuid4()
    hit = FakePool(execute="UPDATE 1")
    ttl = timedelta(days=90)
    assert (
        await AsyncpgDeviceStore(hit).rotate_refresh(device_id, "old", "new", max_age=ttl) is True
    )  # type: ignore[arg-type]
    assert hit.calls[0][2] == (device_id, "old", "new", ttl)
    assert "refresh_rotated_at > now() - $4::interval" in hit.calls[0][1]
    assert "refresh_rotated_at = now()" in hit.calls[0][1]
    assert "prev_refresh_hash = refresh_hash" in hit.calls[0][1]  # the replaced hash is kept
    miss = FakePool(execute="UPDATE 0")
    assert (
        await AsyncpgDeviceStore(miss).rotate_refresh(device_id, "old", "new", max_age=ttl) is False
    )  # type: ignore[arg-type]
    # a miss then tries the grace (D-186: the previous token, its successor current, inside the
    # grace) and then checks for reuse (C-27), in one transaction
    kinds = [c[0] for c in miss.calls]
    assert kinds == ["execute", "begin", "begin", "fetchrow", "fetchval", "end", "end"]
    _, sql, args = miss.calls[3]
    assert args == (device_id, "old", "new", REFRESH_REUSE_GRACE)
    assert "prev_refresh_hash = $2 AND refresh_hash = $3" in sql  # its own successor, nothing else
    assert "refresh_rotated_at > now() - $4::interval" in sql  # inside the grace
    assert "SET refresh_rotated_at = refresh_rotated_at - $4::interval" in sql  # spent: once
    _, sql, args = miss.calls[4]
    assert args == (device_id, "old", REFRESH_REUSE_GRACE)
    assert "prev_refresh_hash = $2" in sql  # exactly the rotated token, never any wrong one
    # the grace accepted: the route hands the successor out again, nothing is revoked
    replay = FakePool(execute="UPDATE 0", fetchrow={"rotated_at": NOW, "at": NOW})
    assert (
        await AsyncpgDeviceStore(replay).rotate_refresh(device_id, "old", "new", max_age=ttl)
        is True
    )  # type: ignore[arg-type]
    assert [c[0] for c in replay.calls] == ["execute", "begin", "begin", "fetchrow", "end", "end"]
    assert "refresh_hash <> $2" not in sql
    assert "kind <> 'service'" in sql


async def test_pg_revoke_reports_whether_the_device_exists() -> None:
    device_id = uuid4()
    assert await AsyncpgDeviceStore(FakePool(execute="UPDATE 1")).revoke(device_id) is True  # type: ignore[arg-type]
    assert await AsyncpgDeviceStore(FakePool(execute="UPDATE 0")).revoke(device_id) is False  # type: ignore[arg-type]


async def test_pg_revoke_deletes_the_devices_push_subscriptions_in_the_same_transaction() -> None:
    device_id = uuid4()
    pool = FakePool(execute="UPDATE 1", fetchrow={"user_id": OWNER_ID})
    await AsyncpgDeviceStore(pool).revoke(device_id)  # type: ignore[arg-type]
    kinds = [c[0] for c in pool.calls]
    assert kinds[0] == "begin" and kinds[-1] == "end"
    statements = [c for c in pool.calls if c[0] == "execute"]
    assert "UPDATE yawmi.devices" in statements[0][1]
    assert "set_config('yawmi.user_id'" in statements[1][1]  # the device's own user is the tenant
    assert "DELETE FROM yawmi.push_subscriptions WHERE device_id = $1" in statements[2][1]
    assert statements[2][2] == (device_id,)


async def test_pg_revoke_of_an_unknown_device_touches_nothing_else() -> None:
    pool = FakePool(execute="UPDATE 0", fetchrow=None)
    assert await AsyncpgDeviceStore(pool).revoke(uuid4()) is False  # type: ignore[arg-type]
    assert [c[0] for c in pool.calls if c[0] == "execute"] == ["execute"]  # the UPDATE only


async def test_pg_get_device_returns_none_when_missing_or_a_device_when_found() -> None:
    device_id = uuid4()
    assert await AsyncpgDeviceStore(FakePool(fetchrow=None)).get_device(device_id) is None  # type: ignore[arg-type]
    row = {
        "id": device_id,
        "name": "x",
        "kind": "web",
        "refresh_hash": None,
        "paired_at": NOW,
        "revoked_at": NOW,
        "user_id": OWNER_ID,
    }
    device = await AsyncpgDeviceStore(FakePool(fetchrow=row)).get_device(device_id)  # type: ignore[arg-type]
    assert device is not None
    assert device.revoked_at == NOW


async def test_pg_consume_pairing_code_maps_row_or_none() -> None:
    assert await AsyncpgDeviceStore(FakePool(fetchrow=None)).consume_pairing_code("1") is None  # type: ignore[arg-type]
    user_id = uuid4()
    row = {"code": "12345678", "kind": "iphone", "expires_at": NOW, "user_id": user_id}
    pool = FakePool(fetchrow=row)
    consumed = await AsyncpgDeviceStore(pool).consume_pairing_code("12345678")  # type: ignore[arg-type]
    assert consumed is not None
    assert (consumed.code, consumed.kind, consumed.expires_at) == ("12345678", "iphone", NOW)
    assert consumed.user_id == user_id
    assert pool.calls[0][2] == ("12345678",)
    assert "RETURNING code, kind, expires_at, user_id" in pool.calls[0][1]


async def test_pg_add_pairing_code_and_create_device_name_their_user() -> None:
    user_id = uuid4()
    pool = FakePool(execute="INSERT 0 1")
    store = AsyncpgDeviceStore(pool)  # type: ignore[arg-type]
    assert await store.add_pairing_code("1", "web", NOW, user_id)
    device_id = await store.create_device("Safari", "web", "h" * 64, user_id)
    assert pool.calls[0][2] == ("1", "web", NOW, user_id)
    assert pool.calls[1][2] == (device_id, "Safari", "web", "h" * 64, user_id)


async def test_pg_add_pairing_code_reports_whether_it_was_inserted() -> None:
    assert await AsyncpgDeviceStore(FakePool(execute="INSERT 0 1")).add_pairing_code(  # type: ignore[arg-type]
        "1", "web", NOW
    )
    assert not await AsyncpgDeviceStore(FakePool(execute="INSERT 0 0")).add_pairing_code(  # type: ignore[arg-type]
        "1", "web", NOW
    )


# --- admin: service-token ----------------------------------------------------------------------

SECRET = "t" * 40


async def test_issue_service_token_creates_a_service_device_and_signs_for_it() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    token = await admin.issue_service_token(
        store, "n8n", secret=SECRET, ttl_hours=2, user_id=OWNER_ID
    )

    claims = verify_access(token, SECRET)
    assert claims.kind == "service"
    device = await store.get_device(claims.sub)
    assert device is not None
    assert (device.name, device.kind, device.revoked_at) == ("n8n", "service", None)
    remaining = claims.exp - datetime.now(UTC)
    assert timedelta(hours=1, minutes=59) < remaining <= timedelta(hours=2)


async def test_service_token_carries_no_usable_refresh_token() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    token = await admin.issue_service_token(
        store, "n8n", secret=SECRET, ttl_hours=1, user_id=OWNER_ID
    )
    device_id = verify_access(token, SECRET).sub
    # nobody holds the raw refresh token, so no hash a client can present will ever rotate it
    for guess in ("", "x", "0" * 64):
        assert (
            await store.rotate_refresh(device_id, guess, "new", max_age=timedelta(days=90)) is False
        )


async def test_service_token_is_signed_with_the_given_secret_only() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    token = await admin.issue_service_token(
        store, "n8n", secret=SECRET, ttl_hours=1, user_id=OWNER_ID
    )
    with pytest.raises(AuthError):
        verify_access(token, "u" * 40)


async def test_two_service_tokens_are_two_devices() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    first = await admin.issue_service_token(
        store, "a", secret=SECRET, ttl_hours=1, user_id=OWNER_ID
    )
    second = await admin.issue_service_token(
        store, "b", secret=SECRET, ttl_hours=1, user_id=OWNER_ID
    )
    assert verify_access(first, SECRET).sub != verify_access(second, SECRET).sub


@pytest.mark.parametrize("name", ["", "   ", "x" * 101])
async def test_issue_service_token_rejects_a_bad_name(name: str) -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    with pytest.raises(ValueError):
        await admin.issue_service_token(store, name, secret=SECRET, ttl_hours=1, user_id=OWNER_ID)


@pytest.mark.parametrize("hours", [0, -1, admin.MAX_SERVICE_TTL_HOURS + 1])
async def test_issue_service_token_rejects_a_bad_ttl(hours: int) -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    with pytest.raises(ValueError):
        await admin.issue_service_token(
            store, "n8n", secret=SECRET, ttl_hours=hours, user_id=OWNER_ID
        )


def test_parser_service_token_defaults_to_one_day() -> None:
    args = admin.build_parser().parse_args(
        ["service-token", "--name", "n8n", "--user", str(OWNER_ID)]
    )
    assert args.command == "service-token"
    assert args.name == "n8n"
    assert args.ttl_hours == 24  # R-handover M-8: no longer a year by default
    assert args.dry_run is False


def test_parser_service_token_accepts_ttl_and_dry_run() -> None:
    args = admin.build_parser().parse_args(
        [
            "service-token",
            "--name",
            "n8n",
            "--ttl-hours",
            "24",
            "--dry-run",
            "--user",
            str(OWNER_ID),
        ]
    )
    assert (args.ttl_hours, args.dry_run) == (24, True)


@pytest.mark.parametrize(
    "argv",
    [
        ["service-token"],
        ["service-token", "--name", "n8n", "--ttl-hours", "0"],
        ["service-token", "--name", "n8n", "--ttl-hours", "abc"],
        ["service-token", "--name", "n8n", "--ttl-hours", str(admin.MAX_SERVICE_TTL_HOURS + 1)],
    ],
)
def test_parser_service_token_rejects_bad_arguments(argv: list[str]) -> None:
    with pytest.raises(SystemExit) as exc:
        admin.build_parser().parse_args(argv)
    assert exc.value.code == 2


def _settings() -> Settings:
    return Settings(database_url="postgresql:///none", jwt_secret=SECRET)  # type: ignore[arg-type]


def test_main_service_token_dry_run_prints_exactly_one_line_with_the_token(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(admin, "settings", _settings)
    assert admin.main(["service-token", "--name", "n8n", "--dry-run", "--user", str(OWNER_ID)]) == 0
    out, err = capsys.readouterr()
    lines = out.splitlines()
    assert len(lines) == 1
    assert verify_access(lines[0], SECRET).kind == "service"
    assert "تجريبي" in err
    assert SECRET not in out + err


class ClosablePool(FakePool):
    def __init__(self) -> None:
        super().__init__(execute="INSERT 0 1")
        self.closed = False

    async def close(self) -> None:
        self.closed = True


def test_main_service_token_writes_one_service_device_row(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    pool = ClosablePool()

    async def fake_create_pool(dsn: str, **_: Any) -> ClosablePool:
        return pool

    monkeypatch.setattr(admin, "settings", _settings)
    monkeypatch.setattr(admin, "create_pool", fake_create_pool)
    assert (
        admin.main(["service-token", "--name", "n8n", "--ttl-hours", "5", "--user", str(OWNER_ID)])
        == 0
    )

    inserts = [call for call in pool.calls if "yawmi.devices" in call[1]]
    assert len(inserts) == 1
    device_id, name, kind, refresh_hash, user_id = inserts[0][2]
    assert user_id == OWNER_ID  # the device names the user the command was given
    assert (name, kind) == ("n8n", "service")
    assert len(refresh_hash) == 64  # a SHA-256 hex digest of a token nobody ever saw
    token = capsys.readouterr().out.strip()
    assert verify_access(token, SECRET).sub == device_id
    assert pool.closed


def test_main_service_token_failure_names_only_the_exception_class(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def boom(dsn: str, **_: Any) -> None:
        raise ConnectionRefusedError("detail-that-must-not-leak")

    monkeypatch.setattr(admin, "settings", _settings)
    monkeypatch.setattr(admin, "create_pool", boom)
    assert admin.main(["service-token", "--name", "n8n", "--user", str(OWNER_ID)]) == 1
    out, err = capsys.readouterr()
    assert out == ""
    assert "ConnectionRefusedError" in err
    assert "detail-that-must-not-leak" not in err


# --- admin: devices and revoke (I-2) -----------------------------------------------------------


async def _two_devices(store: InMemoryDeviceStore) -> tuple[Any, Any]:
    phone = await store.create_device("هاتف", "iphone", "f" * 64, OWNER_ID)
    web = await store.create_device("Safari", "web", "e" * 64, OWNER_ID)
    return phone, web


async def test_list_devices_never_carries_the_refresh_hash() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    phone, web = await _two_devices(store)
    listed = await store.list_devices()
    assert [d.id for d in listed] == [phone, web]
    assert not hasattr(listed[0], "refresh_hash")
    assert (listed[0].name, listed[0].kind, listed[0].paired_at, listed[0].revoked_at) == (
        "هاتف",
        "iphone",
        NOW,
        None,
    )


async def test_format_devices_prints_one_line_per_device_without_hashes() -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    phone, web = await _two_devices(store)
    await store.revoke(web)
    lines = admin.format_devices(await store.list_devices())
    assert len(lines) == 3  # a header and two rows
    # step T3 adds the user column (the listing holds every user's devices)
    assert lines[0].split("\t") == ["id", "name", "kind", "paired_at", "revoked_at", "user_id"]
    assert lines[1].split("\t") == [
        str(phone),
        "هاتف",
        "iphone",
        NOW.isoformat(),
        "-",
        str(OWNER_ID),
    ]
    assert lines[2].split("\t")[4] == NOW.isoformat()
    text = "\n".join(lines)
    assert "f" * 64 not in text and "e" * 64 not in text


FORGED_NAMES = [
    "x\n" + "00000000-0000-0000-0000-000000000000\tOwner iPhone\tiphone\t-\t-",
    "\x1b]52;c;AAAA\x07\x1b[2Kname",
    "\x9b2Jname",
    "Safari\u202eenohpi",
    "back\\slash\\n",
]


@pytest.mark.parametrize("name", FORGED_NAMES)
async def test_format_devices_escapes_every_name_onto_one_safe_line(name: str) -> None:
    store = InMemoryDeviceStore(clock=lambda: NOW)
    device_id = await store.create_device(name, "web", "f" * 64, OWNER_ID)  # as stored before S3
    lines = admin.format_devices(await store.list_devices())
    assert len(lines) == 2
    fields = lines[1].split("\t")
    assert len(fields) == 6 and fields[0] == str(device_id)
    assert fields[1].isprintable() and fields[1].isascii()
    assert fields[1] == admin.escaped(name)
    assert fields[1].encode().decode("unicode_escape") == name  # nothing is lost


def test_escaped_keeps_arabic_and_plain_text() -> None:
    assert admin.escaped("هاتف أحمد (2)") == "هاتف أحمد (2)"
    assert admin.escaped("a\tb") == "a\\tb"


async def test_revoke_device_revokes_and_drops_push_subscriptions() -> None:
    dropped: list[Any] = []
    store = InMemoryDeviceStore(clock=lambda: NOW, on_revoke=dropped.append)
    phone, _ = await _two_devices(store)
    assert await admin.revoke_device(store, phone) is True
    device = await store.get_device(phone)
    assert device is not None
    assert device.revoked_at == NOW
    assert device.refresh_hash is None
    assert dropped == [phone]
    assert await admin.revoke_device(store, uuid4()) is False


def test_parser_devices_and_revoke() -> None:
    parser = admin.build_parser()
    assert parser.parse_args(["devices"]).command == "devices"
    device_id = uuid4()
    args = parser.parse_args(["revoke", "--id", str(device_id)])
    assert (args.command, args.id) == ("revoke", device_id)


@pytest.mark.parametrize("argv", [["revoke"], ["revoke", "--id", "not-a-uuid"]])
def test_parser_revoke_rejects_bad_arguments(argv: list[str]) -> None:
    with pytest.raises(SystemExit) as exc:
        admin.build_parser().parse_args(argv)
    assert exc.value.code == 2


class ListingPool(ClosablePool):
    def __init__(self, rows: list[dict[str, Any]], execute: str = "UPDATE 1") -> None:
        super().__init__()
        self._rows = rows
        self._execute = execute

    async def fetch(self, sql: str, *args: Any) -> list[dict[str, Any]]:
        self.calls.append(("fetch", sql, args))
        return self._rows


def test_main_devices_lists_rows_and_never_selects_the_hash(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    device_id = uuid4()
    row = {
        "id": device_id,
        "name": "هاتف",
        "kind": "iphone",
        "paired_at": NOW,
        "revoked_at": None,
        "user_id": OWNER_ID,
    }
    pool = ListingPool([row])

    async def fake_create_pool(dsn: str, **_: Any) -> ListingPool:
        return pool

    monkeypatch.setattr(admin, "settings", _settings)
    monkeypatch.setattr(admin, "create_pool", fake_create_pool)
    assert admin.main(["devices"]) == 0
    out = capsys.readouterr().out.splitlines()
    assert out[1].startswith(f"{device_id}\tهاتف\tiphone\t")
    selects = [c for c in pool.calls if c[0] == "fetch"]
    assert len(selects) == 1
    assert "refresh_hash" not in selects[0][1]
    assert pool.closed


@pytest.mark.parametrize(("tag", "code"), [("UPDATE 1", 0), ("UPDATE 0", 1)])
def test_main_revoke_uses_the_same_transaction_as_the_route(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tag: str, code: int
) -> None:
    device_id = uuid4()
    pool = ListingPool([], execute=tag)
    pool._fetchrow = {"user_id": OWNER_ID} if code == 0 else None  # a known device, or not

    async def fake_create_pool(dsn: str, **_: Any) -> ListingPool:
        return pool

    monkeypatch.setattr(admin, "settings", _settings)
    monkeypatch.setattr(admin, "create_pool", fake_create_pool)
    assert admin.main(["revoke", "--id", str(device_id)]) == code
    statements = [c for c in pool.calls if c[0] == "execute"]
    assert "UPDATE yawmi.devices" in statements[0][1]
    if code == 0:
        assert "DELETE FROM yawmi.push_subscriptions" in statements[-1][1]
    else:
        assert len(statements) == 1  # an unknown device has no subscriptions to drop
    assert pool.calls[0][0] == "begin"
    out, err = capsys.readouterr()
    assert out == ""
    assert err.strip()
    assert pool.closed


# --- admin: users, and --user on every command that acts for a user (W2) ----------------------


async def _signed_in(users: InMemoryUsersStore, email: str = "owner@example.test") -> UUID:
    return (await users.ensure(uuid4(), email)).id


async def test_format_users_lists_id_and_escaped_email() -> None:
    users = InMemoryUsersStore(clock=lambda: NOW)
    user_id = await _signed_in(users, "a\x1b]0;evil\x07@example.test")
    lines = admin.format_users(await users.list_users())
    assert lines[0].split("\t") == ["id", "email", "is_owner", "status", "created_at"]
    assert len(lines) == 3  # the owner row and the new user
    row = next(line for line in lines if line.startswith(str(user_id)))
    assert "\x1b" not in row and "\\x1b" in row
    assert row.split("\t")[2:4] == ["no", "active"]
    owner = next(line for line in lines if line.startswith(str(OWNER_ID)))
    assert owner.split("\t")[1:3] == ["-", "yes"]


def test_parser_users() -> None:
    assert admin.build_parser().parse_args(["users"]).command == "users"


def test_main_users_lists_rows(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    user_id = uuid4()
    row = {
        "id": user_id,
        "email": "a@example.test",
        "is_owner": False,
        "status": "active",
        "created_at": NOW,
    }
    pool = ListingPool([row])

    async def fake_create_pool(dsn: str, **_: Any) -> ListingPool:
        return pool

    monkeypatch.setattr(admin, "settings", _settings)
    monkeypatch.setattr(admin, "create_pool", fake_create_pool)
    assert admin.main(["users"]) == 0
    out = capsys.readouterr().out.splitlines()
    assert out[1] == f"{user_id}\ta@example.test\tno\tactive\t{NOW.isoformat()}"
    assert pool.closed


# --- admin: no command acts for the owner by default (W2) ---------------------------------------

# The commands that list everything or name a device by its own id take no user.
NO_USER = {
    "users",
    "devices",
    "revoke",
    "finish-deletions",
    "migrate",
}  # finish-deletions acts on every tombstone; migrate acts on the database, for nobody (W16)
ARGV = {
    "pair-code": ["--kind", "web"],
    "service-token": ["--name", "n8n"],
    "convert-mirror": [],
    "link-user": [],
    "users": [],
    "devices": [],
    "revoke": ["--id", str(uuid4())],
    "finish-deletions": [],
    "migrate": ["--backup-sha256", "a" * 64, "--backup-file", "b.dump"],
}


def _commands() -> set[str]:
    parser = admin.build_parser()
    action = next(a for a in parser._actions if isinstance(a, argparse._SubParsersAction))
    return set(action.choices)


def test_every_command_is_named_either_user_taking_or_exempt() -> None:
    assert _commands() == set(ARGV)  # a new command must be sorted into one of the two sets
    assert "owner-claim-code" not in _commands()  # its route is gone
    assert not {"import", "parity", "goals-source"} & _commands()  # the mirror is converted once
    assert set(admin.USER_COMMANDS) == set(ARGV) - NO_USER


@pytest.mark.parametrize("command", sorted(set(ARGV) - NO_USER))
def test_a_command_without_user_exits_non_zero_with_an_arabic_message(
    command: str, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def never(*_: Any, **__: Any) -> None:
        raise AssertionError("the database was opened")

    monkeypatch.setattr(admin, "create_pool", never)
    assert admin.main([command, *ARGV[command]]) != 0
    out, err = capsys.readouterr()
    assert out == ""
    assert "--user" in err and any("؀" <= c <= "ۿ" for c in err)


@pytest.mark.parametrize("command", sorted(set(ARGV) - NO_USER))
def test_a_command_with_user_parses_it(command: str) -> None:
    user_id = uuid4()
    args = admin.build_parser().parse_args([command, *ARGV[command], "--user", str(user_id)])
    assert args.user == user_id


@pytest.mark.parametrize("command", sorted(NO_USER))
def test_the_listing_commands_take_no_user(command: str) -> None:
    with pytest.raises(SystemExit):
        admin.build_parser().parse_args([command, *ARGV[command], "--user", str(uuid4())])


def test_admin_messages_use_no_imperative_or_second_person_address() -> None:
    """Text the operator reads addresses nobody by gender (a project rule): no imperative verb and
    no second person in any Arabic string of `yawmi.admin`."""
    import ast
    import inspect
    import re

    words = "فسمِّ|فسمّ|أعد|أعيد|اطلب|أدخل|اكتب|افتح|سجّل الدخول|لك|لكَ|لكِ"
    banned = re.compile(rf"(?<![ء-ي])(?:{words})(?![ء-ي])")
    tree = ast.parse(inspect.getsource(admin))
    docstrings = {
        id(node.body[0].value)
        for node in ast.walk(tree)
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
        and node.body
        and isinstance(node.body[0], ast.Expr)
        and isinstance(node.body[0].value, ast.Constant)
    }
    strings = [
        n.value
        for n in ast.walk(tree)
        if isinstance(n, ast.Constant)
        and isinstance(n.value, str)
        and id(n) not in docstrings
        and re.search("[\u0600-\u06ff]", n.value)
    ]
    assert len(strings) > 30  # the scan reads the module's Arabic strings
    assert [s for s in strings if banned.search(s)] == []
