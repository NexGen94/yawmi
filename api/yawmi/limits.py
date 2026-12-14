"""Every size, count and time cap of the server edge, in one place (D-115).

This module imports nothing from the app, so any module can import it without a cycle. Code reads
each SEC-2 cap (row caps, page sizes, pull and quota values) at call time as `limits.X`
(`from yawmi import limits`), never by importing the name, so a test can shrink one with
`monkeypatch.setattr(limits, "X", n)`; SEC-1's body and batch values are imported by name and fixed
at import time. The per-user row caps count all rows of a collection that is never deleted
(archived ones included), except tasks, whose cap counts open ones (D-118); rows already above a
cap stay, and a cap refuses only a new row.

Serialization assumption. The body caps below assume UTF-8 JSON with no escaping of non-ASCII
characters or of `/`, as the web writes it (`JSON.stringify`) and as SEC-1 measured the payload
cap (`json.dumps(payload, ensure_ascii=False)`; SEC-2 now measures `MAX_PAYLOAD_BYTES` on the text
Postgres renders for the jsonb value, which is not smaller). A client that escapes (Python's
`json.dumps` default, Swift's `JSONEncoder` without `.withoutEscapingSlashes`) writes up to
three times as many bytes for Arabic text, and can exceed the events cap with a batch the
server would otherwise accept. No margin is added for it: a real one would triple the events
cap and the in-flight budget, which is what the budget exists to keep small.
"""

from datetime import timedelta

# --- request bodies (`yawmi.body_limit`) --------------------------------------------------------

# Any request without an access token signed by us. The largest valid anonymous body is the
# pairing request, about 830 B under the worst-case rules of `tests/test_body_limit.py`.
BODY_LIMIT_ANONYMOUS = 8 * 1024

# A signed-in request other than an events batch. The largest schema bound is about 55 KB
# (milestones), so this leaves more than twice the headroom over any body a route can accept.
BODY_LIMIT_DEFAULT = 128 * 1024

# One batch may hold this many events (the `EventBatch` bound). D-119 lowered it from 500: the
# web already sends 100, and one maximal body is parsed whole, so the cap bounds the server's memory
# (SEC-1 step 6 measured 308.7 MB at the old 8.7 MB cap).
MAX_BATCH = 100

# One event's payload, measured as the text Postgres renders for its jsonb value
# (`events.models.jsonb_text_bytes`, SEC-2). That text is in practice not smaller than the compact
# UTF-8 JSON the body caps assume (jsonb text adds a space after every `:` and `,`), so the body caps
# stay valid, and the envelope margin below absorbs the rare byte it saves (`-0` prints `0`).
MAX_PAYLOAD_BYTES = 16 * 1024

# id, type, `occurred_at`, `tz` and the keys of one event, with margin.
EVENT_ENVELOPE_BYTES = 1024

# The largest legal events batch, compact JSON, plus a little for the wrapper object.
BODY_LIMIT_EVENTS = MAX_BATCH * (MAX_PAYLOAD_BYTES + EVENT_ENVELOPE_BYTES) + 1024

# A body above this reserves its size from the in-flight budget before it is read. It equals the
# default cap, the largest body any route other than events can have, so a normal batch of a
# hundred small events (tens of KB) never waits on the budget.
BODY_INFLIGHT_THRESHOLD = BODY_LIMIT_DEFAULT

# Bytes of large bodies held at once. It equals the events cap so that one legal maximal batch
# always fits alone, and one budget is the most that is ever parsed concurrently. One uvicorn
# process runs per container (`api/Dockerfile`), so the budget is per container; with
# `--workers` it would be per worker.
BODY_INFLIGHT_BUDGET = BODY_LIMIT_EVENTS

assert BODY_INFLIGHT_BUDGET >= BODY_LIMIT_EVENTS, "one maximal batch must always fit alone"

# Seconds a refused client is told to wait (`Retry-After` of the 503).
BODY_BUSY_RETRY_AFTER = 5

# --- failed attempts per client (`yawmi.auth.session`) ------------------------------------------

# Failed attempts one client may make in the window: one wrong 8-digit code in 10^8 leaves a
# guesser 20 tries per ten minutes, and a code lives ten minutes.
MAX_PAIRING_FAILURES = 20

# Seconds the failures of a client are remembered, the lifetime of a pairing code.
PAIRING_FAILURE_WINDOW = 600.0

# Wrong pairing codes across ALL clients in one `PAIRING_FAILURE_WINDOW` (SEC-8, D-121). It caps a
# hit at 200 / 10^8 = 2x10^-6 per live code, whatever the number of clients or evictions of the
# per-client guard. Trade-off: anyone holding 10 addresses (IPv4 or /48) can block pairing for
# everyone for as long as they keep sending 200 wrong codes per 10 minutes, and for up to 10
# minutes after they stop; no code is expired and no data is lost. Per process: one uvicorn process
# per container (`api/Dockerfile`); with `--workers` or replicas the ceiling multiplies by their
# number, and a restart resets it.
MAX_PAIRING_FAILURES_GLOBAL = 200

# Clients tracked at once: a flood of distinct addresses evicts the least recent instead of
# growing the map.
MAX_TRACKED_ADDRESSES = 4096

# An IPv6 client holds at least a /64, so it is one address to the Supabase session guard.
IPV6_PREFIX = 64

# Pairing counts one IPv6 /48 as one client: a routed /48 (free from tunnel brokers) holds 65,536
# /64s, and keyed by /64 it would multiply the guesses by that.
PAIRING_IPV6_PREFIX = 48

# --- AI provider calls (`yawmi.ai.quota`), D-118 amendment 2 -------------------------------------

# The daily quota of a non-owner user: AI requests (ask, deeper and the charged morning, weekly and
# closing calls) per window of the user's local day. The owner has none.
AI_USER_DAILY_REQUESTS = 3

# All non-owner users together: provider calls a UTC day (SEC-9). Per-user caps bound one account,
# but the public sign-up makes the bill the number of accounts, so one more cap bounds the sum.
AI_GLOBAL_DAILY_REQUESTS = 300

# The non-owner minute guard: charged requests in one `AI_MINUTE_WINDOW`.
AI_USER_PER_MINUTE = 2

# The owner's technical guard: every provider call of the owner in one `AI_MINUTE_WINDOW`.
AI_OWNER_PER_MINUTE = 10

# What "per minute" means, in seconds.
AI_MINUTE_WINDOW = 60.0

# The free first closing summary of each closed day (a non-owner).
AI_CLOSURE_FREE_PER_DAY = 1

# The free first morning insight of each day (a non-owner).
AI_INSIGHT_FREE_PER_DAY = 1

# Failures that may have been billed (a refusal, an invalid reply, a timeout) that are given back
# to one daily window; later ones count. Failures raised before anything is sent are always given
# back.
AI_USER_DAILY_BILLED_REFUNDS = 3

# -- row caps (owner decision D-118: 50 everywhere, milestones per goal, tasks open only) -------
MAX_HABITS = 50  # all habits, archived included
MAX_OPEN_TASKS = 50  # tasks neither done nor archived; done and archived ones pile up and are free
MAX_INDICATORS = 50  # one per habit or goal subject
MAX_FOCUS_PLANS = 50  # all plans, inactive included
MAX_HABIT_CATEGORIES = 50  # all categories, archived included
MAX_GOAL_CARDS = 50  # goals (cards); named GOAL_ apart from `ai.grounding.MAX_MILESTONES`
MAX_GOAL_MILESTONES_PER_CARD = 50  # per goal, not per account: a converted plan has 122 over ~40
MAX_CUSTOM_OUTCOMES = 50  # moved from `goals/local_store.py`, value unchanged
MAX_UPCOMING_APPOINTMENTS = 50  # live appointments not yet ended; past ones are free (V2-P10)

# -- the notes thread (V2-P7, D-158) ---------------------------------------------------------------
MAX_NOTE_CHARS = 2_000  # one note's text; the column CHECK of 0023 holds the same number
# per task or habit, deleted notes included (their row stays, blanked, so a replay cannot revive it)
MAX_NOTES_PER_ITEM = 500
# per person, all items, deleted notes included: 40 full threads; bounds one account's rows
MAX_NOTES_TOTAL = 20_000
NOTE_EDIT_HOURS = 24  # a note's text can be changed this long after it was written (server clock)

# -- paged lists ---------------------------------------------------------------------------------
# largest `limit`. The open tasks are capped (`MAX_OPEN_TASKS`), but since D-118 the done and
# archived ones have no row bound: only the event quota limits how fast they pile up. A full read
# therefore has no fixed number of requests; 2,000 rows a page keeps 20,000 rows within 10, half of
# Traefik's burst of 20 (`deploy/`), and the web waits out a 429 between pages (SEC-2 question 18).
LIST_PAGE_MAX = 2_000
# the web sends no `limit`, so it reads the fewest pages; a stale bundle still sees 2,000 rows
LIST_PAGE_DEFAULT = LIST_PAGE_MAX

# -- event pull ----------------------------------------------------------------------------------
PULL_LIMIT = 500  # moved from `routes/events.py`, value unchanged
# payload text of one `GET /v1/events` page as Postgres renders it; a page may pass it by one row
PULL_MAX_BYTES = 1 * 1024 * 1024
# longest plain-decimal rendering of one payload number (jsonb prints numeric without exponent):
# JS `0.1 + 0.2` is 19, `1e21` is 22, `Number.MAX_SAFE_INTEGER` is 16
MAX_PAYLOAD_NUMBER_CHARS = 40

# -- event intake quota (rolling window, retryable) ---------------------------------------------
EVENT_QUOTA_WINDOW = timedelta(hours=24)
MAX_EVENTS_PER_WINDOW = 20_000  # a device 30 days offline at a heavy 300 events a day sends 9,000
# stored payload bytes (`pg_column_size`) in the window: ten full batches of `MAX_BATCH` x 16 KiB
MAX_EVENT_BYTES_PER_WINDOW = 16 * 1024 * 1024
EVENT_QUOTA_RETRY_AFTER = 3600  # seconds, sent as `Retry-After` with the 429

# --- SEC-3: reminder pass and assembly -----------------------------------------------------------

# One user's whole tick per pass; the reminder window is ten minutes. A user over this is cut at
# its next `await`, so one account holds one slot for at most this long (moved from push/scheduler).
USER_BUDGET_SECONDS = 20.0

# Users ticked at once; the pool holds four connections (moved from push/scheduler).
MAX_CONCURRENT_USERS = 4

# Sends in flight for one user at once: a user may hold 100 subscriptions, and each send can wait
# 10 s (`push.sender.TIMEOUT`), so one after another would outlast the user budget.
PUSH_SEND_CONCURRENCY = 4

# Threads in the process that run goal and overview assembly off the event loop. More threads
# share one GIL and gain little, and each adds memory in a 384m container. Read once, when
# `yawmi.offload` is imported, so a change needs a restart.
ASSEMBLY_WORKERS = 2

# --- global rate limits and alerts (W16) --------------------------------------------------------

# Requests a minute per client address (in front of every route) and per verified user. Not below
# Traefik's 60/min with burst 20, which stays the first line; one uvicorn process per container, so
# each is per process. `YAWMI_RATE_IP_PER_MIN` and `YAWMI_RATE_USER_PER_MIN` change them.
RATE_IP_PER_MIN = 120
RATE_USER_PER_MIN = 120
RATE_WINDOW_SECONDS = 60.0

# Unhandled exceptions in a rolling five minutes that raise the `error_rate` alert.
ALERT_ERRORS_PER_5MIN = 20
