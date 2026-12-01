"""Accounts (design T3 section 3, step T3): the Supabase session exchange, the owner claim and
`GET /v1/me`, on the in-memory stores and on Postgres through a real `yawmi_api` login.

The Supabase side is faked the way `test_auth_supabase` fakes it: an EC key pair generated here
and a fetcher that serves its JWKS, injected as `app.state.jwks`, so no network is touched. Every
secret is random per run.
"""

import asyncio
import json
import logging
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import httpx
import jwt
import pytest
from api_harness import http_client, open_api_login, open_pool
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI, Request
from httpx import ASGITransport
from jwt.algorithms import ECAlgorithm
from pydantic import SecretStr
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from yawmi import admin
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.session import KeyedGuard, client_address
from yawmi.auth.supabase import JwksCache, http_jwks_fetcher
from yawmi.auth.tokens import issue_access, verify_access
from yawmi.auth.users import (
    OWNED_TABLES,
    AsyncpgUsersStore,
    ClaimRefused,
    InMemoryUsersStore,
    User,
    UsersStore,
    hash_claim_code,
)
from yawmi.db.pool import get_pool
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.routes import account
from yawmi.routes.account import CLAIM_PER_USER, CLAIM_WINDOW
from yawmi.settings import Settings

SUPABASE_URL = "https://project-ref.supabase.test"
ISSUER = f"{SUPABASE_URL}/auth/v1"
KID = "account-test-key"
JWT_SECRET = secrets.token_urlsafe(32)  # random per run: no credential in the source
TTL = 900
UNAUTHORIZED = {"detail": "غير مصرّح"}
BAD_CODE = {"detail": "الكود غير صالح أو منتهٍ"}
DEVICE_PREFIX = "t3-account-"


def make_settings() -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(JWT_SECRET),
        supabase_url=SUPABASE_URL,
        cookie_secure=True,
    )


SIGNING_KEY = ec.generate_private_key(ec.SECP256R1())
OTHER_KEY = ec.generate_private_key(ec.SECP256R1())


def _jwks_document() -> dict[str, Any]:
    jwk = json.loads(ECAlgorithm.to_jwk(SIGNING_KEY.public_key()))
    jwk.update({"kid": KID, "alg": "ES256", "use": "sig"})
    return {"keys": [jwk]}


async def _fetch_jwks() -> dict[str, Any]:
    return _jwks_document()


def supabase_token(
    sub: UUID, *, email: str | None = "person@example.test", key: Any = None, **overrides: Any
) -> str:
    payload: dict[str, Any] = {
        "sub": str(sub),
        "aud": "authenticated",
        "iss": ISSUER,
        "exp": datetime.now(UTC) + timedelta(minutes=5),
    }
    if email is not None:
        payload["email"] = email
    payload.update(overrides)
    return jwt.encode(payload, key or SIGNING_KEY, algorithm="ES256", headers={"kid": KID})


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# Backends: the in-memory stores, or Postgres through a real yawmi_api login
# ---------------------------------------------------------------------------


class MemoryBackend:
    kind = "memory"

    def __init__(self) -> None:
        self.devices = InMemoryDeviceStore()
        self._data: set[UUID] = set()
        self.users = InMemoryUsersStore(devices=self.devices, has_data=self._data.__contains__)

    async def give_data(self, user_id: UUID) -> None:
        self._data.add(user_id)

    async def disable(self, user_id: UUID) -> None:
        self.users.set_status(user_id, "disabled")

    async def user_count(self) -> int:
        return self.users.count()

    async def device_count(self) -> int:
        return len(await self.devices.list_devices())

    async def owner_row(self) -> dict[str, Any]:
        owner = await self.users.get(OWNER_ID)
        assert owner is not None
        return {"email": owner.email, "auth_sub": self.users.auth_sub_of(OWNER_ID)}

    async def claim_used(self, code: str) -> bool:
        return self.users.claim_used(hash_claim_code(code))

    def break_claim_commit(self) -> None:
        self.users.fail_before_commit = True

    async def active_devices(self, user_id: UUID) -> int:
        devices = await self.devices.list_devices()
        return sum(1 for d in devices if d.user_id == user_id and d.revoked_at is None)

    async def move_device(self, device_id: UUID, user_id: UUID) -> None:
        self.devices.move_device(device_id, user_id)


class PostgresBackend:
    kind = "postgres"

    def __init__(self, fixtures: asyncpg.Pool) -> None:
        self.fixtures = fixtures  # superuser, for scene setting and cleanup only
        pool = get_pool()  # the real yawmi_api login
        self.devices = AsyncpgDeviceStore(pool)
        self.users: UsersStore = AsyncpgUsersStore(pool)
        self._subs: list[UUID] = []
        self._trigger = False

    def track(self, sub: UUID) -> UUID:
        self._subs.append(sub)
        return sub

    async def give_data(self, user_id: UUID) -> None:
        await self.fixtures.execute(
            "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'ai_lines', '1')",
            user_id,
        )

    async def disable(self, user_id: UUID) -> None:
        await self.fixtures.execute(
            "UPDATE yawmi.users SET status = 'disabled' WHERE id = $1", user_id
        )

    async def user_count(self) -> int:
        return await self.fixtures.fetchval("SELECT count(*) FROM yawmi.users")

    async def device_count(self) -> int:
        return await self.fixtures.fetchval(
            "SELECT count(*) FROM yawmi.devices WHERE name LIKE $1", DEVICE_PREFIX + "%"
        )

    async def owner_row(self) -> dict[str, Any]:
        row = await self.fixtures.fetchrow(
            "SELECT email, auth_sub FROM yawmi.users WHERE id = $1", OWNER_ID
        )
        return dict(row)

    async def claim_used(self, code: str) -> bool:
        return await self.fixtures.fetchval(
            "SELECT used_at IS NOT NULL FROM yawmi.owner_claims WHERE code_hash = $1",
            hash_claim_code(code),
        )

    def break_claim_commit(self) -> None:
        self._trigger = True

    async def active_devices(self, user_id: UUID) -> int:
        return await self.fixtures.fetchval(
            "SELECT count(*) FROM yawmi.devices WHERE user_id = $1 AND revoked_at IS NULL", user_id
        )

    async def move_device(self, device_id: UUID, user_id: UUID) -> None:
        await self.fixtures.execute(
            "UPDATE yawmi.devices SET user_id = $2 WHERE id = $1", device_id, user_id
        )

    async def install_race_trigger(self, detail: str) -> None:
        """The claim's last step fails like a lost race: a unique violation whose DETAIL names
        an identity, as Postgres would print it."""
        await self.fixtures.execute("CREATE TABLE yawmi.t3_race_detail (detail text NOT NULL)")
        await self.fixtures.execute("INSERT INTO yawmi.t3_race_detail VALUES ($1)", detail)
        await self.fixtures.execute(
            """
            CREATE FUNCTION yawmi.t3_race() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
            BEGIN
              RAISE unique_violation USING MESSAGE = 'duplicate key value',
                DETAIL = (SELECT d.detail FROM yawmi.t3_race_detail AS d LIMIT 1);
            END $$;
            CREATE TRIGGER t3_race BEFORE UPDATE ON yawmi.owner_claims
            FOR EACH ROW EXECUTE FUNCTION yawmi.t3_race();
            """
        )

    async def install_trigger(self) -> None:
        await self.fixtures.execute(
            """
            CREATE FUNCTION yawmi.t3_refuse_claim() RETURNS trigger LANGUAGE plpgsql
            AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$;
            CREATE TRIGGER t3_refuse_claim BEFORE UPDATE ON yawmi.owner_claims
            FOR EACH ROW EXECUTE FUNCTION yawmi.t3_refuse_claim();
            """
        )

    async def cleanup(self) -> None:
        db = self.fixtures
        await db.execute("DROP TRIGGER IF EXISTS t3_refuse_claim ON yawmi.owner_claims")
        await db.execute("DROP FUNCTION IF EXISTS yawmi.t3_refuse_claim()")
        await db.execute("DROP TRIGGER IF EXISTS t3_race ON yawmi.owner_claims")
        await db.execute("DROP FUNCTION IF EXISTS yawmi.t3_race()")
        await db.execute("DROP TABLE IF EXISTS yawmi.t3_race_detail")
        await db.execute(
            "DELETE FROM yawmi.owner_claims WHERE user_id = $1 OR user_id IN (SELECT id FROM "
            "yawmi.users WHERE auth_sub = ANY($2::uuid[]) AND NOT is_owner)",
            OWNER_ID,
            self._subs,
        )
        await db.execute(
            "DELETE FROM yawmi.user_settings WHERE user_id IN (SELECT id FROM yawmi.users "
            "WHERE auth_sub = ANY($1::uuid[]) AND NOT is_owner)",
            self._subs,
        )
        await db.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", DEVICE_PREFIX + "%")
        await db.execute(
            "DELETE FROM yawmi.pairing_codes WHERE user_id IN (SELECT id FROM yawmi.users "
            "WHERE auth_sub = ANY($1::uuid[]) AND NOT is_owner)",
            self._subs,
        )
        await db.execute(
            "DELETE FROM yawmi.users WHERE auth_sub = ANY($1::uuid[]) AND NOT is_owner", self._subs
        )
        await db.execute(
            "UPDATE yawmi.users SET auth_sub = NULL, email = NULL, claimed_at = NULL WHERE id = $1",
            OWNER_ID,
        )


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Any]:
    if request.param == "memory":
        yield MemoryBackend()
        return
    async with open_pool() as fixtures, open_api_login():
        pg = PostgresBackend(fixtures)
        await pg.cleanup()  # a previous run that died leaves nothing behind
        try:
            yield pg
        finally:
            await pg.cleanup()


def new_sub(backend: Any) -> UUID:
    sub = uuid4()
    return backend.track(sub) if isinstance(backend, PostgresBackend) else sub


@pytest.fixture
def app(backend: Any) -> FastAPI:
    application = create_app(settings=make_settings(), devices=backend.devices, users=backend.users)
    application.state.jwks = JwksCache(_fetch_jwks)
    return application


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(app) as c:
        yield c


async def session(
    client: httpx.AsyncClient, token: str, *, kind: str = "web", name: str = "Safari"
) -> httpx.Response:
    return await client.post(
        "/v1/auth/session",
        headers=bearer(token),
        json={"device_name": DEVICE_PREFIX + name, "kind": kind},
    )


async def claim(client: httpx.AsyncClient, token: str, code: str) -> httpx.Response:
    return await client.post("/v1/auth/claim-owner", headers=bearer(token), json={"code": code})


# ---------------------------------------------------------------------------
# POST /v1/auth/session
# ---------------------------------------------------------------------------


async def test_session_creates_a_user_and_a_device_bound_to_it(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = new_sub(backend)
    response = await session(client, supabase_token(sub, email="a@example.test"))
    assert response.status_code == 200
    body = response.json()
    assert body["refresh_token"] is None  # web: the refresh token is in the cookie only
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["set-cookie"].startswith(f"yawmi_rt={body['device_id']}.")
    claims = verify_access(body["access_token"], JWT_SECRET)
    assert claims.sub == UUID(body["device_id"])
    assert claims.kind == "web"
    assert claims.uid is not None and claims.uid != OWNER_ID
    device = await backend.devices.get_device(claims.sub)
    assert device is not None
    assert device.user_id == claims.uid
    assert device.kind == "web"
    user = await backend.users.get(claims.uid)
    assert user is not None
    assert (user.email, user.is_owner, user.status) == ("a@example.test", False, "active")


async def test_session_for_an_iphone_returns_the_refresh_token(
    client: httpx.AsyncClient, backend: Any
) -> None:
    response = await session(client, supabase_token(new_sub(backend)), kind="iphone")
    assert response.status_code == 200
    body = response.json()
    assert isinstance(body["refresh_token"], str) and len(body["refresh_token"]) >= 43
    assert "set-cookie" not in response.headers


async def test_the_same_sub_twice_is_the_same_user_with_two_devices(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = new_sub(backend)
    first = await session(client, supabase_token(sub, email="old@example.test"))
    second = await session(client, supabase_token(sub, email="new@example.test"), name="Phone")
    one = verify_access(first.json()["access_token"], JWT_SECRET)
    two = verify_access(second.json()["access_token"], JWT_SECRET)
    assert one.uid == two.uid
    assert one.sub != two.sub
    user = await backend.users.get(one.uid)
    assert user is not None and user.email == "new@example.test"  # the email follows Supabase


async def test_two_subs_are_two_users(client: httpx.AsyncClient, backend: Any) -> None:
    a = await session(client, supabase_token(new_sub(backend)))
    b = await session(client, supabase_token(new_sub(backend)))
    uid_a = verify_access(a.json()["access_token"], JWT_SECRET).uid
    uid_b = verify_access(b.json()["access_token"], JWT_SECRET).uid
    assert uid_a != uid_b


def _bad_tokens() -> list[Any]:
    sub = uuid4()
    return [
        pytest.param("not-a-jwt", id="garbage"),
        pytest.param(
            supabase_token(sub, exp=datetime.now(UTC) - timedelta(minutes=5)), id="expired"
        ),
        pytest.param(supabase_token(sub, aud="someone-else"), id="wrong-audience"),
        pytest.param(supabase_token(sub, iss="https://evil.test/auth/v1"), id="wrong-issuer"),
        pytest.param(supabase_token(sub, is_anonymous=True), id="anonymous"),
        pytest.param(supabase_token(sub, key=OTHER_KEY), id="wrong-key"),
        pytest.param(issue_access(uuid4(), "web", JWT_SECRET, TTL), id="our-own-device-token"),
    ]


@pytest.mark.parametrize("token", _bad_tokens())
async def test_a_bad_supabase_token_is_401_and_creates_nothing(
    client: httpx.AsyncClient, backend: Any, token: str
) -> None:
    users, devices = await backend.user_count(), await backend.device_count()
    response = await session(client, token)
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED
    assert response.headers["www-authenticate"] == "Bearer"
    assert (await backend.user_count(), await backend.device_count()) == (users, devices)


async def test_session_without_a_token_is_401(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/v1/auth/session", json={"device_name": DEVICE_PREFIX + "x", "kind": "web"}
    )
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


@pytest.mark.parametrize("kind", ["watch", "service", "android"])
async def test_session_only_makes_web_or_iphone_devices(
    client: httpx.AsyncClient, backend: Any, kind: str
) -> None:
    response = await session(client, supabase_token(new_sub(backend)), kind=kind)
    assert response.status_code == 422


BAD_DEVICE_NAMES = [
    "",
    "   ",
    "x" * 101,
    "a\x00b",
    "\x1b[31mred\x1b[0m",  # ANSI colour
    "x\x1b]52;c;AAAA\x07",  # OSC 52: writes the operator's clipboard
    "a\nb\tforged\tline",  # a forged listing line
    "a\rb",
    "\x9b31m",  # C1 control sequence introducer
    "Safari\u202e",  # right-to-left override
    "a\u2066b",  # left-to-right isolate
    "a\u200bb",  # zero-width space
    "a\u2028b",  # line separator
]


@pytest.mark.parametrize("name", BAD_DEVICE_NAMES)
async def test_session_refuses_a_bad_device_name(
    client: httpx.AsyncClient, backend: Any, name: str
) -> None:
    response = await client.post(
        "/v1/auth/session",
        headers=bearer(supabase_token(new_sub(backend))),
        json={"device_name": name, "kind": "web"},
    )
    assert response.status_code == 422


async def test_session_for_a_disabled_user_is_401_and_makes_no_device(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = new_sub(backend)
    first = await session(client, supabase_token(sub))
    await backend.disable(verify_access(first.json()["access_token"], JWT_SECRET).uid)
    devices = await backend.device_count()
    response = await session(client, supabase_token(sub))
    assert response.status_code == 401
    assert await backend.device_count() == devices


async def test_session_keeps_a_plain_arabic_device_name(
    client: httpx.AsyncClient, backend: Any
) -> None:
    response = await session(client, supabase_token(new_sub(backend)), name="هاتف أحمد 2")
    assert response.status_code == 200
    device = await backend.devices.get_device(UUID(response.json()["device_id"]))
    assert device is not None and device.name == DEVICE_PREFIX + "هاتف أحمد 2"


# --- S6: a capped number of live devices per user --------------------------------------------

DEVICE_LIMIT = {"detail": "بلغ هذا الحساب حدّ الأجهزة المقترنة"}


async def test_a_web_session_at_the_cap_revokes_the_oldest_web_device(
    monkeypatch: pytest.MonkeyPatch, client: httpx.AsyncClient, backend: Any
) -> None:
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 3)
    token = supabase_token(new_sub(backend))
    first = [(await session(client, token, name=f"w{n}")).json() for n in range(3)]
    uid = verify_access(first[0]["access_token"], JWT_SECRET).uid
    fourth = await session(client, token, name="w3")
    assert fourth.status_code == 200
    oldest = await backend.devices.get_device(UUID(first[0]["device_id"]))
    assert oldest is not None and oldest.revoked_at is not None and oldest.refresh_hash is None
    for body in first[1:]:
        live = await backend.devices.get_device(UUID(body["device_id"]))
        assert live is not None and live.revoked_at is None
    assert await backend.active_devices(uid) == 3


async def test_an_iphone_session_at_the_cap_is_refused(
    monkeypatch: pytest.MonkeyPatch, client: httpx.AsyncClient, backend: Any
) -> None:
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 3)
    token = supabase_token(new_sub(backend))
    phones = [await session(client, token, kind="iphone", name=f"p{n}") for n in range(3)]
    uid = verify_access(phones[0].json()["access_token"], JWT_SECRET).uid
    refused = await session(client, token, kind="iphone", name="p3")
    assert refused.status_code == 409
    assert refused.json() == DEVICE_LIMIT
    assert refused.headers["x-yawmi-error"] == "device_limit"
    # a web session revokes only a web device, and there is none to revoke
    assert (await session(client, token, kind="web", name="w")).status_code == 409
    assert await backend.active_devices(uid) == 3


# --- S9: one user per sub, even under concurrent sign-ins ------------------------------------


async def test_concurrent_sessions_of_one_sub_make_one_user(
    client: httpx.AsyncClient, backend: Any
) -> None:
    token = supabase_token(new_sub(backend))
    responses = await asyncio.gather(*(session(client, token, name=f"c{n}") for n in range(6)))
    assert all(r.status_code == 200 for r in responses)
    assert len({verify_access(r.json()["access_token"], JWT_SECRET).uid for r in responses}) == 1


# --- S7: races log an opaque reference, never an identity ------------------------------------


class GhostUsers:
    """`ensure` answers a user that a claim has just deleted (a lost race)."""

    def __init__(self, inner: Any, ghost: User) -> None:
        self._inner = inner
        self.ghost = ghost

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def ensure(self, sub: UUID, email: str | None) -> User:
        return self.ghost


async def test_a_session_that_loses_a_race_logs_no_identity(
    app: FastAPI, client: httpx.AsyncClient, backend: Any, caplog: pytest.LogCaptureFixture
) -> None:
    if not isinstance(backend, PostgresBackend):
        pytest.skip("the lost race is a foreign key violation in Postgres")
    caplog.set_level(logging.DEBUG)
    ghost = User(id=uuid4(), email="ghost@example.test", is_owner=False, status="active")
    app.state.users = GhostUsers(backend.users, ghost)
    sub = new_sub(backend)
    response = await session(client, supabase_token(sub, email="ghost@example.test"))
    assert response.status_code == 409
    assert response.headers["x-yawmi-error"] == "account_changed"
    for identity in (str(ghost.id), str(sub), "ghost@example.test"):
        assert identity not in caplog.text
        assert identity not in response.text
    assert f"ref={response.headers['x-request-id']}" in caplog.text


async def test_a_claim_that_loses_a_race_logs_no_identity(
    client: httpx.AsyncClient, backend: Any, caplog: pytest.LogCaptureFixture
) -> None:
    if not isinstance(backend, PostgresBackend):
        pytest.skip("the lost race is a unique violation in Postgres")
    sub, uid, _ = await signed_in(client, backend, email="racer@example.test")
    code = await issue_code(backend, uid)
    await backend.install_race_trigger(f"Key (auth_sub)=({sub}) already exists.")
    caplog.set_level(logging.DEBUG)
    response = await claim(client, supabase_token(sub, email="racer@example.test"), code)
    assert response.status_code == 409
    assert response.headers["x-yawmi-error"] == "account_changed"
    for identity in (str(uid), str(sub), "racer@example.test"):
        assert identity not in caplog.text
    assert f"ref={response.headers['x-request-id']}" in caplog.text
    assert (await backend.owner_row())["auth_sub"] is None


TOO_MANY = {"detail": "محاولات كثيرة؛ يُرجى المحاولة لاحقاً"}


@asynccontextmanager
async def client_at(app: FastAPI, address: str) -> AsyncIterator[httpx.AsyncClient]:
    """A client whose requests come from `address` (the ASGI `client` host the server sees;
    labels stand in for addresses here)."""
    transport = ASGITransport(app=app, client=(address, 40000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def test_invalid_tokens_from_one_address_never_block_another(
    app: FastAPI, backend: Any
) -> None:
    async with client_at(app, "client-a") as attacker, client_at(app, "client-b") as user:
        for _ in range(100):
            assert (await session(attacker, "not-a-jwt")).status_code in (401, 429)
        response = await session(user, supabase_token(new_sub(backend)))
    assert response.status_code == 200


async def test_the_address_sending_invalid_tokens_is_throttled(app: FastAPI, backend: Any) -> None:
    app.state.session_guard = KeyedGuard(limit=3)
    async with client_at(app, "client-a") as attacker:
        statuses = [(await session(attacker, "not-a-jwt")).status_code for _ in range(5)]
        assert statuses == [401, 401, 401, 429, 429]
        assert (await session(attacker, "not-a-jwt")).json() == TOO_MANY
        # a valid token is never refused for failures, not even its own address's: behind a
        # proxy many people share one address
        ok = await session(attacker, supabase_token(new_sub(backend)))
    assert ok.status_code == 200


# --- the client address behind the reverse proxy ------------------------------------------------
# Production runs uvicorn with --proxy-headers and --forwarded-allow-ips set to the proxy network
# (deploy/compose): uvicorn's ProxyHeadersMiddleware rewrites the ASGI client before the app runs,
# and `client_address` reads that. These tests run the same middleware around the app. Private
# ranges stand in for the proxy network and for clients.

PROXY_NETWORK = "172.16.0.0/12"
PROXY = "172.18.0.2"


def behind_proxy(app: FastAPI, trusted: str = PROXY_NETWORK) -> ProxyHeadersMiddleware:
    return ProxyHeadersMiddleware(app, trusted_hosts=trusted)  # type: ignore[arg-type]


@asynccontextmanager
async def peer(asgi: Any, address: str) -> AsyncIterator[httpx.AsyncClient]:
    transport = ASGITransport(app=asgi, client=(address, 40000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


def address_app() -> FastAPI:
    probe = FastAPI()

    @probe.get("/addr")
    async def addr(request: Request) -> dict[str, str]:
        return {"address": client_address(request)}

    return probe


async def seen_address(peer_address: str, forwarded: str | None) -> str:
    headers = {} if forwarded is None else {"X-Forwarded-For": forwarded}
    async with peer(behind_proxy(address_app()), peer_address) as c:
        return (await c.get("/addr", headers=headers)).json()["address"]


async def test_the_forwarded_address_is_used_when_the_peer_is_the_proxy() -> None:
    assert await seen_address(PROXY, "192.168.7.7") == "192.168.7.7"


async def test_a_forwarded_header_from_an_untrusted_peer_is_ignored() -> None:
    assert await seen_address("192.168.9.9", "192.168.7.7") == "192.168.9.9"


async def test_without_a_forwarded_header_the_peer_is_the_address() -> None:
    assert await seen_address(PROXY, None) == PROXY


async def test_the_right_most_untrusted_hop_is_the_address() -> None:
    # a client may send its own X-Forwarded-For: only the hop the trusted proxies saw counts
    chain = "192.168.1.1, 192.168.5.5, 172.18.0.3"
    assert await seen_address(PROXY, chain) == "192.168.5.5"


async def test_ipv6_clients_are_one_address_per_64_prefix() -> None:
    first = await seen_address("fd00:1:2:3::5", None)
    second = await seen_address("fd00:1:2:3:ffff:1:2:9", None)
    assert first == second == "fd00:1:2:3::/64"
    assert await seen_address("fd00:1:2:4::5", None) == "fd00:1:2:4::/64"


async def test_ipv6_forwarded_clients_are_grouped_by_64_prefix_too() -> None:
    assert await seen_address(PROXY, "fd00:9:9:9::1") == "fd00:9:9:9::/64"


async def test_ipv4_and_mapped_addresses_stay_whole() -> None:
    assert await seen_address("192.168.7.7", None) == "192.168.7.7"
    assert await seen_address("::ffff:192.168.7.7", None) == "192.168.7.7"


async def test_by_default_only_loopback_is_trusted() -> None:
    asgi = ProxyHeadersMiddleware(address_app())  # uvicorn's default, as the image sets it
    async with peer(asgi, PROXY) as c:
        response = await c.get("/addr", headers={"X-Forwarded-For": "192.168.7.7"})
    assert response.json()["address"] == PROXY


async def test_behind_the_proxy_one_clients_failures_never_block_another(
    app: FastAPI, backend: Any
) -> None:
    app.state.session_guard = KeyedGuard(limit=3)
    async with peer(behind_proxy(app), PROXY) as c:
        attacker = {"X-Forwarded-For": "192.168.7.7"}
        for _ in range(100):
            await c.post(
                "/v1/auth/session",
                headers={**attacker, "Authorization": "Bearer not-a-jwt"},
                json={"device_name": DEVICE_PREFIX + "x", "kind": "web"},
            )
        assert not app.state.session_guard.blocked("192.168.8.8")
        assert app.state.session_guard.blocked("192.168.7.7")
        valid = await c.post(
            "/v1/auth/session",
            headers={
                "X-Forwarded-For": "192.168.8.8",
                "Authorization": f"Bearer {supabase_token(new_sub(backend))}",
            },
            json={"device_name": DEVICE_PREFIX + "y", "kind": "web"},
        )
    assert valid.status_code == 200


def test_the_address_guard_stays_bounded() -> None:
    guard = KeyedGuard(limit=3, max_addresses=1000)
    for n in range(10_000):
        guard.record_failure(f"client-{n}")
    assert guard.tracked() == 1000
    assert guard.blocked("client-9999") is False  # one failure each: nobody is over the limit
    for _ in range(4):
        guard.record_failure("client-x")
    assert guard.blocked("client-x") is True
    assert guard.tracked() == 1000


def test_the_address_guard_forgets_failures_after_its_window() -> None:
    now = [0.0]
    guard = KeyedGuard(limit=1, window=60.0, clock=lambda: now[0])
    guard.record_failure("client-a")
    guard.record_failure("client-a")
    assert guard.blocked("client-a")
    now[0] = 61.0
    assert not guard.blocked("client-a")


# ---------------------------------------------------------------------------
# The uid claim, refresh and the tenant
# ---------------------------------------------------------------------------


async def test_the_uid_claim_survives_a_refresh(client: httpx.AsyncClient, backend: Any) -> None:
    first = await session(client, supabase_token(new_sub(backend)))
    uid = verify_access(first.json()["access_token"], JWT_SECRET).uid
    cookie = first.headers["set-cookie"].split(";", 1)[0]
    refreshed = await client.post("/v1/auth/refresh", headers={"Cookie": cookie})
    assert refreshed.status_code == 200
    assert verify_access(refreshed.json()["access_token"], JWT_SECRET).uid == uid


async def test_me_answers_the_new_user(client: httpx.AsyncClient, backend: Any) -> None:
    first = await session(client, supabase_token(new_sub(backend), email="me@example.test"))
    uid = verify_access(first.json()["access_token"], JWT_SECRET).uid
    me = await client.get("/v1/me", headers=bearer(first.json()["access_token"]))
    assert me.status_code == 200
    assert me.json() == {"id": str(uid), "email": "me@example.test", "is_owner": False}


async def test_a_token_from_before_the_uid_claim_still_acts_as_the_owner(
    client: httpx.AsyncClient, backend: Any
) -> None:
    raw = secrets.token_urlsafe(32)
    device_id = await backend.devices.create_device(DEVICE_PREFIX + "old", "iphone", raw, OWNER_ID)
    old_token = issue_access(device_id, "iphone", JWT_SECRET, TTL)  # no uid
    assert verify_access(old_token, JWT_SECRET).uid is None
    me = await client.get("/v1/me", headers=bearer(old_token))
    assert me.status_code == 200
    assert me.json()["id"] == str(OWNER_ID)
    assert me.json()["is_owner"] is True


async def test_a_token_without_uid_of_an_unknown_device_is_401(
    client: httpx.AsyncClient,
) -> None:
    me = await client.get("/v1/me", headers=bearer(issue_access(uuid4(), "web", JWT_SECRET, TTL)))
    assert me.status_code == 401
    assert me.json() == UNAUTHORIZED


async def test_a_token_without_uid_of_a_revoked_device_is_401(
    client: httpx.AsyncClient, backend: Any
) -> None:
    device_id = await backend.devices.create_device(DEVICE_PREFIX + "lost", "web", "h", OWNER_ID)
    token = issue_access(device_id, "web", JWT_SECRET, TTL)
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 200
    await backend.devices.revoke(device_id)
    me = await client.get("/v1/me", headers=bearer(token))
    assert me.status_code == 401


async def test_a_token_whose_device_moved_to_another_user_is_401(
    client: httpx.AsyncClient, backend: Any
) -> None:
    _, _, body = await signed_in(client, backend)
    _, other, _ = await signed_in(client, backend)
    token = body["access_token"]
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 200
    await backend.move_device(UUID(body["device_id"]), other)
    response = await client.get("/v1/me", headers=bearer(token))
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


async def test_a_revoked_devices_access_token_is_401_at_once(
    client: httpx.AsyncClient, backend: Any
) -> None:
    _, _, body = await signed_in(client, backend)
    token = body["access_token"]
    await backend.devices.revoke(UUID(body["device_id"]))
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 401


async def test_a_token_with_uid_of_an_unknown_device_is_401(client: httpx.AsyncClient) -> None:
    token = issue_access(uuid4(), "web", JWT_SECRET, TTL, user_id=OWNER_ID)
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 401


async def test_a_revoked_device_cannot_refresh(client: httpx.AsyncClient, backend: Any) -> None:
    first = await session(client, supabase_token(new_sub(backend)), kind="iphone")
    body = first.json()
    await backend.devices.revoke(UUID(body["device_id"]))
    refreshed = await client.post(
        "/v1/auth/refresh",
        json={"device_id": body["device_id"], "refresh_token": body["refresh_token"]},
    )
    assert refreshed.status_code == 401
    assert refreshed.headers["x-yawmi-session"] == "revoked"


async def test_a_disabled_user_is_401_on_every_route(
    client: httpx.AsyncClient, backend: Any
) -> None:
    first = await session(client, supabase_token(new_sub(backend)))
    token = first.json()["access_token"]
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 200
    await backend.disable(verify_access(token, JWT_SECRET).uid)
    for path in ("/v1/me", "/v1/habits", "/v1/journal"):
        response = await client.get(path, headers=bearer(token))
        assert response.status_code == 401, path
        assert response.json() == UNAUTHORIZED


async def test_me_requires_a_device_token(client: httpx.AsyncClient, backend: Any) -> None:
    assert (await client.get("/v1/me")).status_code == 401
    supabase = await client.get("/v1/me", headers=bearer(supabase_token(new_sub(backend))))
    assert supabase.status_code == 401  # a Supabase token is exchanged, never used directly


# ---------------------------------------------------------------------------
# POST /v1/auth/claim-owner: the code is bound to the user who signed in first (S1)
# ---------------------------------------------------------------------------


async def signed_in(
    client: httpx.AsyncClient, backend: Any, *, email: str = "owner@example.test", **kw: Any
) -> tuple[UUID, UUID, dict[str, Any]]:
    """Sign a new Supabase account in: its `sub`, its user id and the session body."""
    sub = new_sub(backend)
    response = await session(client, supabase_token(sub, email=email), **kw)
    assert response.status_code == 200, response.text
    body = response.json()
    return sub, verify_access(body["access_token"], JWT_SECRET).uid, body


async def issue_code(backend: Any, user_id: UUID, *, now: datetime | None = None) -> str:
    return await admin.issue_owner_claim_code(backend.users, user_id, now=now)


def other_than(code: str) -> str:
    """A wrong code that differs from `code` in its last character (never equal to it)."""
    return code[:-1] + ("A" if code[-1] != "A" else "B")


class CountingUsers:
    """The backend's users store, counting the claims it evaluates; `delay` stands in for the
    database round trip."""

    def __init__(self, inner: Any, delay: float = 0.0) -> None:
        self._inner = inner
        self.delay = delay
        self.evaluated = 0

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def claim_owner(self, *args: Any, **kwargs: Any) -> None:
        self.evaluated += 1
        if self.delay:
            await asyncio.sleep(self.delay)
        await self._inner.claim_owner(*args, **kwargs)


def counting(app: FastAPI, backend: Any, delay: float = 0.0) -> CountingUsers:
    spy = CountingUsers(backend.users, delay)
    app.state.users = spy
    return spy


async def test_claim_owner_links_the_owner_row_to_the_bound_user(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, before = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    users = await backend.user_count()
    response = await claim(client, supabase_token(sub, email="owner@example.test"), code)
    assert response.status_code == 204
    assert response.content == b""
    assert await backend.user_count() == users - 1  # the empty account is gone
    assert await backend.users.get(uid) is None
    assert (await backend.owner_row()) == {"email": "owner@example.test", "auth_sub": sub}
    assert await backend.claim_used(code)
    device = await backend.devices.get_device(UUID(before["device_id"]))
    assert device is not None and device.revoked_at is not None
    assert device.refresh_hash is None
    stale = await client.get("/v1/me", headers=bearer(before["access_token"]))
    assert stale.status_code == 401  # its user is gone
    owner = await session(client, supabase_token(sub, email="owner@example.test"))
    token = owner.json()["access_token"]
    assert verify_access(token, JWT_SECRET).uid == OWNER_ID
    me = await client.get("/v1/me", headers=bearer(token))
    assert me.json() == {"id": str(OWNER_ID), "email": "owner@example.test", "is_owner": True}


async def test_another_user_with_the_right_code_is_refused_without_evaluating_it(
    app: FastAPI, client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    other_sub, _, _ = await signed_in(client, backend)
    spy = counting(app, backend)
    for _ in range(3 * CLAIM_PER_USER):  # far past the bound user's limit
        response = await claim(client, supabase_token(other_sub), code)
        assert response.status_code == 403
        assert response.json() == BAD_CODE
    assert spy.evaluated == 0
    assert (await backend.owner_row())["auth_sub"] is None
    assert (await claim(client, supabase_token(sub), code)).status_code == 204  # not blocked


async def test_a_caller_without_an_account_or_a_code_is_refused_without_evaluation(
    app: FastAPI, client: httpx.AsyncClient, backend: Any
) -> None:
    spy = counting(app, backend)
    never_signed_in = await claim(client, supabase_token(new_sub(backend)), "ABCDEFGHJK")
    sub, _, _ = await signed_in(client, backend)
    no_code = await claim(client, supabase_token(sub), "ABCDEFGHJK")
    assert (never_signed_in.status_code, no_code.status_code) == (403, 403)
    assert spy.evaluated == 0


async def test_a_new_code_invalidates_the_previous_unused_one(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, _ = await signed_in(client, backend)
    first = await issue_code(backend, uid)
    second = await issue_code(backend, uid)
    assert (await claim(client, supabase_token(sub), first)).status_code == 403
    assert (await claim(client, supabase_token(sub), second)).status_code == 204


async def test_a_code_is_issued_only_for_an_existing_non_owner_user(
    client: httpx.AsyncClient, backend: Any
) -> None:
    with pytest.raises(ValueError, match="المستخدم"):
        await issue_code(backend, uuid4())
    with pytest.raises(ValueError, match="المالك"):
        await issue_code(backend, OWNER_ID)
    sub, uid, _ = await signed_in(client, backend)
    assert (
        await claim(client, supabase_token(sub), await issue_code(backend, uid))
    ).status_code == 204
    _, later, _ = await signed_in(client, backend)
    with pytest.raises(ValueError, match="مربوط"):
        await issue_code(backend, later)


async def test_claim_owner_refuses_an_account_that_has_data(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, _ = await signed_in(client, backend)
    await backend.give_data(uid)
    code = await issue_code(backend, uid)
    response = await claim(client, supabase_token(sub), code)
    assert response.status_code == 409
    assert response.headers["x-yawmi-error"] == "account_has_data"
    assert response.json() == {"detail": "في هذا الحساب بيانات، فلا يُربط بحساب المالك"}
    assert await backend.users.get(uid) is not None
    assert (await backend.owner_row())["auth_sub"] is None
    assert not await backend.claim_used(code)  # the code stays usable


async def test_claim_owner_refuses_a_wrong_code(client: httpx.AsyncClient, backend: Any) -> None:
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    response = await claim(client, supabase_token(sub), other_than(code))
    assert response.status_code == 403
    assert response.json() == BAD_CODE
    assert (await backend.owner_row())["auth_sub"] is None


async def test_claim_owner_refuses_an_expired_code(client: httpx.AsyncClient, backend: Any) -> None:
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid, now=datetime.now(UTC) - timedelta(minutes=31))
    response = await claim(client, supabase_token(sub), code)
    assert response.status_code == 403
    assert response.json() == BAD_CODE
    assert (await backend.owner_row())["auth_sub"] is None


async def test_a_claim_code_is_single_use(client: httpx.AsyncClient, backend: Any) -> None:
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    assert (await claim(client, supabase_token(sub), code)).status_code == 204
    owner = await backend.owner_row()
    again = await claim(client, supabase_token(sub), code)
    assert again.status_code == 403  # the caller is the owner now: no code is bound to it
    assert await backend.owner_row() == owner


async def test_two_concurrent_claims_with_the_code_have_one_winner(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, _ = await signed_in(client, backend)
    code_hash = hash_claim_code(await issue_code(backend, uid))

    async def attempt() -> str:
        try:
            await backend.users.claim_owner(code_hash, sub, "owner@example.test", uid)
        except ClaimRefused as refused:
            return refused.reason
        return "won"

    outcomes = sorted(await asyncio.gather(attempt(), attempt()))
    assert outcomes == ["code_used", "won"]
    assert (await backend.owner_row())["auth_sub"] == sub


async def test_claim_owner_is_atomic_when_its_last_step_fails(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, before = await signed_in(client, backend)
    device_id = UUID(before["device_id"])
    code = await issue_code(backend, uid)
    backend.break_claim_commit()
    if isinstance(backend, PostgresBackend):
        await backend.install_trigger()
    with pytest.raises((RuntimeError, asyncpg.PostgresError), match="simulated failure"):
        await claim(client, supabase_token(sub), code)
    assert await backend.users.get(uid) is not None
    device = await backend.devices.get_device(device_id)
    assert device is not None and device.revoked_at is None and device.user_id == uid
    assert (await backend.owner_row())["auth_sub"] is None
    assert not await backend.claim_used(code)


async def test_an_unused_pairing_code_of_the_dropped_account_dies_with_it(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, _ = await signed_in(client, backend)
    pairing = f"{secrets.randbelow(10**8):08d}"
    assert await backend.devices.add_pairing_code(
        pairing, "web", datetime.now(UTC) + timedelta(minutes=10), uid
    )
    assert (
        await claim(client, supabase_token(sub), await issue_code(backend, uid))
    ).status_code == 204
    paired = await client.post(
        "/v1/devices/pair",
        json={"code": pairing, "name": DEVICE_PREFIX + "late", "kind": "web"},
    )
    assert paired.status_code == 400  # it would otherwise pair a device to the owner


async def test_claim_owner_without_a_supabase_token_is_401(client: httpx.AsyncClient) -> None:
    response = await client.post("/v1/auth/claim-owner", json={"code": "ABCDEFGHJK"})
    assert response.status_code == 401
    device = await client.post(
        "/v1/auth/claim-owner",
        headers=bearer(issue_access(uuid4(), "web", JWT_SECRET, TTL, user_id=OWNER_ID)),
        json={"code": "ABCDEFGHJK"},
    )
    assert device.status_code == 401


async def test_the_bound_users_wrong_codes_are_limited_then_the_window_drains(
    app: FastAPI, client: httpx.AsyncClient, backend: Any
) -> None:
    now = [0.0]
    app.state.claim_guard = KeyedGuard(
        limit=CLAIM_PER_USER, window=CLAIM_WINDOW, clock=lambda: now[0]
    )
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    token = supabase_token(sub)
    statuses = [(await claim(client, token, other_than(code))).status_code for _ in range(7)]
    assert statuses == [403] * CLAIM_PER_USER + [429] * (7 - CLAIM_PER_USER)
    assert (await claim(client, token, code)).status_code == 429  # nobody guesses on
    assert not await backend.claim_used(code)
    now[0] = CLAIM_WINDOW + 1  # the window drains; the code is still within its 30 minutes
    assert (await claim(client, token, code)).status_code == 204


async def test_concurrent_wrong_codes_evaluate_at_most_the_limit(
    app: FastAPI, client: httpx.AsyncClient, backend: Any
) -> None:
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    spy = counting(app, backend, delay=0.01)  # every evaluation awaits, as the database does
    token = supabase_token(sub)
    responses = await asyncio.gather(*(claim(client, token, other_than(code)) for _ in range(300)))
    statuses = sorted(r.status_code for r in responses)
    assert spy.evaluated <= CLAIM_PER_USER
    assert statuses.count(403) == spy.evaluated
    assert statuses.count(429) == 300 - spy.evaluated


async def test_a_successful_claim_gives_its_attempt_back(
    app: FastAPI, client: httpx.AsyncClient, backend: Any
) -> None:
    guard = app.state.claim_guard = KeyedGuard(limit=CLAIM_PER_USER, window=CLAIM_WINDOW)
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    assert (await claim(client, supabase_token(sub), code)).status_code == 204
    assert guard.count(str(uid)) == 0


async def test_the_claim_code_never_reaches_a_log_or_a_response(
    client: httpx.AsyncClient, backend: Any, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    sub, uid, _ = await signed_in(client, backend)
    code = await issue_code(backend, uid)
    responses = [
        await claim(client, supabase_token(sub), other_than(code)),
        await claim(client, supabase_token(sub), code.lower()),  # accepted: case is ignored
        await claim(client, supabase_token(sub), code),  # the caller is the owner now
    ]
    assert [r.status_code for r in responses] == [403, 204, 403]
    for response in responses:
        assert code not in response.text
        assert code.lower() not in response.text
        assert all(code not in v and code.lower() not in v for v in response.headers.values())
    assert code not in caplog.text
    assert code.lower() not in caplog.text
    assert hash_claim_code(code) not in caplog.text


# ---------------------------------------------------------------------------
# The production JWKS fetcher
# ---------------------------------------------------------------------------


async def test_the_http_fetcher_returns_the_jwks_document() -> None:
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=_jwks_document())

    fetch = http_jwks_fetcher(
        f"{ISSUER}/.well-known/jwks.json", transport=httpx.MockTransport(answer)
    )
    assert await fetch() == _jwks_document()
    assert str(seen[0].url) == f"{ISSUER}/.well-known/jwks.json"


@pytest.mark.parametrize(
    "reply",
    [
        httpx.Response(200, json=[1, 2]),
        httpx.Response(200, text="not json"),
        httpx.Response(500, json={"keys": []}),
        httpx.Response(302, headers={"Location": "https://elsewhere.test/jwks.json"}),
    ],
    ids=["not-an-object", "not-json", "server-error", "redirect"],
)
async def test_the_http_fetcher_fails_on_anything_but_a_json_object(reply: httpx.Response) -> None:
    fetch = http_jwks_fetcher(
        f"{ISSUER}/.well-known/jwks.json", transport=httpx.MockTransport(lambda _r: reply)
    )
    with pytest.raises((TypeError, ValueError, httpx.HTTPStatusError)):
        await fetch()


# ---------------------------------------------------------------------------
# The owned tables the claim checks are the tables row-level security filters
# ---------------------------------------------------------------------------


async def test_owned_tables_are_the_tables_with_the_tenant_policy() -> None:
    async with open_pool() as db:
        rows = await db.fetch(
            "SELECT c.relname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'yawmi' AND p.polname = 'tenant_rows' AND c.relname <> 'sync_cursor'"
        )
    assert {r["relname"] for r in rows} == set(OWNED_TABLES)
    assert len(OWNED_TABLES) == 34


# ---------------------------------------------------------------------------
# A second user starts empty (the full two-user walk is step T5)
# ---------------------------------------------------------------------------

MARKER = "T3-OWNER-ONLY-" + secrets.token_hex(4)
EMPTY_LISTS = (
    "/v1/habits",
    "/v1/journal?from=2035-12-01&to=2035-12-31",  # the owner's marker row is in this range
    "/v1/mood?from=2035-12-01&to=2035-12-31",
    "/v1/ai/memory",
    "/v1/focus/plans",
    "/v1/breath/sessions?from=2035-12-01&to=2035-12-31",
    "/v1/indicators",
    "/v1/goal-changes",
)


def _rows(body: Any) -> list[Any]:
    if isinstance(body, list):
        return body
    lists = [v for v in body.values() if isinstance(v, list)]
    assert len(lists) == 1, body
    return lists[0]


async def test_a_second_user_starts_empty_on_postgres() -> None:
    async with open_pool() as fixtures, open_api_login() as login:
        backend = PostgresBackend(fixtures)
        await backend.cleanup()
        owner_rows = await fixtures.fetchval(
            "SELECT count(*) FROM yawmi.journal_entries WHERE user_id = $1", OWNER_ID
        )
        habits_before = await fixtures.fetchval("SELECT count(*) FROM yawmi.habits")
        await fixtures.execute(
            "INSERT INTO yawmi.journal_entries (user_id, day, part, answers, logged_at) "
            "VALUES ($1, '2035-12-30', 'morning', $2::jsonb, now())",
            OWNER_ID,
            json.dumps({"note": MARKER}),
        )
        try:
            assert await login.fetchval("SELECT session_user::text") == "yawmi_api"
            app = create_app(settings=make_settings(), devices=backend.devices, users=backend.users)
            app.state.jwks = JwksCache(_fetch_jwks)
            async with http_client(app) as client:
                second = await session(client, supabase_token(backend.track(uuid4())))
                token = second.json()["access_token"]
                assert verify_access(token, JWT_SECRET).uid != OWNER_ID
                for path in EMPTY_LISTS:
                    response = await client.get(path, headers=bearer(token))
                    assert response.status_code == 200, (path, response.text)
                    assert _rows(response.json()) == [], path
                    assert MARKER not in response.text, path
            assert (
                await fixtures.fetchval(
                    "SELECT count(*) FROM yawmi.habits WHERE user_id <> $1", OWNER_ID
                )
                == 0
            )  # no seed habits for anyone but the owner
            # the first login of a user creates no habit at all (W1): nothing is seeded or bootstrapped
            assert await fixtures.fetchval("SELECT count(*) FROM yawmi.habits") == habits_before
            assert (
                await fixtures.fetchval(
                    "SELECT count(*) FROM yawmi.journal_entries WHERE user_id = $1", OWNER_ID
                )
                == owner_rows + 1
            )
        finally:
            await fixtures.execute(
                "DELETE FROM yawmi.journal_entries WHERE user_id = $1 AND day = '2035-12-30'",
                OWNER_ID,
            )
            await backend.cleanup()
