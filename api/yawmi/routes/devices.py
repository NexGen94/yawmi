"""Pairing, refresh-token rotation, logout and revocation.

Pairing fails closed: `PairingGuard` (`yawmi.auth.session`) counts failed pairings in memory, per
process; when more than `MAX_PAIRING_FAILURES` fail within `PAIRING_FAILURE_WINDOW`, every unused
code is expired and
the owner issues a new one with `yawmi-admin pair-code`. A success neither counts nor resets the
count. This backs up the Traefik rate limit, which guards the public host only.

Native devices (`iphone`, `watch`) keep the refresh token themselves. A `web` device never sees
it: it lives in the `yawmi_rt` cookie (HttpOnly, Strict, scoped to `/v1/auth`) and the response
body carries `refresh_token: null`.

Pairing has two paths with one body, one answer and one rate limit (the guard here, and the
`yawmi-pair` Traefik router). `POST /v1/auth/pair` is the browser's: it lies inside the cookie's
`Path=/v1/auth`, so a browser that still holds a `yawmi_rt` cookie of a live device sends it, and
the new device replaces that one (revoked, its push subscriptions deleted, in the transaction that
creates the new one, whoever it belongs to: `HeldSession`). `POST /v1/devices/pair` is for
non-browser clients and stays as it was: a browser never sends the cookie there, and the route
does not read it. A cookie that does not verify changes nothing in the answer; a failed pairing
touches nothing.
"""

import hmac
import logging
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel, StringConstraints

from yawmi.auth.deps import (
    ACCOUNT_CHANGED,
    DevicesDep,
    DeviceStore,
    HeldSession,
    SettingsDep,
    StaleAccount,
    account_changed,
    forbidden,
    require_kind,
    unauthorized,
)
from yawmi.auth.session import (
    PairingGuard,
    TokenPair,
    clear_refresh_cookie,
    held_session,
    token_pair,
)
from yawmi.auth.tenant import OwnerDep
from yawmi.auth.tokens import hash_refresh, new_refresh
from yawmi.errors import INVALID, ErrorDetail
from yawmi.settings import Settings
from yawmi.text import DeviceName, StorableText

BAD_PAIRING_CODE = "الكود غير صالح أو منتهٍ"
DEVICE_NOT_FOUND = "الجهاز غير موجود"
REVOKED_HEADER = ("X-Yawmi-Session", "revoked")

log = logging.getLogger("yawmi.auth")

router = APIRouter(prefix="/v1", tags=["devices"])


def get_pairing_guard(request: Request) -> PairingGuard:
    guard: PairingGuard | None = getattr(request.app.state, "pairing_guard", None)
    if guard is None:
        guard = request.app.state.pairing_guard = PairingGuard()
    return guard


PairingGuardDep = Annotated[PairingGuard, Depends(get_pairing_guard)]


async def _pairing_failed(devices: DeviceStore, guard: PairingGuard) -> HTTPException:
    if guard.record_failure():
        expired = await devices.expire_pairing_codes()
        # the codes those failures aimed at are gone: start counting again, or every stray attempt
        # in the rest of the window would expire the owner's next fresh code (R-handover m-13)
        guard.reset()
        # counts only: never a code or a client address
        log.warning("pairing failed too often: %d unused code(s) expired", expired)
    return HTTPException(status_code=400, detail=BAD_PAIRING_CODE)


class PairRequest(BaseModel):
    # NUL and lone surrogates are a 422 here: Postgres cannot store them (it would be a 500)
    code: Annotated[StorableText, StringConstraints(min_length=1, max_length=32)]
    name: DeviceName  # no control or format character: the operator's terminal prints it
    # `service` is accepted by the schema only so that it can be refused with 403, not 422.
    kind: Literal["iphone", "watch", "web", "service"]


class RefreshRequest(BaseModel):
    """Native clients send both fields; web clients send no body and rely on the cookie."""

    device_id: UUID | None = None
    refresh_token: str | None = None


def _credentials(body: RefreshRequest | None, cookie: str | None) -> tuple[UUID, str]:
    """Pick the refresh credentials: the body when complete, else the `yawmi_rt` cookie."""
    if body is not None and body.device_id is not None and body.refresh_token:
        return body.device_id, body.refresh_token
    if cookie:
        raw_id, _, raw = cookie.partition(".")
        try:
            device_id = UUID(raw_id)
        except ValueError:
            raise unauthorized(bearer=False) from None
        if raw:
            return device_id, raw
    raise unauthorized(bearer=False)


PAIR_RESPONSES: dict[int | str, dict] = {
    400: {"model": ErrorDetail, "description": BAD_PAIRING_CODE},
    403: {"model": ErrorDetail, "description": "نوع الجهاز لا يُقرن"},
    **INVALID,
}


async def _pair(
    body: PairRequest,
    response: Response,
    devices: DeviceStore,
    settings: Settings,
    guard: PairingGuard,
    replacing: HeldSession | None,
) -> TokenPair:
    if body.kind == "service":
        raise forbidden()
    pairing = await devices.consume_pairing_code(body.code)
    # A code is bound to the kind it was issued for. A mismatch still burns it (one-time code).
    if pairing is None or pairing.kind != body.kind:
        raise await _pairing_failed(devices, guard)
    raw, digest = new_refresh()
    device_id = await devices.create_device(
        body.name, body.kind, digest, pairing.user_id, replacing=replacing
    )
    return token_pair(response, settings, device_id, body.kind, raw, pairing.user_id)


@router.post(
    "/devices/pair",
    summary="إقران جهاز جديد بكود لمرة واحدة",
    responses=PAIR_RESPONSES,
)
async def pair_device(
    body: PairRequest,
    response: Response,
    devices: DevicesDep,
    settings: SettingsDep,
    guard: PairingGuardDep,
) -> TokenPair:
    return await _pair(body, response, devices, settings, guard, replacing=None)


@router.post(
    "/auth/pair",
    summary="إقران جهاز جديد بكود لمرة واحدة من المتصفح، ويُبطل جهاز المتصفح السابق",
    description=(
        "مثل `/v1/devices/pair` بالجسم والرد والحد نفسه، لكنه داخل مسار كوكي `yawmi_rt`: "
        "إن حمل المتصفح كوكي جهاز حي أُبطل ذلك الجهاز وحُذفت اشتراكات إشعاراته في المعاملة "
        "التي تُنشئ الجهاز الجديد."
    ),
    responses={
        **PAIR_RESPONSES,
        409: {"model": ErrorDetail, "description": ACCOUNT_CHANGED + " (X-Yawmi-Error)"},
    },
)
async def pair_browser(
    body: PairRequest,
    request: Request,
    response: Response,
    devices: DevicesDep,
    settings: SettingsDep,
    guard: PairingGuardDep,
) -> TokenPair:
    try:
        return await _pair(
            body, response, devices, settings, guard, replacing=held_session(request, settings)
        )
    except StaleAccount:
        raise account_changed(request, "browser pairing") from None


@router.post(
    "/auth/refresh",
    summary="تدوير رمز التجديد وإصدار رمز وصول جديد",
    responses={
        401: {"model": ErrorDetail, "description": "رمز التجديد غير صالح أو الجهاز مُبطَل"},
        **INVALID,
    },
)
async def refresh_tokens(
    response: Response,
    devices: DevicesDep,
    settings: SettingsDep,
    body: RefreshRequest | None = None,
    yawmi_rt: Annotated[str | None, Cookie()] = None,
) -> TokenPair:
    device_id, raw = _credentials(body, yawmi_rt)
    device = await devices.get_device(device_id)
    if device is None:
        raise unauthorized(bearer=False)
    if device.revoked_at is not None:
        # Only here: the web wipes what it has not sent yet on this header. A refusal for any other
        # reason (expired, replayed) must not carry it, or a lost reply would cost the person data.
        refusal = unauthorized(bearer=False)
        raise HTTPException(refusal.status_code, refusal.detail, headers=dict([REVOKED_HEADER]))
    new_raw, new_digest = new_refresh()
    # Atomic compare-and-swap: a replayed (already rotated) token matches nothing, and a token
    # older than `refresh_ttl_days` is dead on the server even if a client kept it (I-3).
    max_age = timedelta(days=settings.refresh_ttl_days)
    if not await devices.rotate_refresh(device_id, hash_refresh(raw), new_digest, max_age=max_age):
        raise unauthorized(bearer=False)
    return token_pair(response, settings, device_id, device.kind, new_raw, device.user_id)


@router.post(
    "/auth/logout",
    status_code=204,
    summary="إنهاء جلسة الجهاز الحالي ومسح كوكي رمز التجديد",
    responses={**INVALID},
)
async def logout(
    devices: DevicesDep,
    settings: SettingsDep,
    body: RefreshRequest | None = None,
    yawmi_rt: Annotated[str | None, Cookie()] = None,
) -> Response:
    try:
        device_id, raw = _credentials(body, yawmi_rt)
    except HTTPException:
        device_id = None
        raw = ""
    if device_id is not None and raw:
        device = await devices.get_device(device_id)
        if (
            device is not None
            and device.revoked_at is None
            and device.refresh_hash is not None
            and hmac.compare_digest(device.refresh_hash, hash_refresh(raw))
        ):
            await devices.revoke(device_id)
    res = Response(status_code=204)
    res.headers["Cache-Control"] = "no-store"
    res.headers.append("set-cookie", clear_refresh_cookie(secure=settings.cookie_secure))
    return res


@router.post(
    "/devices/{device_id}/revoke",
    status_code=204,
    summary="إبطال جهاز (لرمز خدمة المالك فقط)",
    dependencies=[Depends(require_kind("service"))],
    responses={
        403: {"model": ErrorDetail, "description": "غير مسموح"},
        404: {"model": ErrorDetail, "description": DEVICE_NOT_FOUND},
        **INVALID,
    },
)
async def revoke_device(device_id: UUID, devices: DevicesDep, owner: OwnerDep) -> None:
    if not await devices.revoke(device_id, by_owner=owner.user_id):
        raise HTTPException(status_code=404, detail=DEVICE_NOT_FOUND)
