"""FastAPI dependency of the focus and breath routes: the store injected into the app (tests),
else the Postgres one over the lifespan's pool."""

from typing import Annotated

from fastapi import Depends, Request

from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.focus.store import AsyncpgFocusStore, FocusStore


def get_focus_store(request: Request, tenant: TenantDep) -> FocusStore:
    injected: FocusStore | None = scoped(getattr(request.app.state, "focus", None), tenant)
    return injected if injected is not None else AsyncpgFocusStore(tenant_db(tenant))


FocusStoreDep = Annotated[FocusStore, Depends(get_focus_store)]
