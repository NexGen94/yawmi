"""Every size, count and time cap of the server edge, in one place (D-115).

This module imports nothing from the app, so any module can import it without a cycle. SEC-2
adds its per-user caps here too.

Serialization assumption. The body caps below assume UTF-8 JSON with no escaping of non-ASCII
characters or of `/`, as the web writes it (`JSON.stringify`) and as `MAX_PAYLOAD_BYTES` is
measured (`json.dumps(payload, ensure_ascii=False)`). A client that escapes (Python's
`json.dumps` default, Swift's `JSONEncoder` without `.withoutEscapingSlashes`) writes up to
three times as many bytes for Arabic text, and can exceed the events cap with a batch the
server would otherwise accept. No margin is added for it: a real one would triple the events
cap and the in-flight budget, which is what the budget exists to keep small.
"""

# --- AI provider calls (`yawmi.ai.quota`), D-118 amendment 2 -------------------------------------

# The daily quota of a non-owner user: AI requests (ask, deeper and the charged morning, weekly and
# closing calls) per window of the user's local day. The owner has none.
AI_USER_DAILY_REQUESTS = 3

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
