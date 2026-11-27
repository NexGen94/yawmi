"""Accounts: the Supabase session exchange, the owner claim, and who the caller is.

`POST /v1/auth/session` takes a Supabase access token (Bearer), verified against the project's
JWKS (`yawmi.auth.supabase`), finds or creates the user of its `sub`, pairs a new `web` or
`iphone` device to that user, and answers exactly as pairing does (the token pair, and the
refresh cookie for `web`). Every other route keeps taking the device's own access token.

`POST /v1/auth/claim-owner` links the reserved owner row to the caller's Supabase account with a
one-time code from `yawmi-admin owner-claim-code` (`UsersStore.claim_owner` describes the
transaction). The caller then signs in through `/v1/auth/session` as the owner.

Limits, in memory, per process (`AddressGuard`, keyed on the client address uvicorn reports):

* A failed Supabase token counts against its address only; past `MAX_PAIRING_FAILURES` in
  `PAIRING_FAILURE_WINDOW` that address's failures answer 429. A valid token always passes.
* Wrong claim codes are capped at `CLAIM_PER_ADDRESS` per address and `CLAIM_GLOBAL_CEILING` in
  all per `CLAIM_WINDOW`; past either, claims answer 429 before the code is looked at, until the
  window drains. A wrong code never touches the stored codes, so the real one keeps working for
  its own 30 minutes (`test_the_claim_limits_make_a_code_unguessable` bounds the guessing).

The code is never logged, echoed or stored (only its SHA-256 is).
"""

import logging
from collections.abc import Callable
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import AfterValidator, BaseModel, StringConstraints

from yawmi.auth.deps import DevicesDep, SettingsDep, unauthorized
from yawmi.auth.session import (
    AddressGuard,
    PairingGuard,
    TokenPair,
    client_address,
    token_pair,
)
from yawmi.auth.supabase import Identity, JwksCache, jwks_for, verify_supabase_token
from yawmi.auth.tenant import TenantDep
from yawmi.auth.tokens import AuthError, new_refresh
from yawmi.auth.users import ClaimRefusal, ClaimRefused, UsersDep, hash_claim_code
from yawmi.errors import INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.text import check_text

BAD_CLAIM_CODE = "الكود غير صالح أو منتهٍ"
TOO_MANY_ATTEMPTS = "محاولات كثيرة؛ يُرجى المحاولة لاحقاً"
ERROR_HEADER = "X-Yawmi-Error"
CLAIM_WINDOW = 900.0  # seconds
CLAIM_PER_ADDRESS = 5
CLAIM_GLOBAL_CEILING = 20
CLAIM_CONFLICTS: dict[ClaimRefusal, str] = {
    "code_used": "الكود استُخدم من قبل",
    "owner_claimed": "حساب المالك مربوط بحساب آخر من قبل",
    "account_has_data": "في هذا الحساب بيانات، فلا يُربط بحساب المالك",
}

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


def get_session_guard(request: Request) -> AddressGuard:
    return _state(request, "session_guard", AddressGuard)


def get_claim_guard(request: Request) -> AddressGuard:
    # blocked once an address has CLAIM_PER_ADDRESS wrong codes in the window
    return _state(
        request,
        "claim_guard",
        lambda: AddressGuard(limit=CLAIM_PER_ADDRESS - 1, window=CLAIM_WINDOW),
    )


def get_claim_global_guard(request: Request) -> PairingGuard:
    # blocked once CLAIM_GLOBAL_CEILING wrong codes, from any addresses, are in the window
    return _state(
        request,
        "claim_global_guard",
        lambda: PairingGuard(limit=CLAIM_GLOBAL_CEILING - 1, window=CLAIM_WINDOW),
    )


async def supabase_identity(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_supabase_bearer)],
    settings: SettingsDep,
    jwks: Annotated[JwksCache, Depends(get_jwks)],
    guard: Annotated[AddressGuard, Depends(get_session_guard)],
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

TOO_MANY: dict[int | str, dict] = {429: {"model": ErrorDetail, "description": TOO_MANY_ATTEMPTS}}


def _storable(value: str) -> str:
    check_text(value, "text_invalid")
    return value


# Stripped, then 1 to N characters, then storable: NUL and lone surrogates are a 422 here, since
# Postgres cannot store them (it would be a 500). The constraints come before the validator, so a
# blank value is refused once stripped.
DeviceName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=100),
    AfterValidator(_storable),
]
ClaimCode = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=32),
    AfterValidator(_storable),
]


class SessionRequest(BaseModel):
    device_name: DeviceName
    kind: Literal["web", "iphone"]


class ClaimRequest(BaseModel):
    code: ClaimCode


class Me(BaseModel):
    id: UUID
    email: str | None
    is_owner: bool


@router.post(
    "/auth/session",
    summary="تبادل رمز Supabase بجهاز ورمزَي وصول وتجديد",
    responses={**UNAUTHORIZED, **TOO_MANY, **INVALID},
)
async def create_session(
    body: SessionRequest,
    response: Response,
    identity: SupabaseIdentity,
    devices: DevicesDep,
    users: UsersDep,
    settings: SettingsDep,
) -> TokenPair:
    user = await users.ensure(identity.sub, identity.email)
    if user.status != "active":
        raise unauthorized()
    raw, digest = new_refresh()
    device_id = await devices.create_device(body.device_name, body.kind, digest, user.id)
    return token_pair(response, settings, device_id, body.kind, raw, user.id)


@router.post(
    "/auth/claim-owner",
    status_code=204,
    summary="ربط حساب المالك بحساب Supabase بكود لمرة واحدة",
    responses={
        **UNAUTHORIZED,
        403: {"model": ErrorDetail, "description": BAD_CLAIM_CODE},
        409: {
            "model": ErrorDetail,
            "description": "الكود مستخدم، أو المالك مربوط، أو في الحساب بيانات (X-Yawmi-Error)",
        },
        **TOO_MANY,
        **INVALID,
    },
)
async def claim_owner(
    body: ClaimRequest,
    identity: SupabaseIdentity,
    users: UsersDep,
    request: Request,
    per_address: Annotated[AddressGuard, Depends(get_claim_guard)],
    ceiling: Annotated[PairingGuard, Depends(get_claim_global_guard)],
) -> Response:
    address = client_address(request)
    if per_address.blocked(address) or ceiling.blocked():
        raise HTTPException(status_code=429, detail=TOO_MANY_ATTEMPTS)
    code_hash = hash_claim_code(body.code.upper())  # codes are upper case; typing is forgiven
    try:
        await users.claim_owner(code_hash, identity.sub, identity.email)
    except ClaimRefused as refused:
        if refused.reason == "bad_code":
            per_address.record_failure(address)
            if ceiling.record_failure():
                log.warning("owner claim: too many wrong codes, refusing for a while")  # no code
            raise HTTPException(status_code=403, detail=BAD_CLAIM_CODE) from None
        raise HTTPException(
            status_code=409,
            detail=CLAIM_CONFLICTS[refused.reason],
            headers={ERROR_HEADER: refused.reason},
        ) from None
    log.warning("the owner account was claimed")  # the access-log line of design risk 4
    return Response(status_code=204)


@router.get(
    "/me",
    summary="المستخدم الحالي",
    responses={**UNAUTHORIZED},
)
async def me(tenant: TenantDep, users: UsersDep) -> Me:
    user = await users.get(tenant.user_id)
    if user is None:  # deleted since `current_tenant` read it
        raise unauthorized()
    return Me(id=user.id, email=user.email, is_owner=tenant.is_owner)
