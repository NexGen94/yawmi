"""Auth dependencies and the `DeviceStore` contract.

`DeviceStore` is the only persistence seam of the auth layer: production uses
`AsyncpgDeviceStore` (Postgres), tests use `InMemoryDeviceStore`. The app keeps the store on
`app.state.devices` and routes read it through `get_devices`.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Annotated, Protocol
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from yawmi.auth.tokens import AccessClaims, AuthError, verify_access
from yawmi.db.tenant import OWNER_ID
from yawmi.settings import Settings
from yawmi.settings import settings as load_settings

USER_KINDS = ("iphone", "watch", "web")  # every kind but `service`
UNAUTHORIZED_MESSAGE = "غير مصرّح"
FORBIDDEN_MESSAGE = "غير مسموح"


@dataclass(frozen=True)
class PairingCode:
    code: str
    kind: str
    expires_at: datetime
    user_id: UUID  # the user the paired device will belong to


@dataclass(frozen=True)
class Device:
    id: UUID
    name: str
    kind: str
    refresh_hash: str | None
    paired_at: datetime
    revoked_at: datetime | None
    user_id: UUID


@dataclass(frozen=True)
class DeviceInfo:
    """What an operator may see of a device: never its refresh hash."""

    id: UUID
    name: str
    kind: str
    paired_at: datetime | None
    revoked_at: datetime | None


class DeviceStore(Protocol):
    """Devices and one-time pairing codes."""

    async def add_pairing_code(
        self, code: str, kind: str, expires_at: datetime, user_id: UUID = OWNER_ID
    ) -> bool:
        """Store a new code for `user_id`'s next device; `False` if that code already exists."""
        ...

    async def consume_pairing_code(self, code: str) -> PairingCode | None:
        """Atomically mark `code` used and return it; `None` if unknown, used or expired."""
        ...

    async def create_device(self, name: str, kind: str, refresh_hash: str, user_id: UUID) -> UUID:
        """Insert a device of `user_id` holding the hash of its first refresh token. No default
        names a user: a path that forgot it must fail, not hand the device to the owner."""
        ...

    async def expire_pairing_codes(self) -> int:
        """Expire every unused code that is still valid; how many were expired."""
        ...

    async def get_device(self, device_id: UUID) -> Device | None: ...

    async def rotate_refresh(
        self, device_id: UUID, old_hash: str, new_hash: str, *, max_age: timedelta
    ) -> bool:
        """Swap the refresh hash iff `old_hash` is current, the device is not revoked and the
        hash was issued (paired or last rotated) less than `max_age` ago; restart that clock."""
        ...

    async def revoke(self, device_id: UUID) -> bool:
        """Revoke the device and drop its refresh hash; `False` only if it does not exist."""
        ...

    async def list_devices(self) -> list[DeviceInfo]:
        """Every device, oldest pairing first, for `yawmi-admin devices`."""
        ...


def unauthorized(*, bearer: bool = True) -> HTTPException:
    headers = {"WWW-Authenticate": "Bearer"} if bearer else None
    return HTTPException(status_code=401, detail=UNAUTHORIZED_MESSAGE, headers=headers)


def forbidden() -> HTTPException:
    return HTTPException(status_code=403, detail=FORBIDDEN_MESSAGE)


def get_settings(request: Request) -> Settings:
    """Settings injected into the app (tests), else the process-wide environment settings."""
    injected: Settings | None = getattr(request.app.state, "settings", None)
    return injected if injected is not None else load_settings()


def get_devices(request: Request) -> DeviceStore:
    store: DeviceStore | None = getattr(request.app.state, "devices", None)
    if store is None:
        raise RuntimeError("device store is not initialised: create the app with create_app()")
    return store


SettingsDep = Annotated[Settings, Depends(get_settings)]
DevicesDep = Annotated[DeviceStore, Depends(get_devices)]

_bearer = HTTPBearer(auto_error=False, description="رمز وصول الجهاز")


async def _verified_claims(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: SettingsDep,
) -> AccessClaims:
    """The Bearer token's claims, checked by signature and expiry only."""
    if credentials is None:
        raise unauthorized()
    try:
        return verify_access(credentials.credentials, settings.jwt_secret.get_secret_value())
    except AuthError:
        raise unauthorized() from None


VerifiedClaims = Annotated[AccessClaims, Depends(_verified_claims)]


async def _ensure_live_service(claims: AccessClaims, devices: DeviceStore) -> None:
    """A service token has no refresh, so revocation is checked here, on every request.

    Device tokens live 15 minutes and are cut off at refresh; a service token lives for hours, so
    `yawmi-admin revoke` must stop it at once (R-handover M-8). Unknown device: 401 as well.
    """
    if claims.kind != "service":
        return
    device = await devices.get_device(claims.sub)
    if device is None or device.kind != "service" or device.revoked_at is not None:
        raise unauthorized()


async def current_device(claims: VerifiedClaims, devices: DevicesDep) -> AccessClaims:
    """Verify the Bearer access token; 401 `غير مصرّح` when missing, invalid, expired or, for a
    service token, revoked."""
    await _ensure_live_service(claims, devices)
    return claims


CurrentDevice = Annotated[AccessClaims, Depends(current_device)]


def require_kind(*kinds: str):
    """Dependency factory: the authenticated device must be one of `kinds`, else 403 `غير مسموح`.

    The kind is checked before the revocation lookup, so a wrong kind is a 403 without a query.
    """

    async def dependency(claims: VerifiedClaims, devices: DevicesDep) -> AccessClaims:
        if claims.kind not in kinds:
            raise forbidden()
        await _ensure_live_service(claims, devices)
        return claims

    return dependency
