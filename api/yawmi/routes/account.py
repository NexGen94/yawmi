"""Accounts: the Supabase session exchange, the owner claim, and who the caller is.

`POST /v1/auth/session` takes a Supabase access token (Bearer), verified against the project's
JWKS (`yawmi.auth.supabase`), finds or creates the user of its `sub`, pairs a new `web` or
`iphone` device to that user, and answers exactly as pairing does (the token pair, and the
refresh cookie for `web`). A user keeps at most `MAX_ACTIVE_DEVICES` live devices: past it a new
web session replaces the oldest web device, and any other request is refused (409
`device_limit`). A request that carries the browser's `yawmi_rt` cookie of a live device replaces
that device, as pairing does (`HeldSession`): revoked with its push subscriptions in the same
transaction, before the cap is counted. Every other route keeps taking the device's own access
token.

`POST /v1/auth/claim-owner` links the reserved owner row to the caller's Supabase account with a
one-time code from `yawmi-admin owner-claim-code --user <id>`, bound to that one user: the
owner signs in first (an ordinary empty account), the operator issues a code for its id, and the
owner enters it. Any other caller is refused (403) before the code is looked at, and counts
toward nothing. `UsersStore.claim_owner` describes the transaction; afterwards the caller signs
in through `/v1/auth/session` as the owner.

Limits, in memory, per process (`KeyedGuard`):

* A failed Supabase token counts against its client address only (an IPv6 address by its /64);
  past `MAX_PAIRING_FAILURES` in `PAIRING_FAILURE_WINDOW` that address's failures answer 429. A
  valid token always passes.
* The bound user's claim attempts: `CLAIM_PER_USER` per `CLAIM_WINDOW`, reserved before the
  code is evaluated (concurrent requests cannot all pass the check) and given back when the
  attempt was not a wrong code. Past the limit that user's claims answer 429 until the window
  drains. A wrong code never touches the stored code, so it keeps working for its 30 minutes.

The code is never logged, echoed or stored (only its SHA-256 is). A write that loses a race with
an account change answers 409 `account_changed` and logs the request id only, never a `sub`, a
user id or an email.
"""

import logging
from collections.abc import Callable
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import AfterValidator, BaseModel, StringConstraints

from yawmi.auth.deps import DevicesDep, SettingsDep, StaleAccount, unauthorized
from yawmi.auth.session import KeyedGuard, TokenPair, client_address, held_session, token_pair
from yawmi.auth.supabase import Identity, JwksCache, jwks_for, verify_supabase_token
from yawmi.auth.tenant import TenantDep
from yawmi.auth.tokens import AuthError, new_refresh
from yawmi.auth.users import ClaimRefusal, ClaimRefused, UsersDep, hash_claim_code
from yawmi.errors import INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.text import DeviceName, check_text

BAD_CLAIM_CODE = "الكود غير صالح أو منتهٍ"
TOO_MANY_ATTEMPTS = "محاولات كثيرة؛ يُرجى المحاولة لاحقاً"
DEVICE_LIMIT = "بلغ هذا الحساب حدّ الأجهزة المقترنة"
ACCOUNT_CHANGED = "تغيّر الحساب أثناء الطلب؛ يُرجى المحاولة مرة أخرى"
ERROR_HEADER = "X-Yawmi-Error"
CLAIM_WINDOW = 900.0  # seconds
CLAIM_PER_USER = 5
MAX_ACTIVE_DEVICES = 20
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


def get_session_guard(request: Request) -> KeyedGuard:
    return _state(request, "session_guard", KeyedGuard)


def get_claim_guard(request: Request) -> KeyedGuard:
    """Claim attempts per bound user id."""
    return _state(
        request, "claim_guard", lambda: KeyedGuard(limit=CLAIM_PER_USER, window=CLAIM_WINDOW)
    )


def _account_changed(request: Request, what: str) -> HTTPException:
    """409 for a write that lost a race with an account change, logged by request id only."""
    log.warning("%s raced an account change (ref=%s)", what, request.state.request_id)
    return HTTPException(
        status_code=409, detail=ACCOUNT_CHANGED, headers={ERROR_HEADER: "account_changed"}
    )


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

TOO_MANY: dict[int | str, dict] = {429: {"model": ErrorDetail, "description": TOO_MANY_ATTEMPTS}}


def _storable(value: str) -> str:
    check_text(value, "text_invalid")
    return value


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
    responses={
        **UNAUTHORIZED,
        409: {
            "model": ErrorDetail,
            "description": "حدّ الأجهزة، أو تغيّر الحساب أثناء الطلب (X-Yawmi-Error)",
        },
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
        user = await users.ensure(identity.sub, identity.email)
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
        raise _account_changed(request, "session exchange") from None
    if device_id is None:
        raise HTTPException(
            status_code=409, detail=DEVICE_LIMIT, headers={ERROR_HEADER: "device_limit"}
        )
    return token_pair(response, settings, device_id, body.kind, raw, user.id)


@router.post(
    "/auth/claim-owner",
    status_code=204,
    summary="ربط حساب المالك بحساب Supabase بكود لمرة واحدة صادر لهذا الحساب",
    responses={
        **UNAUTHORIZED,
        403: {"model": ErrorDetail, "description": BAD_CLAIM_CODE},
        409: {
            "model": ErrorDetail,
            "description": "الكود مستخدم، أو المالك مربوط، أو في الحساب بيانات، أو تغيّر "
            "الحساب أثناء الطلب (X-Yawmi-Error)",
        },
        **TOO_MANY,
        **INVALID,
    },
)
async def claim_owner(
    body: ClaimRequest,
    request: Request,
    identity: SupabaseIdentity,
    users: UsersDep,
    guard: Annotated[KeyedGuard, Depends(get_claim_guard)],
) -> Response:
    caller = await users.find_by_sub(identity.sub)
    if (
        caller is None
        or caller.is_owner
        or caller.status != "active"
        or not await users.has_live_claim(caller.id)
    ):
        # no code is bound to this caller: refused before any code is looked at, uncounted
        raise HTTPException(status_code=403, detail=BAD_CLAIM_CODE)
    key = str(caller.id)
    if not guard.try_acquire(key):  # reserved before the await: no concurrent overshoot
        raise HTTPException(status_code=429, detail=TOO_MANY_ATTEMPTS)
    code_hash = hash_claim_code(body.code.upper())  # codes are upper case; typing is forgiven
    try:
        await users.claim_owner(code_hash, identity.sub, identity.email, caller.id)
    except ClaimRefused as refused:
        if refused.reason == "bad_code":
            raise HTTPException(status_code=403, detail=BAD_CLAIM_CODE) from None
        guard.refund(key)  # not a guess
        raise HTTPException(
            status_code=409,
            detail=CLAIM_CONFLICTS[refused.reason],
            headers={ERROR_HEADER: refused.reason},
        ) from None
    except StaleAccount:
        guard.refund(key)
        raise _account_changed(request, "owner claim") from None
    guard.refund(key)
    log.warning("the owner account was claimed (ref=%s)", request.state.request_id)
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
