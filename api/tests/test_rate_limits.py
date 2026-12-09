"""Global rate limits that protect the shared server (W16, D.2): per client address in an ASGI
middleware before routing, and per verified user where the user is verified (`current_tenant`).

They complement Traefik's 60/min per address, they do not replace it. The probes
`GET /v1/health/live` and `GET /v1/health/ready` are exempt from both; the health-data ingest under
`/v1/health/` is not. Every test drives the real app over ASGI with small limits.
"""

import re
from collections.abc import AsyncIterator
from uuid import uuid4

import httpx
import pytest
from api_harness import TokenDevices
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.session import KeyedGuard
from yawmi.auth.tokens import issue_access
from yawmi.body_limit import BODY_BUSY, BODY_TOO_LARGE
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.rate_limit import RATE_LIMITED
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
LIMITED = "/v1/settings"  # a tenant route that works with the in-memory stores
ARABIC = re.compile(r"[؀-ۿ]")


def make_app(*, ip: int = 1000, user: int = 1000) -> FastAPI:
    app = create_app(
        settings=Settings(
            database_url="postgresql://yawmi_api@localhost:5432/raqib",
            jwt_secret=SecretStr(SECRET),
            rate_ip_per_min=ip,
            rate_user_per_min=user,
        ),
        devices=TokenDevices(),
    )
    app.state.prefs = InMemoryPrefsStore()
    return app


def client_from(app: FastAPI, address: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=ASGITransport(app=app, client=(address, 4000)), base_url="http://test"
    )


def owner_auth(**claims: object) -> dict[str, str]:
    token = issue_access(uuid4(), "web", SECRET, 900, user_id=claims.get("uid", OWNER_ID))  # type: ignore[arg-type]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def one_ip() -> AsyncIterator[tuple[FastAPI, httpx.AsyncClient]]:
    app = make_app(ip=3)
    async with client_from(app, "10.0.0.1") as client:
        yield app, client


async def test_ip_limit_429_with_retry_after_and_arabic(
    one_ip: tuple[FastAPI, httpx.AsyncClient],
) -> None:
    app, client = one_ip
    headers = owner_auth()
    for _ in range(3):
        assert (await client.get(LIMITED, headers=headers)).status_code == 200
    refused = await client.get(LIMITED, headers=headers)
    assert refused.status_code == 429
    assert refused.json() == {"detail": RATE_LIMITED}
    assert ARABIC.search(RATE_LIMITED)
    assert 1 <= int(refused.headers["retry-after"]) <= 60
    assert refused.headers["x-request-id"]  # the refusal is inside the request-id middleware
    async with client_from(app, "10.0.0.2") as other:  # another address is unaffected
        assert (await other.get(LIMITED, headers=headers)).status_code == 200


async def test_a_forged_forwarded_for_header_is_ignored(
    one_ip: tuple[FastAPI, httpx.AsyncClient],
) -> None:
    """The address is the one the server reports (uvicorn applies X-Forwarded-For only from the
    proxies it trusts); the middleware never reads the header itself."""
    _, client = one_ip
    headers = owner_auth()
    for n in range(3):
        forged = {**headers, "X-Forwarded-For": f"203.0.113.{n}"}
        assert (await client.get(LIMITED, headers=forged)).status_code == 200
    forged = {**headers, "X-Forwarded-For": "203.0.113.99"}
    assert (await client.get(LIMITED, headers=forged)).status_code == 429


async def test_user_limit_shared_across_ips() -> None:
    app = make_app(user=3)
    headers = owner_auth()
    for n in range(3):
        async with client_from(app, f"10.0.1.{n}") as client:
            assert (await client.get(LIMITED, headers=headers)).status_code == 200
    async with client_from(app, "10.0.1.200") as client:
        refused = await client.get(LIMITED, headers=headers)
    assert refused.status_code == 429 and refused.json() == {"detail": RATE_LIMITED}
    assert int(refused.headers["retry-after"]) >= 1


async def test_user_limit_ignores_unverified_token() -> None:
    """A token that claims the owner's `uid` but belongs to another device is refused (401) and
    charged to nobody: only a verified request counts against its user."""
    app = make_app(user=3)
    victim = OWNER_ID
    async with client_from(app, "10.0.2.1") as client:
        forged = owner_auth(uid=uuid4())  # names a user the device does not belong to
        for _ in range(10):
            assert (await client.get(LIMITED, headers=forged)).status_code == 401
        assert (
            await client.get(LIMITED, headers={"Authorization": "Bearer junk"})
        ).status_code == 401
        for _ in range(3):  # the real user still has the whole quota
            assert (await client.get(LIMITED, headers=owner_auth(uid=victim))).status_code == 200
        assert (await client.get(LIMITED, headers=owner_auth(uid=victim))).status_code == 429


async def test_probes_exempt_but_health_ingest_limited() -> None:
    app = make_app(ip=2)
    headers = owner_auth()
    async with client_from(app, "10.0.3.1") as client:
        for _ in range(6):
            assert (await client.get("/v1/health/live")).status_code == 200
            assert (await client.get("/v1/health/ready")).status_code == 200
        # the probes took none of the quota: two ordinary requests still pass
        for _ in range(2):
            assert (await client.get(LIMITED, headers=headers)).status_code == 200
        # the health-data ingest is not a probe: it is limited like any route (401 or 422 first)
        assert (await client.post("/v1/health/daily", json={})).status_code == 429
        # a different method on a probe path is not exempt either
        assert (await client.post("/v1/health/live")).status_code == 429
        # while the probes keep answering
        assert (await client.get("/v1/health/live")).status_code == 200
        assert (await client.get("/v1/health/ready")).status_code == 200


async def test_the_openapi_documents_429_on_every_operation_but_the_probes() -> None:
    schema = make_app().openapi()
    exempt = {("get", "/v1/health/live"), ("get", "/v1/health/ready")}
    for path, item in schema["paths"].items():
        for method, operation in item.items():
            documented = "429" in operation["responses"]
            assert documented == ((method, path) not in exempt), (method, path)


def test_retry_after_is_the_time_until_the_oldest_attempt_leaves_the_window() -> None:
    now = [100.0]
    guard = KeyedGuard(limit=2, window=60.0, clock=lambda: now[0])
    assert guard.retry_after("k") == 1  # nothing to wait for: the minimum a header can say
    assert guard.try_acquire("k") and guard.try_acquire("k")
    now[0] = 130.0
    assert not guard.try_acquire("k")
    assert guard.retry_after("k") == 30
    now[0] = 159.5
    assert guard.retry_after("k") == 1


# a masculine or feminine imperative addresses a person by gender: the refusals say what happened
# and use the passive for what comes next
IMPERATIVE = re.compile(
    r"(?<![ء-ي])(أعد|أعيدي|انتظر|انتظري|حاول|حاولي|جرّب|جرب|اضغط|اضغطي|تأكد|تأكدي)"
    r"(?![ء-ي])"
)


@pytest.mark.parametrize("message", [RATE_LIMITED, BODY_TOO_LARGE, BODY_BUSY])
def test_the_refusal_messages_address_no_one(message: str) -> None:
    assert ARABIC.search(message)
    assert IMPERATIVE.search(message) is None
