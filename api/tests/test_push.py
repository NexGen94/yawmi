"""Web Push: VAPID keys, the sender, the reminder scheduler and the `/v1/push` routes.

No real push service is ever contacted. The sender's HTTP call (pywebpush's async path, which
uses aiohttp, so respx cannot see it) goes to a local aiohttp server on 127.0.0.1 that plays the
push service: it records each request, decrypts its body with the subscription's throwaway keys
and answers with the status the test chose. Every key here is generated inside the test.

Store-backed tests run twice through the `backend` fixture: in memory (always) and against
Postgres (when `TEST_DATABASE_URL` is set; under CI they fail rather than skip without it).
`TEST_DATABASE_URL` must point at a throwaway database: the fixture deletes the rows it seeds.
"""

import asyncio
import base64
import json
import logging
import math
import os
import secrets
import subprocess
import sys
import threading
import time as pytime
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import asyncpg
import http_ece
import httpx
import jwt
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from api_harness import TokenDevices
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from db_schema import (
    create_api_pool,
    create_owner_pool,
    ensure_latest_schema,
    install_api_pool,
    owner_db,
    uninstall_api_pool,
)
from fastapi import FastAPI
from httpx import ASGITransport
from multidict import CIMultiDict
from pydantic import SecretStr

from yawmi import limits
from yawmi.auth.deps import DeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.tokens import issue_access
from yawmi.db.tenant import OWNER_ID, PerUser, Tenant, TenantPool
from yawmi.domain.calendar import UserCalendar
from yawmi.main import create_app
from yawmi.push import keygen, scheduler
from yawmi.push.hosts import DEFAULT_PUSH_HOSTS, endpoint_problem
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.push.scheduler import (
    ReminderLoop,
    build_payload,
    build_tick_once,
    reference,
    reminder_users,
    tick,
    tick_users,
)
from yawmi.push.sender import (
    MAX_PAYLOAD_BYTES,
    GlobalOnlyResolver,
    NotGlobalAddress,
    PayloadTooLarge,
    WebPushSender,
    encode_payload,
    retry_at,
    vapid_audience,
)
from yawmi.push.store import ALL_SQL, AsyncpgPushStore, PushStore, Reminder, Subscription
from yawmi.push.vapid import VapidKeyError, load_private_key, public_key_b64url
from yawmi.routes.push import SubscribeIn
from yawmi.settings import Settings
from yawmi.today.reader import HabitRow, LogRow

SECRET = "test-secret-" + "x" * 32
SUBJECT = "mailto:push-test@example.com"
TZ = "Asia/Riyadh"
DAY = date(2026, 11, 10)  # a Tuesday
RIYADH = timedelta(hours=3)


def at(hour: int, minute: int, day: date = DAY) -> datetime:
    """The UTC instant of `hour:minute` Riyadh time on `day`."""
    return datetime.combine(day, time(hour, minute), UTC) - RIYADH


def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def unb64url(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


# --- a fake push service ------------------------------------------------------------------------


@dataclass
class Receiver:
    """A browser's subscription keys (throwaway), as the push service's client would hold them."""

    key: ec.EllipticCurvePrivateKey = field(
        default_factory=lambda: ec.generate_private_key(ec.SECP256R1())
    )
    auth: bytes = field(default_factory=lambda: secrets.token_bytes(16))

    @property
    def p256dh(self) -> str:
        return b64url(
            self.key.public_key().public_bytes(
                serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
            )
        )

    def decrypt(self, body: bytes) -> dict[str, Any]:
        plain = http_ece.decrypt(
            body, private_key=self.key, auth_secret=self.auth, version="aes128gcm"
        )
        return json.loads(plain)


@dataclass
class Hit:
    path: str
    headers: CIMultiDict[str]  # case-insensitive, as HTTP headers are
    body: bytes


class PushService:
    """A local aiohttp server standing in for the push service. `reply[path]` picks the answer."""

    def __init__(self) -> None:
        self.hits: list[Hit] = []
        self.reply: dict[str, tuple[int, dict[str, str]]] = {}
        self.delays: dict[str, float] = {}  # seconds a path takes to answer (a slow provider)
        self.server: TestServer | None = None

    async def _handle(self, request: web.Request) -> web.Response:
        self.hits.append(Hit(request.path, CIMultiDict(request.headers), await request.read()))
        await asyncio.sleep(self.delays.get(request.path, 0.0))
        status, headers = self.reply.get(request.path, (201, {}))
        return web.Response(status=status, headers=headers)

    async def start(self) -> None:
        app = web.Application()
        app.router.add_post("/{tail:.*}", self._handle)
        self.server = TestServer(app, host="127.0.0.1")
        await self.server.start_server()

    async def close(self) -> None:
        if self.server is not None:
            await self.server.close()

    def endpoint(self, name: str) -> str:
        assert self.server is not None
        return str(self.server.make_url(f"/push/{name}"))

    def hits_for(self, name: str) -> list[Hit]:
        return [h for h in self.hits if h.path == f"/push/{name}"]


@pytest.fixture
async def service() -> AsyncIterator[PushService]:
    svc = PushService()
    await svc.start()
    try:
        yield svc
    finally:
        await svc.close()


@pytest.fixture
def vapid_key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


def allow_fake_service(endpoint: str) -> str | None:
    """The injected endpoint check: the real one, plus the loopback fake push service only."""
    if endpoint.startswith("http://127.0.0.1:") and "/push/" in endpoint:
        return None
    return endpoint_problem(endpoint, DEFAULT_PUSH_HOSTS)


def local_sender(key: ec.EllipticCurvePrivateKey) -> WebPushSender:
    """A sender that may reach the loopback fake service (injected check, no resolver guard)."""
    return WebPushSender(key, SUBJECT, check=allow_fake_service, global_only=False)


@pytest.fixture
async def sender(vapid_key: ec.EllipticCurvePrivateKey) -> AsyncIterator[WebPushSender]:
    s = local_sender(vapid_key)
    try:
        yield s
    finally:
        await s.close()


# --- backends -----------------------------------------------------------------------------------

IN_CI = bool(os.environ.get("CI"))
SCHEMA_SQL = Path(__file__).resolve().parents[1] / "db" / "migrations" / "0001_yawmi_schema.sql"
CODE_PREFIX = "push_test_"


async def ensure_schema(pool: asyncpg.Pool) -> None:
    assert SCHEMA_SQL.is_file()
    await ensure_latest_schema(pool)


async def clear(pool: asyncpg.Pool) -> None:
    like = CODE_PREFIX + "%"
    await pool.execute(
        "DELETE FROM yawmi.reminder_sends WHERE reminder_id IN "
        "(SELECT id FROM yawmi.habit_reminders WHERE habit_code LIKE $1)",
        like,
    )
    await pool.execute("DELETE FROM yawmi.habit_reminders WHERE habit_code LIKE $1", like)
    await pool.execute("DELETE FROM yawmi.habit_logs WHERE habit_code LIKE $1", like)
    await pool.execute("DELETE FROM yawmi.habits WHERE code LIKE $1", like)
    await pool.execute("DELETE FROM yawmi.push_subscriptions")
    await pool.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", like)


class Backend:
    """Seeds habits, reminders, logs, devices and subscriptions into one store, either kind."""

    def __init__(self, store: PushStore, pool: asyncpg.Pool | None = None, dsn: str | None = None):
        self.store = store
        self.pool = pool
        self.dsn = dsn
        self.extra_pools: list[asyncpg.Pool] = []
        self.paused: list[
            tuple[str, bool]
        ] = []  # (code, active) of habits `pause_other_habits` set
        self.devices: DeviceStore = (
            TokenDevices(on_revoke=self.memory.forget_device)
            if pool is None
            else AsyncpgDeviceStore(pool)
        )

    @property
    def memory(self) -> InMemoryPushStore:
        assert isinstance(self.store, InMemoryPushStore)
        return self.store

    async def pause_other_habits(self) -> None:
        """Deactivate the habits this test did not create (seed rows), to count only its own.

        Each one is put back as it was, by `restore_paused_habits`, when the fixture ends.
        """
        if self.pool is None:
            return
        rows = await self.pool.fetch(
            "UPDATE yawmi.habits SET active = false WHERE code NOT LIKE $1 AND active"
            " RETURNING code",
            CODE_PREFIX + "%",
        )
        self.paused.extend((r["code"], True) for r in rows)

    async def restore_paused_habits(self) -> None:
        if self.pool is not None:
            for code, active in self.paused:
                await self.pool.execute(
                    "UPDATE yawmi.habits SET active = $2 WHERE code = $1", code, active
                )
        self.paused.clear()

    async def habit(self, code: str, title: str, **extra: Any) -> HabitRow:
        polarity = extra.get("polarity", "build")
        row = HabitRow(
            code=CODE_PREFIX + code,
            title_ar=title,
            kind=extra.get("kind", "boolean"),
            unit=extra.get("unit"),
            target_per_period=Decimal(str(extra.get("target", 1))),
            period=extra.get("period", "day"),
            schedule_kind=extra.get("schedule_kind", "every_day"),
            weekday_mask=extra.get("weekday_mask"),
            every_n=None,
            anchor_day=None,
            start_day=extra.get("start_day", date(2026, 11, 1)),
            end_day=None,
            polarity=polarity,
        )
        active = extra.get("active", True)
        if self.pool is None:
            self.memory.habits.append(row)
            if not active:
                self.memory.inactive.add(row.code)
        else:
            await self.pool.execute(
                "INSERT INTO yawmi.habits (code, title_ar, kind, unit, target_per_period, period,"
                " schedule_kind, weekday_mask, start_day, created_by, active, polarity)"
                " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'user', $10, $11)",
                row.code,
                row.title_ar,
                row.kind,
                row.unit,
                row.target_per_period,
                row.period,
                row.schedule_kind,
                row.weekday_mask,
                row.start_day,
                active,
                polarity,
            )
        return row

    async def reminder(
        self, code: str, hour: int, minute: int, *, mask: int = 127, active: bool = True
    ) -> UUID:
        rid = uuid4()
        reminder = Reminder(
            id=rid, habit_code=CODE_PREFIX + code, at_time=time(hour, minute), weekday_mask=mask
        )
        if self.pool is None:
            self.memory.reminders.append(reminder)
            if not active:
                self.memory.inactive_reminders.add(rid)
        else:
            await self.pool.execute(
                "INSERT INTO yawmi.habit_reminders (id, habit_code, at_time, weekday_mask, active)"
                " VALUES ($1, $2, $3, $4, $5)",
                rid,
                reminder.habit_code,
                reminder.at_time,
                mask,
                active,
            )
        return rid

    async def log(self, code: str, day: date, status: str = "done", value: str | None = None):
        row = LogRow(
            habit_code=CODE_PREFIX + code,
            day=day,
            value=None if value is None else Decimal(value),
            status=status,
        )
        if self.pool is None:
            self.memory.logs.append(row)
        else:
            await self.pool.execute(
                "INSERT INTO yawmi.habit_logs (id, habit_code, day, value, status, source,"
                " logged_at) VALUES ($1, $2, $3, $4, $5, 'web', now())",
                uuid4(),
                row.habit_code,
                row.day,
                row.value,
                row.status,
            )

    async def device(self, kind: str = "web") -> UUID:
        return await self.devices.create_device(CODE_PREFIX + "device", kind, "hash", OWNER_ID)

    async def subscribe(self, endpoint: str, receiver: Receiver, device_id: UUID | None = None):
        if device_id is None:
            device_id = await self.device()
        result = await self.store.upsert_subscription(
            device_id, endpoint, receiver.p256dh, b64url(receiver.auth)
        )
        assert result == "ok"
        return device_id

    async def mark_revoked_only(self, device_id: UUID) -> None:
        """Set `revoked_at` without the revoke path's delete: the read itself must filter."""
        if self.pool is None:
            self.memory.revoked.add(device_id)
        else:
            await self.pool.execute(
                "UPDATE yawmi.devices SET revoked_at = now() WHERE id = $1", device_id
            )

    async def stored_endpoints(self, device_id: UUID) -> list[str]:
        """Rows as stored, revoked or not (the scheduler's read hides revoked devices)."""
        if self.pool is None:
            return sorted(e for e, s in self.memory.subs.items() if s.device_id == device_id)
        rows = await self.pool.fetch(
            "SELECT endpoint FROM yawmi.push_subscriptions WHERE device_id = $1 ORDER BY 1",
            device_id,
        )
        return [r["endpoint"] for r in rows]

    async def subscription(self, endpoint: str) -> Subscription | None:
        return next((s for s in await self.store.subscriptions() if s.endpoint == endpoint), None)

    async def reopen(self) -> PushStore:
        """The store a restarted service would use: same data, new connection (pool)."""
        if self.pool is None:
            return self.store
        pool = await create_api_pool(self.dsn)  # type: ignore[arg-type]
        self.extra_pools.append(pool)
        return AsyncpgPushStore(cast(Any, TenantPool(pool, Tenant(OWNER_ID))))


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Backend]:
    if request.param == "memory":
        yield Backend(InMemoryPushStore())
        return
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    pool = await create_owner_pool(url)
    await ensure_schema(pool)
    await clear(pool)
    api = await install_api_pool()
    b = Backend(AsyncpgPushStore(owner_db()), pool, url)
    try:
        yield b
    finally:
        await uninstall_api_pool(api)
        await clear(pool)
        await b.restore_paused_habits()
        for extra in b.extra_pools:
            await extra.close()
        await pool.close()


async def run_tick(
    backend: Backend,
    sender: WebPushSender,
    now: datetime,
    store=None,
    *,
    week_start: Any = "sun",
) -> int:
    return await tick(store or backend.store, sender, now, tz=TZ, week_start=week_start)


# --- VAPID --------------------------------------------------------------------------------------


def write_pem(path: Path, key: ec.EllipticCurvePrivateKey) -> Path:
    path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    return path


def test_load_private_key_reads_a_p256_pem(tmp_path: Path, vapid_key) -> None:
    loaded = load_private_key(write_pem(tmp_path / "k.pem", vapid_key))
    assert loaded.private_numbers() == vapid_key.private_numbers()


def test_load_private_key_refuses_another_curve_without_echoing_the_file(tmp_path: Path) -> None:
    path = write_pem(tmp_path / "k.pem", ec.generate_private_key(ec.SECP384R1()))
    with pytest.raises(VapidKeyError) as info:
        load_private_key(path)
    assert "BEGIN" not in str(info.value)  # names settings, never key material


def test_load_private_key_refuses_garbage_and_a_missing_file(tmp_path: Path) -> None:
    (tmp_path / "bad.pem").write_text("not a key", encoding="utf-8")
    with pytest.raises(VapidKeyError):
        load_private_key(tmp_path / "bad.pem")
    with pytest.raises(VapidKeyError):
        load_private_key(tmp_path / "missing.pem")


def test_public_key_is_the_uncompressed_p256_point_in_base64url(vapid_key) -> None:
    text = public_key_b64url(vapid_key)
    assert "=" not in text and "+" not in text and "/" not in text
    raw = unb64url(text)
    assert len(raw) == 65 and raw[0] == 4
    assert raw == vapid_key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def test_keygen_creates_the_key_once_and_prints_only_the_public_key(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "vapid_private.pem"
    assert keygen.main([], path=path) == 0
    first = capsys.readouterr()
    pem = path.read_text(encoding="ascii")
    key = load_private_key(path)
    assert first.out == public_key_b64url(key) + "\n"
    assert pem not in first.out + first.err and "PRIVATE" not in first.out + first.err
    if os.name == "posix":
        assert path.stat().st_mode & 0o077 == 0o040  # group may read, others never

    assert keygen.main([], path=path) == 0  # a second run keeps the key
    second = capsys.readouterr()
    assert path.read_text(encoding="ascii") == pem
    assert second.out == first.out
    assert "PRIVATE" not in second.out + second.err


def test_keygen_takes_no_path_from_the_command_line() -> None:
    with pytest.raises(SystemExit):
        keygen.main(["/tmp/elsewhere.pem"])


def test_keygen_reads_the_path_from_the_environment_inside_the_secrets_directory(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("YAWMI_VAPID_PRIVATE_KEY_FILE", raising=False)
    assert keygen.key_path() == Path("/run/yawmi/vapid_private.pem")  # the API's default
    monkeypatch.setenv("YAWMI_VAPID_PRIVATE_KEY_FILE", "/run/yawmi/other.pem")
    assert keygen.key_path() == Path("/run/yawmi/other.pem")
    for outside in ("/etc/passwd", "/run/yawmi/../../etc/x.pem", "relative.pem", "/run/yawmi"):
        monkeypatch.setenv("YAWMI_VAPID_PRIVATE_KEY_FILE", outside)
        assert keygen.key_path() is None
        assert keygen.main([]) == 2
    assert "outside" in capsys.readouterr().err


def test_keygen_refuses_an_unreadable_existing_file_without_replacing_it(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "vapid_private.pem"
    path.write_text("damaged", encoding="ascii")
    assert keygen.main([], path=path) == 1
    out = capsys.readouterr()
    assert path.read_text(encoding="ascii") == "damaged"
    assert "damaged" not in out.out + out.err


# --- the sender ---------------------------------------------------------------------------------


def test_payload_over_the_limit_raises_payload_too_large() -> None:
    with pytest.raises(PayloadTooLarge):
        encode_payload({"web_push": 8030, "notification": {"title": "x", "body": "a" * 5000}})
    # the limit leaves room for the aes128gcm header and tag inside a 4096-byte record
    assert MAX_PAYLOAD_BYTES <= 4096 - 103


def test_payload_is_compact_utf8_json() -> None:
    raw = encode_payload({"notification": {"title": "يومي"}})
    assert raw == '{"notification":{"title":"يومي"}}'.encode()


async def test_sender_posts_an_encrypted_declarative_payload_with_ttl_urgency_and_vapid(
    service: PushService, sender: WebPushSender, vapid_key
) -> None:
    receiver = Receiver()
    sub = Subscription(service.endpoint("a"), receiver.p256dh, b64url(receiver.auth), None, None)
    payload = build_payload("المشي", 2)
    result = await sender.send(sub, payload, now=at(7, 5))
    assert result.outcome == "sent"
    [hit] = service.hits_for("a")
    assert hit.headers["TTL"] == "3600"
    assert hit.headers["Urgency"] == "high"
    assert hit.headers["Content-Encoding"] == "aes128gcm"
    auth = hit.headers["Authorization"]
    assert auth.startswith("vapid t=") and f"k={public_key_b64url(vapid_key)}" in auth
    body = receiver.decrypt(hit.body)
    assert body == {
        "web_push": 8030,
        "notification": {
            "title": "يومي",
            "body": "المشي",
            "navigate": "/",
            "app_badge": 2,
            "lang": "ar",
            "dir": "rtl",
        },
    }


async def test_sender_rejects_a_large_payload_before_any_request(
    service: PushService, sender: WebPushSender
) -> None:
    receiver = Receiver()
    sub = Subscription(service.endpoint("a"), receiver.p256dh, b64url(receiver.auth), None, None)
    with pytest.raises(PayloadTooLarge):
        await sender.send(sub, {"web_push": 8030, "notification": {"body": "a" * 5000}})
    assert service.hits == []


@pytest.mark.parametrize(
    ("status", "headers", "outcome", "delay"),
    [
        (404, {}, "gone", None),
        (410, {}, "gone", None),
        (429, {"Retry-After": "120"}, "retry", timedelta(seconds=120)),
        (503, {"Retry-After": "30"}, "retry", timedelta(seconds=30)),
        (429, {}, "retry", timedelta(minutes=1)),
        (503, {"Retry-After": "Tue, 10 Nov 2026 04:15:00 GMT"}, "retry", timedelta(minutes=10)),
        (429, {"Retry-After": "999999999"}, "retry", timedelta(days=1)),
        (400, {}, "failed", None),
        (413, {}, "failed", None),
        (500, {}, "failed", None),
    ],
)
async def test_sender_classifies_push_service_answers(
    service: PushService,
    sender: WebPushSender,
    status: int,
    headers: dict[str, str],
    outcome: str,
    delay: timedelta | None,
) -> None:
    receiver = Receiver()
    service.reply["/push/a"] = (status, headers)
    sub = Subscription(service.endpoint("a"), receiver.p256dh, b64url(receiver.auth), None, None)
    now = at(7, 5)
    result = await sender.send(sub, build_payload("x", 1), now=now)
    assert (result.outcome, result.status) == (outcome, status)
    assert result.retry_after == (None if delay is None else now + delay)
    assert len(service.hits) == 1  # never an immediate retry


async def test_sender_reports_a_network_failure_as_failed(sender: WebPushSender) -> None:
    receiver = Receiver()
    sub = Subscription(
        "http://127.0.0.1:9/push/closed", receiver.p256dh, b64url(receiver.auth), None, None
    )
    result = await sender.send(sub, build_payload("x", 1), now=at(7, 5))
    assert (result.outcome, result.status, result.retry_after) == ("failed", None, None)


# --- the scheduler ------------------------------------------------------------------------------


async def test_tick_at_0705_sends_a_0700_reminder_once(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)

    assert await run_tick(backend, sender, at(7, 5)) == 1
    [hit] = service.hits
    assert receiver.decrypt(hit.body)["notification"]["body"] == "المشي"

    assert await run_tick(backend, sender, at(7, 6)) == 0  # the same tick again sends nothing
    assert len(service.hits) == 1
    sub = await backend.subscription(service.endpoint("a"))
    assert sub is not None and sub.last_ok_at == at(7, 5)


async def test_tick_after_a_restart_does_not_send_again(
    backend: Backend, service: PushService, vapid_key
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    await backend.subscribe(service.endpoint("a"), Receiver())

    first = local_sender(vapid_key)
    assert await run_tick(backend, first, at(7, 5)) == 1
    await first.close()

    restarted = local_sender(vapid_key)  # a new process: new sender, new connection
    try:
        assert await run_tick(backend, restarted, at(7, 7), await backend.reopen()) == 0
    finally:
        await restarted.close()
    assert len(service.hits) == 1


@pytest.mark.parametrize(
    ("hour", "minute", "sends"),
    [(6, 59, 0), (7, 0, 1), (7, 10, 1), (7, 11, 0)],
)
async def test_tick_sends_only_inside_the_ten_minute_window(
    backend: Backend, service: PushService, sender: WebPushSender, hour, minute, sends
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(hour, minute)) == sends


async def test_a_reached_habit_is_not_reminded(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    await backend.log("walk", DAY)
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 5)) == 0
    assert service.hits == []


async def test_a_weekly_habit_reached_earlier_in_the_week_is_not_reminded(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("gym", "النادي", kind="count", target=2, period="week")
    await backend.reminder("gym", 7, 0)
    await backend.log("gym", DAY - timedelta(days=1), value="1")  # Monday, same week (sun start)
    await backend.log("gym", DAY - timedelta(days=2), value="1")  # Sunday
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 5)) == 0


async def test_a_weekly_habit_follows_the_week_start_of_the_user(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    # 2 a week, one log on Sunday the 8th and one on Monday the 9th, today Tuesday the 10th. Starting
    # on Sunday both are this week (reached: no reminder); starting on Monday only the 9th is.
    await backend.habit("gym", "النادي", kind="count", target=2, period="week")
    await backend.reminder("gym", 7, 0)
    await backend.log("gym", date(2026, 11, 8), value="1")
    await backend.log("gym", date(2026, 11, 9), value="1")
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 5), week_start="mon") == 1


@pytest.mark.parametrize("status", ["skip", "vacation"])
async def test_a_day_set_aside_gets_no_reminder_and_is_not_counted_in_the_badge(
    backend: Backend, service: PushService, sender: WebPushSender, status: str
) -> None:
    # owner's ruling: no reminder on a day marked skip or vacation, and no badge for it
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    await backend.log("walk", DAY, status=status)
    await backend.habit("read", "القراءة")
    await backend.reminder("read", 7, 1)
    await backend.log("read", DAY - timedelta(days=1), status=status)  # yesterday: no effect
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)
    assert await run_tick(backend, sender, at(7, 5)) == 1
    [hit] = service.hits
    notification = receiver.decrypt(hit.body)["notification"]
    assert (notification["body"], notification["app_badge"]) == ("القراءة", 1)


async def test_a_weekly_boolean_habit_done_today_gets_no_reminder_and_no_badge(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    # I-8: «تأمّل» 5 a week, done this morning (1 of 5): the period is open, the day is done
    await backend.habit("meditate", "تأمّل", kind="boolean", target=5, period="week")
    await backend.reminder("meditate", 7, 0)
    await backend.log("meditate", DAY)
    await backend.habit("read", "القراءة")
    await backend.reminder("read", 7, 1)
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)
    assert await run_tick(backend, sender, at(7, 5)) == 1
    [hit] = service.hits
    notification = receiver.decrypt(hit.body)["notification"]
    assert (notification["body"], notification["app_badge"]) == ("القراءة", 1)


async def test_a_weekly_boolean_habit_done_yesterday_is_still_reminded_today(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("meditate", "تأمّل", kind="boolean", target=5, period="week")
    await backend.reminder("meditate", 7, 0)
    await backend.log("meditate", DAY - timedelta(days=1))
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 5)) == 1


async def test_a_weekly_duration_habit_with_a_partial_log_today_is_still_reminded(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("read", "القراءة", kind="duration", unit="min", target=150, period="week")
    await backend.reminder("read", 7, 0)
    await backend.log("read", DAY, value="20")
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)
    assert await run_tick(backend, sender, at(7, 5)) == 1
    [hit] = service.hits
    assert receiver.decrypt(hit.body)["notification"]["app_badge"] == 1


async def test_weekday_mask_inactive_reminder_inactive_and_unscheduled_habits_send_nothing(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    tuesday_bit = 1 << 2
    await backend.habit("a", "أ")
    await backend.reminder("a", 7, 0, mask=127 & ~tuesday_bit)  # every day but Tuesday
    await backend.habit("b", "ب")
    await backend.reminder("b", 7, 0, active=False)
    await backend.habit("c", "ج", active=False)
    await backend.reminder("c", 7, 0)
    await backend.habit("d", "د", schedule_kind="weekdays", weekday_mask=1)  # Sundays only
    await backend.reminder("d", 7, 0)
    await backend.habit("e", "هـ", start_day=DAY + timedelta(days=1))  # starts tomorrow
    await backend.reminder("e", 7, 0)
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 5)) == 0
    assert service.hits == []


async def test_badge_counts_the_due_habits_that_are_not_reached(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("a", "أ")
    await backend.habit("b", "ب")
    await backend.habit("c", "ج")
    await backend.habit("d", "د", schedule_kind="weekdays", weekday_mask=1)  # not due today
    await backend.log("c", DAY)
    await backend.reminder("a", 7, 0)
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)
    assert await run_tick(backend, sender, at(7, 5)) == 1
    assert receiver.decrypt(service.hits[0].body)["notification"]["app_badge"] == 2


async def test_an_abstain_habit_is_reminded_on_time_and_is_not_in_the_badge(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.pause_other_habits()
    await backend.habit("read", "القراءة")  # a build habit, not reached: the badge counts it
    await backend.habit("smoke", "الامتناع عن التدخين", polarity="abstain")
    await backend.reminder("smoke", 7, 0)
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)

    assert await run_tick(backend, sender, at(7, 5)) == 1
    notification = receiver.decrypt(service.hits[-1].body)["notification"]
    assert notification["body"] == "الامتناع عن التدخين"
    assert notification["app_badge"] == 1  # the build habit only, not the abstain one


@pytest.mark.parametrize("status", ["done", "skip", "vacation"])
async def test_an_abstain_habit_with_a_slip_or_a_set_aside_day_is_not_reminded(
    backend: Backend, service: PushService, sender: WebPushSender, status: str
) -> None:
    await backend.habit("smoke", "الامتناع عن التدخين", polarity="abstain")
    await backend.reminder("smoke", 7, 0)
    await backend.subscribe(service.endpoint("a"), Receiver())
    await backend.log("smoke", DAY, status=status)  # `done` is the slip of an abstain habit
    # 07:05 is inside the reminder's window: only the log keeps it from being sent
    assert await run_tick(backend, sender, at(7, 5)) == 0
    assert service.hits == []


async def test_an_abstain_habit_with_no_log_is_reminded_in_the_same_window(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    # the control of the test above: the same tick, with no log, sends
    await backend.habit("smoke", "الامتناع عن التدخين", polarity="abstain")
    await backend.reminder("smoke", 7, 0)
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 5)) == 1


async def test_a_reminder_late_at_night_is_sent_after_midnight_for_its_own_day(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("read", "القراءة")
    await backend.reminder("read", 23, 55)
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(0, 3, DAY + timedelta(days=1))) == 1
    # and it was claimed for the 10th: the 11th's own reminder at 23:55 is still to come
    assert await run_tick(backend, sender, at(23, 56, DAY + timedelta(days=1))) == 1


async def test_410_deletes_the_subscription_without_a_retry(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    await backend.subscribe(service.endpoint("gone"), Receiver())
    service.reply["/push/gone"] = (410, {})
    assert await run_tick(backend, sender, at(7, 5)) == 0
    assert len(service.hits) == 1
    assert await backend.subscription(service.endpoint("gone")) is None


async def test_429_sets_retry_after_and_the_next_tick_skips_the_subscription(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.habit("read", "القراءة")
    await backend.reminder("walk", 7, 0)
    await backend.reminder("read", 7, 6)
    await backend.subscribe(service.endpoint("busy"), Receiver())
    service.reply["/push/busy"] = (429, {"Retry-After": "120"})

    assert await run_tick(backend, sender, at(7, 5)) == 0
    sub = await backend.subscription(service.endpoint("busy"))
    assert sub is not None and sub.retry_after == at(7, 7)

    assert await run_tick(backend, sender, at(7, 6)) == 0  # backing off: not even tried
    assert len(service.hits) == 1

    service.reply.pop("/push/busy")
    assert await run_tick(backend, sender, at(7, 8)) == 1  # the 07:06 reminder, still in window
    assert len(service.hits) == 2
    sub = await backend.subscription(service.endpoint("busy"))
    assert sub is not None and sub.retry_after is None


async def test_one_failing_subscription_does_not_stop_the_others(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    device = await backend.device()
    await backend.store.upsert_subscription(device, "http://127.0.0.1:9/push/dead", "bad", "bad")
    await backend.subscribe(service.endpoint("broken"), Receiver(), device)
    await backend.subscribe(service.endpoint("ok"), Receiver(), device)
    service.reply["/push/broken"] = (500, {})
    assert await run_tick(backend, sender, at(7, 5)) == 1
    assert len(service.hits_for("ok")) == 1
    assert await backend.subscription(service.endpoint("broken")) is not None  # kept


async def test_no_deliverable_subscription_leaves_the_reminder_unclaimed(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    assert await run_tick(backend, sender, at(7, 2)) == 0  # nobody subscribed yet
    await backend.subscribe(service.endpoint("a"), Receiver())
    assert await run_tick(backend, sender, at(7, 4)) == 1  # so it still goes out in its window


async def test_tick_logs_no_endpoint_path_or_key(
    backend: Backend, service: PushService, sender: WebPushSender, caplog
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    receiver = Receiver()
    await backend.subscribe(service.endpoint("secret-token-path"), receiver)
    service.reply["/push/secret-token-path"] = (500, {})
    with caplog.at_level(logging.DEBUG):
        await run_tick(backend, sender, at(7, 5))
    # everything logged on our side; `aiohttp.access` is the fake push service's own server log
    text = "\n".join(r.getMessage() for r in caplog.records if r.name != "aiohttp.access")
    assert "push send failed (500) host=127.0.0.1" in text
    assert "secret-token-path" not in text
    assert receiver.p256dh not in text and b64url(receiver.auth) not in text
    assert "المشي" not in text


async def test_tick_refuses_a_naive_now(backend: Backend, sender: WebPushSender) -> None:
    with pytest.raises(ValueError):
        await run_tick(backend, sender, datetime(2026, 11, 10, 7, 5))


async def test_loop_survives_a_failing_tick_and_stops_cleanly(caplog) -> None:
    calls: list[datetime] = []

    async def flaky(now: datetime) -> int:
        calls.append(now)
        if len(calls) == 1:
            raise RuntimeError("endpoint https://push.example/secret-path failed")
        return 0

    loop = ReminderLoop(flaky, interval=0.0)
    with caplog.at_level(logging.WARNING):
        loop.start()
        for _ in range(200):
            if len(calls) >= 3:
                break
            await asyncio.sleep(0.01)
        await loop.stop()
    assert len(calls) >= 3
    assert "RuntimeError" in caplog.text
    assert "secret-path" not in caplog.text
    assert loop.task is not None and loop.task.done()


# --- the routes ---------------------------------------------------------------------------------


def settings(**extra: Any) -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        **extra,
    )


def auth(device_id: UUID, kind: str = "web") -> dict[str, str]:
    return {
        "Authorization": f"Bearer {issue_access(device_id, kind, SECRET, 900, user_id=OWNER_ID)}"
    }


@pytest.fixture
def app(backend: Backend) -> FastAPI:
    application = create_app(settings=settings(), devices=TokenDevices())
    application.state.push_store = backend.store
    return application


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


def sub_body(endpoint: str = "https://web.push.apple.com/abc", **extra: Any) -> dict[str, Any]:
    receiver = Receiver()
    return {
        "endpoint": endpoint,
        "keys": {"p256dh": receiver.p256dh, "auth": b64url(receiver.auth)},
        **extra,
    }


async def test_subscribe_stores_the_subscription_for_the_calling_device(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    device = await backend.device()
    body = sub_body()
    response = await client.post("/v1/push/subscribe", json=body, headers=auth(device))
    assert response.status_code == 204, response.text
    assert response.content == b""
    sub = await backend.subscription(body["endpoint"])
    assert sub is not None
    assert (sub.device_id, sub.p256dh, sub.auth) == (
        device,
        body["keys"]["p256dh"],
        body["keys"]["auth"],
    )


async def test_subscribe_again_updates_keys_and_clears_the_back_off(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    device = await backend.device()
    body = sub_body()
    await client.post("/v1/push/subscribe", json=body, headers=auth(device))
    await backend.store.set_retry_after(body["endpoint"], at(9, 0))
    again = sub_body(body["endpoint"])
    response = await client.post("/v1/push/subscribe", json=again, headers=auth(device))
    assert response.status_code == 204
    subs = [s for s in await backend.store.subscriptions() if s.endpoint == body["endpoint"]]
    assert len(subs) == 1
    assert subs[0].p256dh == again["keys"]["p256dh"] and subs[0].retry_after is None


@pytest.mark.parametrize(
    ("body", "loc"),
    [
        (sub_body("http://web.push.apple.com/abc"), ["body", "endpoint"]),
        (sub_body("https:///no-host"), ["body", "endpoint"]),
        (sub_body("ftp://x/abc"), ["body", "endpoint"]),
        (sub_body("https://user:pw@push.example/abc"), ["body", "endpoint"]),
        (sub_body("https://push.example/" + "a" * 2100), ["body", "endpoint"]),
        (sub_body("https://push.example/a\u0000b"), ["body", "endpoint"]),
        (
            {**sub_body(), "keys": {"p256dh": "a" * 300, "auth": b64url(b"1" * 16)}},
            ["body", "keys", "p256dh"],
        ),
        (
            {**sub_body(), "keys": {"p256dh": b64url(b"\x04" * 10), "auth": b64url(b"1" * 16)}},
            ["body", "keys", "p256dh"],
        ),
        (
            {**sub_body(), "keys": {"p256dh": Receiver().p256dh, "auth": b64url(b"1" * 8)}},
            ["body", "keys", "auth"],
        ),
        (
            {**sub_body(), "keys": {"p256dh": Receiver().p256dh, "auth": "!!!!"}},
            ["body", "keys", "auth"],
        ),
        (
            {
                **sub_body(),
                "keys": {"p256dh": b64url(b"\x04" + b"\x01" * 64), "auth": b64url(b"1" * 16)},
            },
            ["body", "keys", "p256dh"],
        ),
        (sub_body(extra="x"), ["body", "extra"]),
    ],
)
async def test_subscribe_validates_every_field(
    client: httpx.AsyncClient, backend: Backend, body: dict[str, Any], loc: list[str]
) -> None:
    device = await backend.device()
    response = await client.post("/v1/push/subscribe", json=body, headers=auth(device))
    assert response.status_code == 422, response.text
    data = response.json()
    assert data["detail"] == "طلب غير صالح"
    assert [e["loc"] for e in data["errors"]] == [loc]
    assert set(data["errors"][0]) == {"loc", "type"}
    assert await backend.store.subscriptions() == []


async def test_service_tokens_cannot_subscribe_and_anonymous_calls_are_refused(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    device = await backend.device("service")
    for method in ("POST", "DELETE"):
        response = await client.request(
            method, "/v1/push/subscribe", json=sub_body(), headers=auth(device, "service")
        )
        assert response.status_code == 403
        response = await client.request(method, "/v1/push/subscribe", json=sub_body())
        assert response.status_code == 401
    assert await backend.store.subscriptions() == []


async def test_unsubscribe_removes_only_the_callers_own_subscription(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    mine, other = await backend.device(), await backend.device()
    a, b = sub_body("https://web.push.apple.com/a"), sub_body("https://web.push.apple.com/b")
    await client.post("/v1/push/subscribe", json=a, headers=auth(mine))
    await client.post("/v1/push/subscribe", json=b, headers=auth(other))

    response = await client.request(
        "DELETE", "/v1/push/subscribe", json={"endpoint": b["endpoint"]}, headers=auth(mine)
    )
    assert response.status_code == 204  # idempotent: not mine, nothing happens
    assert await backend.subscription(b["endpoint"]) is not None

    response = await client.request(
        "DELETE", "/v1/push/subscribe", json={"endpoint": a["endpoint"]}, headers=auth(mine)
    )
    assert response.status_code == 204
    assert await backend.subscription(a["endpoint"]) is None


async def test_vapid_public_key_is_served_when_push_is_enabled(
    backend: Backend, tmp_path: Path, vapid_key
) -> None:
    path = write_pem(tmp_path / "vapid_private.pem", vapid_key)
    app = create_app(
        settings=settings(push_enabled=True, vapid_private_key_file=path, vapid_subject=SUBJECT),
        devices=TokenDevices(),
    )
    app.state.push_store = backend.store
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        response = await c.get("/v1/push/vapid-public-key", headers=auth(uuid4()))
        assert response.status_code == 200
        assert response.json() == {"key": public_key_b64url(vapid_key)}
        assert (await c.get("/v1/push/vapid-public-key")).status_code == 401


async def test_vapid_public_key_is_503_when_push_is_disabled(client: httpx.AsyncClient) -> None:
    response = await client.get("/v1/push/vapid-public-key", headers=auth(uuid4()))
    assert response.status_code == 503
    assert response.json() == {"detail": "الإشعارات غير مفعّلة"}


# --- settings and the lifespan ------------------------------------------------------------------


def test_an_empty_vapid_subject_means_none_and_a_non_mailto_one_turns_push_off() -> None:
    assert settings(vapid_subject="").vapid_subject is None
    # push is refused, not the whole API (2026-12-19 outage)
    refused = settings(push_enabled=True, vapid_subject="https://example.com")
    assert refused.push_enabled is False
    assert refused.push_off_reason is not None
    # with push off a mistyped subject must not stop the API (Minor 8)
    assert settings(vapid_subject="https://example.com").push_enabled is False


def test_push_turned_off_by_settings_is_logged_once_at_start(
    caplog: pytest.LogCaptureFixture,
) -> None:
    from yawmi.main import log_push_off

    with caplog.at_level(logging.ERROR, logger="yawmi"):
        log_push_off(settings(push_enabled=True, vapid_subject="https://example.com"))
        log_push_off(settings(push_enabled=True, vapid_subject="mailto:a@example.com"))
        log_push_off(settings())
    lines = [r.getMessage() for r in caplog.records]
    assert lines == ["push is off: vapid_subject must start with 'mailto:'"]


def test_with_push_disabled_the_app_never_imports_the_push_stack() -> None:
    code = (
        "import sys\n"
        "from pydantic import SecretStr\n"
        "from yawmi.auth.memory_store import InMemoryDeviceStore\n"
        "from yawmi.main import create_app\n"
        "from yawmi.settings import Settings\n"
        "create_app(settings=Settings(database_url='postgresql://x@h/d',"
        " jwt_secret=SecretStr('s' * 40)), devices=InMemoryDeviceStore())\n"
        "print(sorted(m for m in ('pywebpush', 'aiohttp', 'yawmi.push.sender',"
        " 'yawmi.push.scheduler') if m in sys.modules))\n"
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("YAWMI_")}
    env.update({"YAWMI_DATABASE_URL": "postgresql://x@h/d", "YAWMI_JWT_SECRET": "s" * 40})
    result = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, env=env, check=False
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "[]"


class FakePool:
    closed = False

    async def fetch(self, query: str, *args: Any) -> list[dict[str, UUID]]:
        """The loop lists the active users (step T4): here, the owner alone."""
        assert "yawmi.users" in query and "status = 'active'" in query and "ORDER BY id" in query
        return [{"id": OWNER_ID}]

    async def close(self) -> None:
        self.closed = True


async def test_lifespan_starts_and_stops_the_scheduler_only_when_push_is_enabled(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, vapid_key
) -> None:
    pool = FakePool()

    async def fake_create_pool(dsn: str, **_: Any) -> FakePool:
        return pool

    monkeypatch.setattr("yawmi.main.create_pool", fake_create_pool)

    async def fake_calendar(db: Any) -> UserCalendar:
        return UserCalendar()  # the fake pool holds no settings rows: the defaults

    monkeypatch.setattr("yawmi.push.scheduler.read_calendar", fake_calendar)
    ticks: list[datetime] = []

    async def fake_tick(
        store, sender, now, *, tz, week_start, prefs, journal, goal_sources, focus, appointments
    ) -> int:
        ticks.append(now)
        assert (tz, week_start) == ("Asia/Riyadh", "sun")
        # the notice providers get their stores from the loop, not from the push store's pool
        assert prefs is not None and journal is not None
        # the goal readers of the goal indicator and late summary notices come from the loop too
        assert goal_sources is not None
        # so does the focus store of the focus plan notices (task 22)
        assert focus is not None
        # and the appointment store of the appointment alerts (V2-P10)
        assert appointments is not None
        assert all(
            getattr(goal_sources, name) is not None
            for name in ("goals", "today", "tasks", "indicators")
        )
        return 0

    monkeypatch.setattr("yawmi.push.scheduler.tick", fake_tick)
    path = write_pem(tmp_path / "vapid_private.pem", vapid_key)
    config = settings(push_enabled=True, vapid_private_key_file=path, vapid_subject=SUBJECT)
    app = create_app(settings=config)
    async with app.router.lifespan_context(app):
        for _ in range(100):
            if ticks:
                break
            await asyncio.sleep(0.01)
        loop = app.state.reminder_loop
        assert loop.task is not None and not loop.task.done()
    assert loop.task.done()
    assert ticks and pool.closed

    disabled = create_app(settings=settings())
    async with disabled.router.lifespan_context(disabled):
        assert getattr(disabled.state, "reminder_loop", None) is None


@pytest.mark.parametrize(
    "extra",
    [
        {"vapid_subject": SUBJECT},  # no key file
        {"vapid_private_key_file": Path("missing.pem"), "vapid_subject": SUBJECT},
        {"vapid_private_key_file": None},
    ],
)
async def test_lifespan_refuses_to_start_push_without_a_key_and_a_subject(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, vapid_key, extra: dict[str, Any]
) -> None:
    async def fake_create_pool(dsn: str, **_: Any) -> FakePool:
        return FakePool()

    monkeypatch.setattr("yawmi.main.create_pool", fake_create_pool)
    if "tz" in extra:  # key and subject fine, the zone is not
        extra = {
            **extra,
            "vapid_private_key_file": write_pem(tmp_path / "k.pem", vapid_key),
            "vapid_subject": SUBJECT,
        }
    elif extra.get("vapid_private_key_file") is None and "vapid_subject" not in extra:
        extra = {"vapid_private_key_file": write_pem(tmp_path / "k.pem", vapid_key)}  # no subject
    app = create_app(settings=settings(push_enabled=True, **extra))
    with pytest.raises(RuntimeError) as info:
        async with app.router.lifespan_context(app):
            pass
    assert "BEGIN" not in str(info.value)  # names settings, never key material


# --- fix round 1: SSRF (finding A) --------------------------------------------------------------

# Global addresses built from parts, as `FAKE_IP` in test_compose_files.py (no literal in the file).
GLOBAL_V4 = ".".join(("17", "253", "144", "10"))  # noqa: FLY002
GLOBAL_V6 = ":".join(("2620", "149", "a44", "", "1"))  # noqa: FLY002

UNSAFE_ENDPOINTS = [
    "https://127.0.0.1/x",
    "https://127.0.0.1:8443/x",
    "https://localhost/x",
    "https://169.254.169.254/latest",
    "https://[::1]:5432/",
    "https://10.0.0.5/a",
    "https://192.168.1.10/a",
    "https://yawmi-db/a",  # a single-label Docker name
    "https://web.push.apple.com:8443/a",  # an allowed host on another port
    "https://evil.example/a",
    "https://push.apple.com.evil.example/a",  # suffix trick
    "https://evilpush.apple.com/a",  # not a dot-suffix
    "http://web.push.apple.com/a",
]


@pytest.mark.parametrize(
    ("endpoint", "problem"),
    [
        ("https://web.push.apple.com/abc", None),
        ("https://WEB.Push.Apple.COM/abc", None),
        ("https://push.apple.com/abc", None),
        ("https://fcm.googleapis.com/fcm/send/abc", None),
        ("https://updates.push.services.mozilla.com/wpush/v2/abc", None),
        ("https://wns2-par02p.notify.windows.com/w/?token=abc", None),
        ("https://web.push.apple.com:443/abc", None),
        ("https://127.0.0.1/x", "ip_literal"),
        ("https://[::1]:5432/", "ip_literal"),
        ("https://10.0.0.5/a", "ip_literal"),
        ("https://web.push.apple.com:8443/a", "port"),
        ("https://localhost/x", "host_not_allowed"),
        ("https://yawmi-db/a", "host_not_allowed"),
        ("https://push.apple.com.evil.example/a", "host_not_allowed"),
        ("https://evilpush.apple.com/a", "host_not_allowed"),
        ("http://web.push.apple.com/a", "not_https"),
        ("https://u:p@web.push.apple.com/a", "credentials"),
        ("https:///a", "no_host"),
        ("https://web.push.apple.com/a b", "unprintable"),
        ("https://wéb.push.apple.com/a", "host_charset"),
        ("https://we_b.push.apple.com/a", "host_charset"),
        ("https://xn--wb-9ia.push.apple.com/a", None),
    ],
)
def test_endpoint_problem_is_the_shared_host_check(endpoint: str, problem: str | None) -> None:
    assert endpoint_problem(endpoint, DEFAULT_PUSH_HOSTS) == problem


def test_settings_default_push_hosts_are_the_four_push_services() -> None:
    assert settings().push_hosts == [
        "push.apple.com",
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "notify.windows.com",
    ]


@pytest.mark.parametrize("endpoint", UNSAFE_ENDPOINTS)
async def test_subscribe_refuses_internal_non_443_and_unlisted_hosts(
    client: httpx.AsyncClient, backend: Backend, endpoint: str
) -> None:
    device = await backend.device()
    response = await client.post(
        "/v1/push/subscribe", json=sub_body(endpoint), headers=auth(device)
    )
    assert response.status_code == 422, response.text
    data = response.json()
    assert [e["loc"] for e in data["errors"]] == [["body", "endpoint"]]
    assert data["errors"][0]["type"] in ("endpoint_not_https", "endpoint_not_allowed")
    assert await backend.store.subscriptions() == []


async def test_subscribe_follows_the_allow_list_in_the_settings(backend: Backend) -> None:
    app = create_app(settings=settings(push_hosts=["push.example"]), devices=TokenDevices())
    app.state.push_store = backend.store
    device = await backend.device()
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        ok = await c.post(
            "/v1/push/subscribe", json=sub_body("https://a.push.example/x"), headers=auth(device)
        )
        apple = await c.post("/v1/push/subscribe", json=sub_body(), headers=auth(device))
    assert ok.status_code == 204
    assert apple.status_code == 422


async def test_sender_refuses_a_disallowed_endpoint_without_any_request(
    service: PushService, vapid_key
) -> None:
    strict = WebPushSender(vapid_key, SUBJECT)  # the production check: the fake is not listed
    receiver = Receiver()
    sub = Subscription(service.endpoint("a"), receiver.p256dh, b64url(receiver.auth), None, None)
    try:
        result = await strict.send(sub, build_payload("x", 1))
    finally:
        await strict.close()
    assert result.outcome == "refused"
    assert service.hits == []


async def test_tick_drops_a_stored_row_that_fails_the_check_without_contacting_it(
    backend: Backend, service: PushService, vapid_key
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    await backend.subscribe(service.endpoint("planted"), Receiver())
    strict = WebPushSender(vapid_key, SUBJECT)
    try:
        assert await run_tick(backend, strict, at(7, 5)) == 0
    finally:
        await strict.close()
    assert service.hits == []
    assert await backend.subscription(service.endpoint("planted")) is None


@pytest.mark.parametrize("status", [301, 302, 303, 307, 308])
async def test_sender_never_follows_a_redirect(
    service: PushService, sender: WebPushSender, status: int
) -> None:
    second = PushService()
    await second.start()
    try:
        service.reply["/push/a"] = (status, {"Location": second.endpoint("b")})
        receiver = Receiver()
        sub = Subscription(
            service.endpoint("a"), receiver.p256dh, b64url(receiver.auth), None, None
        )
        result = await sender.send(sub, build_payload("x", 1), now=at(7, 5))
    finally:
        await second.close()
    assert (result.outcome, result.status) == ("failed", status)
    assert len(service.hits) == 1
    assert second.hits == []


async def test_sender_classifies_by_status_and_never_decodes_the_body(
    sender: WebPushSender,
) -> None:
    async def gone_with_junk(request: web.Request) -> web.Response:
        return web.Response(status=410, body=b"\xff\xfe\x00" * 1000)

    junk = web.Application()
    junk.router.add_post("/{tail:.*}", gone_with_junk)
    server = TestServer(junk, host="127.0.0.1")
    await server.start_server()
    try:
        receiver = Receiver()
        endpoint = str(server.make_url("/push/junk"))
        sub = Subscription(endpoint, receiver.p256dh, b64url(receiver.auth), None, None)
        result = await sender.send(sub, build_payload("x", 1), now=at(7, 5))
    finally:
        await server.close()
    assert (result.outcome, result.status) == ("gone", 410)


class FakeResolver:
    def __init__(self, *addresses: str) -> None:
        self.addresses = addresses

    async def resolve(self, host: str, port: int = 0, family: int = 0) -> list[dict[str, Any]]:
        return [
            {"hostname": host, "host": a, "port": port, "family": family, "proto": 0, "flags": 0}
            for a in self.addresses
        ]

    async def close(self) -> None:
        return None


@pytest.mark.parametrize(
    "addresses",
    [
        ("127.0.0.1",),
        ("10.0.0.5",),
        ("172.18.0.4",),
        ("192.168.1.10",),
        ("169.254.169.254",),
        ("::1",),
        ("fe80::1%eth0",),
        (GLOBAL_V4, "10.0.0.5"),  # one bad address is enough
        (),
    ],
)
async def test_the_resolver_refuses_any_non_global_address(addresses: tuple[str, ...]) -> None:
    guard = GlobalOnlyResolver(FakeResolver(*addresses))  # type: ignore[arg-type]
    with pytest.raises(NotGlobalAddress):
        await guard.resolve("web.push.apple.com", 443)


async def test_the_resolver_passes_global_addresses() -> None:
    guard = GlobalOnlyResolver(FakeResolver(GLOBAL_V4, GLOBAL_V6))  # type: ignore[arg-type]
    resolved = await guard.resolve("web.push.apple.com", 443)
    assert [r["host"] for r in resolved] == [GLOBAL_V4, GLOBAL_V6]


async def test_a_device_holds_at_most_five_subscriptions(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    device = await backend.device()
    bodies = [sub_body(f"https://web.push.apple.com/{i}") for i in range(6)]
    for body in bodies[:5]:
        response = await client.post("/v1/push/subscribe", json=body, headers=auth(device))
        assert response.status_code == 204
    response = await client.post("/v1/push/subscribe", json=bodies[5], headers=auth(device))
    assert response.status_code == 409
    assert response.json() == {"detail": "بلغ هذا الجهاز الحد الأقصى من الاشتراكات"}
    again = await client.post("/v1/push/subscribe", json=bodies[0], headers=auth(device))
    assert again.status_code == 204  # renewing one it already has is fine
    assert len(await backend.stored_endpoints(device)) == 5


# --- fix round 1: revocation (finding B) --------------------------------------------------------


async def test_revoking_a_device_deletes_its_subscriptions_and_stops_its_reminders(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    lost, kept = await backend.device(), await backend.device()
    await backend.subscribe(service.endpoint("lost"), Receiver(), lost)
    await backend.subscribe(service.endpoint("kept"), Receiver(), kept)

    assert await backend.devices.revoke(lost) is True
    assert await backend.stored_endpoints(lost) == []
    assert await backend.stored_endpoints(kept) == [service.endpoint("kept")]

    assert await run_tick(backend, sender, at(7, 5)) == 1
    assert service.hits_for("lost") == []
    assert len(service.hits_for("kept")) == 1


async def test_the_scheduler_read_skips_a_revoked_device_even_if_its_rows_remain(
    backend: Backend, service: PushService, sender: WebPushSender
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    lost, kept = await backend.device(), await backend.device()
    await backend.subscribe(service.endpoint("lost"), Receiver(), lost)
    await backend.subscribe(service.endpoint("kept"), Receiver(), kept)
    await backend.mark_revoked_only(lost)
    assert [s.endpoint for s in await backend.store.subscriptions()] == [service.endpoint("kept")]
    assert await run_tick(backend, sender, at(7, 5)) == 1
    assert service.hits_for("lost") == []


async def test_a_revoked_device_cannot_subscribe_with_a_still_valid_token(
    client: httpx.AsyncClient, backend: Backend
) -> None:
    device = await backend.device()
    await backend.devices.revoke(device)
    response = await client.post("/v1/push/subscribe", json=sub_body(), headers=auth(device))
    assert response.status_code == 403
    assert response.json() == {"detail": "غير مسموح"}
    assert await backend.stored_endpoints(device) == []


def test_the_subscription_read_joins_devices_and_no_statement_selects_star() -> None:
    reads = [sql for sql in ALL_SQL if "push_subscriptions AS s" in sql]
    assert len(reads) == 1
    assert "JOIN yawmi.devices AS d ON d.id = s.device_id" in reads[0]
    assert "d.revoked_at IS NULL" in reads[0]
    for sql in ALL_SQL:
        assert "SELECT *" not in sql.upper()


def test_no_store_statement_calls_the_release_function() -> None:
    """SEC-4: the store never frees another user's row, so a new image works with or without
    migration 0016 (the function is kept in the database, narrowed to the caller's own row)."""
    for sql in ALL_SQL:
        assert "release_push_endpoint" not in sql


# --- fix round 1: minors ------------------------------------------------------------------------


class FlakyBookkeeping(InMemoryPushStore):
    """`mark_ok` fails once, as a database error after the first send would."""

    failed = False

    async def mark_ok(self, endpoint: str, at: datetime) -> None:
        if not self.failed:
            self.failed = True
            raise ConnectionError("database went away")
        await super().mark_ok(endpoint, at)


async def test_a_bookkeeping_error_after_one_send_does_not_stop_the_others(
    service: PushService, sender: WebPushSender
) -> None:
    backend = Backend(FlakyBookkeeping())
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    device = await backend.device()
    await backend.subscribe(service.endpoint("a"), Receiver(), device)
    await backend.subscribe(service.endpoint("b"), Receiver(), device)
    assert await run_tick(backend, sender, at(7, 5)) == 1  # a: sent but unrecorded; b: sent
    assert len(service.hits) == 2


async def test_one_broken_habit_row_does_not_stop_the_other_reminders(
    service: PushService, sender: WebPushSender
) -> None:
    backend = Backend(InMemoryPushStore())
    await backend.habit("broken", "معطوبة", schedule_kind="weekdays", weekday_mask=None)
    await backend.reminder("broken", 7, 0)
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    receiver = Receiver()
    await backend.subscribe(service.endpoint("a"), receiver)
    assert await run_tick(backend, sender, at(7, 5)) == 1
    assert receiver.decrypt(service.hits[0].body)["notification"]["body"] == "المشي"


@pytest.mark.parametrize("value", ["²", "١٢٠", " ", "-5", "1.5"])
def test_retry_after_ignores_non_ascii_digits_and_junk(value: str) -> None:
    now = at(7, 5)
    assert retry_at(value, now) == now + timedelta(minutes=1)


async def test_the_vapid_jwt_carries_sub_aud_and_an_exp_within_a_day(
    service: PushService, sender: WebPushSender, vapid_key
) -> None:
    receiver = Receiver()
    endpoint = service.endpoint("a")
    sub = Subscription(endpoint, receiver.p256dh, b64url(receiver.auth), None, None)
    assert (await sender.send(sub, build_payload("x", 1))).outcome == "sent"
    header = service.hits[0].headers["Authorization"]
    token = header.removeprefix("vapid t=").split(",k=", 1)[0]
    audience = "http://127.0.0.1"  # scheme and lower-cased host, never the port
    claims = jwt.decode(token, vapid_key.public_key(), algorithms=["ES256"], audience=audience)
    assert claims["sub"] == SUBJECT
    assert claims["aud"] == audience
    assert 0 < claims["exp"] - pytime.time() <= 24 * 3600


def test_p256dh_off_the_curve_is_refused() -> None:
    off_curve = b64url(b"\x04" + b"\x01" * 64)
    with pytest.raises(ValueError):
        SubscribeIn.model_validate(
            {
                "endpoint": "https://web.push.apple.com/a",
                "keys": {"p256dh": off_curve, "auth": b64url(b"1" * 16)},
            }
        )


# --- fix round 2 --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("endpoint", "audience"),
    [
        ("https://WEB.Push.Apple.COM:443/x", "https://web.push.apple.com"),
        ("https://fcm.googleapis.com/fcm/send/abc", "https://fcm.googleapis.com"),
    ],
)
def test_the_vapid_audience_is_the_lower_cased_host_without_a_port(
    endpoint: str, audience: str
) -> None:
    assert vapid_audience(endpoint) == audience


def test_push_hosts_come_from_the_environment_as_json_or_a_comma_list(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("YAWMI_PUSH_HOSTS", '["push.apple.com", "fcm.googleapis.com"]')
    assert settings().push_hosts == ["push.apple.com", "fcm.googleapis.com"]
    monkeypatch.setenv("YAWMI_PUSH_HOSTS", "push.apple.com, Notify.Windows.com")
    assert settings().push_hosts == ["push.apple.com", "notify.windows.com"]
    monkeypatch.setenv("YAWMI_PUSH_HOSTS", "")
    assert settings().push_hosts == list(DEFAULT_PUSH_HOSTS)


@pytest.mark.parametrize(
    "bad",
    ["com", "*.push.apple.com", "push_apple.com", "push.apple.com:443", ".", "a..b", "-a.com"],
)
def test_a_malformed_push_host_stops_push_but_not_an_api_with_push_off(bad: str) -> None:
    with pytest.raises(ValueError, match="push_hosts"):
        settings(push_enabled=True, push_hosts=["push.apple.com", bad])
    off = settings(push_hosts=["push.apple.com", bad])
    assert off.push_enabled is False
    assert off.push_hosts == ["push.apple.com"]  # the malformed entry never matches anything


async def test_stop_awaits_the_cancelled_task_and_lets_its_own_cancellation_through() -> None:
    started = asyncio.Event()

    async def slow(now: datetime) -> int:
        started.set()
        await asyncio.sleep(3600)
        return 0

    loop = ReminderLoop(slow, interval=0.0)
    loop.start()
    await started.wait()
    await loop.stop()  # no exception: the task's cancellation is expected
    assert loop.task is not None and loop.task.cancelled()

    second = ReminderLoop(slow, interval=0.0)
    second.start()
    stopper = asyncio.create_task(second.stop())
    await asyncio.sleep(0)
    stopper.cancel()  # cancelling the caller of stop() is not swallowed
    with pytest.raises(asyncio.CancelledError):
        await stopper
    second.task.cancel()  # type: ignore[union-attr]


async def test_stop_closes_the_session_even_when_its_caller_is_cancelled() -> None:
    """M-10: `on_stop` (closing the HTTP session) runs in a `finally`."""
    started = asyncio.Event()
    closed: list[bool] = []

    async def stubborn(now: datetime) -> int:
        started.set()
        try:
            await asyncio.sleep(3600)
        except asyncio.CancelledError:
            await asyncio.sleep(0.05)  # winds down slowly, so stop() is still waiting
            raise
        return 0

    async def on_stop() -> None:
        closed.append(True)

    loop = ReminderLoop(stubborn, interval=0.0, on_stop=on_stop)
    loop.start()
    await started.wait()
    stopper = asyncio.create_task(loop.stop())
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    stopper.cancel()
    with pytest.raises(asyncio.CancelledError):
        await stopper
    assert closed == [True]


# --- two users: the per-user jobs and the endpoint transfer (design T3 section 5, step T4) --------
#
# The owner (`a`) and a second user (`b`) each have habits, reminders, devices and subscriptions.
# One tick of the loop goes through every active user, each on that user's tenant; the in-memory
# stores are one per user and share the endpoint registry, the Postgres ones run through the real
# `yawmi_api` role switch (an API pool with no default tenant).


class TwoUsers:
    def __init__(
        self,
        kind: str,
        app: FastAPI,
        owner: asyncpg.Pool | None = None,
        api: asyncpg.Pool | None = None,
    ) -> None:
        self.kind = kind
        self.app = app
        self.owner = owner  # fixtures are written through this one, as the superuser
        self.api = api  # what the app uses: sessions of yawmi_api, no tenant
        self.a = OWNER_ID
        self.b = uuid4()
        self.registry: dict[str, InMemoryPushStore] = {}
        self.per_user: PerUser[InMemoryPushStore] = PerUser(
            lambda: InMemoryPushStore(registry=self.registry)
        )
        self.stores: dict[UUID, InMemoryPushStore] = {}
        self.zones: dict[UUID, str] = {}  # the time zone each user chose (the default: Riyadh)

    async def set_zone(self, user: UUID, zone: str) -> None:
        """The user's `time_zone` setting: a settings row on Postgres, a map in memory."""
        self.zones[user] = zone
        if self.owner is not None:
            await self.owner.execute(
                "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'time_zone', $2::jsonb)"
                " ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
                user,
                json.dumps(zone),
            )

    async def setup(self) -> None:
        self.b = (await self.app.state.users.ensure(uuid4(), None)).id
        if self.owner is None:
            self.stores = {u: self.per_user.for_user(u) for u in (self.a, self.b)}
            self.app.state.push_store = self.per_user
        else:
            await self.cleanup()
            await self.owner.execute("INSERT INTO yawmi.users (id) VALUES ($1)", self.b)

    async def cleanup(self) -> None:
        if self.owner is None:
            return
        like = CODE_PREFIX + "%"
        await clear(self.owner)
        await self.owner.execute("DELETE FROM yawmi.user_settings WHERE user_id = $1", self.b)
        await self.owner.execute("DELETE FROM yawmi.devices WHERE user_id = $1", self.b)
        await self.owner.execute("DELETE FROM yawmi.users WHERE id = $1", self.b)
        await self.owner.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", like)

    def user_of(self, store: Any) -> UUID:
        """The user a `tick` store belongs to."""
        if self.owner is None:
            return next(u for u, s in self.stores.items() if s is store)
        return store._pool.tenant.user_id  # type: ignore[no-any-return]

    async def device(self, user: UUID) -> UUID:
        device = uuid4()
        self.app.state.devices.add_device(device, "web", name=CODE_PREFIX + "device", user_id=user)
        if self.owner is not None:
            await self.owner.execute(
                "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, $2, 'web', $3)",
                device,
                CODE_PREFIX + "device",
                user,
            )
        return device

    async def habit(self, user: UUID, code: str, title: str) -> None:
        if self.owner is None:
            self.stores[user].habits.append(
                HabitRow(
                    code=CODE_PREFIX + code,
                    title_ar=title,
                    kind="boolean",
                    unit=None,
                    target_per_period=Decimal(1),
                    period="day",
                    schedule_kind="every_day",
                    weekday_mask=None,
                    every_n=None,
                    anchor_day=None,
                    start_day=date(2026, 11, 1),
                    end_day=None,
                )
            )
            return
        await self.owner.execute(
            "INSERT INTO yawmi.habits (user_id, code, title_ar, kind, target_per_period, period,"
            " schedule_kind, start_day, created_by) VALUES ($1, $2, $3, 'boolean', 1, 'day',"
            " 'every_day', '2026-11-01', 'user')",
            user,
            CODE_PREFIX + code,
            title,
        )

    async def reminder(self, user: UUID, code: str, hour: int, minute: int) -> None:
        if self.owner is None:
            self.stores[user].reminders.append(
                Reminder(
                    id=uuid4(),
                    habit_code=CODE_PREFIX + code,
                    at_time=time(hour, minute),
                    weekday_mask=127,
                )
            )
            return
        await self.owner.execute(
            "INSERT INTO yawmi.habit_reminders (user_id, id, habit_code, at_time, weekday_mask)"
            " VALUES ($1, $2, $3, $4, 127)",
            user,
            uuid4(),
            CODE_PREFIX + code,
            time(hour, minute),
        )

    def store(self, user: UUID) -> PushStore:
        if self.owner is None:
            return self.stores[user]
        return AsyncpgPushStore(cast(Any, TenantPool(self.api, Tenant(user))))  # type: ignore[arg-type]

    async def subscribe(
        self, user: UUID, endpoint: str, receiver: Receiver, device: UUID | None = None
    ) -> UUID:
        device = device or await self.device(user)
        result = await self.store(user).upsert_subscription(
            device, endpoint, receiver.p256dh, b64url(receiver.auth)
        )
        assert result == "ok"
        return device

    async def endpoints(self, user: UUID) -> list[str]:
        if self.owner is None:
            return sorted(self.stores[user].subs)
        rows = await self.owner.fetch(
            "SELECT endpoint FROM yawmi.push_subscriptions WHERE user_id = $1 ORDER BY 1", user
        )
        return [r["endpoint"] for r in rows]

    async def tick_all(self, sender: WebPushSender, now: datetime, **limits: Any) -> int:
        """One tick of the loop over every active user (the production code on Postgres);
        `limits`: `budget` and `concurrency` of `tick_users`."""
        if self.owner is not None:
            tick_once = build_tick_once(self.api, sender, **limits)
            return await tick_once(now)

        async def users() -> list[UUID]:
            return [self.a, self.b]

        async def tick_user(user: UUID, at: datetime) -> int:
            zone = self.zones.get(user, TZ)
            return await scheduler.tick(self.stores[user], sender, at, tz=zone, week_start="sun")

        return await tick_users(users, tick_user, now, **limits)

    async def revoke(self, device: UUID) -> None:
        if self.owner is None:
            await self.app.state.devices.revoke(device)  # forgets it in every store
        else:
            assert await AsyncpgDeviceStore(self.api).revoke(device) is True


@asynccontextmanager
async def open_users(kind: str) -> AsyncIterator[TwoUsers]:
    devices = TokenDevices()
    app = create_app(settings=settings(), devices=devices)
    if kind == "memory":
        two = TwoUsers("memory", app)
        devices.on_revoke = lambda d: [s.forget_device(d) for s in two.stores.values()]
        await two.setup()
        yield two
        return
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        if IN_CI:
            pytest.fail("CI is set but TEST_DATABASE_URL is not: the database tests must run")
        pytest.skip("TEST_DATABASE_URL is not set (the Postgres tests run in CI)")
    owner = await create_owner_pool(url)
    await ensure_schema(owner)
    api = await install_api_pool()
    two = TwoUsers("postgres", app, owner, api)
    await two.setup()
    try:
        yield two
    finally:
        await two.cleanup()
        await uninstall_api_pool(api)
        await owner.close()


@pytest.fixture(params=["memory", "postgres"])
async def users(request: pytest.FixtureRequest) -> AsyncIterator[TwoUsers]:
    async with open_users(request.param) as two:
        yield two


@pytest.fixture
async def pg_users() -> AsyncIterator[TwoUsers]:
    """The same two users on Postgres alone (the `users` table is a database's)."""
    async with open_users("postgres") as two:
        yield two


def body_of(receiver: Receiver, hit: Hit) -> str:
    return str(receiver.decrypt(hit.body)["notification"]["body"])


async def test_one_tick_sends_each_user_only_their_own_reminders(
    users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    await users.habit(users.a, "water", "الماء")
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.a, "water", 7, 0)
    await users.reminder(users.b, "read", 7, 0)
    first, second = Receiver(), Receiver()
    await users.subscribe(users.a, service.endpoint("a"), first)
    await users.subscribe(users.b, service.endpoint("b"), second)

    assert await users.tick_all(sender, at(7, 5)) == 2

    [for_a] = service.hits_for("a")
    [for_b] = service.hits_for("b")
    assert body_of(first, for_a) == "الماء"
    assert body_of(second, for_b) == "القراءة"
    assert await users.tick_all(sender, at(7, 6)) == 0  # each user's send is claimed once
    assert len(service.hits) == 2


DUBAI = "Asia/Dubai"  # UTC+4: an hour ahead of Riyadh, no daylight saving


def dubai_at(hour: int, minute: int) -> datetime:
    """The UTC instant of `hour:minute` Dubai time on `DAY`."""
    return datetime.combine(DAY, time(hour, minute), UTC) - timedelta(hours=4)


async def test_each_user_is_reminded_at_their_own_local_time(
    users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    """Both users have a 07:00 reminder; one keeps Riyadh, the other chose Dubai (an hour ahead)."""
    await users.habit(users.a, "water", "الماء")
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.a, "water", 7, 0)
    await users.reminder(users.b, "read", 7, 0)
    await users.set_zone(users.b, DUBAI)
    first, second = Receiver(), Receiver()
    await users.subscribe(users.a, service.endpoint("a"), first)
    await users.subscribe(users.b, service.endpoint("b"), second)

    # 07:05 in Dubai is 06:05 in Riyadh: only b is reminded
    assert await users.tick_all(sender, dubai_at(7, 5)) == 1
    [for_b] = service.hits_for("b")
    assert body_of(second, for_b) == "القراءة"
    assert not service.hits_for("a")
    # 07:05 in Riyadh is 08:05 in Dubai, past b's window: only a is reminded, b is not again
    assert await users.tick_all(sender, at(7, 5)) == 1
    [for_a] = service.hits_for("a")
    assert body_of(first, for_a) == "الماء"
    assert len(service.hits_for("b")) == 1


async def test_a_user_with_no_subscription_costs_the_others_nothing(
    users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    await users.habit(users.a, "water", "الماء")
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.a, "water", 7, 0)
    await users.reminder(users.b, "read", 7, 0)
    await users.subscribe(users.a, service.endpoint("a"), Receiver())

    assert await users.tick_all(sender, at(7, 5)) == 1  # b is due, but has nowhere to be told
    assert len(service.hits_for("a")) == 1


@pytest.mark.parametrize("failing", ["a", "b"])
async def test_a_failure_for_one_user_does_not_stop_the_other(
    users: TwoUsers,
    service: PushService,
    sender: WebPushSender,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    failing: str,
) -> None:
    await users.habit(users.a, "water", "الماء")
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.a, "water", 7, 0)
    await users.reminder(users.b, "read", 7, 0)
    await users.subscribe(users.a, service.endpoint("a"), Receiver())
    await users.subscribe(users.b, service.endpoint("b"), Receiver())
    broken = users.a if failing == "a" else users.b
    kept = "b" if failing == "a" else "a"
    real_tick = scheduler.tick

    async def tick(store: Any, *args: Any, **kwargs: Any) -> int:
        if users.user_of(store) == broken:
            raise RuntimeError("provider-detail-xyz")
        return await real_tick(store, *args, **kwargs)

    monkeypatch.setattr(scheduler, "tick", tick)
    with caplog.at_level(logging.WARNING, logger="yawmi.push"):
        assert await users.tick_all(sender, at(7, 5)) == 1

    assert len(service.hits_for(kept)) == 1  # the other user was still reminded
    assert service.hits_for(failing) == []
    assert "RuntimeError" in caplog.text and "ref=" in caplog.text
    # the class and an opaque reference only: never a user id, an endpoint or the error's text
    assert "provider-detail-xyz" not in caplog.text
    assert str(users.a) not in caplog.text and str(users.b) not in caplog.text
    assert service.endpoint("a") not in caplog.text


async def test_the_loop_reads_the_active_users_by_id(pg_users: TwoUsers) -> None:
    assert pg_users.owner is not None
    sql = "UPDATE yawmi.users SET status = $2 WHERE id = $1"
    await pg_users.owner.execute(sql, pg_users.b, "disabled")
    assert await reminder_users(pg_users.api) == [OWNER_ID]
    await pg_users.owner.execute(sql, pg_users.b, "active")
    assert await reminder_users(pg_users.api) == sorted([OWNER_ID, pg_users.b])


async def test_a_disabled_user_gets_no_reminder(
    pg_users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    assert pg_users.owner is not None
    await pg_users.habit(pg_users.b, "read", "القراءة")
    await pg_users.reminder(pg_users.b, "read", 7, 0)
    await pg_users.subscribe(pg_users.b, service.endpoint("b"), Receiver())
    await pg_users.owner.execute(
        "UPDATE yawmi.users SET status = 'disabled' WHERE id = $1", pg_users.b
    )
    assert await pg_users.tick_all(sender, at(7, 5)) == 0
    assert service.hits == []


async def test_tick_users_runs_every_user_in_order_and_survives_a_failing_one(
    caplog: pytest.LogCaptureFixture,
) -> None:
    ids = [uuid4(), uuid4(), uuid4()]
    ran: list[UUID] = []

    async def listed() -> list[UUID]:
        return ids

    async def tick_user(user: UUID, now: datetime) -> int:
        ran.append(user)
        if user == ids[0]:
            raise ValueError("secret-text")
        return 2

    with caplog.at_level(logging.WARNING, logger="yawmi.push"):
        assert await tick_users(listed, tick_user, at(7, 5)) == 4
    assert ran == ids
    assert caplog.text.count("ValueError") == 1 and "secret-text" not in caplog.text
    assert str(ids[0]) not in caplog.text and reference(ids[0]) in caplog.text
    assert reference(ids[0]) != reference(ids[1])


async def test_tick_users_never_swallows_a_cancellation() -> None:
    async def listed() -> list[UUID]:
        return [uuid4()]

    async def tick_user(user: UUID, now: datetime) -> int:
        raise asyncio.CancelledError

    with pytest.raises(asyncio.CancelledError):
        await tick_users(listed, tick_user, at(7, 5))


async def test_a_browser_that_changes_account_rotates_and_a_never_reaches_it(
    users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    await users.habit(users.a, "water", "الماء")
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.a, "water", 7, 0)
    await users.reminder(users.b, "read", 7, 0)
    browser = Receiver()
    endpoint = service.endpoint("browser")
    await users.subscribe(users.a, endpoint, browser)
    assert await users.endpoints(users.a) == [endpoint]

    # the same browser signs in as b and presents the endpoint a still holds: refused, and
    # nothing of a's is deleted or rewritten (SEC-4, F36)
    device_b = await users.device(users.b)
    held = await users.store(users.a).subscriptions()
    taken = await users.store(users.b).upsert_subscription(
        device_b,
        endpoint,
        Receiver().p256dh,
        b64url(secrets.token_bytes(16)),  # b's own keys
    )
    assert taken == "taken"
    assert await users.store(users.a).subscriptions() == held  # device, keys, back-off: as before
    assert await users.endpoints(users.a) == [endpoint]
    assert await users.endpoints(users.b) == []

    # the browser proves it holds the subscription by rotating it: its old endpoint is dead at the
    # push service, and b subscribes the new one
    service.reply["/push/browser"] = (410, {})
    rotated = Receiver()
    await users.subscribe(users.b, service.endpoint("browser2"), rotated, device_b)

    assert await users.tick_all(sender, at(7, 5)) == 1
    [fresh] = service.hits_for("browser2")
    assert body_of(rotated, fresh) == "القراءة"  # b's notification reaches the browser
    # a's reminder went to the dead endpoint only (410) and its row is gone; it never reached a live one
    [stale] = service.hits_for("browser")
    assert body_of(browser, stale) == "الماء"
    assert all(body_of(rotated, h) != "الماء" for h in service.hits_for("browser2"))
    assert await users.endpoints(users.a) == []
    assert await users.endpoints(users.b) == [service.endpoint("browser2")]


async def test_a_same_user_repair_takes_its_endpoint_over_on_a_new_device(
    users: TwoUsers, service: PushService
) -> None:
    """(guard) A browser that pairs again (a new device id of the same user) moves its row."""
    endpoint = service.endpoint("browser")
    first = Receiver()
    old_device = await users.subscribe(users.a, endpoint, first)
    new_device = await users.device(users.a)
    second = Receiver()

    result = await users.store(users.a).upsert_subscription(
        new_device, endpoint, second.p256dh, b64url(second.auth)
    )

    assert result == "ok"
    [sub] = await users.store(users.a).subscriptions()
    assert (sub.endpoint, sub.device_id) == (endpoint, new_device) and sub.device_id != old_device
    assert (sub.p256dh, sub.auth) == (second.p256dh, b64url(second.auth))  # the new keys
    assert await users.endpoints(users.a) == [endpoint]


async def test_a_concurrent_insert_of_the_same_user_is_taken_over_not_refused(
    pg_users: TwoUsers, service: PushService
) -> None:
    """The insert of the same endpoint by the same user is still uncommitted when a second device
    of that user subscribes it: the second waits at `ON CONFLICT DO NOTHING`, finds the conflict
    gone empty, and takes the row over with its second `UPDATE` instead of answering `taken`."""
    users = pg_users
    assert users.owner is not None
    endpoint = service.endpoint("browser")
    first, second = await users.device(users.a), await users.device(users.a)
    holder = await users.owner.acquire()
    try:
        tx = holder.transaction()
        await tx.start()
        await holder.execute(
            "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
            " VALUES ($1, $2, $3, 'k', 'a')",
            users.a,
            endpoint,
            first,
        )
        pending = asyncio.ensure_future(
            users.store(users.a).upsert_subscription(second, endpoint, "p2", "a2")
        )
        for _ in range(100):  # until the second subscribe waits for the first one's row
            await asyncio.sleep(0.05)
            waiting = await users.owner.fetchval(
                "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"
            )
            if waiting:
                break
        assert not pending.done()
        await tx.commit()
        assert await asyncio.wait_for(pending, 10) == "ok"
    finally:
        await users.owner.release(holder)
    [sub] = await users.store(users.a).subscriptions()
    assert (sub.device_id, sub.p256dh, sub.auth) == (second, "p2", "a2")


async def test_a_browser_handed_over_after_a_logout_takes_the_same_endpoint(
    users: TwoUsers, service: PushService
) -> None:
    """(guard) a's logout revoked its device (its rows went), so b subscribes the very same
    endpoint with no rotation: a stale registry entry is not a holder."""
    endpoint = service.endpoint("browser")
    device_a = await users.subscribe(users.a, endpoint, Receiver())
    await users.revoke(device_a)
    assert await users.endpoints(users.a) == []

    await users.subscribe(users.b, endpoint, Receiver())  # asserts "ok"

    assert await users.endpoints(users.a) == []
    assert await users.endpoints(users.b) == [endpoint]


async def test_the_subscribe_route_refuses_the_endpoint_of_another_user(
    users: TwoUsers,
) -> None:
    from httpx import ASGITransport

    from yawmi.auth.deps import ERROR_HEADER

    first_device = await users.device(users.a)
    second_device = await users.device(users.b)
    endpoint = "https://web.push.apple.com/browser-that-moves"  # an allowed host: never contacted
    body = {
        "endpoint": endpoint,
        "keys": {"p256dh": Receiver().p256dh, "auth": b64url(secrets.token_bytes(16))},
    }

    def headers(device: UUID, user: UUID) -> dict[str, str]:
        token = issue_access(device, "web", SECRET, 900, user_id=user)
        return {"Authorization": f"Bearer {token}"}

    transport = ASGITransport(app=users.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        mine = await c.post("/v1/push/subscribe", json=body, headers=headers(first_device, users.a))
        stolen = await c.post(
            "/v1/push/subscribe", json=body, headers=headers(second_device, users.b)
        )
    assert mine.status_code == 204, mine.text
    assert stolen.status_code == 409, stolen.text
    assert stolen.headers[ERROR_HEADER] == "endpoint_taken"
    from yawmi.routes.push import ENDPOINT_TAKEN

    assert stolen.json() == {"detail": ENDPOINT_TAKEN}
    assert await users.endpoints(users.a) == [endpoint]
    assert await users.endpoints(users.b) == []


async def test_a_refused_subscribe_takes_nothing_from_the_current_holder(
    users: TwoUsers, service: PushService
) -> None:
    """A revoked device of b cannot take a's endpoint: the release comes after the checks."""
    endpoint = service.endpoint("browser")
    await users.subscribe(users.a, endpoint, Receiver())
    lost = await users.device(users.b)
    await users.revoke(lost)
    result = await users.store(users.b).upsert_subscription(lost, endpoint, "p", "a")
    assert result == "revoked"
    assert await users.endpoints(users.a) == [endpoint]
    assert await users.endpoints(users.b) == []


async def test_revoking_a_second_users_device_deletes_only_its_subscriptions(
    users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.b, "read", 7, 0)
    lost, kept = await users.device(users.b), await users.device(users.b)
    other = await users.device(users.a)
    await users.subscribe(users.b, service.endpoint("lost"), Receiver(), lost)
    await users.subscribe(users.b, service.endpoint("kept"), Receiver(), kept)
    await users.subscribe(users.a, service.endpoint("mine"), Receiver(), other)

    await users.revoke(lost)

    assert await users.endpoints(users.b) == [service.endpoint("kept")]
    assert await users.endpoints(users.a) == [service.endpoint("mine")]
    assert await users.tick_all(sender, at(7, 5)) == 1
    assert service.hits_for("lost") == []
    assert len(service.hits_for("kept")) == 1


# --- each user's tick has a time budget, and users run a few at a time ---------------------------


async def test_a_slow_provider_for_one_user_does_not_hold_the_other_users_reminder(
    users: TwoUsers,
    service: PushService,
    sender: WebPushSender,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await users.habit(users.a, "water", "الماء")
    await users.habit(users.b, "read", "القراءة")
    await users.reminder(users.a, "water", 7, 0)
    await users.reminder(users.b, "read", 7, 0)
    await users.subscribe(users.a, service.endpoint("slow"), Receiver())
    receiver = Receiver()
    await users.subscribe(users.b, service.endpoint("quick"), receiver)
    service.delays["/push/slow"] = 3.0  # a's push service hangs

    started = pytime.monotonic()
    with caplog.at_level(logging.WARNING, logger="yawmi.push"):
        sent = await users.tick_all(sender, at(7, 5), budget=0.5)
    elapsed = pytime.monotonic() - started

    assert sent == 1  # b's, accepted in the same tick; a's was given up on
    assert elapsed < 2.5  # the budget, not the slow endpoint, bounded a's turn
    [hit] = service.hits_for("quick")
    assert body_of(receiver, hit) == "القراءة"
    assert "TimeoutError" in caplog.text and "ref=" in caplog.text
    assert str(users.a) not in caplog.text and service.endpoint("slow") not in caplog.text


async def test_no_tenant_connection_is_held_across_a_network_send(
    pg_users: TwoUsers, service: PushService, sender: WebPushSender
) -> None:
    users = pg_users
    for user, code, title, name in (
        (users.a, "water", "الماء", "slow"),
        (users.b, "read", "القراءة", "quick"),
    ):
        await users.habit(user, code, title)
        await users.reminder(user, code, 7, 0)
        await users.subscribe(user, service.endpoint(name), Receiver())
    service.delays["/push/slow"] = 1.5

    tick = asyncio.create_task(users.tick_all(sender, at(7, 5), budget=5.0))
    while not (service.hits_for("slow") and service.hits_for("quick")):
        await asyncio.sleep(0.02)
    for _ in range(100):  # b's own bookkeeping may still be on a connection for a moment
        if users.api.get_size() == users.api.get_idle_size():
            break
        await asyncio.sleep(0.01)
    assert not tick.done()  # a's send is still in flight...
    assert users.api.get_size() == users.api.get_idle_size()  # ...and no connection is out with it
    assert await tick == 2


async def test_tick_users_gives_a_timed_out_user_up_for_this_tick_and_retries_on_the_next(
    caplog: pytest.LogCaptureFixture,
) -> None:
    slow, quick = uuid4(), uuid4()
    attempts: dict[UUID, int] = {slow: 0, quick: 0}

    async def listed() -> list[UUID]:
        return [slow, quick]

    async def tick_user(user: UUID, now: datetime) -> int:
        attempts[user] += 1
        if user == slow and attempts[user] == 1:
            await asyncio.sleep(5)  # cancelled by the budget
        return 1

    with caplog.at_level(logging.WARNING, logger="yawmi.push"):
        assert await tick_users(listed, tick_user, at(7, 5), budget=0.05) == 1
        assert await tick_users(listed, tick_user, at(7, 6), budget=0.05) == 2
    assert attempts == {slow: 2, quick: 2}
    assert caplog.text.count("TimeoutError") == 1
    assert reference(slow) in caplog.text and str(slow) not in caplog.text


async def test_tick_users_runs_a_bounded_number_of_users_at_once() -> None:
    ids = [uuid4() for _ in range(10)]
    running = peak = 0

    async def listed() -> list[UUID]:
        return ids

    async def tick_user(user: UUID, now: datetime) -> int:
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.02)
        running -= 1
        return 1

    assert await tick_users(listed, tick_user, at(7, 5), concurrency=3) == 10
    assert peak == 3  # in parallel, but never more than asked
    assert scheduler.MAX_CONCURRENT_USERS == 4 and scheduler.USER_BUDGET_SECONDS == 20.0


# --- SEC-3: the reminder pass is bounded per tenant (R6, R7) -------------------------------------


async def test_g1_each_user_is_judged_at_their_own_turn() -> None:
    ids = [uuid4() for _ in range(3)]
    base = at(7, 5)
    instants = iter(base + timedelta(seconds=n) for n in range(3))
    seen: list[datetime] = []

    async def listed() -> list[UUID]:
        return ids

    async def tick_user(user: UUID, now: datetime) -> int:
        seen.append(now)
        return 0

    await tick_users(listed, tick_user, base, clock=lambda: next(instants), concurrency=1)
    assert seen == [base + timedelta(seconds=n) for n in range(3)]  # L0: all equal `base`


async def test_g3_hostile_accounts_hold_a_slot_for_at_most_the_budget(
    caplog: pytest.LogCaptureFixture,
) -> None:
    hostile = [uuid4() for _ in range(3)]
    quiet = uuid4()
    sent_at: list[float] = []

    async def listed() -> list[UUID]:
        return [*hostile, quiet]

    async def tick_user(user: UUID, now: datetime) -> int:
        if user in hostile:
            await asyncio.Event().wait()  # a send that never returns
        sent_at.append(pytime.monotonic())
        return 1

    started = pytime.monotonic()
    with caplog.at_level(logging.WARNING, logger="yawmi.push"):
        async with asyncio.timeout(3):
            total = await tick_users(listed, tick_user, at(7, 5), budget=0.3, concurrency=2)
    assert total == 1
    assert sent_at[0] - started <= math.ceil(3 / 2) * 0.3 + 0.3
    assert caplog.text.count("TimeoutError") == 3


async def test_f3_the_budget_frees_the_slot_of_a_user_whose_assembly_is_busy(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from goals_harness import MemoryGoals

    from yawmi.goals import service as goals_service

    stop, entered, finished = threading.Event(), threading.Event(), threading.Event()

    def busy(**kwargs: Any) -> Any:
        entered.set()
        try:
            end = pytime.perf_counter() + 2.0
            while pytime.perf_counter() < end and not stop.is_set():
                pass
        finally:
            finished.set()

    monkeypatch.setattr(goals_service, "build_goals", busy)
    sources = MemoryGoals().sources()
    a, b = uuid4(), uuid4()
    b_ended: list[float] = []
    gaps = [0.0]

    async def listed() -> list[UUID]:
        return [a, b]

    async def tick_user(user: UUID, now: datetime) -> int:
        if user == a:
            await goals_service.load_goals(sources, DAY, "sun")
            return 0
        b_ended.append(pytime.monotonic())
        return 1

    async def heartbeat() -> None:
        last = pytime.perf_counter()
        while True:
            await asyncio.sleep(0.02)
            now = pytime.perf_counter()
            gaps[0] = max(gaps[0], now - last)
            last = now

    beat = asyncio.create_task(heartbeat())
    started = pytime.monotonic()
    try:
        with caplog.at_level(logging.WARNING, logger="yawmi.push"):
            total = await tick_users(listed, tick_user, at(7, 5), budget=0.5, concurrency=2)
        elapsed = pytime.monotonic() - started
    finally:
        await asyncio.sleep(0.05)  # the heartbeat that was held records its gap
        beat.cancel()
        stop.set()
        if entered.is_set():
            assert finished.wait(5), "the busy assembly did not finish"
    assert gaps[0] < 0.25, gaps[0]  # L0: about 2 s, the assembly holds the loop
    assert elapsed < 1.5 and total == 1 and b_ended
    assert caplog.text.count("TimeoutError") == 1


async def test_g2_one_users_sends_run_concurrently(
    backend: Backend, service: PushService, sender: WebPushSender, monkeypatch: pytest.MonkeyPatch
) -> None:
    await backend.habit("walk", "المشي")
    await backend.reminder("walk", 7, 0)
    for n in range(12):
        await backend.subscribe(service.endpoint(f"s{n}"), Receiver())
    in_flight = peak = 0
    original = sender.send

    async def slow(sub: Any, payload: Any, *, now: datetime) -> Any:
        nonlocal in_flight, peak
        in_flight += 1
        peak = max(peak, in_flight)
        try:
            await asyncio.sleep(0.2)
            return await original(sub, payload, now=now)
        finally:
            in_flight -= 1

    monkeypatch.setattr(sender, "send", slow)
    started = pytime.monotonic()
    assert await run_tick(backend, sender, at(7, 5)) == 12
    assert peak == limits.PUSH_SEND_CONCURRENCY  # L0: 1
    assert pytime.monotonic() - started < 12 * 0.2


async def test_g2_one_goal_notice_goes_to_every_subscription_at_once(
    backend: Backend, service: PushService, sender: WebPushSender, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The same as above for a goal-indicator notice (`_send_notice`, the other caller of
    `_deliver_all`): one due notice, twelve deliverable subscriptions."""
    from goals_harness import MemoryGoals

    from yawmi.prefs.memory import InMemoryPrefsStore

    if backend.pool is not None:  # the claim a run leaves is a row; `clear` does not remove it
        await backend.pool.execute("DELETE FROM yawmi.notice_sends WHERE kind = 'goal_indicator'")
    goals = MemoryGoals()
    await goals.outcome("G-00000001", title="الصحة البدنية")
    for i in range(5):
        await goals.task("G-00000001", f"مهمة {i}", done=i < 2)
    await goals.put_indicator(
        subject_ref="G-00000001", reminder={"time": "20:00", "days_mask": 127}
    )
    for n in range(12):
        await backend.subscribe(service.endpoint(f"s{n}"), Receiver())
    in_flight = peak = 0
    original = sender.send

    async def slow(sub: Any, payload: Any, *, now: datetime) -> Any:
        nonlocal in_flight, peak
        in_flight += 1
        peak = max(peak, in_flight)
        try:
            await asyncio.sleep(0.2)
            return await original(sub, payload, now=now)
        finally:
            in_flight -= 1

    monkeypatch.setattr(sender, "send", slow)
    started = pytime.monotonic()
    sent = await tick(
        backend.store,
        sender,
        at(20, 3),
        tz=TZ,
        week_start="sun",
        prefs=InMemoryPrefsStore(),
        goal_sources=goals.sources(),
    )
    try:
        assert sent == 12
        assert peak == limits.PUSH_SEND_CONCURRENCY  # L0: 1
        assert pytime.monotonic() - started < 12 * 0.2
    finally:
        if backend.pool is not None:
            await backend.pool.execute(
                "DELETE FROM yawmi.notice_sends WHERE kind = 'goal_indicator'"
            )


async def test_f2_a_claim_of_one_user_does_not_hold_back_another_users_notice(
    pg_users: TwoUsers, service: PushService, sender: WebPushSender, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The claim read has no `user_id` predicate: the row-level policy of the tenant connection is
    its only filter. A's claimed `(goal_indicator, G-00000001, day)` must not hide B's notice."""
    from yawmi.db.tenant import tenant_db
    from yawmi.goals.tasks_store import AsyncpgGoalTaskStore
    from yawmi.indicators.models import IndicatorIO
    from yawmi.indicators.store import AsyncpgIndicatorStore
    from yawmi.push import notices

    two = pg_users
    assert two.owner is not None and two.api is not None
    ref = "G-00000001"
    receivers = {"a": Receiver(), "b": Receiver()}
    loaded: list[UUID] = []
    original = notices.load_goals

    async def spy(sources: Any, day: date, week_start: Any) -> Any:
        loaded.append(sources.indicators._pool.tenant.user_id)
        return await original(sources, day, week_start)

    monkeypatch.setattr(notices, "load_goals", spy)
    try:
        for name, user in (("a", two.a), ("b", two.b)):
            await two.owner.execute(
                "INSERT INTO yawmi.outcomes (user_id, code, title, track, target_date, acceptance,"
                " status) VALUES ($1, $2, 'الصحة البدنية', 'المسار', '2035-12-31', 'معيار',"
                " 'active') ON CONFLICT (user_id, code) DO NOTHING",
                user,
                ref,
            )
            db = tenant_db(Tenant(user), pool=two.api)
            tasks = AsyncpgGoalTaskStore(db)
            for i in range(5):
                task = await tasks.create(ref, f"مهمة {i}", None, at(7, 0))
                if i < 2:
                    await tasks.patch(task.id, {"done": True}, at(7, 0))
            await AsyncpgIndicatorStore(db).put(
                IndicatorIO(
                    subject_kind="goal",
                    subject_ref=ref,
                    source="tasks",
                    measure="completion",
                    period="all",
                    display="ring",
                    reminder={"time": "20:00", "days_mask": 127},  # type: ignore[arg-type]
                )
            )
            await two.subscribe(user, service.endpoint(name), receivers[name])
        assert await two.store(two.a).claim_notice("goal_indicator", ref, DAY)  # only A's
        assert await two.tick_all(sender, at(20, 3)) == 1
        assert loaded == [two.b]  # A's goals were not assembled, B's were
        assert service.hits_for("a") == []
        [hit] = service.hits_for("b")
        assert body_of(receivers["b"], hit) == "الصحة البدنية: 2 من 5"
    finally:
        for table, column, value in (
            ("notice_sends", "kind", "goal_indicator"),
            ("indicators", "subject_ref", ref),
            ("goal_tasks", "goal_ref", ref),
            ("outcomes", "code", ref),
        ):
            await two.owner.execute(f"DELETE FROM yawmi.{table} WHERE {column} = $1", value)


async def test_g1b_the_clock_is_anchored_to_the_now_the_pass_was_given(
    users: TwoUsers, sender: WebPushSender, monkeypatch: pytest.MonkeyPatch
) -> None:
    if users.owner is None:
        pytest.skip("the reminder loop reads its users from Postgres")
    seen: list[datetime] = []

    async def recording_tick(store: Any, send: Any, now: datetime, **kwargs: Any) -> int:
        seen.append(now)
        await asyncio.sleep(0.05)
        return 0

    monkeypatch.setattr(scheduler, "tick", recording_tick)
    fixed = at(7, 5)
    await users.tick_all(sender, fixed, concurrency=1)
    assert len(seen) >= 2
    for instant in seen:
        assert fixed <= instant <= fixed + timedelta(seconds=5)  # not the wall-clock date
        assert instant.astimezone(ZoneInfo(TZ)).date() == DAY
    assert seen[1] >= seen[0] + timedelta(seconds=0.04)  # L0: both equal `fixed`
