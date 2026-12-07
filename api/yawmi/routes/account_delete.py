"""Deleting the caller's own account (W15, S1): `POST /v1/account/delete`.

The body must carry `{"confirm": true}` (the page adds its own typed-word step in front of it). The
sequence is `yawmi.account_deletion`: the tombstone, the data, the Supabase identity, the `users`
row. The answer says how far it got:

* 200 `done`: everything is gone;
* 202 `pending_identity`: the data is deleted and the account can no longer sign in, but the Supabase
  identity is still to be removed (a Supabase outage, or the server has no service key yet): the
  operator's `yawmi-admin finish-deletions` completes it;
* 202 `pending_data`: the tombstone is written and a database step failed: the same command
  completes it.

The owner's account is refused with 409 (`owner_account`): it is deleted by the operator, if ever.
An account whose row went before the tombstone could be written (disabled, removed) answers 401.
A tombstoned account cannot call the API again (401), so there is nothing to retry from the page:
the page treats a 401, a 5xx or a lost reply after the request was sent as an outcome it cannot know.
Only a person's own device token may call it (a service token is refused with 403).
Nothing here logs a user id, an email or a `sub`.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from yawmi.account_deletion import DeletionOutcome, complete_deletion
from yawmi.auth.deps import ERROR_HEADER, USER_KINDS, SettingsDep, require_kind, unauthorized
from yawmi.auth.identity_admin import IdentityAdmin, SupabaseAdmin
from yawmi.auth.tenant import TenantDep
from yawmi.auth.users import UsersDep
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail

OWNER_REFUSED = "هذا الحساب لا يُحذف من داخل التطبيق"
MESSAGES: dict[DeletionOutcome, str] = {
    "done": "حُذف الحساب وكل بياناته من الخادم.",
    "pending_identity": (
        "حُذفت بيانات الحساب. تبقى خطوة أخيرة هي إغلاق هوية الدخول، وستُكمَل دون حاجة إلى أي إجراء آخر."
    ),
    "pending_data": (
        "بدأ حذف الحساب وستُكمَل خطواته الباقية. لا يمكن الدخول بهذا الحساب في هذه الأثناء."
    ),
}

router = APIRouter(prefix="/v1", tags=["account"])


def get_identity_admin(request: Request, settings: SettingsDep) -> IdentityAdmin:
    """The Supabase admin client: the one injected into the app (tests), else built from settings."""
    injected: IdentityAdmin | None = getattr(request.app.state, "identity_admin", None)
    return injected if injected is not None else SupabaseAdmin(settings)


IdentityDep = Annotated[IdentityAdmin, Depends(get_identity_admin)]


class DeleteAccountRequest(BaseModel):
    confirm: Literal[True]


class DeleteAccountResult(BaseModel):
    status: DeletionOutcome
    message: str


@router.post(
    "/account/delete",
    summary="حذف الحساب وكل بياناته",
    description=(
        "يُكتب أولاً سجل حذف (الحساب لا يدخل ولا يُسجَّل من جديد)، ثم تُحذف البيانات كلها، ثم هوية "
        "الدخول في Supabase، ثم صف الحساب. 200 يعني اكتمل كل شيء؛ 202 يعني بدأ الحذف وتبقى "
        "خطوة يكملها المشغّل بالأمر finish-deletions. حساب المالك يُرفض بـ 409."
    ),
    responses={
        **UNAUTHORIZED,
        **FORBIDDEN,
        202: {
            "model": DeleteAccountResult,
            "description": (
                "بدأ الحذف وبقيت خطوة يكملها المشغّل: إغلاق هوية الدخول بعد حذف البيانات "
                "(pending_identity)، أو خطوة في قاعدة البيانات لم تكتمل (pending_data)"
            ),
        },
        409: {"model": ErrorDetail, "description": "حساب المالك لا يُحذف من التطبيق"},
        **INVALID,
    },
    dependencies=[Depends(require_kind(*USER_KINDS))],
)
async def delete_account(
    body: DeleteAccountRequest,
    response: Response,
    tenant: TenantDep,
    users: UsersDep,
    identity: IdentityDep,
) -> DeleteAccountResult:
    user = await users.get(tenant.user_id)
    if user is None:
        raise unauthorized()
    if user.is_owner:
        raise HTTPException(
            status_code=409, detail=OWNER_REFUSED, headers={ERROR_HEADER: "owner_account"}
        )
    tombstone = await users.begin_deletion(tenant.user_id)
    if tombstone is None:  # the row went (disabled, or removed since the check): not the owner's
        raise unauthorized()
    outcome = await complete_deletion(users, identity, tombstone)
    response.status_code = 200 if outcome == "done" else 202
    return DeleteAccountResult(status=outcome, message=MESSAGES[outcome])
