# ruff: noqa: F811  (the fixtures `app` and `backend` are imported from test_account)
"""A new session replaces the browser's device (issue #77), on the in-memory stores and on
Postgres through a real `yawmi_api` login.

When `POST /v1/auth/pair` or `POST /v1/auth/session` arrives with a `yawmi_rt` cookie that
verifies to a live, non-service device D1, D1 is revoked and its push subscriptions deleted in the
transaction that creates the new device, whichever user D1 belongs to. A failed request leaves D1
as it was, and a cookie that does not verify changes nothing in the answer.

Every browser here is its own `httpx` client over HTTPS with a real cookie jar: the cookie is the
one the API set (`Secure`, `Path=/v1/auth`), and the jar sends it only where a browser would.
`POST /v1/devices/pair` is outside that path, so a browser pairs through `/v1/auth/pair`.

The backends, the Supabase fake and the helpers are `test_account`'s.
"""

import asyncio
import logging
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any, Self
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from test_account import (  # type: ignore[import-not-found]
    DEVICE_LIMIT,
    DEVICE_PREFIX,
    JWT_SECRET,
    OTHER_KEY,
    UNAUTHORIZED,
    GhostUsers,
    PostgresBackend,
    app,  # noqa: F401
    backend,  # noqa: F401
    bearer,
    new_sub,
    supabase_token,
)

from yawmi.auth.deps import HeldSession, StaleAccount
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.session import COOKIE_NAME, COOKIE_PATH, KeyedGuard
from yawmi.auth.tokens import hash_refresh, new_refresh, verify_access
from yawmi.auth.users import User
from yawmi.db.tenant import OWNER_ID
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.routes import account

ENDPOINT_PREFIX = "https://push.example.test/t77-"
TOKEN_PAIR_KEYS = {"device_id", "access_token", "refresh_token"}
BROWSER_PAIR = "/v1/auth/pair"
NATIVE_PAIR = "/v1/devices/pair"
TTL = timedelta(days=90)


# ---------------------------------------------------------------------------
# Push subscriptions of a device, on either backend
# ---------------------------------------------------------------------------


class Pushes:
    """Subscribe a device and count its subscriptions: an `InMemoryPushStore` that the device
    store tells about revocations, or rows written as the table owner in Postgres."""

    def __init__(self, backend: Any) -> None:
        self.backend = backend
        self.memory = InMemoryPushStore()
        if not isinstance(backend, PostgresBackend):
            backend.devices.on_revoke = self.memory.forget_device

    async def subscribe(self, device_id: UUID, user_id: UUID) -> None:
        endpoint = ENDPOINT_PREFIX + uuid4().hex
        if isinstance(self.backend, PostgresBackend):
            await self.backend.fixtures.execute(
                "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
                " VALUES ($1, $2, $3, 'k', 'a')",
                user_id,
                endpoint,
                device_id,
            )
            return
        assert await self.memory.upsert_subscription(device_id, endpoint, "k", "a") == "ok"

    async def count(self, device_id: UUID) -> int:
        if isinstance(self.backend, PostgresBackend):
            return await self.backend.fixtures.fetchval(
                "SELECT count(*) FROM yawmi.push_subscriptions WHERE device_id = $1", device_id
            )
        return sum(1 for s in self.memory.subs.values() if s.device_id == device_id)

    async def cleanup(self) -> None:
        if isinstance(self.backend, PostgresBackend):
            await self.backend.fixtures.execute(
                "DELETE FROM yawmi.push_subscriptions WHERE endpoint LIKE $1", ENDPOINT_PREFIX + "%"
            )


@pytest.fixture
async def pushes(backend: Any) -> AsyncIterator[Pushes]:
    p = Pushes(backend)
    await p.cleanup()
    try:
        yield p
    finally:
        await p.cleanup()  # before the backend deletes the devices the rows point at


# ---------------------------------------------------------------------------
# Browsers: one client and one cookie jar each
# ---------------------------------------------------------------------------


@asynccontextmanager
async def open_browser(application: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    """A browser: HTTPS (the cookie is `Secure`) and a jar that honours `Path`."""
    async with httpx.AsyncClient(
        transport=ASGITransport(app=application), base_url="https://yawmi.test"
    ) as c:
        yield c


@pytest.fixture
async def browsers(app: FastAPI) -> AsyncIterator[Any]:
    """A factory of browsers, all closed at the end of the test."""
    opened: list[Any] = []

    async def make() -> httpx.AsyncClient:
        cm = open_browser(app)
        opened.append(cm)
        return await cm.__aenter__()

    try:
        yield make
    finally:
        for cm in reversed(opened):
            await cm.__aexit__(None, None, None)


def jar_cookie(http: httpx.AsyncClient) -> str | None:
    """The `yawmi_rt` value the browser holds."""
    return next((c.value for c in http.cookies.jar if c.name == COOKIE_NAME), None)


def sent_cookie(response: httpx.Response) -> bool:
    """Whether the request that got `response` carried the `yawmi_rt` cookie."""
    return f"{COOKIE_NAME}=" in response.request.headers.get("cookie", "")


def plant(http: httpx.AsyncClient, value: str) -> None:
    """Replace the browser's cookie with `value`, scoped as the API scopes it."""
    domain = next((c.domain for c in http.cookies.jar if c.name == COOKIE_NAME), "yawmi.test")
    http.cookies.clear()
    http.cookies.set(COOKIE_NAME, value, domain=domain, path=COOKIE_PATH)


async def sign_in(
    http: httpx.AsyncClient, token: str, *, kind: str = "web", name: str = "Safari"
) -> httpx.Response:
    return await http.post(
        "/v1/auth/session",
        headers=bearer(token),
        json={"device_name": DEVICE_PREFIX + name, "kind": kind},
    )


async def issue_pairing(backend: Any, user_id: UUID, kind: str = "web") -> str:
    code = f"{secrets.randbelow(10**8):08d}"
    expires = datetime.now(UTC) + timedelta(minutes=10)
    assert await backend.devices.add_pairing_code(code, kind, expires, user_id)
    return code


async def pair(
    http: httpx.AsyncClient,
    backend: Any,
    user_id: UUID,
    *,
    kind: str = "web",
    code: str | None = None,
    path: str = BROWSER_PAIR,
) -> httpx.Response:
    if code is None:
        code = await issue_pairing(backend, user_id, kind)
    return await http.post(
        path, json={"code": code, "name": DEVICE_PREFIX + "paired", "kind": kind}
    )


def uid_of(answer: httpx.Response) -> UUID:
    uid = verify_access(answer.json()["access_token"], JWT_SECRET).uid
    assert uid is not None
    return uid


class Browser:
    """User A's browser `http`: it holds the cookie of A's web device D1 (two push
    subscriptions); A's other device D0 (web, one subscription) is in another browser."""

    def __init__(
        self, http: httpx.AsyncClient, token: str, uid: UUID, d0: UUID, d1: UUID, access: str
    ) -> None:
        self.http = http
        self.token = token
        self.uid = uid
        self.d0 = d0
        self.d1 = d1
        self.access = access


async def browser_of_a(browsers: Any, backend: Any, pushes: Pushes) -> Browser:
    token = supabase_token(new_sub(backend), email="a@example.test")
    first = await sign_in(await browsers(), token, name="a-d0")
    http = await browsers()
    second = await sign_in(http, token, name="a-d1")
    assert first.status_code == second.status_code == 200
    assert jar_cookie(http) is not None
    uid = uid_of(first)
    d0 = UUID(first.json()["device_id"])
    d1 = UUID(second.json()["device_id"])
    await pushes.subscribe(d0, uid)
    await pushes.subscribe(d1, uid)
    await pushes.subscribe(d1, uid)
    return Browser(http, token, uid, d0, d1, second.json()["access_token"])


async def user_b(browsers: Any, backend: Any) -> tuple[str, UUID]:
    """Another account, signed in once from its own phone."""
    token = supabase_token(new_sub(backend), email="b@example.test")
    phone = await sign_in(await browsers(), token, kind="iphone", name="b-phone")
    assert phone.status_code == 200
    return token, uid_of(phone)


async def is_live(backend: Any, device_id: UUID) -> bool:
    device = await backend.devices.get_device(device_id)
    assert device is not None
    return device.revoked_at is None


async def me_status(browsers: Any, access: str) -> int:
    return (await (await browsers()).get("/v1/me", headers=bearer(access))).status_code


async def assert_replaced(
    browsers: Any, backend: Any, pushes: Pushes, a: Browser, answer: httpx.Response
) -> None:
    """D1 is revoked, without subscriptions or a working access token; D0 is untouched; the new
    device answers as any new session does."""
    assert answer.status_code == 200, answer.text
    assert sent_cookie(answer)
    body = answer.json()
    assert set(body) == TOKEN_PAIR_KEYS
    new_id = UUID(body["device_id"])
    assert new_id != a.d1
    assert await is_live(backend, new_id)
    d1 = await backend.devices.get_device(a.d1)
    assert d1 is not None and d1.revoked_at is not None and d1.refresh_hash is None
    assert await pushes.count(a.d1) == 0
    assert await is_live(backend, a.d0)
    assert await pushes.count(a.d0) == 1
    gone = await (await browsers()).get("/v1/me", headers=bearer(a.access))
    assert gone.status_code == 401
    assert gone.json() == UNAUTHORIZED
    assert await me_status(browsers, body["access_token"]) == 200


async def assert_untouched(backend: Any, pushes: Pushes, a: Browser) -> None:
    assert await is_live(backend, a.d1)
    assert await pushes.count(a.d1) == 2
    assert await is_live(backend, a.d0)
    assert await pushes.count(a.d0) == 1


# ---------------------------------------------------------------------------
# Where a browser sends the cookie
# ---------------------------------------------------------------------------


async def test_the_browser_never_sends_the_cookie_to_the_native_pairing_route(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    _, b = await user_b(browsers, backend)
    answer = await pair(a.http, backend, b, path=NATIVE_PAIR)
    assert answer.status_code == 200
    assert not sent_cookie(answer)  # Path=/v1/auth does not match /v1/devices/pair
    await assert_untouched(backend, pushes, a)  # so nothing could be replaced there


async def test_the_browser_sends_the_cookie_to_auth_pair_and_auth_session(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, b = await user_b(browsers, backend)
    paired = await pair(a.http, backend, b)
    assert sent_cookie(paired)
    signed = await sign_in(a.http, b_token, name="b-web")
    assert sent_cookie(signed)
    refreshed = await a.http.post("/v1/auth/refresh")
    assert sent_cookie(refreshed) and refreshed.status_code == 200
    me = await a.http.get("/v1/me", headers=bearer(signed.json()["access_token"]))
    assert not sent_cookie(me)


async def test_both_pairing_routes_answer_alike(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    _, b = await user_b(browsers, backend)
    for path in (BROWSER_PAIR, NATIVE_PAIR):
        http = await browsers()
        web = await pair(http, backend, b, path=path)
        assert web.status_code == 200, path
        assert set(web.json()) == TOKEN_PAIR_KEYS and web.json()["refresh_token"] is None
        assert jar_cookie(http) is not None
        phone = await pair(http, backend, b, kind="iphone", path=path)
        assert phone.status_code == 200 and phone.json()["refresh_token"], path
        bad = await pair(http, backend, b, code="00000000", path=path)
        assert bad.status_code == 400 and bad.json() == {"detail": "الكود غير صالح أو منتهٍ"}
        service = await http.post(path, json={"code": "1", "name": "x", "kind": "service"})
        assert service.status_code == 403, path


# ---------------------------------------------------------------------------
# Another user's live cookie
# ---------------------------------------------------------------------------


async def test_pairing_with_another_users_live_cookie_revokes_that_device(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    old_cookie = jar_cookie(a.http)
    _, b = await user_b(browsers, backend)
    answer = await pair(a.http, backend, b)
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert answer.json()["refresh_token"] is None
    assert jar_cookie(a.http) != old_cookie  # the browser now holds the new device's cookie
    assert uid_of(answer) == b


async def test_a_session_with_another_users_live_cookie_revokes_that_device(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, b = await user_b(browsers, backend)
    answer = await sign_in(a.http, b_token, name="b-web")
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert uid_of(answer) == b
    assert await backend.active_devices(a.uid) == 1  # D0 only


async def test_an_iphone_session_sent_with_a_web_cookie_replaces_that_device_too(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, _ = await user_b(browsers, backend)
    answer = await sign_in(a.http, b_token, kind="iphone", name="b-phone-2")
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert answer.json()["refresh_token"]  # a native answer keeps its shape


# ---------------------------------------------------------------------------
# The same user signing in again from the same browser
# ---------------------------------------------------------------------------


async def test_signing_in_again_replaces_the_browsers_device_and_keeps_the_count(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    before = await backend.active_devices(a.uid)
    answer = await sign_in(a.http, a.token, name="a-again")
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert await backend.active_devices(a.uid) == before


async def test_pairing_again_as_the_same_user_keeps_the_count(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    before = await backend.active_devices(a.uid)
    answer = await pair(a.http, backend, a.uid)
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert await backend.active_devices(a.uid) == before


async def test_at_the_cap_a_re_sign_in_replaces_its_own_device_not_the_oldest(
    monkeypatch: pytest.MonkeyPatch, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 2)  # A holds exactly D0 and D1
    answer = await sign_in(a.http, a.token, name="a-at-cap")
    await assert_replaced(browsers, backend, pushes, a, answer)  # D0, the oldest, stays
    assert await backend.active_devices(a.uid) == 2


async def test_at_the_cap_an_iphone_re_sign_in_with_the_cookie_frees_its_own_slot(
    monkeypatch: pytest.MonkeyPatch, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 2)
    answer = await sign_in(a.http, a.token, kind="iphone", name="a-phone")
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert await backend.active_devices(a.uid) == 2


async def test_at_the_cap_with_another_users_cookie_both_tenants_lose_one_device(
    monkeypatch: pytest.MonkeyPatch, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    """One transaction revokes B's oldest web device (the cap) and A's D1 (the cookie), and
    deletes the subscriptions of each under its own user (two tenant switches in Postgres)."""
    a = await browser_of_a(browsers, backend, pushes)
    b_token = supabase_token(new_sub(backend), email="b@example.test")
    oldest = await sign_in(await browsers(), b_token, name="b-w0")
    newer = await sign_in(await browsers(), b_token, name="b-w1")
    b = uid_of(oldest)
    b0, b1 = UUID(oldest.json()["device_id"]), UUID(newer.json()["device_id"])
    await pushes.subscribe(b0, b)
    await pushes.subscribe(b1, b)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 2)  # B is at the cap
    answer = await sign_in(a.http, b_token, name="b-w2")
    await assert_replaced(browsers, backend, pushes, a, answer)
    assert not await is_live(backend, b0)  # the cap's victim
    assert await pushes.count(b0) == 0
    assert await is_live(backend, b1)
    assert await pushes.count(b1) == 1
    assert await backend.active_devices(b) == 2
    assert await backend.active_devices(a.uid) == 1


async def test_at_the_cap_with_the_owners_cookie_the_owner_tenant_is_switched_to(
    monkeypatch: pytest.MonkeyPatch, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    """The second tenant is the owner (`yawmi_owner` after `yawmi_user` in Postgres)."""
    raw, digest = new_refresh()
    owners = await backend.devices.create_device(DEVICE_PREFIX + "owner", "web", digest, OWNER_ID)
    await pushes.subscribe(owners, OWNER_ID)
    b_token = supabase_token(new_sub(backend), email="b@example.test")
    oldest = await sign_in(await browsers(), b_token, name="b-w0")
    await sign_in(await browsers(), b_token, name="b-w1")
    b0 = UUID(oldest.json()["device_id"])
    await pushes.subscribe(b0, uid_of(oldest))
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 2)
    http = await browsers()
    plant(http, f"{owners}.{raw}")
    answer = await sign_in(http, b_token, name="b-w2")
    assert answer.status_code == 200, answer.text
    assert not await is_live(backend, owners)
    assert await pushes.count(owners) == 0
    assert not await is_live(backend, b0)
    assert await pushes.count(b0) == 0


# ---------------------------------------------------------------------------
# A failed request leaves D1 as it was
# ---------------------------------------------------------------------------


async def test_a_bad_pairing_code_leaves_the_device_live(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    answer = await pair(a.http, backend, a.uid, code="00000000")
    assert answer.status_code == 400
    assert sent_cookie(answer)
    assert "set-cookie" not in answer.headers
    await assert_untouched(backend, pushes, a)


async def test_a_pairing_code_of_another_kind_leaves_the_device_live(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    _, b = await user_b(browsers, backend)
    code = await issue_pairing(backend, b, "iphone")
    answer = await pair(a.http, backend, b, code=code)  # asks for `web`
    assert answer.status_code == 400
    await assert_untouched(backend, pushes, a)


async def test_an_invalid_supabase_token_leaves_the_device_live(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    forged = supabase_token(new_sub(backend), key=OTHER_KEY)
    answer = await sign_in(a.http, forged)
    assert answer.status_code == 401
    assert sent_cookie(answer)
    await assert_untouched(backend, pushes, a)


async def test_a_rate_limited_session_leaves_the_device_live(
    app: FastAPI, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    app.state.session_guard = KeyedGuard(limit=0)  # the next failure is over the limit
    answer = await sign_in(a.http, "not-a-token")
    assert answer.status_code == 429
    await assert_untouched(backend, pushes, a)


async def test_a_device_cap_refusal_leaves_the_device_live(
    monkeypatch: pytest.MonkeyPatch, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, b = await user_b(browsers, backend)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 1)  # B holds its phone
    answer = await sign_in(a.http, b_token, kind="iphone", name="b-phone-2")
    assert answer.status_code == 409
    assert answer.json() == DEVICE_LIMIT
    await assert_untouched(backend, pushes, a)
    assert await backend.active_devices(b) == 1


async def test_a_session_that_loses_a_race_leaves_the_device_live(
    app: FastAPI, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    if not isinstance(backend, PostgresBackend):
        pytest.skip("the lost race is a deleted user row in Postgres")
    a = await browser_of_a(browsers, backend, pushes)
    ghost = User(id=uuid4(), email="ghost@example.test", is_owner=False, status="active")
    app.state.users = GhostUsers(backend.users, ghost)
    answer = await sign_in(a.http, supabase_token(new_sub(backend)))
    assert answer.status_code == 409
    assert answer.headers["x-yawmi-error"] == "account_changed"
    await assert_untouched(backend, pushes, a)


async def test_a_pairing_that_loses_a_race_is_a_clean_409(
    app: FastAPI, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)

    class LostRace:
        def __init__(self, inner: Any) -> None:
            self._inner = inner

        def __getattr__(self, name: str) -> Any:
            return getattr(self._inner, name)

        async def create_device(self, *args: Any, **kwargs: Any) -> UUID:
            raise StaleAccount

    app.state.devices = LostRace(backend.devices)
    code = await issue_pairing(backend, a.uid)
    answer = await pair(a.http, backend, a.uid, code=code)
    assert answer.status_code == 409
    assert answer.headers["x-yawmi-error"] == "account_changed"
    await assert_untouched(backend, pushes, a)


# ---------------------------------------------------------------------------
# A cookie that does not verify is ignored
# ---------------------------------------------------------------------------


async def test_garbage_and_wrong_cookies_are_ignored(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, _ = await user_b(browsers, backend)
    held = jar_cookie(a.http)
    assert held is not None
    raw_id = held.split(".", 1)[0]
    values = [
        "garbage",
        "",
        f"{raw_id}.",
        f"{raw_id}.not-the-token",
        f"{uuid4()}.{new_refresh()[0]}",  # an unknown device
    ]
    for n, value in enumerate(values):
        http = await browsers()
        plant(http, value)
        paired = await pair(http, backend, a.uid)
        plant(http, value)
        signed = await sign_in(http, b_token, name=f"b-web-{n}")
        for answer in (paired, signed):
            assert answer.status_code == 200, (value, answer.text)
            assert sent_cookie(answer)
            assert set(answer.json()) == TOKEN_PAIR_KEYS
            assert answer.headers["set-cookie"].startswith(COOKIE_NAME + "=")
        await assert_untouched(backend, pushes, a)


async def test_an_expired_cookie_is_ignored(browsers: Any, backend: Any, pushes: Pushes) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, _ = await user_b(browsers, backend)
    if isinstance(backend, PostgresBackend):
        await backend.fixtures.execute(
            "UPDATE yawmi.devices SET refresh_rotated_at = now() - interval '91 days' "
            "WHERE id = $1",
            a.d1,
        )
    else:
        later = datetime.now(UTC) + timedelta(days=91)
        backend.devices.clock = lambda: later
    answer = await sign_in(a.http, b_token, name="b-web")
    assert answer.status_code == 200
    assert sent_cookie(answer)
    await assert_untouched(backend, pushes, a)


async def test_a_revoked_devices_cookie_is_ignored(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, _ = await user_b(browsers, backend)
    held = jar_cookie(a.http)
    assert held is not None
    assert (await a.http.post("/v1/auth/logout")).status_code == 204
    assert await pushes.count(a.d1) == 0
    plant(a.http, held)  # the logout cleared it; a stale copy comes back
    answer = await sign_in(a.http, b_token, name="b-web")
    assert answer.status_code == 200
    assert sent_cookie(answer)
    assert set(answer.json()) == TOKEN_PAIR_KEYS
    assert await is_live(backend, a.d0)
    assert await pushes.count(a.d0) == 1


async def test_a_service_devices_cookie_is_never_revoked_here(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    raw, digest = new_refresh()
    service = await backend.devices.create_device(
        DEVICE_PREFIX + "svc", "service", digest, OWNER_ID
    )
    b_token, b = await user_b(browsers, backend)
    for attempt in ("session", "pair"):
        http = await browsers()
        plant(http, f"{service}.{raw}")
        if attempt == "session":
            answer = await sign_in(http, b_token, name="b-web")
        else:
            answer = await pair(http, backend, b)
        assert answer.status_code == 200 and sent_cookie(answer)
    assert await is_live(backend, service)
    device = await backend.devices.get_device(service)
    assert device is not None and device.refresh_hash == hash_refresh(raw)


class Recording:
    """Wraps the device store and records the replacement each new device was asked for."""

    def __init__(self, inner: Any) -> None:
        self._inner = inner
        self.asked: list[HeldSession | None] = []

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def create_device(self, *args: Any, replacing: HeldSession | None = None) -> UUID:
        self.asked.append(replacing)
        return await self._inner.create_device(*args, replacing=replacing)

    async def create_capped_device(
        self, *args: Any, max_active: int, replacing: HeldSession | None = None
    ) -> UUID | None:
        self.asked.append(replacing)
        return await self._inner.create_capped_device(
            *args, max_active=max_active, replacing=replacing
        )


async def test_every_cookie_reaches_the_same_store_check_whether_it_verifies_or_not(
    app: FastAPI, browsers: Any, backend: Any, pushes: Pushes
) -> None:
    """A garbage cookie is checked by the same store call, the same statement in Postgres, as
    a live one; only a request with no cookie at all skips it."""
    a = await browser_of_a(browsers, backend, pushes)
    b_token, b = await user_b(browsers, backend)
    recording = Recording(backend.devices)
    app.state.devices = recording
    for value in ("garbage", f"{uuid4()}.x"):
        http = await browsers()
        plant(http, value)
        assert (await sign_in(http, b_token, name="b-1")).status_code == 200
        plant(http, value)
        assert (await pair(http, backend, b)).status_code == 200
    assert (await sign_in(await browsers(), b_token, name="b-2")).status_code == 200
    assert all(isinstance(r, HeldSession) for r in recording.asked[:4])
    assert recording.asked[4] is None
    await assert_untouched(backend, pushes, a)


# ---------------------------------------------------------------------------
# Concurrency and logs
# ---------------------------------------------------------------------------


async def test_concurrent_requests_with_the_same_cookie_revoke_it_once(
    browsers: Any, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_token, _ = await user_b(browsers, backend)
    c_token, _ = await user_b(browsers, backend)
    before = await backend.active_devices(a.uid)
    code = await issue_pairing(backend, a.uid)
    answers = await asyncio.gather(
        sign_in(a.http, b_token, name="b-race"),
        sign_in(a.http, c_token, name="c-race"),
        pair(a.http, backend, a.uid, code=code),
    )
    assert all(r.status_code == 200 for r in answers), [r.text for r in answers]
    assert all(sent_cookie(r) for r in answers)
    new_ids = {UUID(r.json()["device_id"]) for r in answers}
    assert len(new_ids) == 3
    for device_id in new_ids:
        assert await is_live(backend, device_id)
    assert not await is_live(backend, a.d1)
    assert await pushes.count(a.d1) == 0
    # one revocation (D1) and one new device of A's (the pairing): the count is unchanged
    assert await backend.active_devices(a.uid) == before
    assert await is_live(backend, a.d0)


async def test_two_users_at_the_cap_with_each_others_cookies_never_deadlock(
    browsers: Any, backend: Any
) -> None:
    """A and B are at the cap; each signs in holding the other's oldest web device. Each
    transaction must lock its user, the held device and the other's cap victim: without a fixed
    order the two lock each other's rows and Postgres aborts one with a deadlock."""
    if not isinstance(backend, PostgresBackend):
        pytest.skip("row locks are Postgres's")
    users: list[tuple[UUID, UUID, str]] = []  # (user, oldest web device, its raw refresh)
    for label in ("a", "b"):
        token = supabase_token(new_sub(backend))
        oldest_http = await browsers()
        oldest = await sign_in(oldest_http, token, name=f"{label}-w0")
        await sign_in(await browsers(), token, name=f"{label}-w1")
        held = jar_cookie(oldest_http)
        assert held is not None
        users.append((uid_of(oldest), UUID(oldest.json()["device_id"]), held.split(".", 1)[1]))
    (a_uid, a_old, a_raw), (b_uid, b_old, b_raw) = users
    store = backend.devices

    async def sign_in_holding(user: UUID, held: UUID, raw: str, n: int) -> UUID | None:
        replacing = HeldSession(device_id=held, refresh_hash=hash_refresh(raw), max_age=TTL)
        return await store.create_capped_device(
            f"{DEVICE_PREFIX}x{n}", "web", "h" * 64, user, max_active=2, replacing=replacing
        )

    # a third connection holds both held rows, so both transactions start and then wait
    async with backend.fixtures.acquire() as blocker:
        tx = blocker.transaction()
        await tx.start()
        await blocker.execute(
            "SELECT id FROM yawmi.devices WHERE id = ANY($1::uuid[]) FOR UPDATE", [a_old, b_old]
        )
        racing = asyncio.gather(
            sign_in_holding(b_uid, a_old, a_raw, 1),  # B holding A's oldest
            sign_in_holding(a_uid, b_old, b_raw, 2),  # A holding B's oldest
            return_exceptions=True,
        )
        await asyncio.sleep(0.5)
        await tx.commit()
        results = await racing
    for result in results:
        assert not isinstance(result, asyncpg.DeadlockDetectedError), result
        assert not isinstance(result, BaseException) or isinstance(result, StaleAccount), result
    assert any(isinstance(r, UUID) for r in results)
    assert not await is_live(backend, a_old) and not await is_live(backend, b_old)


class FailingPool:
    """A pool whose every statement fails with `error`, as a deadlock victim's would."""

    def __init__(self, error: type[Exception]) -> None:
        self.error = error

    def acquire(self) -> Self:
        return self

    def transaction(self) -> Self:
        return self

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    async def fetchval(self, *args: Any) -> Any:
        raise self.error("simulated")

    async def fetch(self, *args: Any) -> Any:
        raise self.error("simulated")

    async def execute(self, *args: Any) -> Any:
        raise self.error("simulated")


@pytest.mark.parametrize("error", [asyncpg.DeadlockDetectedError, asyncpg.SerializationError])
async def test_a_deadlock_or_serialization_failure_is_a_stale_account_not_a_500(
    error: type[Exception],
) -> None:
    store = AsyncpgDeviceStore(FailingPool(error))  # type: ignore[arg-type]
    held = HeldSession(device_id=uuid4(), refresh_hash="h", max_age=TTL)
    with pytest.raises(StaleAccount):
        await store.create_capped_device("n", "web", "h", uuid4(), max_active=2, replacing=held)
    with pytest.raises(StaleAccount):
        await store.create_device("n", "web", "h", uuid4(), replacing=held)


async def test_the_memory_store_replaces_without_yielding() -> None:
    """Atomic under asyncio: the check and the revocation happen in one step."""
    store = InMemoryDeviceStore()
    raw, digest = new_refresh()
    held = await store.create_device("old", "web", digest, OWNER_ID)
    replacing = HeldSession(device_id=held, refresh_hash=hash_refresh(raw), max_age=TTL)
    first, second = await asyncio.gather(
        store.create_device("n1", "web", "h1", OWNER_ID, replacing=replacing),
        store.create_device("n2", "web", "h2", OWNER_ID, replacing=replacing),
    )
    assert first != second
    device = await store.get_device(held)
    assert device is not None and device.revoked_at is not None


async def test_replacing_a_device_logs_no_identity_token_or_cookie(
    browsers: Any, backend: Any, pushes: Pushes, caplog: pytest.LogCaptureFixture
) -> None:
    a = await browser_of_a(browsers, backend, pushes)
    b_sub = new_sub(backend)
    b_token = supabase_token(b_sub, email="b-secret@example.test")
    held = jar_cookie(a.http)
    assert held is not None
    caplog.set_level(logging.DEBUG)
    answer = await sign_in(a.http, b_token, name="b-web")
    assert answer.status_code == 200
    new_cookie = jar_cookie(a.http)
    assert new_cookie is not None
    for value in (
        str(a.uid),
        str(uid_of(answer)),
        str(b_sub),
        str(a.d1),
        "b-secret@example.test",
        held.split(".", 1)[1],
        b_token,
        answer.json()["access_token"],
        new_cookie.split(".", 1)[1],
    ):
        assert value not in caplog.text
