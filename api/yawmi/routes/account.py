"""Accounts: the Supabase session exchange, and who the caller is.

`POST /v1/auth/session` takes a Supabase access token (Bearer), verified against the project's
JWKS (`yawmi.auth.supabase`), finds or creates the user of its `sub`, pairs a new `web` or
`iphone` device to that user, and answers exactly as pairing does (the token pair, and the
refresh cookie for `web`). A user keeps at most `MAX_ACTIVE_DEVICES` live devices: past it a new
web session replaces the oldest web device, and any other request is refused (409
`device_limit`). A request that carries the browser's `yawmi_rt` cookie of a live device replaces
that device, as `/v1/auth/pair` does (`HeldSession`): revoked with its push subscriptions in the same
transaction, before the cap is counted. Every other route keeps taking the device's own access
token.

No route moves ownership of data (W2): the product owner is an ordinary user, and their earlier
data is linked to their account by the operator command `yawmi-admin link-user`
(`UsersStore.link_user`), never by a request.

A failed Supabase token counts against its client address only (an IPv6 address by its /64), in
memory, per process (`KeyedGuard`); past `MAX_PAIRING_FAILURES` in `PAIRING_FAILURE_WINDOW` that
address's failures answer 429. A valid token always passes. A write that loses a race with an
account change answers 409 `account_changed` and logs the request id only, never a `sub`, a user
id or an email.
"""

import logging
from collections.abc import Callable
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from yawmi.auth.deps import (
    ERROR_HEADER,
    DevicesDep,
    SettingsDep,
    StaleAccount,
    account_changed,
    unauthorized,
)
from yawmi.auth.session import (
    TOO_MANY,
    TOO_MANY_ATTEMPTS,
    KeyedGuard,
    TokenPair,
    client_address,
    held_session,
    token_pair,
)
from yawmi.auth.supabase import Identity, JwksCache, jwks_for, verify_supabase_token
from yawmi.auth.tenant import TenantDep
from yawmi.auth.tokens import AuthError, new_refresh
from yawmi.auth.users import UsersDep
from yawmi.errors import INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.text import DeviceName

DEVICE_LIMIT = "بلغ هذا الحساب حدّ الأجهزة المقترنة"
SIGNUP_CLOSED = "التسجيل بحسابات جديدة غير مفتوح الآن"
ACCOUNT_DELETING = "حذف هذا الحساب قيد الإكمال، ولا يمكن الدخول به الآن"
MAX_ACTIVE_DEVICES = 20

log = logging.getLogger("yawmi.auth")

router = APIRouter(prefix="/v1", tags=["account"])

_supabase_bearer = HTTPBearer(
    auto_error=False, scheme_name="SupabaseBearer", description="رمز وصول Supabase"
)


def get_jwks(request: Request, settings: SettingsDep) -> JwksCache:
    """The app's key cache (built at start-up, or here on first use; tests inject their own)."""
    jwks: JwksCache | None = getattr(request.app.state, "jwks", None)
    if jwks is None:
        jwks = request.app.state.jwks = jwks_for(settings)
    return jwks


def _state[T](request: Request, name: str, make: Callable[[], T]) -> T:
    value: T | None = getattr(request.app.state, name, None)
    if value is None:
        value = make()
        setattr(request.app.state, name, value)
    return value


def get_session_guard(request: Request) -> KeyedGuard:
    return _state(request, "session_guard", KeyedGuard)


async def supabase_identity(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_supabase_bearer)],
    settings: SettingsDep,
    jwks: Annotated[JwksCache, Depends(get_jwks)],
    guard: Annotated[KeyedGuard, Depends(get_session_guard)],
) -> Identity:
    """The verified Supabase identity of the Bearer token; 401 `غير مصرّح` otherwise, and 429
    for an address over its failure limit.

    The token is verified first, always: a valid one passes whatever any address has sent, so
    failed tokens can never lock anyone out (behind a proxy many people share one address).
    Only failures are counted, and only against the address that sent them."""
    if credentials is not None:
        try:
            return await verify_supabase_token(credentials.credentials, jwks, settings)
        except AuthError:
            pass
    if guard.record_failure(client_address(request)):
        raise HTTPException(status_code=429, detail=TOO_MANY_ATTEMPTS)
    raise unauthorized()


SupabaseIdentity = Annotated[Identity, Depends(supabase_identity)]


class SessionRequest(BaseModel):
    device_name: DeviceName
    kind: Literal["web", "iphone"]


class Me(BaseModel):
    id: UUID
    email: str | None
    is_owner: bool


@router.post(
    "/auth/session",
    summary="تبادل رمز Supabase بجهاز ورمزَي وصول وتجديد",
    responses={
        **UNAUTHORIZED,
        409: {
            "model": ErrorDetail,
            "description": (
                "حدّ الأجهزة، أو تغيّر الحساب أثناء الطلب، أو حذفه قيد الإكمال (X-Yawmi-Error)"
            ),
        },
        403: {"model": ErrorDetail, "description": "التسجيل بحسابات جديدة مغلق (signup_closed)"},
        **TOO_MANY,
        **INVALID,
    },
)
async def create_session(
    body: SessionRequest,
    request: Request,
    response: Response,
    identity: SupabaseIdentity,
    devices: DevicesDep,
    users: UsersDep,
    settings: SettingsDep,
) -> TokenPair:
    raw, digest = new_refresh()
    try:
        # An identity with no account yet needs sign-up to be open (or its `sub` on the allowlist)
        # BEFORE any row is written; one with an account always passes. A tombstone (a deletion in
        # progress) never gets a fresh account and never has its email written back.
        existing = await users.find_by_sub(identity.sub)
        if existing is None and not settings.may_sign_up(identity.sub):
            raise HTTPException(
                status_code=403, detail=SIGNUP_CLOSED, headers={ERROR_HEADER: "signup_closed"}
            )
        user = await users.ensure(identity.sub, identity.email)
        if user.status == "deleting":
            raise HTTPException(
                status_code=409, detail=ACCOUNT_DELETING, headers={ERROR_HEADER: "account_deleting"}
            )
        if user.status != "active":
            raise unauthorized()
        device_id = await devices.create_capped_device(
            body.device_name,
            body.kind,
            digest,
            user.id,
            max_active=MAX_ACTIVE_DEVICES,
            replacing=held_session(request, settings),  # this browser's previous device, if any
        )
    except StaleAccount:
        raise account_changed(request, "session exchange") from None
    if device_id is None:
        raise HTTPException(
            status_code=409, detail=DEVICE_LIMIT, headers={ERROR_HEADER: "device_limit"}
        )
    return token_pair(response, settings, device_id, body.kind, raw, user.id)


@router.get(
    "/me",
    summary="المستخدم الحالي",
    responses={**UNAUTHORIZED},
)
async def me(tenant: TenantDep, users: UsersDep) -> Me:
    user = await users.get(tenant.user_id)
    if user is None:  # deleted since `current_tenant` read it
        raise unauthorized()
    return Me(id=user.id, email=user.email, is_owner=user.is_owner)
