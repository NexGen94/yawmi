"""The caller's calendar as a route dependency: their time zone and week start, from their settings."""

from typing import Annotated

from fastapi import Depends, Request

from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.domain.calendar import UserCalendar
from yawmi.prefs.calendar import calendar_of
from yawmi.prefs.store import AsyncpgPrefsStore, PrefsStore


async def get_calendar(request: Request, tenant: TenantDep) -> UserCalendar:
    """The calendar of the caller: from the settings store injected into the app (tests), else
    Postgres over the lifespan's pool. An app built without a database and without a settings
    store (a test of another route) answers the defaults."""
    store: PrefsStore | None = scoped(getattr(request.app.state, "prefs", None), tenant)
    if store is None:
        if not request.app.state.use_db:
            return UserCalendar()
        store = AsyncpgPrefsStore(tenant_db(tenant))
    return calendar_of(await store.get())


CalendarDep = Annotated[UserCalendar, Depends(get_calendar)]
