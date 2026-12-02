"""FastAPI dependencies of the goals routes, and the goals source of a request.

The goals source of a request (`active_source`) is, in order, a `GoalsSource` injected as
`app.state.goals_source` (tests: a `PerUser` one is each user's own), else the user's own tables
(`LocalGoalsSource`) over the request's tenant pool. A test that injects the older readers
(`app.state.goals`, `app.state.today`, `app.state.goal_lookup`) and no `goals_source` keeps them as
they were.

The goals are written in place through `LocalGoalsWriter` and logged in `yawmi.goal_changes`.
"""

import re
from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request
from pydantic import ValidationError

from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import Tenant, scoped, tenant_db
from yawmi.errors import ErrorDetail
from yawmi.goals.changes_store import AsyncpgGoalChangeStore, GoalChangeStore
from yawmi.goals.child_weights_store import AsyncpgChildWeightStore, ChildWeightStore
from yawmi.goals.contract import GoalsSource, SourceTodayReader
from yawmi.goals.local_store import LocalGoalsSource, LocalGoalsWriter, read_fields, write_field
from yawmi.goals.rows import GoalsReader
from yawmi.goals.service import GoalSources
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore, GoalTaskStore
from yawmi.indicators.store import AsyncpgIndicatorStore, IndicatorStore
from yawmi.text import is_storable
from yawmi.today.reader import AsyncpgTodayReader, DayReads, TodayReader

_RESOLVED = "goals_source_resolved"


def injected_source(request: Request, tenant: Tenant) -> GoalsSource | None:
    return scoped(getattr(request.app.state, "goals_source", None), tenant)


def legacy(request: Request, name: str, tenant: Tenant) -> object | None:
    """An older reader injected as `app.state.<name>` (tests), unless a `goals_source` is."""
    if injected_source(request, tenant) is not None:
        return None
    return scoped(getattr(request.app.state, name, None), tenant)


async def active_source(request: Request, tenant: Tenant) -> GoalsSource:
    """The goals source of this request (see the module docstring), resolved once."""
    cached: GoalsSource | None = getattr(request.state, _RESOLVED, None)
    if cached is not None:
        return cached
    source = injected_source(request, tenant)
    if source is None:
        source = LocalGoalsSource(tenant_db(tenant))
    setattr(request.state, _RESOLVED, source)
    return source


async def source_today_reader(request: Request, tenant: Tenant) -> TodayReader:
    """A `TodayReader` whose goal reads follow the goals source; an older `app.state.today` is
    kept as it is (or, under an injected `goals_source`, gives the habits, logs and health)."""
    injected: TodayReader | None = legacy(request, "today", tenant)
    if injected is not None:
        return injected
    base: DayReads | None = scoped(getattr(request.app.state, "today", None), tenant)
    return SourceTodayReader(
        base if base is not None else AsyncpgTodayReader(tenant_db(tenant)),
        await active_source(request, tenant),
    )


async def get_goals_reader(request: Request, tenant: TenantDep) -> GoalsReader:
    injected: GoalsReader | None = legacy(request, "goals", tenant)
    return injected if injected is not None else await active_source(request, tenant)


def get_task_store(request: Request, tenant: TenantDep) -> GoalTaskStore:
    injected: GoalTaskStore | None = scoped(getattr(request.app.state, "goal_tasks", None), tenant)
    return injected if injected is not None else AsyncpgGoalTaskStore(tenant_db(tenant))


async def get_goals_today_reader(request: Request, tenant: TenantDep) -> TodayReader:
    return await source_today_reader(request, tenant)


def get_goals_indicators(request: Request, tenant: TenantDep) -> IndicatorStore:
    injected: IndicatorStore | None = scoped(getattr(request.app.state, "indicators", None), tenant)
    return injected if injected is not None else AsyncpgIndicatorStore(tenant_db(tenant))


def get_weight_store(request: Request, tenant: TenantDep) -> ChildWeightStore:
    injected: ChildWeightStore | None = scoped(
        getattr(request.app.state, "goal_child_weights", None), tenant
    )
    return injected if injected is not None else AsyncpgChildWeightStore(tenant_db(tenant))


GoalsReaderDep = Annotated[GoalsReader, Depends(get_goals_reader)]
TaskStoreDep = Annotated[GoalTaskStore, Depends(get_task_store)]
WeightStoreDep = Annotated[ChildWeightStore, Depends(get_weight_store)]


def get_sources(
    goals: GoalsReaderDep,
    today: Annotated[TodayReader, Depends(get_goals_today_reader)],
    tasks: TaskStoreDep,
    weights: WeightStoreDep,
    indicators: Annotated[IndicatorStore, Depends(get_goals_indicators)],
) -> GoalSources:
    return GoalSources(
        goals=goals,
        today=today,
        tasks=tasks,
        weights=weights,
        indicators=indicators,
    )


SourcesDep = Annotated[GoalSources, Depends(get_sources)]


# ---------------------------------------------------------------------------
# The write path
# ---------------------------------------------------------------------------


def get_change_store(request: Request, tenant: TenantDep) -> GoalChangeStore:
    injected: GoalChangeStore | None = scoped(
        getattr(request.app.state, "goal_changes", None), tenant
    )
    return (
        injected
        if injected is not None
        else AsyncpgGoalChangeStore(tenant_db(tenant), write_field, read_fields)
    )


ChangeStoreDep = Annotated[GoalChangeStore, Depends(get_change_store)]


def get_local_writer(changes: ChangeStoreDep, tenant: TenantDep) -> LocalGoalsWriter:
    return LocalGoalsWriter(tenant_db(tenant), changes)


LocalWriterDep = Annotated[LocalGoalsWriter, Depends(get_local_writer)]


def body_errors(exc: ValidationError) -> list[dict[str, object]]:
    """The errors of a body validated by hand, located under `body` like FastAPI's own."""
    return [{"loc": ("body", *e["loc"]), "type": e["type"], "msg": e["msg"]} for e in exc.errors()]


REF_NOT_FOUND = "لا مخرج ولا بطاقة ولا محطة بهذا المعرّف"
TASK_NOT_FOUND = "المهمة غير موجودة"
EMPTY_PATCH = "لا حقل للتعديل"

_LOCAL_OUTCOME_CODE = re.compile(r"G-[0-9a-f]{8}")

NOT_FOUND_REF: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": REF_NOT_FOUND},
}
NOT_FOUND_TASK: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": TASK_NOT_FOUND},
}


async def require_goal_ref(goals: GoalsReader, ref: str) -> None:
    """404 unless `ref` is an existing outcome code (`G-<8 hex>`) or a card or milestone id."""
    if not is_storable(ref):
        raise HTTPException(status_code=404, detail=REF_NOT_FOUND)
    if _LOCAL_OUTCOME_CODE.fullmatch(ref):
        if any(o.code == ref for o in await goals.outcomes()):
            return
        raise HTTPException(status_code=404, detail=REF_NOT_FOUND)
    if any(c.page_id == ref for c in await goals.cards()) or any(
        m.page_id == ref for m in await goals.milestones()
    ):
        return
    raise HTTPException(status_code=404, detail=REF_NOT_FOUND)
