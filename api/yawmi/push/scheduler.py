"""Habit reminders: one idempotent `tick` a minute, and the loop that runs it.

A reminder is due at `now` when, in the plan's zone (`settings.tz`, Asia/Riyadh):

* it is active, `now` lies in `[at_time, at_time + 10 min]` of a local day, and that day's bit is
  set in its `weekday_mask` (bit 0 = Sunday ... bit 6 = Saturday);
* its habit is active on that day and scheduled on it (`is_scheduled`);
* the habit's current period is not reached yet (`period_progress(...).reached` is false), with
  the week start passed explicitly (`settings.week_start`);
* that day is not marked `skip` or `vacation` for the habit (owner's ruling: no nagging on a day
  set aside). Such a habit is not counted in the badge either;
* a yes/no (`boolean`) habit of any period has no `done` log on that day: «لا يُرسل إن تحقق هدف
  اليوم». A weekly yes/no habit done this morning is not reminded tonight, though its week is
  still open; it leaves the badge too. Count and duration habits keep the period rule.

For a due reminder with at least one subscription that is not backing off, the tick inserts
`(reminder_id, day)` into `reminder_sends ... ON CONFLICT DO NOTHING`, and sends only if that row
was new: two ticks, a restart or a second process can never send the same reminder twice in a
day. With no deliverable subscription nothing is claimed, so the reminder can still go out later
in its window. A subscription whose endpoint is no longer an allowed push host is dropped and
never contacted. A failure on one subscription (send or bookkeeping) never stops the others, a
habit row that breaks the rules engine is skipped alone, and the loop logs a failed tick
(exception class only, never a payload or an endpoint) and carries on.

The loop is per user (design T3 section 5): each minute it reads the active users
(`SELECT id FROM yawmi.users WHERE status = 'active' ORDER BY id`) and ticks each one on that
user's own tenant, with that user's stores and goals (the owner's follow the `goals_source`
switch; everyone else's are the local tables). One user's failure is logged, with the exception's
class and an opaque reference and never the user's id, and the next user's tick still runs.
"""

import asyncio
import hashlib
import logging
from collections import defaultdict
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo

from yawmi.db.tenant import Tenant, tenant_db
from yawmi.domain.days import is_valid_tz
from yawmi.domain.habits import HabitLog, HabitSpec, period_progress
from yawmi.domain.periods import WeekStart, is_scheduled, period_bounds
from yawmi.focus.store import AsyncpgFocusStore
from yawmi.goals.child_weights_store import AsyncpgChildWeightStore
from yawmi.goals.edits_store import AsyncpgEditStore
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.goals.service import GoalSources
from yawmi.goals.source import MirrorGoalsSource, SourceTodayReader, SwitchingGoalsSource
from yawmi.goals.tasks_store import AsyncpgGoalTaskStore
from yawmi.indicators.store import AsyncpgIndicatorStore
from yawmi.journal.store import AsyncpgJournalReader
from yawmi.prefs.store import AsyncpgPrefsStore
from yawmi.push import notices
from yawmi.push.notices import NoticeContext, due_days
from yawmi.push.sender import WebPushSender, default_check
from yawmi.push.store import AsyncpgPushStore, PushStore, Reminder, Subscription
from yawmi.today.assemble import habit_spec
from yawmi.today.reader import AsyncpgTodayReader, LogRow

log = logging.getLogger("yawmi.push")

INTERVAL_SECONDS = 60.0
TITLE = "يومي"
NAVIGATE = "/"
_SET_ASIDE = frozenset({"skip", "vacation"})


def build_payload(body: str, badge: int, navigate: str = NAVIGATE) -> dict[str, Any]:
    """The declarative push message for one reminder (Arabic, right to left)."""
    return {
        "web_push": 8030,
        "notification": {
            "title": TITLE,
            "body": body,
            "navigate": navigate,
            "app_badge": badge,
            "lang": "ar",
            "dir": "rtl",
        },
    }


def _host(endpoint: str) -> str:
    """The push service's host, the only part of an endpoint that may be logged."""
    try:
        return urlsplit(endpoint).hostname or "?"
    except ValueError:
        return "?"


def _logs_by_code(rows: list[LogRow]) -> dict[str, list[HabitLog]]:
    logs: dict[str, list[HabitLog]] = defaultdict(list)
    for row in rows:
        if row.status is None:
            continue  # no such row is ever written (events always carry a status)
        value = None if row.value is None else float(row.value)
        logs[row.habit_code].append(HabitLog(row.day, value, row.status))  # type: ignore[arg-type]
    return logs


async def _open_habits(
    store: PushStore, day: date, week_start: WeekStart
) -> tuple[dict[str, str], int]:
    """Titles of the habits due on `day`, not set aside that day and not reached yet; their count.

    A habit whose row the rules refuse (a bad schedule, say) is logged by code and left out; the
    others are still reminded.
    """
    rows = {h.code: h for h in await store.active_habits(day)}
    specs: dict[str, HabitSpec] = {}
    for code, row in rows.items():
        try:
            spec = habit_spec(row)
            if is_scheduled(day, spec):
                specs[code] = spec
        except Exception as exc:  # noqa: BLE001  # one bad habit row must not stop the others
            log.warning("habit %s skipped: %s", code, type(exc).__name__)
    if not specs:
        return {}, 0
    first = min(period_bounds(day, spec.period, week_start)[0] for spec in specs.values())
    rows_logs = await store.habit_logs(first, day)
    set_aside = {r.habit_code for r in rows_logs if r.day == day and r.status in _SET_ASIDE}
    done_today = {r.habit_code for r in rows_logs if r.day == day and r.status == "done"}
    logs = _logs_by_code(rows_logs)
    open_: dict[str, str] = {}
    badge_count = 0
    for code, spec in specs.items():
        if code in set_aside:
            continue
        if spec.polarity == "abstain":
            if code in done_today:
                continue
            open_[code] = rows[code].title_ar
            continue

        if spec.kind == "boolean" and code in done_today:
            continue  # a yes/no habit is done for the day once it is done
        try:
            reached = period_progress(spec, logs.get(code, []), day, week_start).reached
        except Exception as exc:  # noqa: BLE001  # same: isolate the habit
            log.warning("habit %s skipped: %s", code, type(exc).__name__)
            continue
        if not reached:
            open_[code] = rows[code].title_ar
            badge_count += 1
    return open_, badge_count


async def _deliver(
    store: PushStore,
    sender: WebPushSender,
    sub: Subscription,
    payload: dict[str, Any],
    now: datetime,
) -> bool:
    host = _host(sub.endpoint)
    # send and bookkeeping alike: one bad subscription (or one failed write) must not stop the rest
    try:
        result = await sender.send(sub, payload, now=now)
        if result.outcome == "sent":
            await store.mark_ok(sub.endpoint, now)
            return True
        if result.outcome == "refused":
            await store.drop(sub.endpoint)
            log.warning("push subscription dropped: host not allowed host=%s", host)
        elif result.outcome == "gone":
            await store.drop(sub.endpoint)
            log.info("push subscription gone (%s) host=%s", result.status, host)
        elif result.outcome == "retry" and result.retry_after is not None:
            await store.set_retry_after(sub.endpoint, result.retry_after)
            log.info("push service busy (%s) host=%s", result.status, host)
        else:
            log.warning("push send failed (%s) host=%s", result.status, host)
    except Exception as exc:  # noqa: BLE001
        log.warning("push send error %s host=%s", type(exc).__name__, host)
    return False


async def tick(
    store: PushStore,
    sender: WebPushSender,
    now: datetime,
    *,
    tz: str,
    week_start: WeekStart,
    prefs: Any = None,
    journal: Any = None,
    goal_sources: GoalSources | None = None,
    focus: Any = None,
) -> int:
    """Send the reminders due at `now`; returns how many messages the push services accepted."""
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")
    local = now.astimezone(ZoneInfo(tz))
    due = await _due_by_day(store, local)
    sent = 0
    for day in sorted(due):
        open_, badge = await _open_habits(store, day, week_start)
        for reminder in due[day]:
            title = open_.get(reminder.habit_code)
            if title is not None:
                sent += await _remind(
                    store, sender, reminder, day, build_payload(title, badge), now
                )

    if prefs is not None:
        ctx = NoticeContext(
            local=local,
            prefs=prefs,
            journal=journal,
            week_start=week_start,
            goal_sources=goal_sources,
            focus=focus,
        )
        for provider in notices.PROVIDERS:
            try:
                found = await provider(ctx, now)
            except Exception as exc:  # noqa: BLE001  # one provider must not stop the others
                log.warning("notice provider failed: %s", type(exc).__name__)
                continue
            for notice in found:
                sent += await _send_notice(store, sender, notice, local.date(), week_start, now)

    return sent


async def _send_notice(
    store: PushStore,
    sender: WebPushSender,
    notice: notices.Notice,
    today: date,
    week_start: WeekStart,
    now: datetime,
) -> int:
    """Claim `(kind, ref, day)` of the notice and send it to every deliverable subscription.

    Nothing is claimed when no subscription is deliverable, so it can still go out later.
    """
    targets = [
        s for s in await store.subscriptions() if s.retry_after is None or s.retry_after <= now
    ]
    if not targets or not await store.claim_notice(notice.kind, notice.ref, notice.day):
        return 0
    _, badge = await _open_habits(store, today, week_start)
    payload = build_payload(notice.body, badge, notice.navigate)
    sent = 0
    for sub in targets:
        sent += await _deliver(store, sender, sub, payload, now)
    return sent


async def _due_by_day(store: PushStore, local: datetime) -> dict[date, list[Reminder]]:
    """Active reminders whose window holds `local`, by the local day they belong to."""
    due: dict[date, list[Reminder]] = defaultdict(list)
    for reminder in await store.active_reminders():
        for day in due_days(reminder.at_time, reminder.weekday_mask, local):
            due[day].append(reminder)
    return due


async def _remind(
    store: PushStore,
    sender: WebPushSender,
    reminder: Reminder,
    day: date,
    payload: dict[str, Any],
    now: datetime,
) -> int:
    """Claim `(reminder, day)` and send it to every deliverable subscription; how many accepted.

    Nothing is claimed when no subscription is deliverable (none, or all backing off).
    """
    targets = [
        s for s in await store.subscriptions() if s.retry_after is None or s.retry_after <= now
    ]
    if not targets or not await store.claim_send(reminder.id, day):
        return 0
    sent = 0
    for sub in targets:
        sent += await _deliver(store, sender, sub, payload, now)
    return sent


class ReminderLoop:
    """Runs `tick_once(now)` every `interval` seconds until stopped; a failing tick is logged."""

    def __init__(
        self,
        tick_once: Callable[[datetime], Awaitable[int]],
        *,
        interval: float = INTERVAL_SECONDS,
        on_stop: Callable[[], Awaitable[None]] | None = None,
    ) -> None:
        self._tick = tick_once
        self._interval = interval
        self._on_stop = on_stop
        self.task: asyncio.Task[None] | None = None

    async def _run(self) -> None:
        while True:
            try:
                await self._tick(datetime.now(UTC))
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001  # the loop outlives a bad tick
                log.warning("reminder tick failed: %s", type(exc).__name__)
            await asyncio.sleep(self._interval)

    def start(self) -> None:
        self.task = asyncio.create_task(self._run(), name="yawmi-reminders")

    async def stop(self) -> None:
        """Cancel the loop and wait until it has really ended, then run `on_stop`.

        `asyncio.wait` waits for the task without raising its (expected) cancellation, so nothing
        is caught and swallowed here: if the caller of `stop()` is itself cancelled, that
        `CancelledError` propagates as it should, and `on_stop` (closing the HTTP session) still
        runs, in the `finally`.
        """
        try:
            if self.task is not None and not self.task.done():
                self.task.cancel()
                await asyncio.wait([self.task])
        finally:
            if self._on_stop is not None:
                await self._on_stop()


USER_BUDGET_SECONDS = 20.0  # one user's whole tick; the reminder window is ten minutes
MAX_CONCURRENT_USERS = 4  # users in flight at once (the pool holds four connections)

USERS_SQL = "SELECT id FROM yawmi.users WHERE status = 'active' ORDER BY id"


async def reminder_users(pool: Any) -> list[UUID]:
    """The users whose reminders the loop sends: every active one, by id. `users` is a system
    table that the API login reads itself (no tenant is set for this read)."""
    return [row["id"] for row in await pool.fetch(USERS_SQL)]


def reference(user_id: UUID) -> str:
    """A short opaque tag of a user for a log line: stable (the lines of one user's failures can
    be told apart) and not the user's id, which a log never carries."""
    return hashlib.sha256(user_id.bytes).hexdigest()[:8]


async def tick_users(
    users: Callable[[], Awaitable[list[UUID]]],
    tick_user: Callable[[UUID, datetime], Awaitable[int]],
    now: datetime,
    *,
    budget: float = USER_BUDGET_SECONDS,
    concurrency: int = MAX_CONCURRENT_USERS,
) -> int:
    """`tick_user` for every user, `concurrency` at a time, each within `budget` seconds; how many
    messages the push services accepted in all.

    One user's failure never stops the others: it is logged (the exception's class and an opaque
    reference, never the user's id or what was being sent) and the loop goes on. A user whose
    tick outlasts `budget` (a push service that hangs) is cancelled and logged as a `TimeoutError`
    the same way: the others' reminders are not held past their window, and the user is tried
    again on the next tick (a reminder not yet claimed goes out then). A send holds no database
    connection while it waits on the network (the stores borrow one per statement), so users
    running together cannot exhaust the pool.
    """
    slots = asyncio.Semaphore(concurrency)

    async def one(user_id: UUID) -> int:
        async with slots:
            try:
                async with asyncio.timeout(budget):
                    return await tick_user(user_id, now)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001  # isolate the user
                log.warning(
                    "reminder tick failed for a user: %s ref=%s",
                    type(exc).__name__,
                    reference(user_id),
                )
                return 0

    return sum(await asyncio.gather(*(one(user_id) for user_id in await users())))


def goal_sources_for(tenant: Tenant, db: Any, prefs: Any) -> GoalSources:
    """The goals a user's notices read. The owner's follow the `goals_source` switch (read again
    at each use, since the loop outlives a switch) and, over the mirror, lay the goal edits.
    Everyone else's are the local tables, always: the mirror is the owner's only, and for them
    the switch is not read and no goal edit exists to lay."""
    goals: Any
    if tenant.is_owner:
        local = LocalGoalsSource(db, mirror_readings=True)
        goals = SwitchingGoalsSource(prefs, MirrorGoalsSource(db), local)
        edits = AsyncpgEditStore(db)
    else:
        goals = LocalGoalsSource(db, mirror_readings=False)
        edits = None
    return GoalSources(
        goals=goals,
        today=SourceTodayReader(AsyncpgTodayReader(db), goals),
        tasks=AsyncpgGoalTaskStore(db),
        weights=AsyncpgChildWeightStore(db),
        indicators=AsyncpgIndicatorStore(db),
        edits=edits,
    )


def build_tick_once(
    pool: Any,
    sender: WebPushSender,
    *,
    tz: str,
    week_start: WeekStart,
    budget: float = USER_BUDGET_SECONDS,
    concurrency: int = MAX_CONCURRENT_USERS,
) -> Callable[[datetime], Awaitable[int]]:
    """The loop's `tick_once`: one `tick` per active user, each on that user's tenant."""

    async def tick_user(user_id: UUID, now: datetime) -> int:
        # every store of the user's tick runs on that user's tenant; they are cheap to build
        tenant = Tenant(user_id)
        db = tenant_db(tenant, pool=pool)
        prefs = AsyncpgPrefsStore(db)
        # the module-level `tick` is looked up on every call, so tests can patch it
        return await tick(
            AsyncpgPushStore(db),
            sender,
            now,
            tz=tz,
            week_start=week_start,
            prefs=prefs,
            journal=AsyncpgJournalReader(db),
            goal_sources=goal_sources_for(tenant, db, prefs),
            focus=AsyncpgFocusStore(db),
        )

    async def tick_once(now: datetime) -> int:
        return await tick_users(
            lambda: reminder_users(pool), tick_user, now, budget=budget, concurrency=concurrency
        )

    return tick_once


def start_reminders(pool: Any, config: Any) -> ReminderLoop:
    """The production loop: Postgres store over the app's pool, sender from the VAPID settings.

    Raises `RuntimeError` (naming the setting, never the key) when push cannot be configured.
    """
    from yawmi.push.vapid import VapidKeyError, load_private_key

    if config.vapid_private_key_file is None or not config.vapid_subject:
        raise RuntimeError(
            "push_enabled needs YAWMI_VAPID_PRIVATE_KEY_FILE and YAWMI_VAPID_SUBJECT"
        )
    if not is_valid_tz(config.tz):
        raise RuntimeError("push_enabled, but YAWMI_TZ is not a known time zone")
    try:
        key = load_private_key(config.vapid_private_key_file)
    except VapidKeyError as exc:
        raise RuntimeError(f"push_enabled, but {exc}") from None
    sender = WebPushSender(key, config.vapid_subject, check=default_check(config.push_hosts))

    tick_once = build_tick_once(pool, sender, tz=config.tz, week_start=config.week_start)
    loop = ReminderLoop(tick_once, on_stop=sender.close)
    loop.start()
    return loop
