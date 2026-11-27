"""The tenant of a request: the user the access token acts for.

The user comes from the token's `uid` claim, written at pairing, at refresh and at the Supabase
session exchange. A token without one (a service token, or a device token issued before step T3)
acts for its device's `user_id`; that device must exist and not be revoked. Either way the user
must exist and be `active`: a disabled or deleted user is a 401 `غير مصرّح` on every route.

It depends on `current_device`, so a request is refused here exactly as it is there: 401 without
a valid token, and for a service token that was revoked (or is of an unknown device) too, even on
a route that carries no `require_kind`.
"""

from typing import Annotated

from fastapi import Depends

from yawmi.auth.deps import CurrentDevice, DevicesDep, unauthorized
from yawmi.auth.users import UsersDep
from yawmi.db.tenant import Tenant


async def current_tenant(claims: CurrentDevice, devices: DevicesDep, users: UsersDep) -> Tenant:
    """The tenant of the authenticated request."""
    user_id = claims.uid
    if user_id is None:
        device = await devices.get_device(claims.sub)
        if device is None or device.revoked_at is not None:
            raise unauthorized()
        user_id = device.user_id
    user = await users.get(user_id)
    if user is None or user.status != "active":
        raise unauthorized()
    return Tenant(user_id)


TenantDep = Annotated[Tenant, Depends(current_tenant)]
