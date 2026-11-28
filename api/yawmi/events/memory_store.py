"""In-memory `EventStore`: for tests and local experiments, never for production.

It follows the Postgres store's semantics (idempotent ids, atomic batches, last-writer-wins on
`(habit_code, day)` whatever the device kind, habit existence checked only for new events,
`received_at` strictly increasing, pages that never split a timestamp) so the HTTP tests can run
without a database; the same API tests also run against Postgres when `TEST_DATABASE_URL` is
set.
"""

from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING
from uuid import UUID

from yawmi.events.models import BatchResult, StoredEvent
from yawmi.events.project import (
    BreathSession,
    FocusSession,
    GoalTaskMark,
    HabitLog,
    JournalEntry,
    MoodLog,
    Planned,
    TaskSaved,
    habit_codes,
)
from yawmi.events.store import UnknownHabits, dump_payloads, next_received_base, received_times

if TYPE_CHECKING:
    from yawmi.goals.memory import InMemoryGoalTaskStore


def _utc_now() -> datetime:
    return datetime.now(UTC)


class InMemoryEventStore:
    def __init__(
        self,
        clock: Callable[[], datetime] = _utc_now,
        *,
        tasks: "InMemoryGoalTaskStore | None" = None,
    ) -> None:
        self.clock = clock
        self.task_store = tasks
        self.habits: set[str] = set()  # the habit codes that "exist"
        self.events: dict[UUID, StoredEvent] = {}
        # one row per habit and day (I-10); the row's `source` is its last writer
        self.habit_logs: dict[tuple[str, date], HabitLog] = {}
        self.focus_sessions: list[FocusSession] = []
        self.breath_sessions: list[BreathSession] = []
        self.journal_entries: dict[tuple[date, str], JournalEntry] = {}
        self.mood_logs: dict[date, MoodLog] = {}
        self.goal_tasks: dict[UUID, tuple[datetime | None, datetime | None]] = {}
        self.saved_tasks: dict[UUID, TaskSaved] = {}

    async def ingest(self, device_id: UUID, planned: Sequence[Planned]) -> BatchResult:
        dump_payloads(planned)  # same rule as the Postgres store: no NaN / infinity
        newest = max((e.received_at for e in self.events.values()), default=None)
        received = received_times(next_received_base(self.clock(), newest), len(planned))

        new: list[tuple[Planned, datetime]] = []
        seen: set[UUID] = set()
        for item, at in zip(planned, received, strict=True):
            if item.event.id in self.events or item.event.id in seen:
                continue
            seen.add(item.event.id)
            new.append((item, at))

        missing = habit_codes(item for item, _ in new) - self.habits
        if missing:
            raise UnknownHabits(
                [
                    item.index
                    for item, _ in new
                    if isinstance(item.intent, HabitLog | FocusSession)
                    and item.intent.habit_code in missing
                ]
            )

        for item, at in new:
            event = item.event
            self.events[event.id] = StoredEvent(
                id=event.id,
                device_id=device_id,
                type=event.type,
                payload=event.payload,
                occurred_at=event.occurred_at,
                tz=event.tz,
                received_at=at,
            )
            intent = item.intent
            if isinstance(intent, HabitLog):
                key = (intent.habit_code, intent.day)
                current = self.habit_logs.get(key)
                if current is None or intent.logged_at >= current.logged_at:
                    self.habit_logs[key] = intent
            elif isinstance(intent, FocusSession):
                self.focus_sessions.append(intent)
            elif isinstance(intent, BreathSession):
                self.breath_sessions.append(intent)
            elif isinstance(intent, JournalEntry):
                jkey = (intent.day, intent.part)
                jcur = self.journal_entries.get(jkey)
                if jcur is None or intent.logged_at >= jcur.logged_at:
                    self.journal_entries[jkey] = intent
            elif isinstance(intent, MoodLog):
                mcur = self.mood_logs.get(intent.day)
                if mcur is None or intent.logged_at >= mcur.logged_at:
                    self.mood_logs[intent.day] = intent
            elif isinstance(intent, GoalTaskMark):
                if self.task_store is not None:
                    await self.task_store.mark_from_event(
                        intent.task_id, intent.done, intent.logged_at
                    )
                if intent.task_id in self.goal_tasks:
                    _, prev_logged = self.goal_tasks[intent.task_id]
                    if prev_logged is None or intent.logged_at >= prev_logged:
                        self.goal_tasks[intent.task_id] = (
                            intent.logged_at if intent.done else None,
                            intent.logged_at,
                        )
            elif isinstance(intent, TaskSaved):
                if self.task_store is not None:
                    await self.task_store.upsert_from_event(intent)
                prev = self.saved_tasks.get(intent.task_id)
                done_at, done_logged = self.goal_tasks.get(intent.task_id, (None, None))
                prev_saved = prev.logged_at if prev is not None else done_logged
                if prev_saved is None or intent.logged_at >= prev_saved:
                    self.saved_tasks[intent.task_id] = intent
                    if done_logged is None or intent.logged_at >= done_logged:
                        done_at = intent.logged_at if intent.done else None
                        done_logged = intent.logged_at
                    self.goal_tasks[intent.task_id] = (done_at, done_logged)
        return BatchResult(accepted=len(new), duplicates=len(planned) - len(new))

    async def pull(self, since: datetime | None, limit: int) -> list[StoredEvent]:
        rows = sorted(self.events.values(), key=lambda e: (e.received_at, str(e.id)))
        if since is not None:
            rows = [row for row in rows if row.received_at > since]
        page = rows[:limit]
        if len(page) == limit:
            tail = page[-1].received_at
            page += [row for row in rows[limit:] if row.received_at == tail]
        return page
