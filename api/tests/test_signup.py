"""The sign-up switch (W15, S3): `YAWMI_SIGNUP_OPEN` and `YAWMI_SIGNUP_ALLOWLIST`.

Checked in `POST /v1/auth/session` before any row is written: an identity that already has an account
always signs in; a new one is refused (403 `signup_closed`) unless sign-up is open or its Supabase
`sub` is on the allowlist. Closed by default.
"""

import uuid
from typing import Any

import httpx
import pytest
from api_harness import http_client
from pydantic import SecretStr
from test_account import DEVICE_PREFIX, bearer, supabase_token
from test_account_delete_api import (
    build_app,
    make_settings,
    sign_in,
)

from yawmi.settings import Settings

CLOSED = "التسجيل بحسابات جديدة غير مفتوح الآن"


async def attempt(client: httpx.AsyncClient, sub: uuid.UUID) -> httpx.Response:
    return await client.post(
        "/v1/auth/session",
        headers=bearer(supabase_token(sub)),
        json={"device_name": DEVICE_PREFIX + "Safari", "kind": "web"},
    )


async def rows_everywhere(backend: Any) -> tuple[int, int]:
    """(users, devices) the backend holds, the owner's row included."""
    if backend.kind == "memory":
        return backend.users.count(), len(await backend.devices.list_devices())
    users = await backend.fixtures.fetchval("SELECT count(*) FROM yawmi.users")
    devices = await backend.fixtures.fetchval("SELECT count(*) FROM yawmi.devices")
    return users, devices


def test_signup_default_is_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("YAWMI_SIGNUP_OPEN", "YAWMI_SIGNUP_ALLOWLIST"):
        monkeypatch.delenv(name, raising=False)
    config = Settings(database_url="postgresql://x@localhost/x", jwt_secret=SecretStr("k" * 40))
    assert config.signup_open is False
    assert config.signup_allowlist == frozenset()
    assert config.may_sign_up(uuid.uuid4()) is False


def test_the_allowlist_reads_a_comma_list_or_json_and_drops_what_is_not_an_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    one, two = uuid.uuid4(), uuid.uuid4()
    base = {"database_url": "postgresql://x@localhost/x", "jwt_secret": SecretStr("k" * 40)}
    monkeypatch.setenv("YAWMI_SIGNUP_ALLOWLIST", f" {one} , not-an-id,{two},")
    assert Settings(**base).signup_allowlist == {one, two}  # type: ignore[arg-type]
    monkeypatch.setenv("YAWMI_SIGNUP_ALLOWLIST", f'["{one}", 5, "x@y.test"]')
    assert Settings(**base).signup_allowlist == {one}  # type: ignore[arg-type]
    monkeypatch.setenv("YAWMI_SIGNUP_ALLOWLIST", "[broken")
    assert Settings(**base).signup_allowlist == frozenset()  # type: ignore[arg-type]
    monkeypatch.setenv("YAWMI_SIGNUP_OPEN", "true")
    assert Settings(**base).signup_open is True  # type: ignore[arg-type]


async def test_signup_closed_refuses_new_sub_403_and_writes_nothing(backend: Any) -> None:
    async with http_client(build_app(backend, make_settings(open_signup=False))) as client:
        before = await rows_everywhere(backend)
        sub = backend.track(uuid.uuid4())
        response = await attempt(client, sub)
        assert response.status_code == 403, response.text
        assert response.headers["X-Yawmi-Error"] == "signup_closed"
        assert response.json()["detail"] == CLOSED
        assert "refresh_token" not in response.text and "access_token" not in response.text
        assert await rows_everywhere(backend) == before  # no user, no device
        assert await backend.users_with_sub(sub) == 0
        again = await attempt(client, sub)  # and it stays refused
        assert again.status_code == 403


async def test_signup_closed_existing_user_still_signs_in(backend: Any) -> None:
    sub = backend.track(uuid.uuid4())
    async with http_client(build_app(backend, make_settings(open_signup=True))) as client:
        await sign_in(client, sub)
    async with http_client(build_app(backend, make_settings(open_signup=False))) as client:
        response = await attempt(client, sub)
        assert response.status_code == 200, response.text
        assert response.json()["access_token"]


async def test_allowlisted_sub_can_sign_up_while_closed(backend: Any) -> None:
    friend, stranger = backend.track(uuid.uuid4()), backend.track(uuid.uuid4())
    settings = make_settings(open_signup=False, allowlist=f"{friend}")
    async with http_client(build_app(backend, settings)) as client:
        assert (await attempt(client, friend)).status_code == 200
        assert (await attempt(client, stranger)).status_code == 403
        assert await backend.users_with_sub(stranger) == 0


async def test_signup_open_accepts_new_sub(backend: Any) -> None:
    sub = backend.track(uuid.uuid4())
    async with http_client(build_app(backend, make_settings(open_signup=True))) as client:
        assert (await attempt(client, sub)).status_code == 200
        assert await backend.users_with_sub(sub) == 1
