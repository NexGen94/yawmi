"""The rest-day changes and the earned milestones of one user (migration 0024, V2-P9).

* `rest_days`: one row per change, in force from `effective_from`. The route passes the person's
  own today (or the latest change's day when later); a second change on the same day replaces that
  day's weekday, never another day's, and a replayed id changes nothing.
* `achievements`: one row per habit and kind with the day it was earned. Insert-only: a milestone
  already kept keeps its first date (`ON CONFLICT DO NOTHING`), and nothing here updates or deletes
  one (the role has neither right on the table).

The app keeps an injected store on `app.state.kept` (tests: a `PerUser` of in-memory stores);
otherwise the store is Postgres over the tenant's pool.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Annotated, Any, Protocol
from uuid import UUID

from fastapi import Depends, Request

from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.domain.kept import RestChange
from yawmi.events import models as event_models


@dataclass(frozen=True, slots=True)
class Earned:
    habit_code: str
    kind: str
    earned_on: date


class KeptStore(Protocol):
    async def rest_changes(self) -> list[RestChange]:
        """Every change, oldest effective date first."""
        ...

    async def set_rest(self, change_id: UUID, weekday: int | None, day: date) -> None:
        """The change of `day`: a new row, or that day's row with the new weekday. An id already
        stored (a replayed request) changes nothing."""
        ...

    async def rest_written_at(self, day: date) -> datetime | None:
        """When the change of `day` was last written (made or replaced), or None if there is none:
        a same-day change replaces it only if it was written after the last zone change."""
        ...

    async def earned(self) -> list[Earned]:
        """Every milestone kept, by habit then earned day."""
        ...

    async def keep(self, rows: Iterable[Earned]) -> None:
        """Keeps the milestones not kept yet; one already kept keeps its date."""
        ...


def milestone_key(row: Earned) -> tuple[str, str, date | None]:
    """What makes a milestone one: its habit and kind, and for «عودة» its day too (one for each
    break). The same rule as the table's key and its partial unique index (0024)."""
    return row.habit_code, row.kind, row.earned_on if row.kind == "return" else None


class InMemoryKeptStore:
    """One user's rows in memory (tests)."""

    def __init__(self) -> None:
        self.rest: dict[date, tuple[UUID, int | None]] = {}
        self.rest_written: dict[date, datetime] = {}
        # one row per (habit, kind), and per (habit, kind, day) for «عودة» (one for each break)
        self.milestones: dict[tuple[str, str, date | None], date] = {}

    async def rest_changes(self) -> list[RestChange]:
        return [RestChange(weekday, day) for day, (_, weekday) in sorted(self.rest.items())]

    async def set_rest(self, change_id: UUID, weekday: int | None, day: date) -> None:
        if any(stored == change_id for stored, _ in self.rest.values()):
            return
        kept_id = self.rest[day][0] if day in self.rest else change_id
        self.rest[day] = (kept_id, weekday)
        self.rest_written[day] = event_models.server_now()

    async def rest_written_at(self, day: date) -> datetime | None:
        return self.rest_written.get(day)

    async def earned(self) -> list[Earned]:
        rows = [Earned(code, kind, day) for (code, kind, _), day in self.milestones.items()]
        return sorted(rows, key=lambda r: (r.habit_code, r.earned_on, r.kind))

    async def keep(self, rows: Iterable[Earned]) -> None:
        for row in rows:
            self.milestones.setdefault(milestone_key(row), row.earned_on)


_REST = "SELECT weekday, effective_from FROM yawmi.rest_days ORDER BY effective_from"
# A replayed id is a no-op: the row of that id is left as it is, whatever its day (the primary key
# `(user_id, id)` is not the conflict target of the upsert, so it is ruled out first).
_SET_REST = (
    "INSERT INTO yawmi.rest_days (id, weekday, effective_from)"
    " SELECT $1::uuid, $2::smallint, $3::date"
    " WHERE NOT EXISTS (SELECT 1 FROM yawmi.rest_days WHERE id = $1)"
    " ON CONFLICT (user_id, effective_from)"
    " DO UPDATE SET weekday = EXCLUDED.weekday, updated_at = now()"
)
_REST_WRITTEN = "SELECT updated_at FROM yawmi.rest_days WHERE effective_from = $1"
_EARNED = (
    "SELECT habit_code, kind, earned_on FROM yawmi.achievements"
    " ORDER BY habit_code, earned_on, kind"
)
_KEEP = (
    "INSERT INTO yawmi.achievements (habit_code, kind, earned_on) VALUES ($1, $2, $3)"
    " ON CONFLICT DO NOTHING"
)


class AsyncpgKeptStore:
    def __init__(self, pool: Any) -> None:
        self._pool = pool

    async def rest_changes(self) -> list[RestChange]:
        rows = await self._pool.fetch(_REST)
        return [RestChange(r["weekday"], r["effective_from"]) for r in rows]

    async def set_rest(self, change_id: UUID, weekday: int | None, day: date) -> None:
        await self._pool.execute(_SET_REST, change_id, weekday, day)

    async def rest_written_at(self, day: date) -> datetime | None:
        written: datetime | None = await self._pool.fetchval(_REST_WRITTEN, day)
        return written

    async def earned(self) -> list[Earned]:
        rows = await self._pool.fetch(_EARNED)
        return [Earned(r["habit_code"], r["kind"], r["earned_on"]) for r in rows]

    async def keep(self, rows: Iterable[Earned]) -> None:
        batch = [(r.habit_code, r.kind, r.earned_on) for r in rows]
        if batch:
            await self._pool.executemany(_KEEP, batch)


def get_kept_store(request: Request, tenant: TenantDep) -> KeptStore:
    injected: KeptStore | None = scoped(getattr(request.app.state, "kept", None), tenant)
    return injected if injected is not None else AsyncpgKeptStore(tenant_db(tenant))


KeptStoreDep = Annotated[KeptStore, Depends(get_kept_store)]


async def get_rest_changes(request: Request, tenant: TenantDep) -> list[RestChange]:
    """The rest-day changes, for a route that only reads them (`/v1/habits/{code}/progress`, whose
    streak is the kept one). An app built without a database and without a kept store (a test of
    another route) has none, which reads as Friday from the start, as `get_calendar` answers the
    default calendar."""
    injected: KeptStore | None = scoped(getattr(request.app.state, "kept", None), tenant)
    if injected is not None:
        return await injected.rest_changes()
    if not request.app.state.use_db:
        return []
    return await AsyncpgKeptStore(tenant_db(tenant)).rest_changes()


RestChangesDep = Annotated[list[RestChange], Depends(get_rest_changes)]
