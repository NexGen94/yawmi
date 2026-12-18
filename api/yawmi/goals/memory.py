"""In-memory `GoalsReader` and `GoalTaskStore`: for tests and local experiments, never production.

They apply the same rules as the SQL in `yawmi.goals.local_store` and `yawmi.goals.tasks_store`, so
the same API tests run against both.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime, time
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from yawmi import limits
from yawmi.appointments.alerts import as_clock, as_time
from yawmi.caps import CapReached
from yawmi.domain.calendar import UserCalendar
from yawmi.events import models as event_models
from yawmi.goals.models import GoalTaskOut
from yawmi.goals.rows import (
    CardFieldsRow,
    CardFullRow,
    CycleFullRow,
    KpiRow,
    MilestoneFullRow,
    OutcomeRow,
    ReadingRow,
)
from yawmi.goals.tasks_store import (
    DUE_LAST,
    TaskCounts,
    TaskStatusFilter,
    merged_schedule,
    overdue_days_for,
)
from yawmi.paging import Page, decode_cursor, parse_day

if TYPE_CHECKING:
    from yawmi.events.project import TaskSaved


@dataclass
class InMemoryGoalsReader:
    outcome_rows: list[OutcomeRow] = field(default_factory=list)
    cycle_rows: list[CycleFullRow] = field(default_factory=list)
    milestone_rows: list[MilestoneFullRow] = field(default_factory=list)
    card_rows: list[CardFullRow] = field(default_factory=list)
    card_field_rows: list[CardFieldsRow] = field(default_factory=list)
    kpi_rows: list[KpiRow] = field(default_factory=list)
    reading_rows: list[ReadingRow] = field(default_factory=list)

    async def outcomes(self) -> list[OutcomeRow]:
        return sorted(self.outcome_rows, key=lambda o: o.code)

    async def cycles(self) -> list[CycleFullRow]:
        return sorted(self.cycle_rows, key=lambda c: c.cycle_no)

    async def milestones(self) -> list[MilestoneFullRow]:
        return list(self.milestone_rows)

    async def cards(self) -> list[CardFullRow]:
        return sorted(self.card_rows, key=lambda c: (c.title, c.page_id))

    async def card_fields(self) -> list[CardFieldsRow]:
        return list(self.card_field_rows)

    async def kpis(self) -> list[KpiRow]:
        return sorted(self.kpi_rows, key=lambda k: k.code)

    async def latest_readings(self) -> dict[str, ReadingRow]:
        newest: dict[str, ReadingRow] = {}
        for row in self.reading_rows:  # a later row of the same day wins, as `created_at` does
            kept = newest.get(row.kpi_code)
            if kept is None or row.day >= kept.day:
                newest[row.kpi_code] = row
        return newest

    async def readings(self, kpi_code: str, first: date, last: date) -> list[ReadingRow]:
        mine = (r for r in self.reading_rows if r.kpi_code == kpi_code and first <= r.day <= last)
        return sorted(mine, key=lambda r: r.day)


@dataclass
class _Task:
    id: UUID
    goal_ref: str | None
    title: str
    due_day: date | None
    note: str | None
    done_at: datetime | None
    done_logged_at: datetime | None
    saved_logged_at: datetime | None
    position: int
    archived_at: datetime | None
    seq: int
    due_time: time | None = None
    alert_minutes: list[int] = field(default_factory=list)


def _out(t: _Task, day: date) -> GoalTaskOut:
    return GoalTaskOut(
        id=t.id,
        goal_ref=t.goal_ref,
        title=t.title,
        due_day=t.due_day,
        done_at=t.done_at,
        position=t.position,
        archived=t.archived_at is not None,
        note=t.note,
        overdue_days=overdue_days_for(t.due_day, t.done_at, day),
        due_time=as_clock(t.due_time),
        alert_minutes=list(t.alert_minutes),
    )


def _kept(due_day: date | None, sent: bool, value: Any, stored: Any) -> Any:
    """A `task_saved` field of V2-P10: dropped without a due day, the sent value when the payload
    carried the key, else the stored one (an older client knows nothing of it)."""
    if due_day is None:
        return None
    return value if sent else stored


def _matches_goal(task_ref: str | None, goal_ref: str | None) -> bool:
    if goal_ref == "none":
        return task_ref is None
    return goal_ref is None or task_ref == goal_ref


def _matches_status(done_at: datetime | None, status: TaskStatusFilter) -> bool:
    if status == "open":
        return done_at is None
    if status == "done":
        return done_at is not None
    return True


class InMemoryGoalTaskStore:
    def __init__(self) -> None:
        self.tasks: dict[UUID, _Task] = {}
        self.calendar = UserCalendar()  # the user's day (a test sets it to try another zone)

    async def list(self, goal_ref: str) -> list[GoalTaskOut]:
        today = self.calendar.day(event_models.server_now())
        mine = [t for t in self.tasks.values() if t.goal_ref == goal_ref and t.archived_at is None]
        return [_out(t, today) for t in sorted(mine, key=lambda t: (t.position, t.seq))]

    async def list_filtered(
        self,
        *,
        first: date | None = None,
        last: date | None = None,
        goal_ref: str | None = None,
        status: TaskStatusFilter = "open",
        include_archived: bool = False,
    ) -> "list[GoalTaskOut]":
        today = self.calendar.day(event_models.server_now())
        matched = self._matched(first, last, goal_ref, status, include_archived)
        return [_out(t, today) for t in matched]

    def _matched(
        self,
        first: date | None,
        last: date | None,
        goal_ref: str | None,
        status: TaskStatusFilter,
        include_archived: bool,
    ) -> "list[_Task]":
        matched: list[_Task] = []
        for t in self.tasks.values():
            if first is not None and (t.due_day is None or t.due_day < first):
                continue
            if last is not None and (t.due_day is None or t.due_day > last):
                continue
            if not _matches_goal(t.goal_ref, goal_ref):
                continue
            if not _matches_status(t.done_at, status):
                continue
            if not include_archived and t.archived_at is not None:
                continue
            matched.append(t)
        matched.sort(key=lambda t: (t.due_day is None, t.due_day or date.max, t.position, t.seq))
        return matched

    async def list_filtered_page(
        self,
        *,
        first: date | None = None,
        last: date | None = None,
        goal_ref: str | None = None,
        status: TaskStatusFilter = "open",
        include_archived: bool = False,
        limit: int,
        after: str | None = None,
    ) -> "Page[GoalTaskOut]":
        today = self.calendar.day(event_models.server_now())
        rows = self._matched(first, last, goal_ref, status, include_archived)

        def key(t: _Task) -> tuple[date, int, int]:
            return (t.due_day or date.fromisoformat(DUE_LAST), t.position, t.seq)

        if after is not None:
            due, position, seq, _ = decode_cursor(after, (str, int, str, str))
            try:
                floor = (parse_day(due), position, int(seq))
            except ValueError:
                decode_cursor("!", ())
            rows = [t for t in rows if key(t) > floor]
        page = rows[:limit]
        more = rows[limit : limit + 1]
        last_key = (
            [key(page[-1])[0].isoformat(), page[-1].position, str(page[-1].seq), str(page[-1].id)]
            if more
            else None
        )
        return Page([_out(t, today) for t in page], last_key)

    async def list_page(
        self, goal_ref: str, limit: int, after: str | None = None
    ) -> "Page[GoalTaskOut]":
        today = self.calendar.day(event_models.server_now())
        rows = sorted(
            (t for t in self.tasks.values() if t.goal_ref == goal_ref and t.archived_at is None),
            key=lambda t: (t.position, t.seq),
        )
        if after is not None:
            position, seq, _ = decode_cursor(after, (int, str, str))
            try:
                floor = (position, int(seq))
            except ValueError:
                decode_cursor("!", ())
            rows = [t for t in rows if (t.position, t.seq) > floor]
        page = rows[:limit]
        more = rows[limit : limit + 1]
        last_key = [page[-1].position, str(page[-1].seq), str(page[-1].id)] if more else None
        return Page([_out(t, today) for t in page], last_key)

    async def counts(self) -> dict[str, TaskCounts]:
        counts: dict[str, TaskCounts] = {}
        for t in self.tasks.values():
            if t.archived_at is not None or t.goal_ref is None:
                continue
            seen = counts.get(t.goal_ref, TaskCounts(0, 0))
            counts[t.goal_ref] = TaskCounts(seen.done + (t.done_at is not None), seen.total + 1)
        return counts

    async def create(
        self,
        goal_ref: str | None,
        title: str,
        due_day: date | None,
        now: datetime,
        note: str | None = None,
        due_time: str | None = None,
        alert_minutes: Sequence[int] = (),
    ) -> GoalTaskOut:
        self._check_open_cap()
        positions = [t.position for t in self.tasks.values() if t.goal_ref == goal_ref]
        task = _Task(
            id=uuid4(),
            goal_ref=goal_ref,
            title=title,
            due_day=due_day,
            note=note,
            done_at=None,
            done_logged_at=None,
            saved_logged_at=now,
            position=max(positions, default=-1) + 1,
            archived_at=None,
            seq=len(self.tasks),
            due_time=as_time(due_time),
            alert_minutes=list(alert_minutes),
        )
        self.tasks[task.id] = task
        return _out(task, self.calendar.day(now))

    async def exists(self, task_id: UUID) -> bool:
        return task_id in self.tasks

    def open_count(self) -> int:
        return sum(1 for t in self.tasks.values() if t.done_at is None and t.archived_at is None)

    def _check_open_cap(self) -> None:
        if self.open_count() >= limits.MAX_OPEN_TASKS:
            raise CapReached("task", limits.MAX_OPEN_TASKS)

    async def patch(
        self, task_id: UUID, changes: Mapping[str, Any], now: datetime
    ) -> GoalTaskOut | None:
        task = self.tasks.get(task_id)
        if task is None:
            return None
        was_open = task.done_at is None and task.archived_at is None
        done_after = task.done_at is not None
        if "done" in changes:
            done_after = bool(changes["done"])
        archived_after = task.archived_at is not None
        if "archived" in changes:
            archived_after = bool(changes["archived"])
        if not was_open and not done_after and not archived_after:
            self._check_open_cap()  # a task that comes back is a new open task
        task.due_day, task.due_time, task.alert_minutes = merged_schedule(
            task.due_day, task.due_time, task.alert_minutes, changes
        )
        for name in ("goal_ref", "title", "note", "position"):
            if name in changes:
                setattr(task, name, changes[name])
        if "done" in changes:
            task.done_at = (task.done_at or now) if changes["done"] else None
            task.done_logged_at = now
        if "archived" in changes:
            task.archived_at = (task.archived_at or now) if changes["archived"] else None
        task.saved_logged_at = now
        return _out(task, self.calendar.day(now))

    async def mark_from_event(self, task_id: UUID, done: bool, logged_at: datetime) -> None:
        """A `goal_task_set` event: it wins only if not older than the last mark (as the SQL)."""
        task = self.tasks.get(task_id)
        if task is not None and (task.done_logged_at is None or logged_at >= task.done_logged_at):
            saved_at = (
                logged_at if task.saved_logged_at is None else max(task.saved_logged_at, logged_at)
            )
            self.tasks[task_id] = replace(
                task,
                done_at=logged_at if done else None,
                done_logged_at=logged_at,
                saved_logged_at=saved_at,
            )

    async def upsert_from_event(self, intent: "TaskSaved") -> None:
        """A `task_saved` event: full snapshot when `logged_at >= saved_logged_at`."""
        existing = self.tasks.get(intent.task_id)
        if existing is None:
            positions = [t.position for t in self.tasks.values() if t.goal_ref == intent.goal_ref]
            self.tasks[intent.task_id] = _Task(
                id=intent.task_id,
                goal_ref=intent.goal_ref,
                title=intent.title,
                due_day=intent.due_day,
                note=intent.note,
                done_at=intent.logged_at if intent.done else None,
                done_logged_at=intent.logged_at,
                saved_logged_at=intent.logged_at,
                position=max(positions, default=-1) + 1,
                archived_at=intent.logged_at if intent.archived else None,
                seq=len(self.tasks),
                due_time=intent.due_time if intent.due_day is not None else None,
                alert_minutes=list(intent.alert_minutes or ())
                if intent.due_day is not None
                else [],
            )
            return
        if existing.saved_logged_at is not None and intent.logged_at < existing.saved_logged_at:
            return
        done_at = existing.done_at
        done_logged = existing.done_logged_at
        if done_logged is None or intent.logged_at >= done_logged:
            done_at = intent.logged_at if intent.done else None
            done_logged = intent.logged_at
        self.tasks[intent.task_id] = replace(
            existing,
            goal_ref=intent.goal_ref,
            title=intent.title,
            due_day=intent.due_day,
            note=intent.note,
            done_at=done_at,
            done_logged_at=done_logged,
            saved_logged_at=intent.logged_at,
            archived_at=intent.logged_at if intent.archived else None,
            due_time=_kept(intent.due_day, intent.time_sent, intent.due_time, existing.due_time),
            alert_minutes=list(
                _kept(
                    intent.due_day, intent.alerts_sent, intent.alert_minutes, existing.alert_minutes
                )
                or ()
            ),
        )
