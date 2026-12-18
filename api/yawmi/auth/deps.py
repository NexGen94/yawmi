"""Auth dependencies and the `DeviceStore` contract.

`DeviceStore` is the only persistence seam of the auth layer: production uses
`AsyncpgDeviceStore` (Postgres), tests use `InMemoryDeviceStore`. The app keeps the store on
`app.state.devices` and routes read it through `get_devices`.
"""

import logging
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
ACCOUNT_CHANGED = "تغيّر الحساب أثناء الطلب؛ يُرجى المحاولة مرة أخرى"
ERROR_HEADER = "X-Yawmi-Error"
UNAUTHORIZED_MESSAGE = "غير مصرّح"

log = logging.getLogger("yawmi.auth")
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
    user_id: UUID


@dataclass(frozen=True)
class HeldSession:
    """The refresh cookie a browser sent with a request for a new session (pairing, or the
    Supabase exchange). The new device replaces it: in the transaction that creates the new
    device, the cookie's device is revoked and its push subscriptions deleted, whichever user it
    belongs to, iff `refresh_hash` is its current hash, it is live, it is not a `service` device
    and its hash is younger than `max_age` (what `rotate_refresh` would accept). Anything else
    matches nothing and changes nothing.

    What is hidden: the status, the body and the `Set-Cookie` of the answer are the same whether
    the cookie verifies or not, and every cookie is checked by the same statement. What is not:
    the timing. A cookie that verifies costs two more statements (the tenant switch and the push
    delete), so a careful observer can tell; only the cookie's holder sends it, and
    `/v1/auth/refresh` already tells that holder whether it is live, so nothing new is exposed."""

    device_id: UUID
    refresh_hash: str
    max_age: timedelta


class StaleAccount(Exception):  # a condition, not a bug: the route answers 409
    """A write lost a race with an account change (a claim deleted the user, a sign-in took the
    same `sub`), or its transaction was rolled back as a deadlock or serialization victim; either
    way nothing was written and the request may be repeated. Raised `from None` by the Postgres stores, so the driver's message, whose DETAIL
    names the key (a `sub` or a user id), never reaches a traceback or a log."""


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

    async def create_device(
        self,
        name: str,
        kind: str,
        refresh_hash: str,
        user_id: UUID,
        *,
        replacing: HeldSession | None = None,
    ) -> UUID:
        """Insert a device of `user_id` holding the hash of its first refresh token. No default
        names a user: a path that forgot it must fail, not hand the device to the owner. With
        `replacing`, the cookie's device is replaced in the same transaction (`HeldSession`)."""
        ...

    async def create_capped_device(
        self,
        name: str,
        kind: str,
        refresh_hash: str,
        user_id: UUID,
        *,
        max_active: int,
        replacing: HeldSession | None = None,
    ) -> UUID | None:
        """`create_device`, keeping `user_id`'s live devices at `max_active`, in one transaction.
        At the cap a `web` device replaces the user's oldest live `web` device (revoked, its push
        subscriptions dropped); any other kind, or a web device with no web device to replace, is
        refused (`None`). `StaleAccount` if the user no longer exists. The device `replacing`
        names (`HeldSession`) is replaced before the count, so a re-sign-in from the same browser
        takes its own slot; a refusal or a `StaleAccount` leaves it as it was."""
        ...

    async def expire_pairing_codes(self) -> int:
        """Expire every unused code that is still valid; how many were expired."""
        ...

    async def get_device(self, device_id: UUID) -> Device | None: ...

    async def rotate_refresh(
        self, device_id: UUID, old_hash: str, new_hash: str, *, max_age: timedelta
    ) -> bool:
        """Swap the refresh hash iff `old_hash` is current, the device is not revoked and the
        hash was issued (paired or last rotated) less than `max_age` ago; restart that clock.

        A successful rotation keeps the replaced hash as the device's previous one. The grace
        (D-186): when `old_hash` is exactly that previous hash, `new_hash` is the device's current
        hash (the successor the route derives from the token, `successor_refresh`), the device is
        live and not a service device and its current hash is younger than `REFRESH_REUSE_GRACE`,
        `True` is returned without a rotation (the caller hands that successor out again) and the
        grace is spent: the rotation is moved one grace into the past. Reuse detection (C-27): when
        `old_hash` is exactly the previous hash past the grace (or after the grace was spent), the
        device is revoked (push subscriptions dropped, as `revoke` does) before `False` is
        returned. Any other wrong hash, the previous one inside the grace with another successor,
        and an expired but current hash only return `False`."""
        ...

    async def revoke(self, device_id: UUID, *, by_owner: UUID | None = None) -> bool:
        """Revoke the device and drop its refresh hash; `False` only if it does not exist.

        With `by_owner` (the user a service token acts for) the statement itself checks that this
        user is the product owner (`users.is_owner`) and that the device is the user's own: for
        anyone else, or another user's device, nothing is revoked and the answer is `False`."""
        ...

    async def list_devices(self) -> list[DeviceInfo]:
        """Every device, oldest pairing first, for `yawmi-admin devices`."""
        ...


def log_grace_replay(device_id: UUID, rotated_at: datetime, at: datetime) -> None:
    """The audit line for a refresh replay the grace accepted (D-186): the device and the times
    (the rotation the replay belongs to, and now), never a token, a hash or an address."""
    log.info(
        "refresh grace replay accepted (device=%s, rotated_at=%s, at=%s)",
        device_id,
        rotated_at.isoformat(),
        at.isoformat(),
    )


def account_changed(request: Request, what: str) -> HTTPException:
    """409 for a write that lost a race (`StaleAccount`), logged by request id only. The
    message asks for the request to be repeated: nothing was written."""
    log.warning("%s raced an account change (ref=%s)", what, request.state.request_id)
    return HTTPException(
        status_code=409, detail=ACCOUNT_CHANGED, headers={ERROR_HEADER: "account_changed"}
    )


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


_UNREAD = object()


async def device_of(request: Request, claims: AccessClaims, devices: DeviceStore) -> Device | None:
    """The token's device, read once per request (the service check and the tenant share it)."""
    cached = getattr(request.state, "yawmi_device", _UNREAD)
    if cached is _UNREAD:
        cached = await devices.get_device(claims.sub)
        request.state.yawmi_device = cached
    return cached  # type: ignore[return-value]


async def _ensure_live_service(
    request: Request, claims: AccessClaims, devices: DeviceStore
) -> None:
    """A service token has no refresh, so revocation is checked here, on every request.

    A service token lives for hours, so `yawmi-admin revoke` must stop it at once (R-handover
    M-8). Unknown device: 401 as well. (A user device's token is checked in `current_tenant`.)
    """
    if claims.kind != "service":
        return
    device = await device_of(request, claims, devices)
    if device is None or device.kind != "service" or device.revoked_at is not None:
        raise unauthorized()


async def current_device(
    request: Request, claims: VerifiedClaims, devices: DevicesDep
) -> AccessClaims:
    """Verify the Bearer access token; 401 `غير مصرّح` when missing, invalid, expired or, for a
    service token, revoked."""
    await _ensure_live_service(request, claims, devices)
    return claims


CurrentDevice = Annotated[AccessClaims, Depends(current_device)]


def require_kind(*kinds: str):
    """Dependency factory: the authenticated device must be one of `kinds`, else 403 `غير مسموح`.

    The kind is checked before the revocation lookup, so a wrong kind is a 403 without a query.
    """

    async def dependency(
        request: Request, claims: VerifiedClaims, devices: DevicesDep
    ) -> AccessClaims:
        if claims.kind not in kinds:
            raise forbidden()
        await _ensure_live_service(request, claims, devices)
        return claims

    return dependency
