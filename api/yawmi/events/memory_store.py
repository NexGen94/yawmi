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

from yawmi import limits
from yawmi.events.models import BatchResult, StoredEvent, jsonb_text_bytes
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
from yawmi.events.store import (
    EventQuotaExceeded,
    PayloadsTooLarge,
    TaskLimit,
    TaskState,
    UnknownHabits,
    dump_payloads,
    next_received_base,
    opening_task_ids,
    overflow_indexes,
    received_times,
    task_overflow,
)
from yawmi.prefs.synced import PrefsSaved

if TYPE_CHECKING:
    from yawmi.goals.memory import InMemoryGoalTaskStore
    from yawmi.prefs.memory import InMemoryPrefsStore


def _utc_now() -> datetime:
    return datetime.now(UTC)


class InMemoryEventStore:
    def __init__(
        self,
        clock: Callable[[], datetime] = _utc_now,
        *,
        tasks: "InMemoryGoalTaskStore | None" = None,
        prefs: "InMemoryPrefsStore | None" = None,
    ) -> None:
        self.clock = clock
        self.task_store = tasks
        self.prefs_store = prefs  # the settings `prefs_saved` writes, as user_settings on Postgres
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

        self._check_quota(planned, new, received[0] if received else self.clock())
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

        await self._apply_tasks([item for item, _ in new])  # or raises, with nothing changed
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
        if self.prefs_store is not None:
            for item, _ in new:
                if isinstance(item.intent, PrefsSaved):
                    self.prefs_store.save_synced(item.intent)
        return BatchResult(accepted=len(new), duplicates=len(planned) - len(new))

    def _check_quota(
        self, planned: Sequence[Planned], new: list[tuple[Planned, datetime]], base: datetime
    ) -> None:
        """The rolling quota, before anything is stored. The byte measure is the jsonb text, which
        is approximate: the Postgres store counts the jsonb binary size."""
        if not new:
            return
        owners = [item.event.id for item, _ in new]
        sizes = [jsonb_text_bytes(item.event.payload) for item, _ in new]
        if sum(sizes) > limits.MAX_EVENT_BYTES_PER_WINDOW:
            raise PayloadsTooLarge(
                overflow_indexes(planned, owners, sizes, limits.MAX_EVENT_BYTES_PER_WINDOW)
            )
        floor = base - limits.EVENT_QUOTA_WINDOW
        window = [e for e in self.events.values() if e.received_at > floor]
        used = sum(jsonb_text_bytes(e.payload) for e in window)
        if (
            len(window) + len(new) > limits.MAX_EVENTS_PER_WINDOW
            or used + sum(sizes) > limits.MAX_EVENT_BYTES_PER_WINDOW
        ):
            raise EventQuotaExceeded

    def _task_states(self) -> dict[UUID, TaskState]:
        if self.task_store is not None:
            return {
                t.id: TaskState(done=t.done_at is not None, archived=t.archived_at is not None)
                for t in self.task_store.tasks.values()
            }
        return {
            task_id: TaskState(
                done=done_at is not None,
                archived=(saved.archived if (saved := self.saved_tasks.get(task_id)) else False),
            )
            for task_id, (done_at, _) in self.goal_tasks.items()
        }

    async def _apply_tasks(self, new: list[Planned]) -> None:
        """The task writes of a batch, then the open-task cap on the end state (as the Postgres
        store does: every mark before every save, then a count of what is open).

        A batch the cap refuses leaves the tasks as they were, so it is applied to a copy first
        and the copy is put back on a refusal. The cap is checked only when some task of the batch
        could open (`opening_task_ids`), and only the tasks that were not open and are open now
        can be refused.
        """
        marks = [i.intent for i in new if isinstance(i.intent, GoalTaskMark)]
        saves = [i.intent for i in new if isinstance(i.intent, TaskSaved)]
        if not marks and not saves:
            return
        before = self._task_states()
        goal_tasks, saved_tasks = dict(self.goal_tasks), dict(self.saved_tasks)
        stored = dict(self.task_store.tasks) if self.task_store is not None else None
        for mark in marks:
            await self._apply_mark(mark)
        for save in saves:
            await self._apply_save(save)
        if not opening_task_ids(new, before):
            return
        after = self._task_states()
        open_after = sum(1 for state in after.values() if state.is_open)
        indexes = task_overflow(new, before, after, open_after, limits.MAX_OPEN_TASKS)
        if indexes:
            self.goal_tasks, self.saved_tasks = goal_tasks, saved_tasks
            if self.task_store is not None and stored is not None:
                self.task_store.tasks.clear()
                self.task_store.tasks.update(stored)
            raise TaskLimit(indexes)

    async def _apply_mark(self, intent: GoalTaskMark) -> None:
        if self.task_store is not None:
            await self.task_store.mark_from_event(intent.task_id, intent.done, intent.logged_at)
        if intent.task_id in self.goal_tasks:
            _, prev_logged = self.goal_tasks[intent.task_id]
            if prev_logged is None or intent.logged_at >= prev_logged:
                self.goal_tasks[intent.task_id] = (
                    intent.logged_at if intent.done else None,
                    intent.logged_at,
                )

    async def _apply_save(self, intent: TaskSaved) -> None:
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

    async def pull(self, since: datetime | None, limit: int) -> list[StoredEvent]:
        rows = sorted(self.events.values(), key=lambda e: (e.received_at, str(e.id)))
        if since is not None:
            rows = [row for row in rows if row.received_at > since]
        window = rows[:limit]
        page: list[StoredEvent] = []
        before = 0
        for row in window:  # a row is kept while the bytes before it are under the budget
            if before >= limits.PULL_MAX_BYTES:
                break
            page.append(row)
            before += jsonb_text_bytes(row.payload)
        if page:
            tail = page[-1].received_at
            page += [row for row in rows[len(page) :] if row.received_at == tail]
        return page
