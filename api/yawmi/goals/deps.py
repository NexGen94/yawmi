"""FastAPI dependencies of the goals routes, and the goals source of a request.

The mirror (`raqib.*`) is the owner's alone (design T3 section 4). For any tenant that is not the
owner `active_source` is the local source with no mirror readings (`mirror_readings=False`) and
never reads `goals_source`; an older injected reader (`legacy`) is none for them;
`goals_source_name` is `local`, so `require_mirror` answers 410 and `require_local` passes.

The goals source of the owner's request (`active_source`) is, in order:

1. a `GoalsSource` injected as `app.state.goals_source` (the parity check reads one store
   without touching `yawmi.user_settings`);
2. else the one `goals_source` in `yawmi.user_settings` names (`SwitchingGoalsSource`), read
   once per request (and kept on `request.state`), so the whole response comes from one store.

A test that injects the older readers (`app.state.goals`, `app.state.today`, `app.state.mirror`)
and no `goals_source` keeps them as they were: they are the mirror. The goal edits are laid over
the mirror only; with the local source there is no overlay (`edits` is `None`).

The name of the source (`goals_source_name`) also picks the write path (Task 3): the local
source is written in place through `LocalGoalsWriter` and logged in `yawmi.goal_changes`
(`optional_local_writer` is `None` on the mirror); `require_local` makes a local-only route a
409 on the mirror, and `require_mirror` makes the goal edits and the Notion port a 410 on the
local source. Older readers injected without a `goals_source` are the mirror.
"""

import re
from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request
from pydantic import ValidationError

from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import PerUser, Tenant, scoped, tenant_db
from yawmi.errors import ErrorDetail
from yawmi.goals.changes_store import AsyncpgGoalChangeStore, GoalChangeStore
from yawmi.goals.child_weights_store import (
    AsyncpgChildWeightStore,
    ChildWeightStore,
    InMemoryChildWeightStore,
)
from yawmi.goals.edits_store import AsyncpgEditStore, EditStore
from yawmi.goals.local_store import LocalGoalsSource, LocalGoalsWriter, read_fields, write_field
from yawmi.goals.reader import GoalsReader
from yawmi.goals.service import GoalSources
from yawmi.goals.source import (
    GoalsSource,
    MirrorGoalsSource,
    SourceTodayReader,
    SwitchingGoalsSource,
)
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore, GoalTaskStore
from yawmi.indicators.store import AsyncpgIndicatorStore, IndicatorStore
from yawmi.prefs.store import AsyncpgPrefsStore, GoalsSourceName, PrefsStore
from yawmi.text import is_storable
from yawmi.today.reader import AsyncpgTodayReader, TodayReader

_RESOLVED = "goals_source_resolved"

GONE = "انتقل مصدر الأهداف إلى التخزين المحلي"
LOCAL_ONLY = "التعديل المباشر متاح حين يكون مصدر الأهداف محلياً"


def injected_source(request: Request, tenant: Tenant) -> GoalsSource | None:
    return scoped(getattr(request.app.state, "goals_source", None), tenant)


def legacy(request: Request, name: str, tenant: Tenant) -> object | None:
    """An older reader injected as `app.state.<name>`, unless a `goals_source` is injected.

    An older reader is the mirror, which is the owner's only: for anyone else there is none."""
    if not tenant.is_owner or injected_source(request, tenant) is not None:
        return None
    return scoped(getattr(request.app.state, name, None), tenant)


async def active_source(request: Request, tenant: Tenant) -> GoalsSource:
    """The goals source of this request (see the module docstring), resolved once."""
    cached: GoalsSource | None = getattr(request.state, _RESOLVED, None)
    if cached is not None:
        return cached
    source = injected_source(request, tenant)
    if not tenant.is_owner:
        # the mirror is the owner's only (design T3 section 4): anyone else is on the local goals,
        # always, and the `goals_source` setting is not even read for them. An injected source is
        # one app-wide object (the parity check's is the owner's, over the owner's pool): it is
        # never theirs. Only a `PerUser` one (tests) is, as that user's own.
        injected = getattr(request.app.state, "goals_source", None)
        source = injected.for_user(tenant.user_id) if isinstance(injected, PerUser) else None
        if source is None or source.source_name != "local":
            source = LocalGoalsSource(tenant_db(tenant), mirror_readings=False)
    elif source is None:
        db = tenant_db(tenant)
        prefs: PrefsStore | None = scoped(getattr(request.app.state, "prefs", None), tenant)
        switch = SwitchingGoalsSource(
            prefs if prefs is not None else AsyncpgPrefsStore(db),
            MirrorGoalsSource(db),
            # the mirror's KPI readings are the owner's: nobody else's local goals read them
            LocalGoalsSource(db, mirror_readings=tenant.is_owner),
        )
        source = await switch.resolve()
    setattr(request.state, _RESOLVED, source)
    return source


async def source_today_reader(request: Request, tenant: Tenant) -> TodayReader:
    """A `TodayReader` whose goal reads follow the goals source; an older `app.state.today` is
    kept as it is (or, under an injected `goals_source`, gives the habits, logs and health)."""
    injected: TodayReader | None = legacy(request, "today", tenant)
    if injected is not None:
        return injected
    base: TodayReader | None = scoped(getattr(request.app.state, "today", None), tenant)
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


def get_edit_store(request: Request, tenant: TenantDep) -> EditStore:
    injected: EditStore | None = scoped(getattr(request.app.state, "goal_edits", None), tenant)
    return injected if injected is not None else AsyncpgEditStore(tenant_db(tenant))


async def get_overlay_edits(request: Request, tenant: TenantDep) -> EditStore | None:
    """The goal edits laid over the goals: the edit store over the mirror, none over the local
    source. With an older `app.state.goals` injected the store is the one it had."""
    if legacy(request, "goals", tenant) is not None:
        return get_edit_store(request, tenant)
    source = await active_source(request, tenant)
    return None if source.source_name == "local" else get_edit_store(request, tenant)


def get_weight_store(request: Request, tenant: TenantDep) -> ChildWeightStore:
    injected: ChildWeightStore | None = scoped(
        getattr(request.app.state, "goal_child_weights", None), tenant
    )
    if injected is not None:
        return injected
    if not getattr(request.app.state, "use_db", True):
        return InMemoryChildWeightStore()
    return AsyncpgChildWeightStore(tenant_db(tenant))


GoalsReaderDep = Annotated[GoalsReader, Depends(get_goals_reader)]
TaskStoreDep = Annotated[GoalTaskStore, Depends(get_task_store)]
WeightStoreDep = Annotated[ChildWeightStore, Depends(get_weight_store)]
EditStoreDep = Annotated[EditStore, Depends(get_edit_store)]
OverlayEditsDep = Annotated[EditStore | None, Depends(get_overlay_edits)]


def get_sources(
    goals: GoalsReaderDep,
    today: Annotated[TodayReader, Depends(get_goals_today_reader)],
    tasks: TaskStoreDep,
    weights: WeightStoreDep,
    indicators: Annotated[IndicatorStore, Depends(get_goals_indicators)],
    edits: OverlayEditsDep,
) -> GoalSources:
    return GoalSources(
        goals=goals,
        today=today,
        tasks=tasks,
        weights=weights,
        indicators=indicators,
        edits=edits,
    )


SourcesDep = Annotated[GoalSources, Depends(get_sources)]


# ---------------------------------------------------------------------------
# The write path by source (Task 3)
# ---------------------------------------------------------------------------


async def goals_source_name(request: Request, tenant: TenantDep) -> GoalsSourceName:
    """`mirror` or `local`: the name of this request's goals source."""
    if not tenant.is_owner:
        return "local"
    if legacy(request, "goals", tenant) is not None:
        return "mirror"
    return (await active_source(request, tenant)).source_name


async def require_local(request: Request, tenant: TenantDep) -> None:
    """A local-only write: 409 while the goals come from the mirror."""
    if await goals_source_name(request, tenant) != "local":
        raise HTTPException(status_code=409, detail=LOCAL_ONLY)


async def require_mirror(request: Request, tenant: TenantDep) -> None:
    """The goal edits and the Notion port: 410 once the goals are local."""
    if await goals_source_name(request, tenant) == "local":
        raise HTTPException(status_code=410, detail=GONE)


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


async def optional_local_writer(request: Request, tenant: TenantDep) -> LocalGoalsWriter | None:
    """The local writer when the goals are local, else `None` (no pool is touched)."""
    if await goals_source_name(request, tenant) != "local":
        return None
    return get_local_writer(get_change_store(request, tenant), tenant)


LocalWriterDep = Annotated[LocalGoalsWriter, Depends(get_local_writer)]
OptionalLocalWriterDep = Annotated[LocalGoalsWriter | None, Depends(optional_local_writer)]


def body_errors(exc: ValidationError) -> list[dict[str, object]]:
    """The errors of a body validated by hand, located under `body` like FastAPI's own."""
    return [{"loc": ("body", *e["loc"]), "type": e["type"], "msg": e["msg"]} for e in exc.errors()]


REF_NOT_FOUND = "لا مخرج ولا بطاقة ولا محطة بهذا المعرّف"
TASK_NOT_FOUND = "المهمة غير موجودة"
EMPTY_PATCH = "لا حقل للتعديل"

_OUTCOME_CODE = re.compile(r"O([1-9]|1[0-2])")
# an outcome created in the app (migration 0005): it must exist, unlike the twelve fixed codes
_LOCAL_OUTCOME_CODE = re.compile(r"G-[0-9a-f]{8}")

NOT_FOUND_REF: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": REF_NOT_FOUND},
}
NOT_FOUND_TASK: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorDetail, "description": TASK_NOT_FOUND},
}


async def require_goal_ref(goals: GoalsReader, ref: str) -> None:
    """404 unless `ref` is an outcome code (`O1`..`O12`, or an existing `G-<8 hex>`) or a card or
    milestone page id."""
    if not is_storable(ref):
        raise HTTPException(status_code=404, detail=REF_NOT_FOUND)
    if _OUTCOME_CODE.fullmatch(ref):
        return
    if _LOCAL_OUTCOME_CODE.fullmatch(ref):
        if any(o.code == ref for o in await goals.outcomes()):
            return
        raise HTTPException(status_code=404, detail=REF_NOT_FOUND)
    if any(c.page_id == ref for c in await goals.cards()) or any(
        m.page_id == ref for m in await goals.milestones()
    ):
        return
    raise HTTPException(status_code=404, detail=REF_NOT_FOUND)
