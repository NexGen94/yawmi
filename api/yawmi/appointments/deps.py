"""FastAPI dependency of the appointment routes and the calendar: the store injected into the app
(tests), else the Postgres one over the lifespan's pool."""

from typing import Annotated

from fastapi import Depends, Request

from yawmi.appointments.store import AppointmentStore, AsyncpgAppointmentStore
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db


def get_appointment_store(request: Request, tenant: TenantDep) -> AppointmentStore:
    injected: AppointmentStore | None = scoped(
        getattr(request.app.state, "appointments", None), tenant
    )
    return injected if injected is not None else AsyncpgAppointmentStore(tenant_db(tenant))


AppointmentStoreDep = Annotated[AppointmentStore, Depends(get_appointment_store)]
