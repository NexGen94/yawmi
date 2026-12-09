"""The tenant of a request: the user the access token acts for.

Every request reads its device once (`device_of`, shared with the service-token check): the
device must exist and not be revoked, and a token's `uid` claim must still be that device's
`user_id` (a device moved to another user, or a revoked one, stops acting at once rather than
when its token expires). A token without `uid` (a service token, or a device token from before
step T3) acts for its device's `user_id`. The user must exist and be `active`: a disabled or
deleted user is a 401 `غير مصرّح` on every route.

It depends on `current_device`, so a request is refused here exactly as it is there: 401 without
a valid token, and for a service token that was revoked (or is of an unknown device) too, even on
a route that carries no `require_kind`.
"""

from typing import Annotated

from fastapi import Depends, Request

from yawmi.auth.deps import CurrentDevice, DevicesDep, device_of, forbidden, unauthorized
from yawmi.auth.users import UsersDep
from yawmi.db.tenant import Tenant
from yawmi.rate_limit import check_user_limit


async def current_tenant(
    request: Request, claims: CurrentDevice, devices: DevicesDep, users: UsersDep
) -> Tenant:
    """The tenant of the authenticated request."""
    device = await device_of(request, claims, devices)
    if device is None or device.revoked_at is not None:
        raise unauthorized()
    if claims.uid is not None and claims.uid != device.user_id:
        raise unauthorized()
    user = await users.get(device.user_id)
    if user is None or user.status != "active":
        raise unauthorized()
    # the per-user limit (W16): counted here, where the user is verified, never from a claim
    check_user_limit(request, device.user_id)
    return Tenant(device.user_id)


TenantDep = Annotated[Tenant, Depends(current_tenant)]


async def owner_only(tenant: TenantDep, users: UsersDep) -> Tenant:
    """The tenant of a request that only the product owner's account may make (a service token
    belongs to whoever `yawmi-admin service-token` registered it for): 403 unless the user is the
    owner (`users.is_owner`), read now, so that it holds whatever the token says."""
    user = await users.get(tenant.user_id)
    if user is None or not user.is_owner:
        raise forbidden()
    return tenant


OwnerDep = Annotated[Tenant, Depends(owner_only)]
