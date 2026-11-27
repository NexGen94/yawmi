# ruff: noqa: F811  (the fixtures `app`, `backend` and `client` are imported from test_account)
"""A new session replaces the browser's device (issue #77), on the in-memory stores and on
Postgres through a real `yawmi_api` login.

When `POST /v1/devices/pair` or `POST /v1/auth/session` arrives with a `yawmi_rt` cookie that
verifies to a live, non-service device D1, D1 is revoked and its push subscriptions deleted in the
transaction that creates the new device, whichever user D1 belongs to. A failed request leaves D1
as it was, and a cookie that does not verify changes nothing, the answer included.

The backends, the Supabase fake and the helpers are `test_account`'s.
"""

import asyncio
import logging
import secrets
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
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
    client,  # noqa: F401
    new_sub,
    session,
    supabase_token,
)

from yawmi.auth.deps import HeldSession
from yawmi.auth.session import COOKIE_NAME, KeyedGuard
from yawmi.auth.tokens import hash_refresh, new_refresh, verify_access
from yawmi.auth.users import User
from yawmi.db.tenant import OWNER_ID
from yawmi.push.memory_store import InMemoryPushStore
from yawmi.routes import account

ENDPOINT_PREFIX = "https://push.example.test/t77-"
TOKEN_PAIR_KEYS = {"device_id", "access_token", "refresh_token"}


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
# Helpers
# ---------------------------------------------------------------------------


def rt_cookie(response: httpx.Response) -> str:
    """The `yawmi_rt=<device>.<raw>` pair a web answer set."""
    pair = response.headers["set-cookie"].split(";", 1)[0].strip()
    assert pair.startswith(COOKIE_NAME + "=")
    return pair


def with_cookie(cookie: str | None) -> dict[str, str]:
    return {} if cookie is None else {"Cookie": cookie}


async def session_with(
    client: httpx.AsyncClient,
    token: str,
    cookie: str | None,
    *,
    kind: str = "web",
    name: str = "Safari",
) -> httpx.Response:
    return await client.post(
        "/v1/auth/session",
        headers={**bearer(token), **with_cookie(cookie)},
        json={"device_name": DEVICE_PREFIX + name, "kind": kind},
    )


async def pair_with(
    client: httpx.AsyncClient,
    backend: Any,
    user_id: UUID,
    cookie: str | None,
    *,
    kind: str = "web",
    code: str | None = None,
) -> httpx.Response:
    if code is None:
        code = f"{secrets.randbelow(10**8):08d}"
        expires = datetime.now(UTC) + timedelta(minutes=10)
        assert await backend.devices.add_pairing_code(code, kind, expires, user_id)
    return await client.post(
        "/v1/devices/pair",
        headers=with_cookie(cookie),
        json={"code": code, "name": DEVICE_PREFIX + "paired", "kind": kind},
    )


class Browser:
    """User A's browser: a live web device D1 with two push subscriptions and its cookie, next
    to A's other device D0 (web, subscribed too)."""

    def __init__(self, token: str, uid: UUID, d0: UUID, d1: UUID, cookie: str, access: str):
        self.token = token
        self.uid = uid
        self.d0 = d0
        self.d1 = d1
        self.cookie = cookie
        self.access = access


async def browser_of_a(client: httpx.AsyncClient, backend: Any, pushes: Pushes) -> Browser:
    token = supabase_token(new_sub(backend), email="a@example.test")
    first = await session(client, token, name="a-d0")
    second = await session(client, token, name="a-d1")
    assert first.status_code == second.status_code == 200
    uid = verify_access(first.json()["access_token"], JWT_SECRET).uid
    assert uid is not None
    d0 = UUID(first.json()["device_id"])
    d1 = UUID(second.json()["device_id"])
    await pushes.subscribe(d0, uid)
    await pushes.subscribe(d1, uid)
    await pushes.subscribe(d1, uid)
    return Browser(token, uid, d0, d1, rt_cookie(second), second.json()["access_token"])


async def user_b(client: httpx.AsyncClient, backend: Any) -> tuple[str, UUID]:
    """Another account, signed in once from a phone (no cookie)."""
    token = supabase_token(new_sub(backend), email="b@example.test")
    phone = await session(client, token, kind="iphone", name="b-phone")
    assert phone.status_code == 200
    uid = verify_access(phone.json()["access_token"], JWT_SECRET).uid
    assert uid is not None
    return token, uid


async def is_live(backend: Any, device_id: UUID) -> bool:
    device = await backend.devices.get_device(device_id)
    assert device is not None
    return device.revoked_at is None


async def assert_replaced(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes, a: Browser, answer: httpx.Response
) -> None:
    """D1 is revoked, without subscriptions or a working access token; D0 is untouched; the new
    device answers as any new session does."""
    assert answer.status_code == 200, answer.text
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
    gone = await client.get("/v1/me", headers=bearer(a.access))
    assert gone.status_code == 401
    assert gone.json() == UNAUTHORIZED
    assert (await client.get("/v1/me", headers=bearer(body["access_token"]))).status_code == 200


async def assert_untouched(backend: Any, pushes: Pushes, a: Browser) -> None:
    assert await is_live(backend, a.d1)
    assert await pushes.count(a.d1) == 2
    assert await is_live(backend, a.d0)
    assert await pushes.count(a.d0) == 1


# ---------------------------------------------------------------------------
# Another user's live cookie
# ---------------------------------------------------------------------------


async def test_pairing_with_another_users_live_cookie_revokes_that_device(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    _, b = await user_b(client, backend)
    answer = await pair_with(client, backend, b, a.cookie)
    await assert_replaced(client, backend, pushes, a, answer)
    assert answer.json()["refresh_token"] is None
    assert rt_cookie(answer) != a.cookie
    assert verify_access(answer.json()["access_token"], JWT_SECRET).uid == b


async def test_a_session_with_another_users_live_cookie_revokes_that_device(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, b = await user_b(client, backend)
    answer = await session_with(client, b_token, a.cookie, name="b-web")
    await assert_replaced(client, backend, pushes, a, answer)
    assert verify_access(answer.json()["access_token"], JWT_SECRET).uid == b
    assert await backend.active_devices(a.uid) == 1  # D0 only


async def test_an_iphone_session_sent_with_a_web_cookie_replaces_that_device_too(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, _ = await user_b(client, backend)
    answer = await session_with(client, b_token, a.cookie, kind="iphone", name="b-phone-2")
    await assert_replaced(client, backend, pushes, a, answer)
    assert answer.json()["refresh_token"]  # a native answer keeps its shape


# ---------------------------------------------------------------------------
# The same user signing in again from the same browser
# ---------------------------------------------------------------------------


async def test_signing_in_again_replaces_the_browsers_device_and_keeps_the_count(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    before = await backend.active_devices(a.uid)
    answer = await session_with(client, a.token, a.cookie, name="a-again")
    await assert_replaced(client, backend, pushes, a, answer)
    assert await backend.active_devices(a.uid) == before


async def test_pairing_again_as_the_same_user_keeps_the_count(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    before = await backend.active_devices(a.uid)
    answer = await pair_with(client, backend, a.uid, a.cookie)
    await assert_replaced(client, backend, pushes, a, answer)
    assert await backend.active_devices(a.uid) == before


async def test_at_the_cap_a_re_sign_in_replaces_its_own_device_not_the_oldest(
    monkeypatch: pytest.MonkeyPatch, client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 2)  # A holds exactly D0 and D1
    answer = await session_with(client, a.token, a.cookie, name="a-at-cap")
    await assert_replaced(client, backend, pushes, a, answer)  # D0, the oldest, stays
    assert await backend.active_devices(a.uid) == 2


async def test_at_the_cap_an_iphone_re_sign_in_with_the_cookie_frees_its_own_slot(
    monkeypatch: pytest.MonkeyPatch, client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 2)
    answer = await session_with(client, a.token, a.cookie, kind="iphone", name="a-phone")
    await assert_replaced(client, backend, pushes, a, answer)
    assert await backend.active_devices(a.uid) == 2


# ---------------------------------------------------------------------------
# A failed request leaves D1 as it was
# ---------------------------------------------------------------------------


async def test_a_bad_pairing_code_leaves_the_device_live(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    answer = await pair_with(client, backend, a.uid, a.cookie, code="00000000")
    assert answer.status_code == 400
    assert "set-cookie" not in answer.headers
    await assert_untouched(backend, pushes, a)


async def test_a_pairing_code_of_another_kind_leaves_the_device_live(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    _, b = await user_b(client, backend)
    code = f"{secrets.randbelow(10**8):08d}"
    expires = datetime.now(UTC) + timedelta(minutes=10)
    assert await backend.devices.add_pairing_code(code, "iphone", expires, b)
    answer = await pair_with(client, backend, b, a.cookie, code=code)  # asks for `web`
    assert answer.status_code == 400
    await assert_untouched(backend, pushes, a)


async def test_an_invalid_supabase_token_leaves_the_device_live(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    forged = supabase_token(new_sub(backend), key=OTHER_KEY)
    answer = await session_with(client, forged, a.cookie)
    assert answer.status_code == 401
    await assert_untouched(backend, pushes, a)


async def test_a_rate_limited_session_leaves_the_device_live(
    app: FastAPI,
    client: httpx.AsyncClient,
    backend: Any,
    pushes: Pushes,
) -> None:
    a = await browser_of_a(client, backend, pushes)
    app.state.session_guard = KeyedGuard(limit=0)  # the next failure is over the limit
    answer = await session_with(client, "not-a-token", a.cookie)
    assert answer.status_code == 429
    await assert_untouched(backend, pushes, a)


async def test_a_device_cap_refusal_leaves_the_device_live(
    monkeypatch: pytest.MonkeyPatch, client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, b = await user_b(client, backend)
    monkeypatch.setattr(account, "MAX_ACTIVE_DEVICES", 1)  # B holds its phone
    answer = await session_with(client, b_token, a.cookie, kind="iphone", name="b-phone-2")
    assert answer.status_code == 409
    assert answer.json() == DEVICE_LIMIT
    await assert_untouched(backend, pushes, a)
    assert await backend.active_devices(b) == 1


async def test_a_session_that_loses_a_race_leaves_the_device_live(
    app: FastAPI,
    client: httpx.AsyncClient,
    backend: Any,
    pushes: Pushes,
) -> None:
    if not isinstance(backend, PostgresBackend):
        pytest.skip("the lost race is a deleted user row in Postgres")
    a = await browser_of_a(client, backend, pushes)
    ghost = User(id=uuid4(), email="ghost@example.test", is_owner=False, status="active")
    app.state.users = GhostUsers(backend.users, ghost)
    answer = await session_with(client, supabase_token(new_sub(backend)), a.cookie)
    assert answer.status_code == 409
    assert answer.headers["x-yawmi-error"] == "account_changed"
    await assert_untouched(backend, pushes, a)


# ---------------------------------------------------------------------------
# A cookie that does not verify is ignored
# ---------------------------------------------------------------------------


async def test_garbage_and_wrong_cookies_are_ignored(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, _ = await user_b(client, backend)
    raw_id = a.cookie.removeprefix(COOKIE_NAME + "=").split(".", 1)[0]
    cookies = [
        f"{COOKIE_NAME}=garbage",
        f"{COOKIE_NAME}=",
        f"{COOKIE_NAME}={raw_id}.",
        f"{COOKIE_NAME}={raw_id}.not-the-token",
        f"{COOKIE_NAME}={uuid4()}.{new_refresh()[0]}",  # an unknown device
    ]
    for n, cookie in enumerate(cookies):
        paired = await pair_with(client, backend, a.uid, cookie)
        signed = await session_with(client, b_token, cookie, name=f"b-web-{n}")
        for answer in (paired, signed):
            assert answer.status_code == 200, (cookie, answer.text)
            assert set(answer.json()) == TOKEN_PAIR_KEYS
            assert rt_cookie(answer).startswith(COOKIE_NAME + "=")
        await assert_untouched(backend, pushes, a)


async def test_an_expired_cookie_is_ignored(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, _ = await user_b(client, backend)
    if isinstance(backend, PostgresBackend):
        await backend.fixtures.execute(
            "UPDATE yawmi.devices SET refresh_rotated_at = now() - interval '91 days' "
            "WHERE id = $1",
            a.d1,
        )
    else:
        later = datetime.now(UTC) + timedelta(days=91)
        backend.devices.clock = lambda: later
    answer = await session_with(client, b_token, a.cookie, name="b-web")
    assert answer.status_code == 200
    await assert_untouched(backend, pushes, a)


async def test_a_revoked_devices_cookie_is_ignored(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, _ = await user_b(client, backend)
    assert (await client.post("/v1/auth/logout", headers={"Cookie": a.cookie})).status_code == 204
    assert await pushes.count(a.d1) == 0
    answer = await session_with(client, b_token, a.cookie, name="b-web")
    assert answer.status_code == 200
    assert set(answer.json()) == TOKEN_PAIR_KEYS
    assert await is_live(backend, a.d0)
    assert await pushes.count(a.d0) == 1


async def test_a_service_devices_cookie_is_never_revoked_here(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    raw, digest = new_refresh()
    service = await backend.devices.create_device(
        DEVICE_PREFIX + "svc", "service", digest, OWNER_ID
    )
    b_token, b = await user_b(client, backend)
    cookie = f"{COOKIE_NAME}={service}.{raw}"
    assert (await session_with(client, b_token, cookie, name="b-web")).status_code == 200
    assert (await pair_with(client, backend, b, cookie)).status_code == 200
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


async def test_every_cookie_takes_the_same_path_whether_it_verifies_or_not(
    app: FastAPI,
    client: httpx.AsyncClient,
    backend: Any,
    pushes: Pushes,
) -> None:
    """No oracle: a garbage cookie is checked in the same store call, the same statement in
    Postgres, as a live one; only the absence of the cookie skips it."""
    a = await browser_of_a(client, backend, pushes)
    b_token, b = await user_b(client, backend)
    recording = Recording(backend.devices)
    app.state.devices = recording
    for cookie in (f"{COOKIE_NAME}=garbage", f"{COOKIE_NAME}={uuid4()}.x"):
        assert (await session_with(client, b_token, cookie, name="b-1")).status_code == 200
        assert (await pair_with(client, backend, b, cookie)).status_code == 200
    assert (await session_with(client, b_token, None, name="b-2")).status_code == 200
    assert all(isinstance(r, HeldSession) for r in recording.asked[:4])
    assert recording.asked[4] is None
    await assert_untouched(backend, pushes, a)


# ---------------------------------------------------------------------------
# Concurrency and logs
# ---------------------------------------------------------------------------


async def test_two_sessions_with_the_same_cookie_revoke_it_once(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_token, _ = await user_b(client, backend)
    c_token, _ = await user_b(client, backend)
    before = await backend.active_devices(a.uid)
    answers = await asyncio.gather(
        session_with(client, b_token, a.cookie, name="b-race"),
        session_with(client, c_token, a.cookie, name="c-race"),
        pair_with(client, backend, a.uid, a.cookie),
    )
    assert all(r.status_code == 200 for r in answers), [r.text for r in answers]
    new_ids = {UUID(r.json()["device_id"]) for r in answers}
    assert len(new_ids) == 3
    for device_id in new_ids:
        assert await is_live(backend, device_id)
    assert not await is_live(backend, a.d1)
    assert await pushes.count(a.d1) == 0
    # one revocation (D1) and one new device of A's (the pairing): the count is unchanged
    assert await backend.active_devices(a.uid) == before
    assert await is_live(backend, a.d0)


async def test_replacing_a_device_logs_no_identity_token_or_cookie(
    client: httpx.AsyncClient, backend: Any, pushes: Pushes, caplog: pytest.LogCaptureFixture
) -> None:
    a = await browser_of_a(client, backend, pushes)
    b_sub = new_sub(backend)
    b_token = supabase_token(b_sub, email="b-secret@example.test")
    caplog.set_level(logging.DEBUG)
    answer = await session_with(client, b_token, a.cookie, name="b-web")
    assert answer.status_code == 200
    b = verify_access(answer.json()["access_token"], JWT_SECRET).uid
    secret_raw = a.cookie.split(".", 1)[1]
    for value in (
        str(a.uid),
        str(b),
        str(b_sub),
        str(a.d1),
        "b-secret@example.test",
        secret_raw,
        b_token,
        answer.json()["access_token"],
        rt_cookie(answer).split(".", 1)[1],
    ):
        assert value not in caplog.text
