"""Auth tests: access tokens, pairing, rotating refresh, web cookie, revoke.

Unit tests only: the app is built with the in-memory `DeviceStore`, so no database is touched.
"""

import asyncio
import base64
import hashlib
import json
import logging
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID, uuid4

import httpx
import jwt
import pytest
from fastapi import Depends, FastAPI, Request
from freezegun import freeze_time
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi import __version__
from yawmi.admin import issue_service_token
from yawmi.auth.deps import current_device, require_kind
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.session import KeyedGuard, client_address
from yawmi.auth.tokens import (
    AccessClaims,
    AuthError,
    hash_refresh,
    issue_access,
    new_refresh,
    verify_access,
)
from yawmi.auth.users import InMemoryUsersStore
from yawmi.db.pool import get_pool
from yawmi.db.tenant import OWNER_ID
from yawmi.limits import MAX_PAIRING_FAILURES
from yawmi.main import app as module_app
from yawmi.main import create_app
from yawmi.routes.devices import get_pairing_guard_global
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
TTL = 900
CODE = "12345678"
UNAUTHORIZED = {"detail": "غير مصرّح"}
FORBIDDEN = {"detail": "غير مسموح"}
BAD_CODE = {"detail": "الكود غير صالح أو منتهٍ"}
COOKIE_MAX_AGE = 90 * 86400


def make_settings(*, cookie_secure: bool = True) -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
        cookie_secure=cookie_secure,
    )


@pytest.fixture
def store() -> InMemoryDeviceStore:
    return InMemoryDeviceStore()


@pytest.fixture
def app(store: InMemoryDeviceStore) -> FastAPI:
    return create_app(settings=make_settings(), devices=store)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def seed_code(
    store: InMemoryDeviceStore,
    kind: str = "iphone",
    *,
    code: str = CODE,
    ttl: timedelta = timedelta(minutes=10),
) -> str:
    assert await store.add_pairing_code(code, kind, datetime.now(UTC) + ttl)
    return code


async def pair(
    client: httpx.AsyncClient, code: str = CODE, kind: str = "iphone", name: str = "جهاز الاختبار"
) -> httpx.Response:
    return await client.post("/v1/devices/pair", json={"code": code, "name": name, "kind": kind})


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def service_token() -> str:
    """A service token whose device was never registered: enough where the kind is refused."""
    return issue_access(uuid4(), "service", SECRET, TTL)


async def live_service_token(store: InMemoryDeviceStore) -> str:
    """A service token issued the way `yawmi-admin service-token` issues it."""
    return await issue_service_token(store, "n8n", secret=SECRET, ttl_hours=1, user_id=OWNER_ID)


def cookie_pair(response: httpx.Response) -> str:
    """`yawmi_rt=<value>` taken from the response's Set-Cookie header."""
    header = response.headers["set-cookie"]
    return header.split(";", 1)[0].strip()


def cookie_attrs(response: httpx.Response) -> set[str]:
    parts = [p.strip() for p in response.headers["set-cookie"].split(";")]
    return {p.lower() for p in parts[1:]}


# --- tokens -----------------------------------------------------------------------------------


def test_verify_returns_sub_kind_and_exp() -> None:
    device_id = uuid4()
    token = issue_access(device_id, "watch", SECRET, TTL)
    claims = verify_access(token, SECRET)
    assert isinstance(claims, AccessClaims)
    assert claims.sub == device_id
    assert claims.kind == "watch"
    assert claims.exp.tzinfo is not None
    remaining = claims.exp - datetime.now(UTC)
    assert timedelta(seconds=TTL - 5) < remaining <= timedelta(seconds=TTL)


def test_token_is_hs256() -> None:
    token = issue_access(uuid4(), "iphone", SECRET, TTL)
    assert jwt.get_unverified_header(token)["alg"] == "HS256"


def test_expired_token_raises_auth_error() -> None:
    token = issue_access(uuid4(), "iphone", SECRET, -10)
    with pytest.raises(AuthError):
        verify_access(token, SECRET)


def test_token_expires_as_time_passes() -> None:
    with freeze_time("2026-11-10T10:00:00Z") as clock:
        token = issue_access(uuid4(), "iphone", SECRET, TTL)
        assert verify_access(token, SECRET).kind == "iphone"
        clock.tick(timedelta(seconds=TTL + 1))
        with pytest.raises(AuthError):
            verify_access(token, SECRET)


def test_wrong_secret_raises_auth_error() -> None:
    token = issue_access(uuid4(), "iphone", SECRET, TTL)
    with pytest.raises(AuthError):
        verify_access(token, SECRET + "x")


@pytest.mark.parametrize("garbage", ["", "abc", "a.b.c", "Bearer x"])
def test_garbage_token_raises_auth_error(garbage: str) -> None:
    with pytest.raises(AuthError):
        verify_access(garbage, SECRET)


def test_unsigned_token_is_rejected() -> None:
    exp = datetime.now(UTC) + timedelta(seconds=TTL)
    payload = {"sub": str(uuid4()), "kind": "service", "exp": exp}
    token = jwt.encode(payload, None, algorithm="none")
    with pytest.raises(AuthError):
        verify_access(token, SECRET)


@pytest.mark.parametrize(
    "payload",
    [
        {"kind": "iphone"},  # no sub
        {"sub": "not-a-uuid", "kind": "iphone"},
        {"sub": str(uuid4())},  # no kind
        {"sub": str(uuid4()), "kind": "admin"},  # unknown kind
    ],
)
def test_malformed_claims_raise_auth_error(payload: dict[str, str]) -> None:
    payload = {**payload, "exp": datetime.now(UTC) + timedelta(seconds=TTL)}
    token = jwt.encode(payload, SECRET, algorithm="HS256")
    with pytest.raises(AuthError):
        verify_access(token, SECRET)


def test_the_uid_claim_round_trips() -> None:
    user_id = uuid4()
    token = issue_access(uuid4(), "web", SECRET, TTL, user_id=user_id)
    assert verify_access(token, SECRET).uid == user_id


def test_a_token_issued_without_a_user_has_no_uid_claim() -> None:
    token = issue_access(uuid4(), "web", SECRET, TTL)
    assert "uid" not in jwt.decode(token, SECRET, algorithms=["HS256"])
    assert verify_access(token, SECRET).uid is None


@pytest.mark.parametrize("uid", ["not-a-uuid", 7, None, ""])
def test_a_malformed_uid_claim_raises_auth_error(uid: object) -> None:
    payload = {
        "sub": str(uuid4()),
        "kind": "web",
        "uid": uid,
        "exp": datetime.now(UTC) + timedelta(seconds=TTL),
    }
    token = jwt.encode(payload, SECRET, algorithm="HS256")
    with pytest.raises(AuthError):
        verify_access(token, SECRET)


# --- claims_ignoring_expiry: the body-limit middleware's view of a token (SEC-1) ----------------
# The signature, the pinned algorithm and the claim shape are checked exactly as `verify_access`
# checks them; only expiry is skipped, so that an expired token still reaches its route and gets
# its 401 (the web refreshes and replays). Imported inside each test: the helper arrives with the
# change, and a module-level import would make this whole file a collection error before it.


def _unsigned_token(payload: dict[str, object]) -> str:
    def b64(data: dict[str, object]) -> str:
        raw = json.dumps(data, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    return f"{b64({'alg': 'none', 'typ': 'JWT'})}.{b64(payload)}."


def _claims(**changes: object) -> dict[str, object]:
    base: dict[str, object] = {
        "sub": str(uuid4()),
        "kind": "web",
        "exp": int((datetime.now(UTC) + timedelta(seconds=TTL)).timestamp()),
    }
    base.update(changes)
    return {k: v for k, v in base.items() if v is not ...}


def test_claims_ignoring_expiry_refuses_a_token_signed_with_another_secret() -> None:
    from yawmi.auth.tokens import claims_ignoring_expiry

    token = jwt.encode(_claims(), SECRET + "x", algorithm="HS256")
    with pytest.raises(AuthError):
        claims_ignoring_expiry(token, SECRET)


def test_claims_ignoring_expiry_refuses_an_alg_none_token() -> None:
    from yawmi.auth.tokens import claims_ignoring_expiry

    with pytest.raises(AuthError):
        claims_ignoring_expiry(_unsigned_token(_claims()), SECRET)


@pytest.mark.parametrize("missing", ["sub", "kind", "exp"])
def test_claims_ignoring_expiry_refuses_a_token_missing_a_required_claim(missing: str) -> None:
    from yawmi.auth.tokens import claims_ignoring_expiry

    token = jwt.encode(_claims(**{missing: ...}), SECRET, algorithm="HS256")
    with pytest.raises(AuthError):
        claims_ignoring_expiry(token, SECRET)


def test_claims_ignoring_expiry_refuses_an_unknown_kind() -> None:
    from yawmi.auth.tokens import claims_ignoring_expiry

    token = jwt.encode(_claims(kind="admin"), SECRET, algorithm="HS256")
    with pytest.raises(AuthError):
        claims_ignoring_expiry(token, SECRET)


def test_claims_ignoring_expiry_returns_the_claims_of_an_expired_token() -> None:
    from yawmi.auth.tokens import claims_ignoring_expiry

    device, user = uuid4(), uuid4()
    token = issue_access(device, "iphone", SECRET, -3600, user_id=user)
    with pytest.raises(AuthError):
        verify_access(token, SECRET)  # the same token is refused where expiry counts
    claims = claims_ignoring_expiry(token, SECRET)
    assert (claims.sub, claims.kind, claims.uid) == (device, "iphone", user)
    assert claims.exp < datetime.now(UTC)


def test_new_refresh_is_long_random_and_hashed_with_sha256() -> None:
    raw, digest = new_refresh()
    assert len(raw) >= 43
    assert digest == hashlib.sha256(raw.encode()).hexdigest()
    assert len(digest) == 64
    other_raw, other_digest = new_refresh()
    assert other_raw != raw
    assert other_digest != digest


# --- health, request id, logging ---------------------------------------------------------------


async def test_health_live_needs_no_auth(client: httpx.AsyncClient) -> None:
    response = await client.get("/v1/health/live")
    assert response.status_code == 200
    assert response.json() == {"ok": True}


async def test_request_id_is_generated_when_absent(client: httpx.AsyncClient) -> None:
    response = await client.get("/v1/health/live")
    assert UUID(response.headers["x-request-id"]).version == 4


async def test_request_id_is_echoed_when_valid(client: httpx.AsyncClient) -> None:
    response = await client.get("/v1/health/live", headers={"X-Request-Id": "req-123.abc_DEF"})
    assert response.headers["x-request-id"] == "req-123.abc_DEF"


async def test_request_id_is_replaced_when_unsafe(client: httpx.AsyncClient) -> None:
    response = await client.get(
        "/v1/health/live", headers={"X-Request-Id": "bad value!" + "x" * 80}
    )
    assert UUID(response.headers["x-request-id"]).version == 4


async def test_every_response_is_no_store_nosniff_no_referrer(client: httpx.AsyncClient) -> None:
    """R-handover M-7: Traefik routes /v1 straight to uvicorn, so the API sets these itself."""
    for path in ("/v1/health/live", "/v1/journal", "/v1/no-such-route"):
        response = await client.get(path)
        assert response.headers["cache-control"] == "no-store", path
        assert response.headers["x-content-type-options"] == "nosniff", path
        assert response.headers["referrer-policy"] == "no-referrer", path


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"])
async def test_docs_routes_are_not_served(client: httpx.AsyncClient, path: str) -> None:
    """R-handover m-13: the contract lives in openapi/openapi.json, not on the running API."""
    assert (await client.get(path)).status_code == 404


def test_app_title_and_version(app: FastAPI) -> None:
    assert app.title == "yawmi-api"
    assert app.version == __version__


async def test_request_bodies_are_never_logged(
    client: httpx.AsyncClient, store: InMemoryDeviceStore, caplog: pytest.LogCaptureFixture
) -> None:
    await seed_code(store)
    secret_name = "اسم-سري-98765"
    with caplog.at_level(logging.DEBUG):
        response = await pair(client, name=secret_name)
    assert response.status_code == 200
    body = response.json()
    assert secret_name not in caplog.text
    assert CODE not in caplog.text
    assert body["access_token"] not in caplog.text
    assert body["refresh_token"] not in caplog.text
    access_lines = [r.getMessage() for r in caplog.records if r.name == "yawmi.access"]
    assert any("/v1/devices/pair" in line and "200" in line for line in access_lines)


async def test_access_log_neutralises_control_characters_in_the_path(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    """`%0A` decodes to a newline in `scope["path"]`: it must not forge a second log line."""
    with caplog.at_level(logging.INFO, logger="yawmi.access"):
        response = await client.get("/v1/nope%0AGET%20/v1/forged%20->%20200%0D%1B%7F%00")
    assert response.status_code == 404
    lines = [r.getMessage() for r in caplog.records if r.name == "yawmi.access"]
    assert len(lines) == 1
    line = lines[0]
    assert "404" in line
    assert line.isprintable()  # no control characters, no line or paragraph separators
    assert len(line.splitlines()) == 1


async def test_access_log_neutralises_unicode_line_separators(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger="yawmi.access"):
        await client.get("/v1/nope%E2%80%A8x%C2%85y")  # U+2028 and U+0085
    line = next(r.getMessage() for r in caplog.records if r.name == "yawmi.access")
    assert line.isprintable()
    assert len(line.splitlines()) == 1


async def test_access_log_keeps_normal_paths_readable(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger="yawmi.access"):
        await client.get("/v1/health/live")
    line = next(r.getMessage() for r in caplog.records if r.name == "yawmi.access")
    assert line.startswith("GET /v1/health/live -> 200 ")


@pytest.mark.parametrize("name", ["yawmi.access", "yawmi.ai", "yawmi.push"])
def test_app_loggers_are_enabled_for_info_without_any_test_help(name: str) -> None:
    """uvicorn configures only its own loggers: the app must switch its own on (I-1)."""
    create_app(settings=make_settings(), devices=InMemoryDeviceStore())
    assert logging.getLogger(name).isEnabledFor(logging.INFO)


def test_logging_is_configured_once_however_many_apps_are_built() -> None:
    for _ in range(3):
        create_app(settings=make_settings(), devices=InMemoryDeviceStore())
    assert len(logging.getLogger("yawmi").handlers) == 1


async def test_one_request_writes_one_access_line_to_stderr(
    client: httpx.AsyncClient, capsys: pytest.CaptureFixture[str]
) -> None:
    capsys.readouterr()  # drop anything written while the app was built
    await client.get("/v1/health/live")
    lines = [line for line in capsys.readouterr().err.splitlines() if "yawmi.access" in line]
    assert len(lines) == 1
    line = lines[0]
    assert "INFO" in line
    assert "GET /v1/health/live -> 200 " in line
    assert re.match(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}", line)  # time first


# --- current_device / require_kind -------------------------------------------------------------


@pytest.fixture
def probe(app: FastAPI) -> FastAPI:
    @app.get("/v1/_probe/any")
    async def any_device(
        claims: Annotated[AccessClaims, Depends(current_device)],
    ) -> dict[str, str]:
        return {"sub": str(claims.sub), "kind": claims.kind}

    @app.get("/v1/_probe/service")
    async def service_only(
        claims: Annotated[AccessClaims, Depends(require_kind("service"))],
    ) -> dict[str, str]:
        return {"kind": claims.kind}

    return app


@pytest.mark.usefixtures("probe")
async def test_current_device_returns_claims(client: httpx.AsyncClient) -> None:
    device_id = uuid4()
    token = issue_access(device_id, "watch", SECRET, TTL)
    response = await client.get("/v1/_probe/any", headers=bearer(token))
    assert response.status_code == 200
    assert response.json() == {"sub": str(device_id), "kind": "watch"}


@pytest.mark.usefixtures("probe")
@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer not-a-jwt"},
        {"Authorization": "Basic Zm9vOmJhcg=="},
        {"Authorization": "Bearer"},
    ],
)
async def test_current_device_rejects_missing_or_bad_token(
    client: httpx.AsyncClient, headers: dict[str, str]
) -> None:
    response = await client.get("/v1/_probe/any", headers=headers)
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


@pytest.mark.usefixtures("probe")
async def test_current_device_rejects_expired_token(client: httpx.AsyncClient) -> None:
    token = issue_access(uuid4(), "iphone", SECRET, -1)
    response = await client.get("/v1/_probe/any", headers=bearer(token))
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


@pytest.mark.usefixtures("probe")
async def test_require_kind_allows_listed_and_rejects_others(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    ok = await client.get("/v1/_probe/service", headers=bearer(await live_service_token(store)))
    assert ok.status_code == 200
    denied = await client.get(
        "/v1/_probe/service", headers=bearer(issue_access(uuid4(), "iphone", SECRET, TTL))
    )
    assert denied.status_code == 403
    assert denied.json() == FORBIDDEN


# --- pairing -----------------------------------------------------------------------------------


async def test_pair_with_valid_code_returns_tokens(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    response = await pair(client, kind="iphone")
    assert response.status_code == 200
    body = response.json()
    device_id = UUID(body["device_id"])
    claims = verify_access(body["access_token"], SECRET)
    assert claims.sub == device_id
    assert claims.kind == "iphone"
    assert len(body["refresh_token"]) >= 43
    assert "set-cookie" not in response.headers
    assert response.headers["cache-control"] == "no-store"
    device = await store.get_device(device_id)
    assert device is not None
    assert device.name == "جهاز الاختبار"
    assert device.kind == "iphone"
    assert device.revoked_at is None
    # only the hash is stored, never the raw refresh token
    assert device.refresh_hash == hashlib.sha256(body["refresh_token"].encode()).hexdigest()


async def test_pairing_binds_the_device_and_the_token_to_the_codes_user(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    user_id = uuid4()
    assert await store.add_pairing_code(
        CODE, "watch", datetime.now(UTC) + timedelta(minutes=10), user_id
    )
    response = await pair(client, kind="watch")
    body = response.json()
    claims = verify_access(body["access_token"], SECRET)
    assert claims.uid == user_id
    device = await store.get_device(claims.sub)
    assert device is not None and device.user_id == user_id


async def test_a_pairing_code_is_the_owners_unless_it_names_a_user(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    body = (await pair(client, kind="iphone")).json()
    assert verify_access(body["access_token"], SECRET).uid == OWNER_ID


async def test_refresh_keeps_the_devices_user_in_the_uid_claim(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    user_id = uuid4()
    assert await store.add_pairing_code(
        CODE, "iphone", datetime.now(UTC) + timedelta(minutes=10), user_id
    )
    body = (await pair(client, kind="iphone")).json()
    refreshed = await client.post(
        "/v1/auth/refresh",
        json={"device_id": body["device_id"], "refresh_token": body["refresh_token"]},
    )
    assert refreshed.status_code == 200
    assert verify_access(refreshed.json()["access_token"], SECRET).uid == user_id


@pytest.mark.parametrize(
    "name",
    ["\x1b[31mred", "a\nb\tforged", "a\rb", "\x9b2J", "Safari\u202e", "a\u2066b", "a\u2028b"],
)
async def test_pairing_refuses_control_and_format_characters_in_the_name(
    client: httpx.AsyncClient, store: InMemoryDeviceStore, name: str
) -> None:
    await seed_code(store, "iphone")
    response = await pair(client, kind="iphone", name=name)
    assert response.status_code == 422
    assert await store.consume_pairing_code(CODE) is not None  # refused before the code is used


async def test_pairing_code_is_single_use(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store)
    first = await pair(client)
    second = await pair(client)
    assert first.status_code == 200
    assert second.status_code == 400
    assert second.json() == BAD_CODE


async def test_expired_pairing_code_is_rejected(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, ttl=timedelta(seconds=-1))
    response = await pair(client)
    assert response.status_code == 400
    assert response.json() == BAD_CODE


async def test_unknown_pairing_code_is_rejected(client: httpx.AsyncClient) -> None:
    response = await pair(client, code="00000000")
    assert response.status_code == 400
    assert response.json() == BAD_CODE


# --- pairing: wrong codes count against the client that sent them (SEC-1: F2) ------------------
# A client is one IPv4 address or one IPv6 /48 (`client_address(request, ipv6_prefix=48)`): its
# attempt is reserved before the code is looked up, past 20 in ten minutes it gets 429, and no code
# is ever expired by a failure. Addresses are the ASGI client host the server sees.

TOO_MANY = {"detail": "محاولات كثيرة؛ يُرجى المحاولة لاحقاً"}
X = "192.0.2.7"
Y = "192.0.2.8"


@asynccontextmanager
async def client_at(app: FastAPI, address: str) -> AsyncIterator[httpx.AsyncClient]:
    """A client whose requests come from `address` (the ASGI `client` host the server sees)."""
    transport = ASGITransport(app=app, client=(address, 40000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def guard_clock(app: FastAPI) -> _Clock:
    clock = _Clock()
    app.state.pairing_guard = KeyedGuard(clock=clock)
    return clock


async def fail(client: httpx.AsyncClient, times: int, *, path: str = "/v1/devices/pair") -> None:
    for _ in range(times):
        response = await client.post(
            path, json={"code": "99999999", "name": "جهاز الاختبار", "kind": "iphone"}
        )
        assert response.status_code == 400


@pytest.mark.usefixtures("guard_clock")
async def test_the_21st_attempt_from_one_address_is_refused_and_no_code_expires(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, code="11111111")
    await seed_code(store, code="22222222")
    async with client_at(app, X) as x, client_at(app, Y) as y:
        await fail(x, 20)
        refused = await pair(x, code="11111111")  # the 21st attempt from X
        assert refused.status_code == 429
        assert refused.json() == TOO_MANY
        # nothing expired: both codes still pair from another address
        assert (await pair(y, code="11111111")).status_code == 200
        assert (await pair(y, code="22222222")).status_code == 200


@pytest.mark.usefixtures("guard_clock")
async def test_a_successful_pairing_neither_counts_nor_resets_the_failures(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, code="11111111")
    await seed_code(store, code="22222222")
    async with client_at(app, X) as x:
        await fail(x, 19)
        assert (await pair(x, code="11111111")).status_code == 200
        await fail(x, 1)  # 20 failures in all: the success was not one of them
        refused = await pair(x, code="22222222")  # 21st attempt: the success did not reset it
    assert refused.status_code == 429


async def test_an_address_is_throttled_for_its_window_then_may_try_again(
    app: FastAPI, store: InMemoryDeviceStore, guard_clock: _Clock
) -> None:
    await seed_code(store, code="11111111")
    async with client_at(app, X) as x:
        await fail(x, 20)
        assert (await pair(x, code="11111111")).status_code == 429
        guard_clock.now += 10 * 60 + 1
        assert (await pair(x, code="11111111")).status_code == 200


async def test_failures_older_than_ten_minutes_no_longer_count(
    app: FastAPI, store: InMemoryDeviceStore, guard_clock: _Clock
) -> None:
    await seed_code(store, code="11111111")
    async with client_at(app, X) as x:
        await fail(x, 20)
        guard_clock.now += 10 * 60 + 1
        await fail(x, 1)  # 400, not 429: the old failures are forgotten
        assert (await pair(x, code="11111111")).status_code == 200


async def test_a_kind_mismatch_counts_as_a_failure(
    app: FastAPI, store: InMemoryDeviceStore, guard_clock: _Clock
) -> None:
    await seed_code(store, code="11111111")
    async with client_at(app, X) as x:
        for i in range(20):
            await seed_code(store, "watch", code=f"5{i:07d}")
            assert (await pair(x, code=f"5{i:07d}", kind="iphone")).status_code == 400
        assert (await pair(x, code="11111111")).status_code == 429


async def test_wrong_codes_from_one_address_never_expire_another_users_code(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """The F2 core: 25 wrong codes from one address used to expire every account's unused code."""
    other = uuid4()
    ttl = datetime.now(UTC) + timedelta(minutes=10)
    assert await store.add_pairing_code("11111111", "iphone", ttl)
    assert await store.add_pairing_code("22222222", "iphone", ttl, user_id=other)
    async with (
        client_at(app, X) as attacker,
        client_at(app, Y) as one,
        client_at(app, "192.0.2.9") as two,
    ):
        statuses = [(await pair(attacker, code="99999999")).status_code for _ in range(25)]
        assert statuses == [400] * 20 + [429] * 5
        assert (await pair(one, code="11111111")).status_code == 200
        assert (await pair(two, code="22222222")).status_code == 200


async def test_a_throttled_address_cannot_consume_a_valid_code(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, code="11111111")
    async with client_at(app, X) as x, client_at(app, Y) as y:
        await fail(x, 20)
        assert (await pair(x, code="11111111")).status_code == 429
        assert (await pair(y, code="11111111")).status_code == 200  # X did not consume it


async def test_concurrent_wrong_codes_from_one_address_get_at_most_the_limit(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """The attempt is reserved before the store is asked: 40 at once, 20 reach the store."""
    entered = 0
    gate = asyncio.Event()
    real = store.consume_pairing_code

    async def parked(code: str) -> Any:
        nonlocal entered
        entered += 1
        if entered >= MAX_PAIRING_FAILURES:
            gate.set()
        await gate.wait()
        return await real(code)

    store.consume_pairing_code = parked  # type: ignore[method-assign]
    async with client_at(app, X) as x:
        responses = await asyncio.wait_for(
            asyncio.gather(*(pair(x, code=f"9{i:07d}") for i in range(40))), 15
        )
    statuses = sorted(r.status_code for r in responses)
    assert statuses == [400] * 20 + [429] * 20
    assert entered == 20


async def test_both_pair_paths_share_one_address_count(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, code="11111111")
    async with client_at(app, X) as x:
        await fail(x, 10, path="/v1/devices/pair")
        await fail(x, 10, path="/v1/auth/pair")
        for path in ("/v1/devices/pair", "/v1/auth/pair"):
            refused = await x.post(
                path, json={"code": "11111111", "name": "جهاز الاختبار", "kind": "iphone"}
            )
            assert refused.status_code == 429


async def test_service_kind_is_refused_before_counting(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, code="11111111")
    async with client_at(app, X) as x:
        for _ in range(25):
            assert (await pair(x, kind="service")).status_code == 403
        assert (await pair(x, code="11111111")).status_code == 200


async def test_one_ipv6_48_is_one_client(app: FastAPI, store: InMemoryDeviceStore) -> None:
    await seed_code(store, code="11111111")
    spread = ["2001:db8:1:1::7", "2001:db8:1:2::7", "2001:db8:1:3::7"]  # three /64s, one /48
    for i in range(20):
        async with client_at(app, spread[i % 3]) as c:
            assert (await pair(c, code="99999999")).status_code == 400
    async with client_at(app, "2001:db8:1:4::7") as same_48:
        assert (await pair(same_48, code="11111111")).status_code == 429
    async with client_at(app, "2001:db8:2::7") as other_48:
        assert (await pair(other_48, code="11111111")).status_code == 200


async def test_a_store_error_does_not_count_as_a_failed_guess(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """20 transient database errors must not lock a legitimate client out with 429."""
    guard = app.state.pairing_guard = KeyedGuard()
    await seed_code(store, code="11111111")
    real = store.consume_pairing_code

    async def broken(code: str) -> Any:
        raise RuntimeError("database is down")

    store.consume_pairing_code = broken  # type: ignore[method-assign]
    transport = ASGITransport(app=app, client=(X, 40000), raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        for _ in range(3):
            assert (await pair(c, code="11111111")).status_code == 500
        assert guard.count(X) == 0
        store.consume_pairing_code = real  # type: ignore[method-assign]
        assert (await pair(c, code="11111111")).status_code == 200


# --- pairing: a ceiling on wrong codes across all clients (SEC-8, D-121) ------------------------
# One `KeyedGuard` on `app.state.pairing_guard_global`, one constant key "*": past its limit a fresh
# client gets 429 even with a valid code, however many clients there are and whatever the per-client
# guard evicted. A wrong code or a kind mismatch counts in both guards; a valid code or a store
# error refunds both; a refusal by the ceiling refunds the per-client count and nothing else.

PAYLOAD = {"name": "جهاز الاختبار", "kind": "iphone"}


def global_guard_of(app: FastAPI, limit: int, clock: _Clock | None = None) -> KeyedGuard:
    """Replace the app's global guard, as the spec lets tests do after the app is created."""
    guard = app.state.pairing_guard_global = KeyedGuard(limit=limit, clock=clock or time.monotonic)
    return guard


async def wrong_code_from(app: FastAPI, address: str, *, path: str = "/v1/devices/pair") -> int:
    """One wrong code from a fresh client at `address`; the status the server answered."""
    async with client_at(app, address) as c:
        return (await c.post(path, json={"code": "99999999", **PAYLOAD})).status_code


async def assert_ceiling_is_three(app: FastAPI, guard: KeyedGuard, base: str) -> None:
    """The positive check: 3 wrong codes from fresh addresses get 400, the 4th fresh one 429."""
    assert guard.count("*") == 0
    for i in range(3):
        assert await wrong_code_from(app, f"{base}.{i}") == 400
    assert await wrong_code_from(app, f"{base}.9") == 429
    assert guard.count("*") == 3


def test_the_app_builds_its_global_guard_once_with_the_ceiling_from_limits() -> None:
    from yawmi import limits

    built = create_app(settings=make_settings(), devices=InMemoryDeviceStore())
    guard = built.state.pairing_guard_global
    assert guard.limit == limits.MAX_PAIRING_FAILURES_GLOBAL == 200
    assert guard.window == limits.PAIRING_FAILURE_WINDOW
    # the route's dependency hands out that same object, not a fresh one per request
    assert get_pairing_guard_global(Request({"type": "http", "app": built})) is guard


async def test_a_kind_mismatch_keeps_its_place_in_the_global_count(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """A valid code with the wrong kind is a guess: it must not be refunded from the ceiling."""
    ceiling = global_guard_of(app, 3)
    await seed_code(store, code="11111111")
    async with client_at(app, "192.0.2.30") as fresh:
        assert (await pair(fresh, code="11111111", kind="watch")).status_code == 400
    assert ceiling.count("*") == 1


async def test_wrong_codes_from_distinct_clients_reach_a_ceiling_that_expires_no_code(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """G1."""
    clock = _Clock()
    ceiling = global_guard_of(app, 3, clock)
    await seed_code(store, code="11111111")
    for i in range(3):
        assert await wrong_code_from(app, f"192.0.2.{10 + i}") == 400
    async with client_at(app, "192.0.2.20") as fresh:  # a fresh client, a valid code
        refused = await pair(fresh, code="11111111")
        assert refused.status_code == 429
        assert refused.json() == TOO_MANY
        assert ceiling.count("*") == 3  # the refusal counted nothing
        clock.now += 10 * 60 + 1  # the window passes: the code was never used or expired
        assert (await pair(fresh, code="11111111")).status_code == 200


async def test_both_pair_paths_share_one_global_ceiling(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """G6: failures through either route fill the one ceiling, and both routes refuse past it."""
    ceiling = global_guard_of(app, 3)
    await seed_code(store, code="11111111")
    assert await wrong_code_from(app, "192.0.2.10", path="/v1/devices/pair") == 400
    assert await wrong_code_from(app, "192.0.2.11", path="/v1/auth/pair") == 400
    assert await wrong_code_from(app, "192.0.2.12", path="/v1/devices/pair") == 400
    for i, path in enumerate(("/v1/devices/pair", "/v1/auth/pair")):
        async with client_at(app, f"192.0.2.{20 + i}") as fresh:
            refused = await fresh.post(path, json={"code": "11111111", **PAYLOAD})
            assert refused.status_code == 429
            assert refused.json() == TOO_MANY
    assert ceiling.count("*") == 3


async def test_a_valid_code_refunds_the_global_reservation_too(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """G2: more successes than the ceiling, and the ceiling is still the full three afterwards."""
    ceiling = global_guard_of(app, 3)
    for i in range(5):
        await seed_code(store, code=f"1111111{i}")
        async with client_at(app, f"192.0.2.{30 + i}") as c:
            assert (await pair(c, code=f"1111111{i}")).status_code == 200
    assert ceiling.count("*") == 0
    await assert_ceiling_is_three(app, ceiling, "192.0.2")


async def test_a_store_error_refunds_the_global_reservation_too(
    app: FastAPI, store: InMemoryDeviceStore
) -> None:
    """G3: store errors from fresh clients are not guesses for either guard."""
    ceiling = global_guard_of(app, 3)
    per_client = app.state.pairing_guard = KeyedGuard()
    real = store.consume_pairing_code

    async def broken(code: str) -> Any:
        raise RuntimeError("database is down")

    store.consume_pairing_code = broken  # type: ignore[method-assign]
    for i in range(5):  # more than the ceiling
        address = f"192.0.2.{40 + i}"
        transport = ASGITransport(app=app, client=(address, 40000), raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            assert (await pair(c, code="11111111")).status_code == 500
        assert per_client.count(address) == 0
    assert ceiling.count("*") == 0
    store.consume_pairing_code = real  # type: ignore[method-assign]
    await assert_ceiling_is_three(app, ceiling, "192.0.2")


async def test_a_refusal_by_the_ceiling_gives_the_client_its_reservation_back(
    app: FastAPI,
) -> None:
    """G4: the refused client made no guess, so its own count is what it was."""
    ceiling = global_guard_of(app, 1)
    per_client = app.state.pairing_guard = KeyedGuard()
    async with client_at(app, X) as x:
        assert (await pair(x, code="99999999")).status_code == 400
        assert per_client.count(X) == 1
        for _ in range(3):
            assert (await pair(x, code="99999999")).status_code == 429  # the ceiling, not X's limit
            assert per_client.count(X) == 1
    async with client_at(app, Y) as y:
        assert (await pair(y, code="99999999")).status_code == 429
    assert per_client.count(Y) == 0
    assert ceiling.count("*") == 1


async def test_evicting_throttled_clients_cannot_get_past_the_ceiling(app: FastAPI) -> None:
    """G5: a per-client guard that forgets (limit 1, two keys, three clients) lets every attempt
    through on its own; the ceiling still stops at three, and no refusal frees a slot."""
    ceiling = global_guard_of(app, 3)
    app.state.pairing_guard = KeyedGuard(limit=1, max_addresses=2)
    clients = ["192.0.2.51", "192.0.2.52", "192.0.2.53"]
    for attempt in range(12):
        status = await wrong_code_from(app, clients[attempt % 3])
        assert status == (400 if attempt < 3 else 429), f"attempt {attempt + 1}"
        if attempt >= 3:
            assert ceiling.count("*") == 3  # after every refused attempt, not only at the end


# --- the guard's own contract: reserve, refund, and the pairing key -----------------------------


def test_try_acquire_refuses_the_attempt_past_the_limit_and_counts_nothing() -> None:
    guard = KeyedGuard(limit=3)
    assert [guard.try_acquire("a") for _ in range(5)] == [True, True, True, False, False]
    assert guard.count("a") == 3  # the refusals reserved nothing
    assert guard.try_acquire("b")  # another key is untouched


def test_refund_gives_back_exactly_one_reservation_and_drops_an_empty_key() -> None:
    guard = KeyedGuard(limit=3)
    for _ in range(2):
        assert guard.try_acquire("a")
    guard.refund("a")
    assert guard.count("a") == 1
    guard.refund("a")
    assert guard.count("a") == 0
    assert guard.tracked() == 0
    guard.refund("a")  # nothing left: no error
    assert guard.tracked() == 0


def test_a_reservation_older_than_the_window_frees_an_attempt() -> None:
    clock = _Clock()
    guard = KeyedGuard(limit=2, window=600.0, clock=clock)
    assert guard.try_acquire("a")
    assert guard.try_acquire("a")
    assert not guard.try_acquire("a")
    clock.now += 601
    assert guard.try_acquire("a")


def test_try_acquire_tracks_at_most_max_addresses_keys() -> None:
    guard = KeyedGuard(limit=3, max_addresses=4)
    for i in range(10):
        assert guard.try_acquire(f"k{i}")
    assert guard.tracked() == 4


def _request(host: str) -> Request:
    return Request({"type": "http", "client": (host, 40000), "headers": []})


def test_client_address_cuts_an_ipv6_address_to_the_requested_prefix() -> None:
    assert client_address(_request("2001:db8:1:2::7"), ipv6_prefix=48) == "2001:db8:1::/48"
    assert client_address(_request("2001:db8:1:2::7")) == "2001:db8:1:2::/64"  # default unchanged
    assert client_address(_request("2001:db8:1:2::7"), ipv6_prefix=64) == "2001:db8:1:2::/64"


def test_client_address_leaves_ipv4_and_mapped_addresses_alone() -> None:
    for prefix in (48, 64):
        assert client_address(_request("192.0.2.7"), ipv6_prefix=prefix) == "192.0.2.7"
        assert client_address(_request("::ffff:192.0.2.7"), ipv6_prefix=prefix) == "192.0.2.7"
        assert client_address(_request("a-label"), ipv6_prefix=prefix) == "a-label"


async def test_the_memory_store_expires_only_unused_codes() -> None:
    now = datetime(2026, 11, 10, 9, 0, tzinfo=UTC)
    store = InMemoryDeviceStore(clock=lambda: now)
    await store.add_pairing_code("11111111", "web", now + timedelta(minutes=5))
    await store.add_pairing_code("22222222", "web", now + timedelta(minutes=5))
    assert await store.consume_pairing_code("11111111") is not None
    assert await store.expire_pairing_codes() == 1
    assert await store.consume_pairing_code("22222222") is None


async def test_the_pg_store_expires_unused_codes_in_one_statement() -> None:
    class Pool:
        def __init__(self) -> None:
            self.calls: list[str] = []

        async def execute(self, sql: str, *args: object) -> str:
            self.calls.append(sql)
            return "UPDATE 2"

    pool = Pool()
    assert await AsyncpgDeviceStore(pool).expire_pairing_codes() == 2  # type: ignore[arg-type]
    [sql] = pool.calls
    assert "UPDATE yawmi.pairing_codes" in sql
    assert "used_at IS NULL" in sql


async def test_pairing_code_kind_must_match_requested_kind(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "watch")
    response = await pair(client, kind="iphone")
    assert response.status_code == 400
    assert response.json() == BAD_CODE


async def test_service_kind_cannot_pair(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    response = await pair(client, kind="service")
    assert response.status_code == 403
    assert response.json() == FORBIDDEN
    # the rejected request did not burn the code
    assert (await pair(client, kind="iphone")).status_code == 200


async def test_pair_rejects_unknown_kind_and_missing_fields(client: httpx.AsyncClient) -> None:
    bad_kind = await client.post(
        "/v1/devices/pair", json={"code": CODE, "name": "x", "kind": "toaster"}
    )
    assert bad_kind.status_code == 422
    assert bad_kind.json()["detail"] == "طلب غير صالح"
    assert all(set(e) == {"loc", "type"} for e in bad_kind.json()["errors"])
    assert "toaster" not in bad_kind.text
    missing = await client.post("/v1/devices/pair", json={"code": CODE})
    assert missing.status_code == 422


# --- web: refresh token lives only in an HttpOnly cookie ---------------------------------------


async def test_web_pair_sets_cookie_and_hides_refresh_token(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "web")
    response = await pair(client, kind="web")
    assert response.status_code == 200
    body = response.json()
    assert body["refresh_token"] is None
    device_id = body["device_id"]
    assert verify_access(body["access_token"], SECRET).kind == "web"

    header = response.headers["set-cookie"]
    name, _, value = cookie_pair(response).partition("=")
    assert name == "yawmi_rt"
    value_device_id, _, raw = value.partition(".")
    assert value_device_id == device_id
    assert len(raw) >= 43
    attrs = cookie_attrs(response)
    assert "httponly" in attrs
    assert "secure" in attrs
    assert "samesite=strict" in attrs
    assert "path=/v1/auth" in attrs
    assert f"max-age={COOKIE_MAX_AGE}" in attrs
    # attribute spelling as the plan states it
    assert "HttpOnly" in header
    assert "Secure" in header
    assert "SameSite=Strict" in header
    assert "Path=/v1/auth" in header
    device = await store.get_device(UUID(device_id))
    assert device is not None
    assert device.refresh_hash == hashlib.sha256(raw.encode()).hexdigest()


async def test_cookie_secure_flag_follows_settings(store: InMemoryDeviceStore) -> None:
    insecure_app = create_app(settings=make_settings(cookie_secure=False), devices=store)
    await seed_code(store, "web")
    transport = ASGITransport(app=insecure_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        response = await pair(c, kind="web")
    attrs = cookie_attrs(response)
    assert "secure" not in attrs
    assert {"httponly", "samesite=strict", "path=/v1/auth"} <= attrs


async def test_refresh_with_cookie_alone_rotates_cookie(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "web")
    paired = await pair(client, kind="web")
    old_cookie = cookie_pair(paired)

    refreshed = await client.post("/v1/auth/refresh", headers={"Cookie": old_cookie})
    assert refreshed.status_code == 200
    body = refreshed.json()
    assert body["device_id"] == paired.json()["device_id"]
    assert body["refresh_token"] is None
    assert verify_access(body["access_token"], SECRET).kind == "web"
    new_cookie = cookie_pair(refreshed)
    assert new_cookie != old_cookie
    assert {"httponly", "secure", "samesite=strict", "path=/v1/auth"} <= cookie_attrs(refreshed)
    assert f"max-age={COOKIE_MAX_AGE}" in cookie_attrs(refreshed)

    # D-186: the old cookie once more inside the grace (a reload that lost the reply) gets the
    # same new cookie back (was: 401); the new one works, and the old one is then dead
    replay = await client.post("/v1/auth/refresh", headers={"Cookie": old_cookie})
    assert replay.status_code == 200
    assert cookie_pair(replay) == new_cookie
    again = await client.post("/v1/auth/refresh", headers={"Cookie": new_cookie})
    assert again.status_code == 200
    dead = await client.post("/v1/auth/refresh", headers={"Cookie": old_cookie})
    assert dead.status_code == 401
    assert dead.json() == UNAUTHORIZED


@pytest.mark.parametrize(
    "cookie",
    [
        "yawmi_rt=",
        "yawmi_rt=no-dot-here",
        "yawmi_rt=not-a-uuid.sometoken",
        f"yawmi_rt={uuid4()}.",
        f"yawmi_rt={uuid4()}.unknown-token-value",
        "other=1",
    ],
    # fixed ids: the random uuids above must not name the tests (pytest-xdist needs every worker
    # to collect the same names)
    ids=["empty", "no-dot", "not-a-uuid", "unknown-id", "unknown-id-and-token", "other-cookie"],
)
async def test_refresh_rejects_malformed_or_unknown_cookie(
    client: httpx.AsyncClient, cookie: str
) -> None:
    response = await client.post("/v1/auth/refresh", headers={"Cookie": cookie})
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


# --- native: refresh token travels in the body -------------------------------------------------


async def test_refresh_with_body_rotates_token(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    payload = {"device_id": paired["device_id"], "refresh_token": paired["refresh_token"]}

    refreshed = await client.post("/v1/auth/refresh", json=payload)
    assert refreshed.status_code == 200
    body = refreshed.json()
    assert body["device_id"] == paired["device_id"]
    assert body["refresh_token"] not in (None, paired["refresh_token"])
    assert verify_access(body["access_token"], SECRET).kind == "iphone"
    assert "set-cookie" not in refreshed.headers

    # D-186: once inside the grace the old token gets the same successor (was: 401)
    replay = await client.post("/v1/auth/refresh", json=payload)
    assert replay.status_code == 200
    assert replay.json()["refresh_token"] == body["refresh_token"]
    chained = await client.post(
        "/v1/auth/refresh",
        json={"device_id": paired["device_id"], "refresh_token": body["refresh_token"]},
    )
    assert chained.status_code == 200
    dead = await client.post("/v1/auth/refresh", json=payload)
    assert dead.status_code == 401
    assert dead.json() == UNAUTHORIZED


@pytest.mark.parametrize("kind", ["iphone", "web"])
async def test_refresh_token_older_than_the_ttl_is_refused_by_the_server(
    client: httpx.AsyncClient, store: InMemoryDeviceStore, kind: str
) -> None:
    """The 90 days are enforced by the server, not only by the cookie's Max-Age (I-3)."""
    started = datetime.now(UTC)
    store.clock = lambda: started
    await seed_code(store, kind)
    paired = await pair(client, kind=kind)
    assert paired.status_code == 200

    def attempt() -> dict[str, object]:
        if kind == "web":
            return {"headers": {"Cookie": cookie_pair(paired)}}
        body = paired.json()
        return {"json": {"device_id": body["device_id"], "refresh_token": body["refresh_token"]}}

    store.clock = lambda: started + timedelta(days=90, seconds=1)
    expired = await client.post("/v1/auth/refresh", **attempt())  # type: ignore[arg-type]
    assert expired.status_code == 401
    assert expired.json() == UNAUTHORIZED


async def test_refresh_just_inside_the_ttl_still_rotates_and_restarts_the_clock(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    started = datetime.now(UTC)
    store.clock = lambda: started
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()

    store.clock = lambda: started + timedelta(days=89, hours=23)
    first = await client.post(
        "/v1/auth/refresh",
        json={"device_id": paired["device_id"], "refresh_token": paired["refresh_token"]},
    )
    assert first.status_code == 200
    # the rotation restarted the 90 days: 150 days after pairing, 60 after the rotation, it works
    store.clock = lambda: started + timedelta(days=150)
    second = await client.post(
        "/v1/auth/refresh",
        json={"device_id": paired["device_id"], "refresh_token": first.json()["refresh_token"]},
    )
    assert second.status_code == 200


async def test_refresh_without_credentials_is_unauthorized(client: httpx.AsyncClient) -> None:
    response = await client.post("/v1/auth/refresh")
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


async def test_refresh_with_wrong_token_or_unknown_device_is_unauthorized(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    wrong = await client.post(
        "/v1/auth/refresh", json={"device_id": paired["device_id"], "refresh_token": "nope"}
    )
    unknown = await client.post(
        "/v1/auth/refresh",
        json={"device_id": str(uuid4()), "refresh_token": paired["refresh_token"]},
    )
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json() == UNAUTHORIZED


LONE_SURROGATES = [chr(0xD800), "ab" + chr(0xDFFF) + "cd", chr(0xD83D)]


@pytest.mark.parametrize("token", LONE_SURROGATES, ids=["high", "low-inside", "half-emoji"])
async def test_refresh_with_lone_surrogate_is_a_normal_401(
    client: httpx.AsyncClient, store: InMemoryDeviceStore, token: str
) -> None:
    """A lone surrogate cannot be UTF-8 encoded: it must be a 401, never an unhandled 500."""
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    # `json.dumps` writes the lone surrogate as a backslash-u escape, exactly as a client would.
    payload = json.dumps({"device_id": paired["device_id"], "refresh_token": token})
    assert "\\ud" in payload.lower()
    response = await client.post(
        "/v1/auth/refresh", content=payload, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED
    assert "x-request-id" in response.headers


UNSTORABLE_ESCAPES = ["u0000", "ud800", "udfff", "ud83d"]


@pytest.mark.parametrize("field", ["code", "name"])
@pytest.mark.parametrize("escape", UNSTORABLE_ESCAPES)
async def test_pair_with_nul_or_lone_surrogate_is_a_422_not_a_500(
    client: httpx.AsyncClient, store: InMemoryDeviceStore, field: str, escape: str
) -> None:
    """Postgres cannot store NUL or a lone surrogate: the request is refused at the door."""
    await seed_code(store, "iphone")
    body = {"code": CODE, "name": "جهاز", "kind": "iphone"}
    body[field] = "@"
    payload = json.dumps(body).replace("@", "a" + chr(92) + escape + "b")
    response = await client.post(
        "/v1/devices/pair", content=payload, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 422
    error = response.json()["errors"][0]
    assert error == {"loc": ["body", field], "type": "text_invalid"}
    assert response.json()["detail"] == "طلب غير صالح"
    # the code was not burned: the refused request never reached the store
    assert (await pair(client)).status_code == 200


async def test_pair_with_invalid_utf8_bytes_is_a_client_error_not_a_500(
    client: httpx.AsyncClient,
) -> None:
    """Bytes that are not UTF-8 never become text: FastAPI answers 400 before validation."""
    payload = b'{"code": "1234' + bytes([0xFF]) + b'", "name": "x", "kind": "iphone"}'
    response = await client.post(
        "/v1/devices/pair", content=payload, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 400


def test_hash_refresh_never_raises_and_does_not_collide_with_a_replacement_char() -> None:
    lone = chr(0xD800)
    assert hash_refresh(lone) != hash_refresh("?")
    assert hash_refresh(lone) != hash_refresh(chr(0xFFFD))
    raw, digest = new_refresh()
    assert hash_refresh(raw) == digest == hashlib.sha256(raw.encode()).hexdigest()


# --- revoke ------------------------------------------------------------------------------------


async def test_refresh_after_revoke_is_unauthorized(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    revoked = await client.post(
        f"/v1/devices/{paired['device_id']}/revoke",
        headers=bearer(await live_service_token(store)),
    )
    assert revoked.status_code == 204
    device = await store.get_device(UUID(paired["device_id"]))
    assert device is not None
    assert device.revoked_at is not None

    response = await client.post(
        "/v1/auth/refresh",
        json={"device_id": paired["device_id"], "refresh_token": paired["refresh_token"]},
    )
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED
    assert response.headers["x-yawmi-session"] == "revoked"


async def test_only_a_revoked_device_is_told_so_at_refresh(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    """The web wipes its unsent queue on this header, so no other refusal may carry it."""
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    wrong = {"device_id": paired["device_id"], "refresh_token": "not-the-token"}
    unknown = {"device_id": str(uuid4()), "refresh_token": "any"}
    for body in (wrong, unknown, {}):
        response = await client.post("/v1/auth/refresh", json=body)
        assert response.status_code == 401
        assert "x-yawmi-session" not in response.headers
    # A replay of a rotated token: the reply of a good refresh that never reached the device. Inside
    # the grace it gets the successor back, as often as it comes (D-186). Once the successor has
    # rotated, the old token is a plain wrong one: 401, and never the revoked header.
    good = {"device_id": paired["device_id"], "refresh_token": paired["refresh_token"]}
    successor = (await client.post("/v1/auth/refresh", json=good)).json()["refresh_token"]
    for _ in range(2):
        assert (await client.post("/v1/auth/refresh", json=good)).status_code == 200
    moved = {"device_id": paired["device_id"], "refresh_token": successor}
    assert (await client.post("/v1/auth/refresh", json=moved)).status_code == 200
    stale = await client.post("/v1/auth/refresh", json=good)
    assert stale.status_code == 401
    assert "x-yawmi-session" not in stale.headers


async def test_web_refresh_after_revoke_is_unauthorized(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "web")
    paired = await pair(client, kind="web")
    await client.post(
        f"/v1/devices/{paired.json()['device_id']}/revoke",
        headers=bearer(await live_service_token(store)),
    )
    response = await client.post("/v1/auth/refresh", headers={"Cookie": cookie_pair(paired)})
    assert response.status_code == 401
    assert response.headers["x-yawmi-session"] == "revoked"


async def test_revoke_requires_a_token(client: httpx.AsyncClient) -> None:
    response = await client.post(f"/v1/devices/{uuid4()}/revoke")
    assert response.status_code == 401
    assert response.json() == UNAUTHORIZED


@pytest.mark.parametrize("kind", ["iphone", "watch", "web"])
async def test_revoke_is_service_only(
    client: httpx.AsyncClient, store: InMemoryDeviceStore, kind: str
) -> None:
    await seed_code(store, kind)
    paired = (await pair(client, kind=kind)).json()
    token = issue_access(uuid4(), kind, SECRET, TTL)
    response = await client.post(f"/v1/devices/{paired['device_id']}/revoke", headers=bearer(token))
    assert response.status_code == 403
    assert response.json() == FORBIDDEN
    device = await store.get_device(UUID(paired["device_id"]))
    assert device is not None
    assert device.revoked_at is None


async def test_revoke_unknown_device_is_404_and_repeat_is_idempotent(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    admin = bearer(await live_service_token(store))
    unknown = await client.post(f"/v1/devices/{uuid4()}/revoke", headers=admin)
    assert unknown.status_code == 404
    assert unknown.json() == {"detail": "الجهاز غير موجود"}

    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    url = f"/v1/devices/{paired['device_id']}/revoke"
    assert (await client.post(url, headers=admin)).status_code == 204
    assert (await client.post(url, headers=admin)).status_code == 204


@pytest.mark.usefixtures("probe")
async def test_a_revoked_or_unknown_service_token_is_401_at_once(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    """R-handover M-8: `yawmi-admin revoke` cuts a service token off before it expires."""
    token = await live_service_token(store)
    assert (await client.get("/v1/_probe/service", headers=bearer(token))).status_code == 200
    assert (await client.get("/v1/_probe/any", headers=bearer(token))).status_code == 200
    device_id = UUID(jwt.decode(token, options={"verify_signature": False})["sub"])
    assert await store.revoke(device_id)
    for path in ("/v1/_probe/service", "/v1/_probe/any"):
        response = await client.get(path, headers=bearer(token))
        assert response.status_code == 401, path
        assert response.json() == UNAUTHORIZED
    # signed with the right secret, but no such service device: refused as well
    stray = await client.get("/v1/_probe/service", headers=bearer(service_token()))
    assert stray.status_code == 401


# --- app factory and lifespan ------------------------------------------------------------------


def test_module_level_app_exists_and_import_needs_no_environment() -> None:
    assert module_app.title == "yawmi-api"
    assert module_app.state.use_db is True
    paths = set(module_app.openapi()["paths"])
    # route modules are discovered automatically, so other modules add paths of their own:
    # these four must exist, and every path (whoever defines it) lives under /v1
    assert {
        "/v1/health/live",
        "/v1/devices/pair",
        "/v1/auth/refresh",
        "/v1/devices/{device_id}/revoke",
    } <= paths
    assert all(path.startswith("/v1/") for path in paths)


async def test_lifespan_leaves_the_database_alone_with_an_injected_store(
    app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def forbidden_pool(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("the pool must not be created when a store is injected")

    monkeypatch.setattr("yawmi.main.create_pool", forbidden_pool)
    assert app.state.use_db is False
    async with app.router.lifespan_context(app):
        pass


class _FakePool:
    def __init__(self) -> None:
        self.closed = False

    async def close(self) -> None:
        self.closed = True


async def test_lifespan_opens_and_closes_the_pool_when_db_is_enabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pool = _FakePool()
    seen: list[str] = []

    async def fake_create_pool(dsn: str, **_kwargs: object) -> _FakePool:
        seen.append(dsn)
        return pool

    monkeypatch.setattr("yawmi.main.create_pool", fake_create_pool)
    db_app = create_app(settings=make_settings())
    assert db_app.state.use_db is True
    async with db_app.router.lifespan_context(db_app):
        assert seen == ["postgresql://yawmi_api@localhost:5432/raqib"]
        assert get_pool() is pool
        assert isinstance(db_app.state.devices, AsyncpgDeviceStore)
    assert pool.closed
    with pytest.raises(RuntimeError):
        get_pool()


# ---------------------------------------------------------------------------
# W3 (W2 isolation review): the service token is the owner's, checked at request time
# ---------------------------------------------------------------------------


async def test_a_non_owners_service_token_cannot_revoke_a_device(
    store: InMemoryDeviceStore,
) -> None:
    users = InMemoryUsersStore(devices=store)
    stranger = await users.ensure(uuid4(), "stranger@example.test")
    app = create_app(settings=make_settings(), devices=store, users=users)
    await seed_code(store, "iphone")
    transport = ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        paired = (await pair(client)).json()
        token = await issue_service_token(
            store, "n8n", secret=SECRET, ttl_hours=1, user_id=stranger.id
        )
        response = await client.post(
            f"/v1/devices/{paired['device_id']}/revoke", headers=bearer(token)
        )
    assert response.status_code == 403
    assert response.json() == FORBIDDEN
    target = await store.get_device(UUID(paired["device_id"]))
    assert target is not None and target.revoked_at is None  # the device stays active


async def test_a_service_token_stops_being_the_owners_the_moment_the_account_is_not(
    store: InMemoryDeviceStore,
) -> None:
    """The check reads `users.is_owner` per request: a token minted for the owner row, whose row
    later is not the owner's, revokes nothing."""
    users = InMemoryUsersStore(devices=store)
    app = create_app(settings=make_settings(), devices=store, users=users)
    await seed_code(store, "iphone")
    token = await live_service_token(store)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        paired = (await pair(c)).json()
        users._users[OWNER_ID] = replace(users._users[OWNER_ID], is_owner=False)
        response = await c.post(f"/v1/devices/{paired['device_id']}/revoke", headers=bearer(token))
    assert response.status_code == 403
    target = await store.get_device(UUID(paired["device_id"]))
    assert target is not None and target.revoked_at is None


async def test_the_owners_service_token_still_revokes(
    client: httpx.AsyncClient, store: InMemoryDeviceStore
) -> None:
    await seed_code(store, "iphone")
    paired = (await pair(client)).json()
    token = await live_service_token(store)
    response = await client.post(f"/v1/devices/{paired['device_id']}/revoke", headers=bearer(token))
    assert response.status_code == 204
    target = await store.get_device(UUID(paired["device_id"]))
    assert target is not None and target.revoked_at is not None


async def test_the_owners_service_token_cannot_revoke_another_users_device(
    store: InMemoryDeviceStore,
) -> None:
    """SEC-10: a service token acts for the user it was issued for, so the owner's token reaches
    the owner's own devices only. Another user's device answers 404, exactly like an unknown id,
    and nothing of it changes (its refresh hash included); the owner's own device still revokes
    (`test_the_owners_service_token_still_revokes`)."""
    users = InMemoryUsersStore(devices=store)
    other = await users.ensure(uuid4(), "other-user@example.test")
    theirs = await store.create_device("جهاز آخر", "iphone", "c" * 64, other.id)
    app = create_app(settings=make_settings(), devices=store, users=users)
    token = await live_service_token(store)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        foreign = await c.post(f"/v1/devices/{theirs}/revoke", headers=bearer(token))
        unknown = await c.post(f"/v1/devices/{uuid4()}/revoke", headers=bearer(token))
    assert foreign.status_code == 404
    assert (foreign.status_code, foreign.json()) == (unknown.status_code, unknown.json())
    target = await store.get_device(theirs)
    assert target is not None
    assert target.revoked_at is None and target.refresh_hash == "c" * 64  # untouched
