"""The tenant of a request.

In this step every request is the owner's (`OWNER_ID`): the dependency exists so that every store
factory can ask for it, and a later step reads the user from the access token. It depends on
`current_device`, so a request is refused here exactly as it is there: 401 `غير مصرّح` without a
valid token, and for a service token that was revoked (or is of an unknown device) too, even on
a route that carries no `require_kind`.
"""

from typing import Annotated

from fastapi import Depends

from yawmi.auth.deps import CurrentDevice
from yawmi.db.tenant import OWNER_ID, Tenant


async def current_tenant(claims: CurrentDevice) -> Tenant:
    """The tenant of the authenticated request (the owner, for now)."""
    return Tenant(OWNER_ID)


TenantDep = Annotated[Tenant, Depends(current_tenant)]
