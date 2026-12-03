"""Per-user caps on what a user creates (D-115, D-118), and the gate that keeps waiting off the pool.

A cap is checked in the transaction that inserts, under `LOCK_USER_CAPS`, a transaction-level
advisory lock keyed by the user: the count and the insert of one user are then serialised, so two
concurrent creates cannot both pass at cap - 1. The values live in `yawmi.limits` and are read at
call time (`limits.X`). A request past a cap is a 409 (see `yawmi.main._cap_reached`); the event
path answers its own 422 per event instead (`yawmi.events.store.TaskLimit`).

Lock order. Every path takes the caps lock BEFORE any lock on a row it writes: the event path takes
it and then upserts task rows, so a PATCH of a task that can reopen it takes it before `LOCK_TASK`
(`goals.tasks_store`). The one exception is the milestone writers (a PATCH, an undo), which lock the
milestone row first and the caps lock after it: nothing that holds the caps lock ever waits for an
existing milestone row, so no cycle can form.

`user_gate` is the in-process half. Waiting for a database lock happens inside `pool.acquire()`
and holds one of the four connections; five concurrent requests of one user would pin the pool for
everyone. The gate makes a user's lock holders queue in asyncio *before* a connection is taken.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from typing import Any
from uuid import UUID

import asyncpg

# the exact text `goals.local_store.LOCK_CUSTOM_OUTCOME_CAP` always had: one single-key lock per
# user, shared by every capped writer
LOCK_USER_CAPS = (
    "SELECT pg_advisory_xact_lock(hashtext(COALESCE(current_setting('yawmi.user_id', true), '')))"
)

CAP_NOUNS: dict[str, str] = {
    "habit": "العادات",
    "task": "المهام المفتوحة",
    "indicator": "المؤشرات",
    "focus_plan": "خطط التركيز",
    "habit_category": "فئات العادات",
    "card": "البطاقات",
    "milestone": "المحطات في الهدف الواحد",
}


class CapReached(Exception):
    """A new row would pass the per-user cap of its collection; nothing was written."""

    def __init__(self, resource: str, limit: int) -> None:
        super().__init__(f"{resource} limit {limit} reached")
        self.resource = resource
        self.limit = limit


def cap_message(resource: str, limit: int) -> str:
    """The Arabic `detail` of the 409: neutral, with western digits."""
    return f"بلغ هذا الحساب الحدّ الأقصى من {CAP_NOUNS[resource]} ({limit})"


async def check_cap(
    conn: asyncpg.Connection, count_sql: str, limit: int, resource: str, *args: Any
) -> None:
    """Take the user's caps lock, count, and raise `CapReached` at the cap.

    It must run on the connection of the transaction that inserts, before the insert.
    """
    await conn.execute(LOCK_USER_CAPS)
    if int(await conn.fetchval(count_sql, *args)) >= limit:
        raise CapReached(resource, limit)


# user id -> (the user's gate, holders and waiters); an entry exists only while someone holds it
_USER_GATES: dict[UUID, tuple[asyncio.Lock, int]] = {}
# the gates the current task already holds, so a nested `user_gate` of the same user passes
_HELD: ContextVar[frozenset[UUID]] = ContextVar("yawmi_held_gates", default=frozenset())


@asynccontextmanager
async def user_gate(pool: object) -> AsyncIterator[None]:
    """Serialise one user's ingests and capped writes in asyncio, before a connection is taken.

    Keyed by the tenant of a `TenantPool`; any other pool (admin tools, tests) gets no gate. The
    count is kept in `try/finally`, so a request cancelled while it waits leaves no entry and no
    wrong count.
    """
    tenant = getattr(pool, "tenant", None)
    user_id: UUID | None = getattr(tenant, "user_id", None)
    if user_id is None or user_id in _HELD.get():
        yield
        return
    lock, holders = _USER_GATES.get(user_id) or (asyncio.Lock(), 0)
    _USER_GATES[user_id] = (lock, holders + 1)
    acquired = False
    try:
        await lock.acquire()
        acquired = True
        token = _HELD.set(_HELD.get() | {user_id})
        try:
            yield
        finally:
            _HELD.reset(token)
    finally:
        if acquired:
            lock.release()
        entry_lock, count = _USER_GATES[user_id]
        if count <= 1:
            del _USER_GATES[user_id]
        else:
            _USER_GATES[user_id] = (entry_lock, count - 1)
