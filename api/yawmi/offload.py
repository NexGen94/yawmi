"""Where the pure assembly of a user's whole goal history runs: off the event loop.

`run_assembly(fn, *args, **kwargs)` runs `fn` in a small dedicated thread pool
(`limits.ASSEMBLY_WORKERS` threads named `yawmi-assembly`) and awaits it. It is not the loop's
default executor: asyncpg and aiohttp resolve host names through that one (`getaddrinfo`), and
filling it would stall push sends and connections.

What this guarantees, and no more:

(a) The loop thread is not held by the assembly. Python switches the GIL at least every
    `sys.getswitchinterval()` (5 ms), so other requests and the reminder loop keep running, with
    at most `ASSEMBLY_WORKERS` assemblies at once.
(b) An `await` on it can be timed out or cancelled: the reminder tick's
    `asyncio.timeout(USER_BUDGET_SECONDS)` then frees that user's slot.
(c) A running thread is not interrupted: it finishes its work and its result is dropped. A queued
    one that was cancelled before starting never runs (`concurrent.futures.Future.cancel`).
(d) No route gets a time budget: a timeout would turn a slow legitimate answer into an error.
(e) The pool is one first-in, first-out queue shared by every user. One account that floods goal
    reads or goal writes delays other users' overview, goals and goal writes, not the rest of the
    API, which stays on the loop. Per-user fairness belongs to a per-user rate limit.

No application lifespan shuts the pool down: tests build many apps in one process, and the
threads end with the process.
"""

import asyncio
import functools
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from yawmi import limits

EXECUTOR = ThreadPoolExecutor(
    max_workers=limits.ASSEMBLY_WORKERS, thread_name_prefix="yawmi-assembly"
)


async def run_assembly(fn: Callable[..., Any], /, *args: Any, **kwargs: Any) -> Any:
    """`fn(*args, **kwargs)` on an assembly thread; the result, or the exception `fn` raised."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(EXECUTOR, functools.partial(fn, *args, **kwargs))
