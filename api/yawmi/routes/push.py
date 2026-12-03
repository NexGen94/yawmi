"""`/v1/push`: the VAPID public key and the device's Web Push subscription.

* `GET /v1/push/vapid-public-key` -> `{key}`, the `applicationServerKey` for `pushManager.subscribe`
  (503 while push is off or its key is not in place).
* `POST /v1/push/subscribe` `{endpoint, keys: {p256dh, auth}}` -> 204: upsert, owned by the
  calling device. Within one user whoever presents an endpoint owns it (a re-paired browser takes
  its row over). Across users the holder keeps it: an endpoint another user holds is a 409 with
  `X-Yawmi-Error: endpoint_taken`, and no row of anyone changes (SEC-4, F36). A browser that really
  moved to another account rotates its subscription (unsubscribe, subscribe again) and posts the
  new endpoint, so the previous account's notifications never reach it.
* `DELETE /v1/push/subscribe` `{endpoint}` -> 204: removes it if the calling device owns it
  (idempotent: an unknown or foreign endpoint is a 204 that changes nothing).

Any paired device may subscribe except a service token, and not once it is revoked (403). A
device holds at most `MAX_PER_DEVICE` subscriptions (409 beyond, with no header). Endpoints pass the shared
check in `yawmi.push.hosts`: `https`, no credentials, no IP literal, port 443, and a host on the
settings' allow-list of push services (422 `endpoint_not_allowed` otherwise); the sender checks
again before every send. Every field is bounded, and `p256dh` must be a point on P-256. This
module imports neither pywebpush nor aiohttp: sending lives in `yawmi.push.sender`, loaded only
when push is enabled.
"""

import base64
import binascii
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from pydantic_core import PydanticCustomError

from yawmi.auth.deps import ERROR_HEADER, CurrentDevice, SettingsDep, forbidden, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.auth.tokens import AccessClaims
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail
from yawmi.push.hosts import endpoint_problem
from yawmi.push.store import MAX_PER_DEVICE, AsyncpgPushStore, PushStore
from yawmi.push.vapid import VapidKeyError, load_private_key, public_key_b64url
from yawmi.text import StorableText

router = APIRouter(prefix="/v1/push", tags=["push"])

SUBSCRIBER_KINDS = ("iphone", "watch", "web")  # every kind but `service`
MAX_ENDPOINT = 2048
PUSH_OFF = "الإشعارات غير مفعّلة"

_NOT_HTTPS = "عنوان الاشتراك يجب أن يكون https بمضيف وبلا بيانات دخول ولا عنوان IP ولا منفذ آخر"
_NOT_ALLOWED = "عنوان الاشتراك ليس من خدمات الدفع المسموح بها"
TOO_MANY = "بلغ هذا الجهاز الحد الأقصى من الاشتراكات"
ENDPOINT_TAKEN = "هذا الاشتراك مسجَّل لحساب آخر؛ يُنشأ اشتراك جديد لهذا المتصفح"
_BAD_P256DH = "مفتاح p256dh ليس نقطة P-256 غير مضغوطة"
_BAD_AUTH = "سر auth ليس 16 بايتاً"

B64Url = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]+={0,2}$")]


def _b64url_bytes(text: str) -> bytes | None:
    try:
        return base64.urlsafe_b64decode(text.rstrip("=") + "=" * (-len(text.rstrip("=")) % 4))
    except (binascii.Error, ValueError):
        return None


class SubscriptionKeys(BaseModel):
    model_config = ConfigDict(extra="forbid")

    p256dh: Annotated[B64Url, Field(max_length=100, description="نقطة P-256 غير مضغوطة، base64url")]
    auth: Annotated[B64Url, Field(max_length=32, description="سر المصادقة 16 بايتاً، base64url")]

    @field_validator("p256dh")
    @classmethod
    def _point(cls, value: str) -> str:
        raw = _b64url_bytes(value)
        if raw is None or len(raw) != 65 or raw[0] != 4:
            raise PydanticCustomError("p256dh_invalid", _BAD_P256DH)
        try:
            ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)
        except ValueError:  # 65 bytes, but not a point on the curve
            raise PydanticCustomError("p256dh_invalid", _BAD_P256DH) from None
        return value

    @field_validator("auth")
    @classmethod
    def _secret(cls, value: str) -> str:
        raw = _b64url_bytes(value)
        if raw is None or len(raw) != 16:
            raise PydanticCustomError("auth_invalid", _BAD_AUTH)
        return value


Endpoint = Annotated[
    StorableText,
    Field(min_length=1, max_length=MAX_ENDPOINT, description="عنوان https من خدمة الدفع"),
]


def _check_endpoint(value: str) -> str:
    """The shape half of the shared check; the allow-list half needs the settings (route)."""
    if endpoint_problem(value, None) is not None:
        raise PydanticCustomError("endpoint_not_https", _NOT_HTTPS)
    return value


def _require_allowed_host(endpoint: str, allowed: list[str]) -> None:
    """422 in the app's usual shape when the endpoint's host is not an allowed push service."""
    if endpoint_problem(endpoint, allowed) is not None:
        raise RequestValidationError(
            [
                {
                    "loc": ("body", "endpoint"),
                    "type": "endpoint_not_allowed",
                    "msg": _NOT_ALLOWED,
                    "input": None,
                }
            ]
        )


class SubscribeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: Endpoint
    keys: SubscriptionKeys

    @field_validator("endpoint")
    @classmethod
    def _https(cls, value: str) -> str:
        return _check_endpoint(value)


class UnsubscribeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: Endpoint


class VapidKeyOut(BaseModel):
    key: str = Field(description="المفتاح العام لـVAPID: نقطة P-256 غير مضغوطة، base64url")


def get_push_store(request: Request, tenant: TenantDep) -> PushStore:
    """The store injected into the app (tests), else Postgres over the lifespan's pool."""
    injected: PushStore | None = scoped(getattr(request.app.state, "push_store", None), tenant)
    return injected if injected is not None else AsyncpgPushStore(tenant_db(tenant))


PushStoreDep = Annotated[PushStore, Depends(get_push_store)]
Subscriber = Annotated[AccessClaims, Depends(require_kind(*SUBSCRIBER_KINDS))]

UNAVAILABLE = {503: {"model": ErrorDetail, "description": PUSH_OFF}}
CONFLICT = {
    409: {
        "model": ErrorDetail,
        "description": (
            f"{TOO_MANY}، أو العنوان مسجَّل لحساب آخر (الترويسة X-Yawmi-Error: endpoint_taken)"
        ),
    }
}


@lru_cache(maxsize=4)
def _public_key(path: Path, mtime_ns: int) -> str:
    return public_key_b64url(load_private_key(path))


def _current_public_key(path: Path) -> str:
    """Blocking file reads (`stat`, then the key on a change): run off the event loop."""
    return _public_key(path, path.stat().st_mtime_ns)


@router.get(
    "/vapid-public-key",
    summary="مفتاح VAPID العام للاشتراك في الإشعارات",
    responses={**UNAUTHORIZED, **UNAVAILABLE},
)
async def vapid_public_key(_: CurrentDevice, settings: SettingsDep) -> VapidKeyOut:
    path = settings.vapid_private_key_file
    if not settings.push_enabled or path is None:
        raise HTTPException(status_code=503, detail=PUSH_OFF)
    try:
        # in the thread pool: a slow volume must not stall every other request (R-handover m-16)
        return VapidKeyOut(key=await run_in_threadpool(_current_public_key, path))
    except (OSError, VapidKeyError):
        raise HTTPException(status_code=503, detail=PUSH_OFF) from None


@router.post(
    "/subscribe",
    status_code=204,
    summary="تسجيل اشتراك الإشعارات لهذا الجهاز",
    description=(
        "يحفظ اشتراك Web Push مربوطاً بالجهاز المصادَق، ويستبدل مفاتيح العنوان نفسه إن كان لحساب "
        "هذا الجهاز ويلغي أي تأجيل عليه. العنوان المسجَّل لحساب آخر لا يُمَسّ: ردّ 409 مع الترويسة "
        "X-Yawmi-Error: endpoint_taken، ويُنشئ المتصفح حينها اشتراكاً جديداً. العنوان https على "
        "خدمة دفع مسموح بها فقط. رمز الخدمة والجهاز الملغى لا "
        f"يشتركان، وللجهاز {MAX_PER_DEVICE} اشتراكات على الأكثر."
    ),
    responses={**UNAUTHORIZED, **FORBIDDEN, **CONFLICT, **INVALID},
)
async def subscribe(
    body: SubscribeIn, claims: Subscriber, store: PushStoreDep, settings: SettingsDep
) -> Response:
    _require_allowed_host(body.endpoint, settings.push_hosts)
    result = await store.upsert_subscription(
        claims.sub, body.endpoint, body.keys.p256dh, body.keys.auth
    )
    if result == "revoked":
        raise forbidden()
    if result == "limit":
        raise HTTPException(status_code=409, detail=TOO_MANY)
    if result == "taken":
        raise HTTPException(
            status_code=409, detail=ENDPOINT_TAKEN, headers={ERROR_HEADER: "endpoint_taken"}
        )
    return Response(status_code=204)


@router.delete(
    "/subscribe",
    status_code=204,
    summary="إلغاء اشتراك الإشعارات لهذا الجهاز",
    description="يحذف الاشتراك إن كان لهذا الجهاز، وإلا لا يغيّر شيئاً (204 في الحالتين).",
    responses={**UNAUTHORIZED, **FORBIDDEN, **INVALID},
)
async def unsubscribe(body: UnsubscribeIn, claims: Subscriber, store: PushStoreDep) -> Response:
    await store.delete_subscription(claims.sub, body.endpoint)
    return Response(status_code=204)
