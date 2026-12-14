"""Account deletion through the API (W15, S1): `POST /v1/account/delete`, the Supabase step, the
tombstone that blocks a new sign-up, and `yawmi-admin finish-deletions`; on the in-memory stores and
on Postgres through a real `yawmi_api` login.

The Supabase side is faked the way `test_account` fakes it (a key pair generated here, a JWKS served
from memory) and the admin API is a `respx` route, so no network is touched. Every key and every
`sub` is random per run: no credential is in the source.
"""

import asyncio
import logging
import secrets
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
import respx
from api_harness import SECRET, auth_header, http_client
from fastapi import FastAPI
from isolation_harness import (
    Actor,
    PostgresBackend,
    fake_reply,
    new_actor,
    seed_user,
)
from pydantic import SecretStr
from test_account import (
    DEVICE_PREFIX,
    SUPABASE_URL,
    _fetch_jwks,
    bearer,
    supabase_token,
)

from yawmi.account_deletion import finish_deletions
from yawmi.auth.identity_admin import SupabaseAdmin
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.supabase import JwksCache
from yawmi.auth.users import (
    AsyncpgUsersStore,
)
from yawmi.db.tenant import OWNER_ID
from yawmi.main import create_app
from yawmi.settings import Settings

SERVICE_KEY = "svc-" + secrets.token_urlsafe(24)  # random per run, never a real key
ADMIN_URL = f"{SUPABASE_URL}/auth/v1/admin/users/"
JWT_SECRET = SECRET
DELETE_PATH = "/v1/account/delete"


def make_settings(
    *, key: str | None = SERVICE_KEY, open_signup: bool = True, allowlist: str = ""
) -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(JWT_SECRET),
        supabase_url=SUPABASE_URL,
        supabase_service_key=SecretStr(key) if key else None,
        signup_open=open_signup,
        signup_allowlist=allowlist,  # type: ignore[arg-type]  # text is parsed by the settings
        cookie_secure=True,
    )


def build_app(backend: Any, settings: Settings | None = None) -> FastAPI:
    app = create_app(
        settings=settings or make_settings(), devices=backend.devices, users=backend.users
    )
    app.state.jwks = JwksCache(_fetch_jwks)
    return app


@pytest.fixture
async def client(backend: Any) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(build_app(backend)) as c:
        yield c


async def sign_in(client: httpx.AsyncClient, sub: uuid.UUID, email: str = "p@example.test") -> str:
    """The access token of a new session for the Supabase identity `sub`."""
    response = await client.post(
        "/v1/auth/session",
        headers=bearer(supabase_token(sub, email=email)),
        json={"device_name": DEVICE_PREFIX + "Safari", "kind": "web"},
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def delete_call(client: httpx.AsyncClient, token: str, body: Any = None) -> Any:
    return client.post(
        DELETE_PATH, headers=bearer(token), json={"confirm": True} if body is None else body
    )


# ---------------------------------------------------------------------------
# The request itself
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("body", [{}, {"confirm": False}, {"confirm": "yes"}, {"confirm": None}])
async def test_delete_requires_confirm_body_422(
    client: httpx.AsyncClient, backend: Any, body: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(url__startswith=ADMIN_URL).respond(200)
        response = await delete_call(client, token, body)
        assert response.status_code == 422, response.text
        assert not admin.called
    assert (await backend.user_row(sub))["status"] == "active"
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 200


async def test_delete_needs_a_device_token(client: httpx.AsyncClient) -> None:
    response = await client.post(DELETE_PATH, json={"confirm": True})
    assert response.status_code == 401


async def test_owner_account_delete_refused_409(client: httpx.AsyncClient, backend: Any) -> None:
    device = await backend.devices.create_device("owner dev", "web", "h" * 8, OWNER_ID)
    headers = auth_header(device, "web", OWNER_ID)
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(url__startswith=ADMIN_URL).respond(200)
        response = await client.post(DELETE_PATH, headers=headers, json={"confirm": True})
        assert response.status_code == 409, response.text
        assert response.headers["X-Yawmi-Error"] == "owner_account"
        assert not admin.called
    assert (await backend.users.get(OWNER_ID)).status == "active"


async def test_a_tombstone_that_cannot_be_written_for_an_ordinary_account_is_401_not_owner_409(
    client: httpx.AsyncClient, backend: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A row that went (disabled, or removed between the check and the write) is not the owner's
    account: the answer must not say it is."""
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)

    async def vanished(user_id: uuid.UUID) -> None:
        return None

    monkeypatch.setattr(backend.users, "begin_deletion", vanished)
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(url__startswith=ADMIN_URL).respond(200)
        response = await delete_call(client, token)
        assert response.status_code == 401, response.text
        assert response.headers.get("X-Yawmi-Error") != "owner_account"
        assert not admin.called
    assert (await backend.user_row(sub))["status"] == "active"


def test_the_202_description_covers_both_pending_outcomes(backend: Any) -> None:
    """202 is `pending_identity` and also `pending_data`: the OpenAPI text must not claim the data
    is already deleted."""
    schema = build_app(backend).openapi()["paths"][DELETE_PATH]["post"]["responses"]["202"][
        "description"
    ]
    assert "pending_data" in schema and "pending_identity" in schema


# ---------------------------------------------------------------------------
# The Supabase step
# ---------------------------------------------------------------------------


async def test_a_deletion_with_supabase_answering_200_is_done(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    user = await backend.users.find_by_sub(sub)
    await backend.give_data(user.id)
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(f"{ADMIN_URL}{sub}").respond(200, json={})
        response = await delete_call(client, token)
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "done"
        assert admin.call_count == 1
        sent = admin.calls[0].request
        assert sent.headers["Authorization"] == f"Bearer {SERVICE_KEY}"  # the key leaves only here
    assert await backend.user_row(sub) is None
    assert await backend.data_rows(user.id) == 0
    assert await backend.device_rows(user.id) == 0
    # the access token of the deleted account opens nothing any more
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 401


async def test_supabase_404_counts_as_done(client: httpx.AsyncClient, backend: Any) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(404, json={})
        response = await delete_call(client, token)
    assert response.status_code == 200 and response.json()["status"] == "done"
    assert await backend.user_row(sub) is None


@pytest.mark.parametrize(
    "failure",
    [httpx.Response(500), httpx.Response(503), httpx.ConnectTimeout("t"), httpx.ConnectError("c")],
)
async def test_supabase_500_leaves_tombstone_and_no_data(
    client: httpx.AsyncClient, backend: Any, failure: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub, email="gone@example.test")
    user = await backend.users.find_by_sub(sub)
    await backend.give_data(user.id)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").mock(
            side_effect=failure if isinstance(failure, Exception) else None,
            return_value=failure if not isinstance(failure, Exception) else None,
        )
        response = await delete_call(client, token)
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] == "pending_identity"
    assert "حُذفت بيانات الحساب" in body["message"]  # the data is already gone, the last step waits
    row = await backend.user_row(sub)
    assert row == {"status": "deleting", "email": None}  # the tombstone: no email, the sub kept
    assert await backend.data_rows(user.id) == 0
    assert await backend.device_rows(user.id) == 0
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 401


async def test_retry_completes_after_supabase_recovers(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(500)
        assert (await delete_call(client, token)).status_code == 202
    assert (await backend.user_row(sub))["status"] == "deleting"

    admin = SupabaseAdmin(make_settings())
    with respx.mock(assert_all_called=False) as router:
        route = router.delete(f"{ADMIN_URL}{sub}").respond(200, json={})
        report = await finish_deletions(backend.users, admin)
        assert route.call_count == 1
    assert report.done == 1 and report.pending_identity == 0
    assert await backend.user_row(sub) is None


async def test_second_retry_is_noop(client: httpx.AsyncClient, backend: Any) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(500)
        await delete_call(client, token)
    admin = SupabaseAdmin(make_settings())
    with respx.mock(assert_all_called=False) as router:
        route = router.delete(url__startswith=ADMIN_URL).respond(200, json={})
        first = await finish_deletions(backend.users, admin)
        second = await finish_deletions(backend.users, admin)
        assert first.done == 1
        assert second.tombstones == 0 and second.done == 0 and second.rows == 0
        assert route.call_count == 1  # nothing left to remove the second time


class _BrokenIdentity:
    """An identity client that fails the way a bug does (not the way a network does)."""

    async def delete_user(self, sub: uuid.UUID) -> str:
        raise RuntimeError(f"the admin client broke for {sub}")


class _LastStepFails:
    """The real users store, except that `finish_deletion` (the `users` row) raises: `times` calls
    (None: always), only for `only` (None: every user); `before` runs first, once per call."""

    def __init__(self, inner: Any, *, times: int | None = None, only: set[uuid.UUID] | None = None):
        self._inner, self._left, self._only = inner, times, only

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def finish_deletion(self, user_id: uuid.UUID) -> bool:
        mine = self._only is None or user_id in self._only
        failing = mine and (self._left is None or self._left > 0)
        if failing and self._left is not None:
            self._left -= 1
        if failing:
            raise RuntimeError(f"foreign key violation for {user_id}")
        return await self._inner.finish_deletion(user_id)


async def test_an_identity_client_that_raises_still_answers_pending_not_500(
    backend: Any,
) -> None:
    """The data is already gone when the identity step runs: whatever it raises, the person is told
    the last step is pending (202), never a 500 that reads as 'nothing was deleted'."""
    sub = backend.track(uuid.uuid4())
    app = build_app(backend)
    app.state.identity_admin = _BrokenIdentity()
    async with http_client(app) as client:
        token = await sign_in(client, sub)
        user = await backend.users.find_by_sub(sub)
        await backend.give_data(user.id)
        response = await delete_call(client, token)
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "pending_identity"
    assert (await backend.user_row(sub))["status"] == "deleting"
    assert await backend.data_rows(user.id) == 0


async def test_a_failing_last_step_still_answers_pending_and_finish_deletions_completes_it(
    backend: Any,
) -> None:
    sub = backend.track(uuid.uuid4())
    app = build_app(backend)
    app.state.users = _LastStepFails(backend.users)
    async with http_client(app) as client:
        token = await sign_in(client, sub)
        user = await backend.users.find_by_sub(sub)
        await backend.give_data(user.id)
        with respx.mock(assert_all_called=False) as router:
            router.delete(f"{ADMIN_URL}{sub}").respond(200, json={})
            response = await delete_call(client, token)
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "pending_identity"
    assert (await backend.user_row(sub))["status"] == "deleting"
    assert await backend.data_rows(user.id) == 0
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(404)
        report = await finish_deletions(backend.users, SupabaseAdmin(make_settings()))
    assert report.done == 1
    assert await backend.user_row(sub) is None


async def test_one_failing_last_step_does_not_stop_finish_deletions_for_the_others(
    backend: Any,
) -> None:
    first, second = backend.track(uuid.uuid4()), backend.track(uuid.uuid4())
    async with http_client(build_app(backend)) as client:
        tokens = [
            await sign_in(client, sub, email=f"{sub.hex[:8]}@example.test")
            for sub in (first, second)
        ]
        with respx.mock(assert_all_called=False) as router:
            router.delete(url__startswith=ADMIN_URL).respond(500)
            for token in tokens:
                assert (await delete_call(client, token)).status_code == 202
    first_id = (await backend.users.find_by_sub(first)).id
    users = _LastStepFails(backend.users, only={first_id})
    with respx.mock(assert_all_called=False) as router:
        router.delete(url__startswith=ADMIN_URL).respond(200, json={})
        report = await finish_deletions(users, SupabaseAdmin(make_settings()))  # type: ignore[arg-type]
    assert report.tombstones == 2 and report.done == 1 and report.pending_identity == 1
    assert (await backend.user_row(first))["status"] == "deleting"
    assert await backend.user_row(second) is None


async def test_a_row_written_after_the_data_step_is_cleared_and_the_deletion_still_completes(
    backend: Any,
) -> None:
    """A request that passed the tenant check before the tombstone can still write a row after the
    data step. On Postgres that row makes the `users` delete fail (foreign key): the data step runs
    once more, then the row goes, and the person is told `done`."""

    class LateRow(_LastStepFails):
        async def finish_deletion(self, user_id: uuid.UUID) -> bool:
            if self._left is None:  # once
                self._left = 0
                await backend.give_data(user_id)
            return await self._inner.finish_deletion(user_id)

    sub = backend.track(uuid.uuid4())
    app = build_app(backend)
    app.state.users = LateRow(backend.users)
    async with http_client(app) as client:
        token = await sign_in(client, sub)
        user = await backend.users.find_by_sub(sub)
        with respx.mock(assert_all_called=False) as router:
            router.delete(f"{ADMIN_URL}{sub}").respond(200, json={})
            response = await delete_call(client, token)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "done"
    assert await backend.user_row(sub) is None
    if backend.kind == "postgres":
        assert await backend.data_rows(user.id) == 0


async def test_a_service_token_cannot_delete_an_account(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    user = await backend.users.find_by_sub(sub)
    device = await backend.devices.create_device("svc dev", "service", "h" * 8, user.id)
    response = await client.post(
        DELETE_PATH, headers=auth_header(device, "service", user.id), json={"confirm": True}
    )
    assert response.status_code == 403, response.text
    assert (await backend.user_row(sub))["status"] == "active"
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 200


async def test_service_key_unset_keeps_tombstone_and_says_pending(backend: Any) -> None:
    sub = backend.track(uuid.uuid4())
    async with http_client(build_app(backend, make_settings(key=None))) as client:
        token = await sign_in(client, sub)
        user = await backend.users.find_by_sub(sub)
        await backend.give_data(user.id)
        with respx.mock(assert_all_called=False) as router:
            admin = router.delete(url__startswith=ADMIN_URL).respond(200)
            response = await delete_call(client, token)
            assert not admin.called  # no key, so no call to Supabase at all
    assert response.status_code == 202
    assert response.json()["status"] == "pending_identity"
    assert (await backend.user_row(sub))["status"] == "deleting"
    assert await backend.data_rows(user.id) == 0
    # `finish-deletions` does not call Supabase either without a key, and keeps the tombstone
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(url__startswith=ADMIN_URL).respond(200)
        report = await finish_deletions(backend.users, SupabaseAdmin(make_settings(key=None)))
        assert not admin.called
    assert report.pending_identity == 1 and report.done == 0
    assert (await backend.user_row(sub))["status"] == "deleting"


async def test_service_key_never_logged(
    client: httpx.AsyncClient, backend: Any, caplog: pytest.LogCaptureFixture
) -> None:
    sub = backend.track(uuid.uuid4())
    email = f"who-{secrets.token_hex(4)}@example.test"
    token = await sign_in(client, sub, email=email)
    caplog.set_level(logging.DEBUG)  # every logger, httpx and httpcore included
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.NOTSET)  # undo any level an earlier test left
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(500)
        await delete_call(client, token)
        router.delete(f"{ADMIN_URL}{sub}").respond(200)
        await finish_deletions(backend.users, SupabaseAdmin(make_settings()))
    text = "\n".join(r.getMessage() for r in caplog.records)
    for needle in (SERVICE_KEY, str(sub), email, ADMIN_URL):
        assert needle not in text, f"the log carries {needle[:12]}..."


# ---------------------------------------------------------------------------
# The tombstone: a deleted identity cannot sign up again while the deletion is unfinished
# ---------------------------------------------------------------------------


async def test_tombstone_sub_cannot_create_a_new_account(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(500)
        await delete_call(client, token)
    before = await backend.users_with_sub(sub)
    response = await client.post(
        "/v1/auth/session",
        headers=bearer(supabase_token(sub, email="back@example.test")),
        json={"device_name": DEVICE_PREFIX + "Safari", "kind": "web"},
    )
    assert response.status_code == 409, response.text
    assert response.headers["X-Yawmi-Error"] == "account_deleting"
    assert "حذف هذا الحساب قيد الإكمال" in response.json()["detail"]
    assert await backend.users_with_sub(sub) == before == 1  # no second row, no new device
    assert await backend.device_rows((await backend.users.find_by_sub(sub)).id) == 0
    assert (await backend.user_row(sub)) == {"status": "deleting", "email": None}  # no email back


async def test_after_the_deletion_is_finished_the_identity_is_a_stranger(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(200)
        await delete_call(client, token)
    # signing up again is a new account (when sign-up is open): none of the old rows come back
    again = await sign_in(client, sub, email="new@example.test")
    user = await backend.users.find_by_sub(sub)
    assert user is not None and user.status == "active" and again


# ---------------------------------------------------------------------------
# A crash between the tombstone and the data steps
# ---------------------------------------------------------------------------


async def test_crash_after_tombstone_is_finished_by_finish_deletions(
    client: httpx.AsyncClient, backend: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    user = await backend.users.find_by_sub(sub)
    await backend.give_data(user.id)
    real = backend.users.delete_data

    async def crash(*args: Any, **kwargs: Any) -> int:
        raise ConnectionResetError("the database went away")

    monkeypatch.setattr(backend.users, "delete_data", crash)
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(url__startswith=ADMIN_URL).respond(200)
        response = await delete_call(client, token)
        assert response.status_code == 202
        assert response.json()["status"] == "pending_data"
        assert not admin.called  # the identity is not removed before the data is
    assert (await backend.user_row(sub))["status"] == "deleting"
    assert await backend.data_rows(user.id) == 1 or backend.kind == "memory"

    monkeypatch.setattr(backend.users, "delete_data", real)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(200)
        report = await finish_deletions(backend.users, SupabaseAdmin(make_settings()))
    assert report.done == 1
    assert await backend.user_row(sub) is None
    assert await backend.data_rows(user.id) == 0
    assert await backend.device_rows(user.id) == 0


async def test_finish_deletions_dry_run_changes_nothing(
    client: httpx.AsyncClient, backend: Any
) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    user = await backend.users.find_by_sub(sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(500)
        await delete_call(client, token)
    await backend.give_data(user.id)  # data that appeared after the tombstone: a crash left it
    with respx.mock(assert_all_called=False) as router:
        admin = router.delete(url__startswith=ADMIN_URL).respond(200)
        report = await finish_deletions(backend.users, SupabaseAdmin(make_settings()), dry_run=True)
        assert not admin.called  # a dry run calls no external service
    assert report.tombstones == 1 and report.done == 0
    assert (await backend.user_row(sub))["status"] == "deleting"
    if backend.kind == "postgres":
        assert await backend.data_rows(user.id) == 1  # rolled back: still there


async def test_finish_deletions_twice_is_noop(client: httpx.AsyncClient, backend: Any) -> None:
    sub = backend.track(uuid.uuid4())
    token = await sign_in(client, sub)
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(500)
        await delete_call(client, token)
    with respx.mock(assert_all_called=False) as router:
        router.delete(url__startswith=ADMIN_URL).respond(200)
        first = await finish_deletions(backend.users, SupabaseAdmin(make_settings()))
        second = await finish_deletions(backend.users, SupabaseAdmin(make_settings()))
    assert (first.tombstones, first.done) == (1, 1)
    assert (second.tombstones, second.done, second.rows) == (0, 0, 0)


async def test_two_tombstones_are_both_finished_and_an_active_user_is_untouched(
    client: httpx.AsyncClient, backend: Any
) -> None:
    subs = [backend.track(uuid.uuid4()) for _ in range(3)]
    tokens = [await sign_in(client, s, email=f"u{i}@example.test") for i, s in enumerate(subs)]
    with respx.mock(assert_all_called=False) as router:
        router.delete(url__startswith=ADMIN_URL).respond(500)
        await delete_call(client, tokens[0])
        await delete_call(client, tokens[1])
    with respx.mock(assert_all_called=False) as router:
        router.delete(url__startswith=ADMIN_URL).respond(200)
        report = await finish_deletions(backend.users, SupabaseAdmin(make_settings()))
    assert report.done == 2
    assert await backend.user_row(subs[0]) is None and await backend.user_row(subs[1]) is None
    assert (await backend.user_row(subs[2]))["status"] == "active"


# ---------------------------------------------------------------------------
# Through the real routes, with every foreign key enforced (Postgres)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("deleter", ["A", "B"])
async def test_delete_account_through_the_api_with_foreign_keys_on(deleter: str) -> None:
    """User A is built through the public routes (habit, log, journal, mood, goal, task, focus,
    breath, meditation, push subscription, AI consent and memory, indicator, settings, ...), then
    deletes the account: no row of A remains in any table, and B reads exactly what it read."""
    from ai_harness import RecordingProvider
    from test_account_delete_db import ALL_EMPTIED, counts

    from yawmi.ai.service import InsightService

    backend = PostgresBackend()
    await backend.open()  # a scratch database, and its `yawmi_api` pool installed as the app's
    try:
        assert backend.api is not None and backend.admin is not None
        users = AsyncpgUsersStore(backend.api)
        devices = AsyncpgDeviceStore(backend.api)
        a, b = await _two_users(backend)
        if deleter == "B":  # the other direction: B's deletion never touches A
            a, b = b, a
        app = create_app(settings=make_settings(), devices=devices, users=users)
        app.state.use_db = True
        app.state.insights = InsightService(RecordingProvider(fake_reply), app.state.settings)
        async with http_client(app) as client:
            await seed_user(client, a, local_goals=True, logged_history=True)
            await seed_user(client, b, local_goals=True, logged_history=True)
            for person in (a, b):  # the AI meter (SEC-6) is written by the provider path: seed it
                await backend.admin.execute(
                    "INSERT INTO yawmi.ai_usage (user_id, bucket, day, used)"
                    " VALUES ($1, 'closure', '2026-12-01', 1) ON CONFLICT DO NOTHING",
                    person.user_id,
                )
            before = await counts(backend.admin, (a.user_id, b.user_id))
            seeded = [t for t in ALL_EMPTIED if before[t][a.user_id] >= 1]
            assert "ai_usage" in seeded  # a table added after 0015 is emptied too (0020)
            assert len(seeded) >= 25, f"the routes seeded too little: {seeded}"
            b_export = await client.get("/v1/export", headers=b.headers)
            assert b_export.status_code == 200, b_export.text

            with respx.mock(assert_all_called=False) as router:
                admin = router.delete(f"{ADMIN_URL}{a.sub}").respond(200, json={})
                done = await client.post(DELETE_PATH, headers=a.headers, json={"confirm": True})
                assert done.status_code == 200, done.text
                assert done.json()["status"] == "done"
                assert admin.call_count == 1

            after = await counts(backend.admin, (a.user_id, b.user_id))
            for table in ALL_EMPTIED:
                assert after[table][a.user_id] == 0, table
                assert after[table][b.user_id] == before[table][b.user_id], table
            gone = await backend.admin.fetchval(
                "SELECT count(*) FROM yawmi.users WHERE id = $1", a.user_id
            )
            assert gone == 0
            assert (await client.get("/v1/me", headers=a.headers)).status_code == 401
            again = await client.get("/v1/export", headers=b.headers)
            assert _stable(again.json()) == _stable(b_export.json())  # B is unchanged
    finally:
        await backend.close()


def _stable(export: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in export.items() if k != "exported_at"}


async def _two_users(backend: PostgresBackend) -> list[Any]:
    """Two ordinary users on the walk's scratch database, each with a device and a Supabase `sub`."""
    actors = []
    assert backend.admin is not None
    for label in ("A", "B"):
        base: Actor = new_actor(label, uuid.uuid4())
        sub = uuid.uuid4()
        await backend.admin.execute(
            "INSERT INTO yawmi.users (id, auth_sub, email) VALUES ($1, $2, $3)",
            base.user_id,
            sub,
            f"{label.lower()}@example.test",
        )
        await backend.admin.execute(
            "INSERT INTO yawmi.devices (id, name, kind, user_id) VALUES ($1, $2, 'iphone', $3)",
            base.device_id,
            f"walk {label}",
            base.user_id,
        )
        actors.append(_WithSub(base, sub))
    return actors


class _WithSub:
    """An `Actor` that also knows the Supabase identity of its user."""

    def __init__(self, actor: Actor, sub: uuid.UUID) -> None:
        self._actor = actor
        self.sub = sub

    def __getattr__(self, name: str) -> Any:
        return getattr(self._actor, name)


async def test_a_new_account_starts_with_no_row_of_anyone_else(backend: Any) -> None:
    """W15, S6: no owner-specific or seeded data reaches a new account. Its export, read as it, is
    empty in every table but its own single device."""
    if backend.kind != "postgres":
        pytest.skip("the export of the in-memory app is empty by construction")
    app = build_app(backend)
    app.state.use_db = True  # the real stores answer, not the empty file of an app with no database
    async with http_client(app) as client:
        token = await sign_in(client, backend.track(uuid.uuid4()))
        body = (await client.get("/v1/export", headers=bearer(token))).json()
    filled = {t: len(rows) for t, rows in body["tables"].items() if rows}
    assert filled == {"devices": 1}, filled


async def test_the_http_client_logs_nothing_with_the_sub_even_at_debug(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    sub = uuid.uuid4()
    admin = SupabaseAdmin(make_settings())
    with respx.mock(assert_all_called=False) as router:
        router.delete(f"{ADMIN_URL}{sub}").respond(200, json={})
        assert await admin.delete_user(sub) == "done"
    assert str(sub) not in caplog.text and SERVICE_KEY not in caplog.text
    await asyncio.sleep(0)
