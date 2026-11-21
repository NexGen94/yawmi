"""FastAPI dependencies of the goals routes, and the goals source of a request.

The goals source of a request (`active_source`) is, in order:

1. a `GoalsSource` injected as `app.state.goals_source` (the parity check reads one store
   without touching `yawmi.user_settings`);
2. else the one `goals_source` in `yawmi.user_settings` names (`SwitchingGoalsSource`), read
   once per request (and kept on `request.state`), so the whole response comes from one store.

A test that injects the older readers (`app.state.goals`, `app.state.today`, `app.state.mirror`)
and no `goals_source` keeps them as they were: they are the mirror. The goal edits are laid over
the mirror only; with the local source there is no overlay (`edits` is `None`).
"""

from typing import Annotated

from fastapi import Depends, Request

from yawmi.db.pool import get_pool
from yawmi.goals.edits_store import AsyncpgEditStore, EditStore
from yawmi.goals.local_store import LocalGoalsSource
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
from yawmi.prefs.store import AsyncpgPrefsStore, PrefsStore
from yawmi.today.reader import AsyncpgTodayReader, TodayReader

_RESOLVED = "goals_source_resolved"


def injected_source(request: Request) -> GoalsSource | None:
    return getattr(request.app.state, "goals_source", None)


def legacy(request: Request, name: str) -> object | None:
    """An older reader injected as `app.state.<name>`, unless a `goals_source` is injected."""
    if injected_source(request) is not None:
        return None
    return getattr(request.app.state, name, None)


async def active_source(request: Request) -> GoalsSource:
    """The goals source of this request (see the module docstring), resolved once."""
    cached: GoalsSource | None = getattr(request.state, _RESOLVED, None)
    if cached is not None:
        return cached
    source = injected_source(request)
    if source is None:
        pool = get_pool()
        prefs: PrefsStore | None = getattr(request.app.state, "prefs", None)
        switch = SwitchingGoalsSource(
            prefs if prefs is not None else AsyncpgPrefsStore(pool),
            MirrorGoalsSource(pool),
            LocalGoalsSource(pool),
        )
        source = await switch.resolve()
    setattr(request.state, _RESOLVED, source)
    return source


async def source_today_reader(request: Request) -> TodayReader:
    """A `TodayReader` whose goal reads follow the goals source; an older `app.state.today` is
    kept as it is (or, under an injected `goals_source`, gives the habits, logs and health)."""
    injected: TodayReader | None = legacy(request, "today")
    if injected is not None:
        return injected
    base: TodayReader | None = getattr(request.app.state, "today", None)
    return SourceTodayReader(
        base if base is not None else AsyncpgTodayReader(get_pool()), await active_source(request)
    )


async def get_goals_reader(request: Request) -> GoalsReader:
    injected: GoalsReader | None = legacy(request, "goals")
    return injected if injected is not None else await active_source(request)


def get_task_store(request: Request) -> GoalTaskStore:
    injected: GoalTaskStore | None = getattr(request.app.state, "goal_tasks", None)
    return injected if injected is not None else AsyncpgGoalTaskStore(get_pool())


async def get_goals_today_reader(request: Request) -> TodayReader:
    return await source_today_reader(request)


def get_goals_indicators(request: Request) -> IndicatorStore:
    injected: IndicatorStore | None = getattr(request.app.state, "indicators", None)
    return injected if injected is not None else AsyncpgIndicatorStore(get_pool())


def get_edit_store(request: Request) -> EditStore:
    injected: EditStore | None = getattr(request.app.state, "goal_edits", None)
    return injected if injected is not None else AsyncpgEditStore(get_pool())


async def get_overlay_edits(request: Request) -> EditStore | None:
    """The goal edits laid over the goals: the edit store over the mirror, none over the local
    source. With an older `app.state.goals` injected the store is the one it had."""
    if legacy(request, "goals") is not None:
        return get_edit_store(request)
    source = await active_source(request)
    return None if source.source_name == "local" else get_edit_store(request)


GoalsReaderDep = Annotated[GoalsReader, Depends(get_goals_reader)]
TaskStoreDep = Annotated[GoalTaskStore, Depends(get_task_store)]
EditStoreDep = Annotated[EditStore, Depends(get_edit_store)]
OverlayEditsDep = Annotated[EditStore | None, Depends(get_overlay_edits)]


def get_sources(
    goals: GoalsReaderDep,
    today: Annotated[TodayReader, Depends(get_goals_today_reader)],
    tasks: TaskStoreDep,
    indicators: Annotated[IndicatorStore, Depends(get_goals_indicators)],
    edits: OverlayEditsDep,
) -> GoalSources:
    return GoalSources(goals=goals, today=today, tasks=tasks, indicators=indicators, edits=edits)


SourcesDep = Annotated[GoalSources, Depends(get_sources)]
