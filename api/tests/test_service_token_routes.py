# ruff: noqa: F811  (the fixtures `app`, `backend` and `client` are imported from test_account)
"""The two routes that take any device kind, a service token included (C-32, L-34, T-17), on the
in-memory stores and on Postgres.

Intended behaviour, pinned here: a service token acts for the user `yawmi-admin service-token`
registered it for, so `GET /v1/me` answers that user and no other, as it would for any of that
user's devices; and `GET /v1/push/vapid-public-key` hands out the server's public key, which is
public by design. Both refuse a service token whose device is revoked or unknown (checked on
every request, `_ensure_live_service`). No other user's row is ever reachable this way.
"""

from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr
from test_account import (  # type: ignore[import-not-found]
    DEVICE_PREFIX,
    JWT_SECRET,
    SUPABASE_URL,
    UNAUTHORIZED,
    app,  # noqa: F401
    backend,  # noqa: F401
    bearer,
    client,  # noqa: F401
    signed_in,
)

from yawmi.admin import issue_service_token
from yawmi.auth.tokens import issue_access, verify_access
from yawmi.main import create_app
from yawmi.settings import Settings

SUBJECT = "mailto:push-test@example.com"


async def service_for(backend: Any, user_id: UUID) -> str:
    return await issue_service_token(
        backend.devices, DEVICE_PREFIX + "svc", secret=JWT_SECRET, ttl_hours=1, user_id=user_id
    )


async def revoke_service(backend: Any, token: str) -> None:
    assert await backend.devices.revoke(verify_access(token, JWT_SECRET).sub)


# --- GET /v1/me --------------------------------------------------------------------------------


async def test_me_with_a_service_token_answers_the_user_it_was_issued_for(
    client: httpx.AsyncClient, backend: Any
) -> None:
    _, user_id, _ = await signed_in(client, backend, email="svc-owner@example.test")
    await signed_in(client, backend, email="someone-else@example.test")  # another tenant exists
    me = await client.get("/v1/me", headers=bearer(await service_for(backend, user_id)))
    assert me.status_code == 200
    assert me.json() == {"id": str(user_id), "email": "svc-owner@example.test", "is_owner": False}


async def test_me_with_a_revoked_or_unknown_service_token_is_401(
    client: httpx.AsyncClient, backend: Any
) -> None:
    _, user_id, _ = await signed_in(client, backend)
    token = await service_for(backend, user_id)
    assert (await client.get("/v1/me", headers=bearer(token))).status_code == 200
    await revoke_service(backend, token)
    revoked = await client.get("/v1/me", headers=bearer(token))
    assert revoked.status_code == 401
    assert revoked.json() == UNAUTHORIZED
    unknown = issue_access(uuid4(), "service", JWT_SECRET, 3600, user_id=user_id)
    assert (await client.get("/v1/me", headers=bearer(unknown))).status_code == 401


async def test_a_service_token_cannot_claim_another_users_id(
    client: httpx.AsyncClient, backend: Any
) -> None:
    _, mine, _ = await signed_in(client, backend)
    _, other, _ = await signed_in(client, backend)
    token = await service_for(backend, mine)
    forged = issue_access(verify_access(token, JWT_SECRET).sub, "service", JWT_SECRET, 3600)
    forged_uid = issue_access(
        verify_access(token, JWT_SECRET).sub, "service", JWT_SECRET, 3600, user_id=other
    )
    assert (await client.get("/v1/me", headers=bearer(forged))).json()["id"] == str(mine)
    assert (await client.get("/v1/me", headers=bearer(forged_uid))).status_code == 401


# --- GET /v1/push/vapid-public-key ---------------------------------------------------------------


def push_app(backend: Any, pem: Path) -> FastAPI:
    settings = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(JWT_SECRET),
        supabase_url=SUPABASE_URL,
        push_enabled=True,
        vapid_private_key_file=pem,
        vapid_subject=SUBJECT,
    )
    return create_app(settings=settings, devices=backend.devices, users=backend.users)


async def test_vapid_public_key_with_a_live_service_token_is_the_public_key(
    client: httpx.AsyncClient, backend: Any, tmp_path: Path
) -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    pem = tmp_path / "vapid_private.pem"
    pem.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    _, user_id, body = await signed_in(client, backend)
    token = await service_for(backend, user_id)
    transport = ASGITransport(app=push_app(backend, pem))
    async with httpx.AsyncClient(transport=transport, base_url="https://yawmi.test") as c:
        as_service = await c.get("/v1/push/vapid-public-key", headers=bearer(token))
        as_browser = await c.get("/v1/push/vapid-public-key", headers=bearer(body["access_token"]))
        assert as_service.status_code == as_browser.status_code == 200
        assert as_service.json() == as_browser.json()  # the same public value for every caller

        await revoke_service(backend, token)
        revoked = await c.get("/v1/push/vapid-public-key", headers=bearer(token))
        assert revoked.status_code == 401
        unknown = issue_access(uuid4(), "service", JWT_SECRET, 3600)
        assert (
            await c.get("/v1/push/vapid-public-key", headers=bearer(unknown))
        ).status_code == 401
