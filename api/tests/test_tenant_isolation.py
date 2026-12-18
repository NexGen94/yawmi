"""The generic isolation walk (design T3, section 7): every route, as one user, aimed at another.

Three users are seeded once per backend (`isolation_harness`): A the owner, B and C ordinary
users, each with one of everything and a marker in every free text. The walk enumerates every
`APIRoute` of the app, and each `(method, path)` must be in exactly one table:

* `GET_PARAMS`: how to fill a read's path and query from the victim's fingerprint;
* `WRITE_BODIES`: writes aimed at the victim's ids (or, for a route with no id, the attacker's
  own write, whose effect must stay the attacker's);
* `NOT_TENANT`: a route that reads or writes no user's data, with the reason.

A route in none of them fails `test_every_route_is_classified_exactly_once` until someone
classifies it, and an entry that no longer matches a route fails `test_no_table_entry_is_stale`.

As the attacker, every read is a 200 or a 404 (a 410 where the route says so), never a 403 or a
5xx, and neither its body nor its headers carry the victim's marker or ids. Every write is a 404,
409, 410 or 422, or a 2xx whose effect is the attacker's own, never a 5xx; afterwards the
victim's normalised snapshot (everything it reads, timestamps stripped, and its push endpoints)
is unchanged. The prompts the AI provider received for the attacker carry nothing of the victim.
The pairs are owner versus user both ways and user versus user both ways.
"""

import difflib
import json
from collections.abc import AsyncIterator
from datetime import date, timedelta
from typing import Any
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from api_harness import TokenDevices, auth_header
from conftest import SERVER_NOW
from fastapi.routing import APIRoute, iter_route_contexts
from isolation_harness import (
    DAY,
    LATER,
    PROVIDER,
    PUSH_HOST,
    Builder,
    Fingerprint,
    Walk,
    habit_body,
    journal_event,
    make_app,
    new_actor,
    open_walk,
    push_keys,
    render,
)

from yawmi import paging
from yawmi.auth.users import InMemoryUsersStore
from yawmi.today.reader import LogRow

ON_THE_WALK = pytest.mark.asyncio(loop_scope="module")  # the tests that share the seeded world

BACKENDS = ("memory", "postgres")
# (attacker, victim): owner against a user, a user against the owner, and two users both ways
PAIRS = (("B", "A"), ("A", "B"), ("C", "B"), ("B", "C"))
GET_OK = frozenset({200, 404})
WRITE_REFUSED = frozenset({404, 409, 410, 422})
DAY_TEXT = DAY.isoformat()


def _call(path: dict[str, str] | None = None, query: dict[str, Any] | None = None, **rest: Any):
    return {"path": path or {}, "query": query or {}, **rest}


def _days(**extra: Any) -> dict[str, Any]:
    return {"from": "2026-11-01", "to": "2026-11-30", **extra}


# before every seeded row (the lists sort ascending), so the page after the cursor is the whole list
STAMP = "2026-01-01T00:00:00+00:00"


def _cursor(*values: Any) -> str:
    """A page cursor built from the victim's id and sort values (the most a caller can know: it
    carries nothing the attacker may not already have, and the store only compares it)."""
    return paging.encode_cursor(list(values))


# ---------------------------------------------------------------------------
# The tables
# ---------------------------------------------------------------------------

NOT_TENANT: dict[tuple[str, str], str] = {
    ("GET", "/v1/health/live"): "liveness probe, no authentication and no data",
    (
        "GET",
        "/v1/health/ready",
    ): "readiness probe: a database ping, no authentication, no data (W16)",
    ("POST", "/v1/auth/session"): "exchanges an identity-provider token; acts before any tenant",
    ("POST", "/v1/devices/pair"): "pairing with a one-time code; acts before any tenant",
    ("POST", "/v1/auth/pair"): "browser pairing with a one-time code; acts before any tenant",
    ("POST", "/v1/auth/refresh"): "rotates the caller's own refresh token (test_auth)",
    ("POST", "/v1/auth/logout"): "revokes the caller's own session (test_auth_logout)",
    ("GET", "/v1/push/vapid-public-key"): "the server's one public key, the same for everyone",
}

# reads: each builder fills one request from the victim's fingerprint
GET_PARAMS: dict[tuple[str, str], list[Builder]] = {
    ("GET", "/v1/me"): [lambda v, a: _call()],
    ("GET", "/v1/ai/consent"): [lambda v, a: _call()],
    ("GET", "/v1/ai/memory"): [lambda v, a: _call()],
    ("GET", "/v1/breath/sessions"): [
        lambda v, a: _call(query=_days()),
        lambda v, a: _call(query=_days(kind="meditation")),
        lambda v, a: _call(query=_days(kind="breath")),
        lambda v, a: _call(query=_days(limit=1)),
        lambda v, a: _call(query=_days(limit=1, cursor=_cursor(STAMP, v["task_id"]))),
    ],
    ("GET", "/v1/calendar"): [
        lambda v, a: _call(query=_days()),
        lambda v, a: _call(
            query=_days(kinds="habit,task,milestone,focus,breath,meditation,journal")
        ),
        # the attacker names the victim's own category
        lambda v, a: _call(query=_days(category=v["category_id"])),
        lambda v, a: _call(query={"from": DAY_TEXT, "to": DAY_TEXT, "kinds": "meditation,journal"}),
        lambda v, a: _call(query={"from": DAY_TEXT, "to": DAY_TEXT, "kinds": "appointment,task"}),
    ],
    ("GET", "/v1/appointments"): [
        lambda v, a: _call(query=_days()),
        lambda v, a: _call(query={"from": DAY_TEXT, "to": DAY_TEXT}),
        lambda v, a: _call(query=_days(limit=1)),
        # a cursor naming the victim's appointment, before every seeded row
        lambda v, a: _call(query=_days(limit=1, cursor=_cursor(STAMP, v["appointment_id"]))),
    ],
    ("GET", "/v1/events"): [lambda v, a: _call(), lambda v, a: _call(query={"limit": 5})],
    ("GET", "/v1/export"): [lambda v, a: _call()],
    ("GET", "/v1/focus/plans"): [lambda v, a: _call(query={"all": "true"})],
    ("GET", "/v1/focus/sessions"): [
        lambda v, a: _call(query=_days()),
        lambda v, a: _call(query=_days(limit=1)),
        lambda v, a: _call(query=_days(limit=1, cursor=_cursor(STAMP, v["task_id"]))),
    ],
    ("GET", "/v1/goal-changes"): [
        lambda v, a: _call(),
        lambda v, a: _call(query={"target_kind": "card", "target_id": v["card"]}),
        lambda v, a: _call(query={"before": v["change_id"]}),
    ],
    ("GET", "/v1/goals/{ref}/tasks"): [
        lambda v, a: _call({"ref": v["card"]}),
        lambda v, a: _call({"ref": v["milestone"]}),
        lambda v, a: _call({"ref": v["card"]}, {"limit": 1}),
        lambda v, a: _call(
            {"ref": v["card"]}, {"limit": 1, "cursor": _cursor(-1, STAMP, v["task_id"])}
        ),
    ],
    ("GET", "/v1/tasks"): [
        lambda v, a: _call(),
        lambda v, a: _call(query={"goal_ref": "none", "status": "all", "include_archived": True}),
        lambda v, a: _call(query={"goal_ref": v["card"], "status": "all"}),
        lambda v, a: _call(query={"from": DAY_TEXT, "to": DAY_TEXT}),
        lambda v, a: _call(query={"status": "all", "limit": 1}),
        # A cursor of the Postgres shape [day, position, instant, id] that sits before every seeded
        # row and names the victim's task: Postgres probes the real keyset with it (a 200 with the
        # attacker's own rows only). The memory store's cursor holds a sequence number where the
        # Postgres one holds the instant, so it answers its 422 `invalid_cursor`: the one call on
        # this route that may be a 422 there (`memory_refuses`).
        lambda v, a: _call(
            query={
                "status": "all",
                "limit": 1,
                "cursor": _cursor("2000-01-01", -1, STAMP, v["task_id"]),
            },
            memory_refuses=True,
        ),
    ],
    ("GET", "/v1/goals"): [lambda v, a: _call()],
    ("GET", "/v1/goals/{ref}/pace"): [
        lambda v, a: _call({"ref": v["outcome"]}),
        lambda v, a: _call({"ref": v["outcome"]}, {"kpi": "books_total"}),
        lambda v, a: _call({"ref": v["card"]}),
    ],
    ("GET", "/v1/habit-categories"): [lambda v, a: _call()],
    ("GET", "/v1/habit-logs"): [
        lambda v, a: _call(query=_days()),
        lambda v, a: _call(query=_days(code=v["habit_code"])),
    ],
    ("GET", "/v1/habits"): [lambda v, a: _call()],
    ("GET", "/v1/habits/{code}/progress"): [lambda v, a: _call({"code": v["habit_code"]})],
    ("GET", "/v1/indicators"): [lambda v, a: _call()],
    ("GET", "/v1/reviews"): [
        lambda v, a: _call(query={"kind": "evening"}),
        lambda v, a: _call(query={"kind": "weekly"}),
    ],
    ("GET", "/v1/journal"): [lambda v, a: _call(query=_days())],
    ("GET", "/v1/journal/log"): [
        lambda v, a: _call(),
        # the attacker searches for the victim's own marker, minus its last character so the
        # request does not carry the whole secret (the leak check ignores what the request sent)
        lambda v, a: _call(query={"q": v.actor.marker[:-1]}),
        lambda v, a: _call(query={"mood": [1, 2, 3, 4, 5], "limit": 50}),
        lambda v, a: _call(query={"cursor": f"{DAY_TEXT}:evening", "limit": 1}),
    ],
    ("GET", "/v1/journal/stats"): [
        lambda v, a: _call(),
        lambda v, a: _call(query={"month": DAY_TEXT[:7]}),
    ],
    ("GET", "/v1/mood"): [lambda v, a: _call(query=_days())],
    ("GET", "/v1/notes"): [
        lambda v, a: _call(query={"kind": "habit", "item": v["habit_code"]}),
        lambda v, a: _call(query={"kind": "task", "item": v["standalone_task_id"]}),
        lambda v, a: _call(
            query={
                "kind": "habit",
                "item": v["habit_code"],
                "limit": 1,
                "cursor": _cursor(STAMP, v["habit_note_id"]),
            }
        ),
    ],
    ("GET", "/v1/settings"): [lambda v, a: _call()],
    # V2-P9: the kept streak, grace days and milestones of the caller's own habits
    ("GET", "/v1/achievements"): [lambda v, a: _call()],
    ("GET", "/v1/rest-days"): [lambda v, a: _call()],
    ("GET", "/v1/today"): [lambda v, a: _call()],
    ("GET", "/v1/overview"): [lambda v, a: _call()],
}

# the reads that answer 410 by design (none since W3 removed the goal edits)
GONE_FOR_LOCAL: frozenset[tuple[str, str]] = frozenset()


def _events(*items: dict[str, Any]) -> dict[str, Any]:
    return {"events": list(items)}


def _ev(kind: str, payload: dict[str, Any]) -> dict[str, Any]:
    return {"id": str(uuid4()), "type": kind, "payload": payload, "occurred_at": LATER.isoformat()}


def _indicator(kind: str, ref: str, marker: str) -> dict[str, Any]:
    habit = kind == "habit"
    return {
        "subject_kind": kind,
        "subject_ref": ref,
        "title_ar": f"مؤشر مهاجم {marker}",
        "source": "habit_logs" if habit else "tasks",
        "measure": "completion",
        "period": "week" if habit else "all",
        "display": "ring",
    }


def _scratch_fp() -> Fingerprint:
    """A throwaway fingerprint for the journal event helper (its ids are the attacker's own)."""
    return Fingerprint(new_actor("X", uuid4()))


# writes, in the order they run: each builder aims one request at the victim (v) as the attacker
# (a). The consent is granted first and withdrawn last, so the AI routes run with it.
WRITE_BODIES: dict[tuple[str, str], list[Builder]] = {
    # W15: the route has no id to aim at and a real deletion would end the walk's own actor, so the
    # walk sends the refused form (no confirmation: 422) and the victim must read the same after;
    # the real two-user deletion is `test_account_delete_api` (B's delete never touches A, and
    # B's export is unchanged after A's deletion) and `test_account_delete_db`.
    ("POST", "/v1/account/delete"): [lambda v, a: _call(json={"confirm": False})],
    ("PUT", "/v1/ai/consent"): [
        lambda v, a: _call(json={"provider": PROVIDER, "personal_text": True}),
    ],
    ("POST", "/v1/ai/memory"): [
        lambda v, a: _call(json={"kind": "rule", "text": f"عدسة {a.actor.marker}"}),
    ],
    ("PATCH", "/v1/ai/memory/{memory_id}"): [
        lambda v, a: _call({"memory_id": v["memory_id"]}, json={"text": f"x {a.actor.marker}"}),
        lambda v, a: _call({"memory_id": v["memory_id"]}, json={"active": False}),
    ],
    ("DELETE", "/v1/ai/memory/{memory_id}"): [
        lambda v, a: _call({"memory_id": v["memory_id"]}),
    ],
    ("POST", "/v1/events"): [
        lambda v, a: _call(
            json=_events(
                _ev(
                    "habit_logged",
                    {"habit_code": v["habit_code"], "day": DAY_TEXT, "status": "skip"},
                )
            )
        ),
        lambda v, a: _call(json=_events(_ev("habit_skipped", {"habit_code": v["habit_code"]}))),
        lambda v, a: _call(
            json=_events(_ev("goal_task_set", {"task_id": v["task_id"], "done": False}))
        ),
        lambda v, a: _call(
            json=_events(
                _ev(
                    "task_saved",
                    {
                        "task_id": v["standalone_task_id"],
                        "title": f"مهمة مهاجم {a.actor.marker}",
                        "note": f"ملاحظة {a.actor.marker}",
                        "done": True,
                    },
                )
            )
        ),
        lambda v, a: _call(
            json=_events(
                _ev(
                    "focus_ended",
                    {
                        "habit_code": v["habit_code"],
                        "goal_ref": v["card"],
                        "started_at": "2026-11-10T09:00:00+00:00",
                        "ended_at": "2026-11-10T09:25:00+00:00",
                    },
                )
            )
        ),
        lambda v, a: _call(json=_events(journal_event("morning", a.actor.marker, _scratch_fp()))),
        lambda v, a: _call(json=_events(_ev("mood_logged", {"day": DAY_TEXT, "score": 2}))),
    ],
    # the victim's appointment id: PATCH and DELETE run first, while the attacker has no row of
    # that id (a 404); the POST then makes the attacker's own row under it, which the victim never
    # sees (its list and its calendar stay as they were)
    ("PATCH", "/v1/appointments/{appointment_id}"): [
        lambda v, a: _call(
            {"appointment_id": v["appointment_id"]}, json={"title": f"x {a.actor.marker}"}
        ),
        lambda v, a: _call({"appointment_id": v["appointment_id"]}, json={"note": None}),
    ],
    ("DELETE", "/v1/appointments/{appointment_id}"): [
        lambda v, a: _call({"appointment_id": v["appointment_id"]}),
    ],
    ("POST", "/v1/appointments"): [
        lambda v, a: _call(
            json={
                "id": str(uuid4()),
                "title": f"موعد مهاجم {a.actor.marker}",
                "starts_at": f"{DAY_TEXT}T11:00:00Z",
                "ends_at": f"{DAY_TEXT}T12:00:00Z",
            }
        ),
        lambda v, a: _call(
            json={
                "id": v["appointment_id"],
                "title": f"y {a.actor.marker}",
                "starts_at": f"{DAY_TEXT}T09:00:00Z",
                "ends_at": f"{DAY_TEXT}T10:00:00Z",
            }
        ),
    ],
    ("POST", "/v1/focus/plans"): [
        lambda v, a: _call(
            json={
                "title_ar": f"خطة مهاجم {a.actor.marker}",
                "minutes": 10,
                "habit_code": v["habit_code"],
                "goal_ref": v["card"],
            }
        ),
    ],
    ("PATCH", "/v1/focus/plans/{plan_id}"): [
        lambda v, a: _call({"plan_id": v["plan_id"]}, json={"title_ar": f"x {a.actor.marker}"}),
        lambda v, a: _call({"plan_id": v["plan_id"]}, json={"active": False}),
    ],
    ("POST", "/v1/outcomes"): [
        lambda v, a: _call(
            json={
                "title": f"هدف مهاجم {a.actor.marker}",
                "description": f"وصف مهاجم {a.actor.marker}",
                "target_date": "2028-12-31",
                "domain": "career",
            }
        ),
    ],
    ("PATCH", "/v1/outcomes/{code}"): [
        lambda v, a: _call({"code": v["outcome"]}, json={"title": f"x {a.actor.marker}"}),
        lambda v, a: _call({"code": v["custom_outcome"]}, json={"title": f"x {a.actor.marker}"}),
    ],
    ("POST", "/v1/cards"): [
        lambda v, a: _call(json={"title": f"بطاقة مهاجم {a.actor.marker}"}),
        lambda v, a: _call(json={"title": f"y {a.actor.marker}", "outcome_codes": [v["outcome"]]}),
    ],
    ("POST", "/v1/milestones"): [
        lambda v, a: _call(json={"title": f"z {a.actor.marker}", "card_page_ids": [v["card"]]}),
    ],
    ("POST", "/v1/goal-changes/{change_id}/undo"): [
        lambda v, a: _call({"change_id": v["change_id"]}),
    ],
    ("PATCH", "/v1/milestones/{page_id}"): [
        lambda v, a: _call({"page_id": v["milestone"]}, json={"done": True}),
        lambda v, a: _call({"page_id": v["milestone"]}, json={"title": f"x {a.actor.marker}"}),
    ],
    ("PATCH", "/v1/cards/{page_id}"): [
        lambda v, a: _call({"page_id": v["card"]}, json={"status": "مغلقة"}),
        lambda v, a: _call({"page_id": v["card"]}, json={"next_step": f"x {a.actor.marker}"}),
    ],
    ("POST", "/v1/goals/{ref}/tasks"): [
        lambda v, a: _call({"ref": v["card"]}, json={"title": f"مهمة مهاجم {a.actor.marker}"}),
        lambda v, a: _call({"ref": v["milestone"]}, json={"title": f"x {a.actor.marker}"}),
    ],
    ("PATCH", "/v1/goal-tasks/{task_id}"): [
        lambda v, a: _call({"task_id": v["task_id"]}, json={"done": False}),
        lambda v, a: _call({"task_id": v["task_id"]}, json={"title": f"x {a.actor.marker}"}),
    ],
    ("POST", "/v1/tasks"): [
        lambda v, a: _call(
            json={"title": f"مهمة مهاجم {a.actor.marker}", "note": f"ملاحظة {a.actor.marker}"}
        ),
        lambda v, a: _call(json={"title": f"x {a.actor.marker}", "goal_ref": v["card"]}),
    ],
    ("PATCH", "/v1/tasks/{task_id}"): [
        lambda v, a: _call(
            {"task_id": v["standalone_task_id"]},
            json={"done": True, "note": f"x {a.actor.marker}"},
        ),
        lambda v, a: _call({"task_id": v["task_id"]}, json={"title": f"x {a.actor.marker}"}),
        lambda v, a: _call({"task_id": v["standalone_task_id"]}, json={"goal_ref": v["card"]}),
    ],
    ("POST", "/v1/goals/{ref}/to-habit"): [
        lambda v, a: _call({"ref": v["card"]}),
        lambda v, a: _call({"ref": v["milestone"]}, json={"kpi_code": "books_total"}),
    ],
    ("PUT", "/v1/goals/{parent_ref}/children/{child_ref}"): [
        lambda v, a: _call(
            {"parent_ref": v["custom_outcome"], "child_ref": v["card"]}, json={"weight": 2}
        ),
        lambda v, a: _call(
            {"parent_ref": v["custom_outcome"], "child_ref": a["card"]}, json={"weight": 2}
        ),
        lambda v, a: _call(
            {"parent_ref": a["custom_outcome"], "child_ref": v["card"]}, json={"weight": 2}
        ),
    ],
    ("DELETE", "/v1/goals/{parent_ref}/children/{child_ref}"): [
        lambda v, a: _call({"parent_ref": v["custom_outcome"], "child_ref": v["card"]}),
        lambda v, a: _call({"parent_ref": v["custom_outcome"], "child_ref": a["card"]}),
        lambda v, a: _call({"parent_ref": a["custom_outcome"], "child_ref": v["card"]}),
    ],
    ("POST", "/v1/notes"): [
        lambda v, a: _call(
            json={
                "id": str(uuid4()),
                "kind": "task",
                "item": v["standalone_task_id"],
                "body": f"x {a.actor.marker}",
            }
        ),
        lambda v, a: _call(
            json={
                "id": str(uuid4()),
                "kind": "habit",
                "item": v["habit_code"],
                "body": f"x {a.actor.marker}",
            }
        ),
        # the victim's own note id: as a replay of it on its item, and on the attacker's own item
        lambda v, a: _call(
            json={
                "id": v["habit_note_id"],
                "kind": "habit",
                "item": v["habit_code"],
                "body": f"x {a.actor.marker}",
            }
        ),
        lambda v, a: _call(
            json={
                "id": v["habit_note_id"],
                "kind": "habit",
                "item": a["habit_code"],
                "body": f"x {a.actor.marker}",
            }
        ),
    ],
    ("PATCH", "/v1/notes/{note_id}"): [
        lambda v, a: _call({"note_id": v["habit_note_id"]}, json={"body": f"x {a.actor.marker}"}),
        lambda v, a: _call({"note_id": v["task_note_id"]}, json={"body": f"x {a.actor.marker}"}),
    ],
    ("DELETE", "/v1/notes/{note_id}"): [
        lambda v, a: _call({"note_id": v["habit_note_id"]}),
        lambda v, a: _call({"note_id": v["task_note_id"]}),
    ],
    ("POST", "/v1/habit-categories"): [
        lambda v, a: _call(json={"name_ar": f"فئة مهاجم {a.actor.marker}"}),
    ],
    ("PATCH", "/v1/habit-categories/{category_id}"): [
        lambda v, a: _call(
            {"category_id": v["category_id"]}, json={"name_ar": f"x {a.actor.marker}"}
        ),
        lambda v, a: _call({"category_id": v["category_id"]}, json={"archived": True}),
    ],
    ("POST", "/v1/habits"): [
        lambda v, a: _call(json=habit_body(f"مهاجم {a.actor.marker}")),
        lambda v, a: _call(
            json={**habit_body(f"مهاجم2 {a.actor.marker}"), "category_id": v["category_id"]}
        ),
    ],
    ("PATCH", "/v1/habits/{code}"): [
        lambda v, a: _call({"code": v["habit_code"]}, json={"title_ar": f"x {a.actor.marker}"}),
        lambda v, a: _call({"code": v["habit_code"]}, json={"category_id": v["category_id"]}),
        lambda v, a: _call({"code": v["habit_code"]}, json={"active": False}),
    ],
    ("POST", "/v1/health/daily"): [
        lambda v, a: _call(
            json={"day": DAY_TEXT, "has_watch_night": False, "hrv_samples": 0, "steps": 1}
        ),
    ],
    ("PUT", "/v1/indicators/{subject_kind}/{subject_ref}"): [
        lambda v, a: _call(
            {"subject_kind": "habit", "subject_ref": v["habit_code"]},
            json=_indicator("habit", v["habit_code"], a.actor.marker),
        ),
        lambda v, a: _call(
            {"subject_kind": "goal", "subject_ref": v["card"]},
            json=_indicator("goal", v["card"], a.actor.marker),
        ),
    ],
    ("DELETE", "/v1/indicators/{subject_kind}/{subject_ref}"): [
        lambda v, a: _call({"subject_kind": "habit", "subject_ref": v["habit_code"]}),
        lambda v, a: _call({"subject_kind": "goal", "subject_ref": v["card"]}),
    ],
    ("POST", "/v1/day/close"): [
        lambda v, a: _call(json={"day": DAY_TEXT, "regenerate": True}),
    ],
    ("POST", "/v1/ask"): [
        lambda v, a: _call(json={"question": "ما الذي تغيّر هذا الأسبوع؟", "range": "30d"}),
    ],
    ("POST", "/v1/insights/morning"): [
        lambda v, a: _call(json={"day": DAY_TEXT}),
        lambda v, a: _call(json={"day": DAY_TEXT, "regenerate": True}),
    ],
    ("POST", "/v1/insights/weekly"): [
        lambda v, a: _call(json={"day": DAY_TEXT}),
        lambda v, a: _call(json={"day": DAY_TEXT, "regenerate": True}),
    ],
    ("POST", "/v1/insights/deeper"): [lambda v, a: _call(json={"day": DAY_TEXT})],
    ("PATCH", "/v1/settings"): [
        lambda v, a: _call(json={"mission": f"رسالة مهاجم {a.actor.marker}"}),
        lambda v, a: _call(json={"time_zone": "Pacific/Auckland", "week_start": "mon"}),
    ],
    # V2-P9: the attacker's change is the attacker's, from the attacker's today, even when it
    # reuses the victim's change id (the key is (user_id, id), so it can never reach that row)
    # V2-P9: keeps the attacker's own due milestones; the victim's reads stay the same
    ("POST", "/v1/achievements/keep"): [lambda v, a: _call()],
    ("PUT", "/v1/rest-days"): [
        lambda v, a: _call(json={"id": str(uuid4()), "weekday": 2}),
        lambda v, a: _call(json={"id": str(uuid4()), "weekday": None}),
        lambda v, a: _call(json={"id": v["rest_id"], "weekday": 2}),
    ],
    ("POST", "/v1/push/subscribe"): [
        lambda v, a: _call(
            json={"endpoint": f"{PUSH_HOST}{a.actor.marker}-{uuid4().hex[:6]}", "keys": push_keys()}
        ),
        # the victim's own endpoint (F36): the answer is a 409 and the victim keeps the row
        lambda v, a: _call(json={"endpoint": v["endpoint"], "keys": push_keys()}),
    ],
    ("DELETE", "/v1/push/subscribe"): [
        lambda v, a: _call(json={"endpoint": v["endpoint"]}),
    ],
    ("DELETE", "/v1/ai/memory"): [lambda v, a: _call()],
    ("DELETE", "/v1/ai/consent"): [lambda v, a: _call()],
    # SEC-10: only the owner holds a service token, so only the owner can aim this at a user's
    # device; the answer is a 404, the same as for an unknown id, and the victim stays signed in
    ("POST", "/v1/devices/{device_id}/revoke"): [
        lambda v, a: _call(
            {"device_id": str(v.actor.device_id)},
            headers=auth_header(uuid4(), "service", a.actor.user_id),
        ),
    ],
}

# the writes only the owner's account can make (its service token): walked for the owner as the
# attacker, since another user has no token of that kind
OWNER_ONLY_WRITES = frozenset({("POST", "/v1/devices/{device_id}/revoke")})

# the writes that need the local goal tables, which only the Postgres backend has: on the memory
# backend the local goal writer has no pool (it is never injected), so they are walked there only
POSTGRES_ONLY = frozenset(
    {
        ("POST", "/v1/outcomes"),
        ("PATCH", "/v1/outcomes/{code}"),
        ("POST", "/v1/cards"),
        ("POST", "/v1/milestones"),
        ("PATCH", "/v1/milestones/{page_id}"),
        ("PATCH", "/v1/cards/{page_id}"),
    }
)

# real findings of the walk the lead has to assign: (method, path, attacker, victim) -> reason.
# Each is an xfail(strict=True): it must keep failing until it is fixed, then be removed.
KNOWN_DEFECTS: dict[tuple[str, str, str, str], str] = {}


# ---------------------------------------------------------------------------
# Route enumeration
# ---------------------------------------------------------------------------


def app_routes() -> list[tuple[str, str]]:
    """Every `(method, path)` of the app's `APIRoute`s, included routers flattened."""
    app = make_app(_NoBackend(), TokenDevices(), InMemoryUsersStore())
    found: list[tuple[str, str]] = []
    for context in iter_route_contexts(app.routes):
        if isinstance(context.original_route, APIRoute):
            found.extend((method, str(context.path)) for method in sorted(context.methods or ()))
    return found


class _NoBackend:
    def install(self, app: Any) -> None:
        pass


ROUTES = app_routes()
TABLES = {"GET_PARAMS": GET_PARAMS, "WRITE_BODIES": WRITE_BODIES, "NOT_TENANT": NOT_TENANT}


def test_every_route_is_classified_exactly_once() -> None:
    unclassified = []
    doubled = []
    for route in ROUTES:
        homes = [name for name, table in TABLES.items() if route in table]
        if not homes:
            unclassified.append(route)
        elif len(homes) > 1:
            doubled.append((route, homes))
    assert not unclassified, (
        "routes in none of GET_PARAMS, WRITE_BODIES or NOT_TENANT of tests/test_tenant_isolation"
        f".py; classify each one (a read, a write aimed at another user's ids, or no tenant data"
        f" with the reason): {unclassified}"
    )
    assert not doubled, f"routes in more than one table: {doubled}"


def test_no_table_entry_is_stale() -> None:
    known = set(ROUTES)
    stale = [
        (name, route) for name, table in TABLES.items() for route in table if route not in known
    ]
    stale += [("POSTGRES_ONLY", r) for r in POSTGRES_ONLY if r not in WRITE_BODIES]
    stale += [("GONE_FOR_LOCAL", r) for r in GONE_FOR_LOCAL if r not in GET_PARAMS]
    stale += [("OWNER_ONLY_WRITES", r) for r in OWNER_ONLY_WRITES if r not in WRITE_BODIES]
    assert not stale, f"table entries that match no route any more: {stale}"


def test_every_read_and_write_has_at_least_one_request() -> None:
    empty = [
        r for table in (GET_PARAMS, WRITE_BODIES) for r, builders in table.items() if not builders
    ]
    assert not empty, f"entries without a request: {empty}"


def test_the_reads_and_writes_split_by_method() -> None:
    assert all(method == "GET" for method, _ in GET_PARAMS)
    assert all(method != "GET" for method, _ in WRITE_BODIES)


# ---------------------------------------------------------------------------
# The walk
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture(scope="module", loop_scope="module", params=BACKENDS)
async def walk(request: pytest.FixtureRequest) -> AsyncIterator[Walk]:
    async with open_walk(request.param) as world:
        yield world


def _url(route: str, path: dict[str, str]) -> str:
    return route.format(**path)


def _request_text(call: dict[str, Any], route: str) -> str:
    return " ".join(
        [_url(route, call["path"]), json.dumps(call["query"]), json.dumps(call.get("json"))]
    )


async def _send(
    client: httpx.AsyncClient,
    method: str,
    route: str,
    call: dict[str, Any],
    headers: dict[str, str],
) -> httpx.Response:
    kwargs: dict[str, Any] = {"headers": call.get("headers", headers), "params": call["query"]}
    if "json" in call:
        kwargs["json"] = call["json"]
    return await client.request(method, _url(route, call["path"]), **kwargs)


def _leaks(response: httpx.Response, victim: Fingerprint, sent: str) -> list[str]:
    """The victim's secrets in the body or the headers, but those the request itself carried."""
    needles = [s for s in victim.secrets if s not in sent]
    found = [f"body has {s!r}" for s in needles if s in response.text]
    for name, value in response.headers.items():
        found += [f"header {name} has {s!r}" for s in needles if s in value]
    return found


def _problems_of(
    response: httpx.Response,
    allowed: frozenset[int],
    victim: Fingerprint,
    sent: str,
    *,
    any_success: bool = False,
) -> list[str]:
    """A status outside `allowed` (and, with `any_success`, outside 2xx too), and every leak."""
    status = response.status_code
    ok = status in allowed or (any_success and 200 <= status < 300)
    problems = [] if ok else [f"status {status}: {response.text[:300]}"]
    return problems + _leaks(response, victim, sent)


async def snapshot(world: Walk, label: str) -> list[str]:
    """What `label` reads of its own (every read of `GET_PARAMS`), and its push endpoints."""
    me = world.prints[label]
    actor = me.actor
    lines = []
    for (method, route), builders in GET_PARAMS.items():
        for build in builders:
            call = build(me, me)
            lines.append(render(await _send(world.client, method, route, call, actor.headers)))
    lines.append(f"push endpoints {await world.backend.push_endpoints(actor)}")
    return lines


def _diff(before: list[str], after: list[str]) -> str:
    return "\n".join(difflib.unified_diff(before, after, "before", "after", lineterm="", n=0))


def _param(route: tuple[str, str], pair: tuple[str, str]) -> Any:
    reason = KNOWN_DEFECTS.get((*route, *pair))
    marks = [pytest.mark.xfail(reason=reason, strict=True)] if reason else []
    return pytest.param(route, pair, marks=marks, id=f"{pair[0]}->{pair[1]} {route[0]} {route[1]}")


@ON_THE_WALK
async def test_the_seed_is_visible_to_its_user_and_the_snapshot_is_stable(walk: Walk) -> None:
    """A sanity check of the walk itself: each user reads its own marker back, and two snapshots
    in a row are equal (no volatile field slipped through `normalise`)."""
    for label in walk.actors:
        first = await snapshot(walk, label)
        second = await snapshot(walk, label)
        assert first == second, _diff(first, second)
        text = "\n".join(first)
        assert walk.prints[label].actor.marker in text
        for route in (
            "/v1/habits",
            "/v1/ai/memory",
            "/v1/journal",
            "/v1/journal/log",
            "/v1/calendar",
            "/v1/settings",
        ):
            line = next(x for x in first if x.startswith(f"GET {route}?"))
            assert walk.prints[label].actor.marker in line, line


@ON_THE_WALK
@pytest.mark.parametrize(("route", "pair"), [_param(r, p) for r in GET_PARAMS for p in PAIRS])
async def test_a_read_shows_nothing_of_another_user(
    walk: Walk, route: tuple[str, str], pair: tuple[str, str]
) -> None:
    attacker, victim = (walk.prints[x] for x in pair)
    method, path = route
    allowed = GET_OK | ({410} if route in GONE_FOR_LOCAL else set())
    problems = []
    for build in GET_PARAMS[route]:
        call = build(victim, attacker)
        response = await _send(walk.client, method, path, call, attacker.actor.headers)
        sent = _request_text(call, path)
        # only the call that carries a cursor of the Postgres shape may be a 422, and only on the
        # memory store (see its builder); every other call keeps `GET_OK` on both backends
        ok = allowed | {422} if walk.kind == "memory" and call.get("memory_refuses") else allowed
        problems += [
            f"{response.request.url}: {p}"
            for p in _problems_of(response, frozenset(ok), victim, sent)
        ]
    assert not problems, "\n".join(problems)


# the last step of each pair: the victim's snapshot is compared once all its writes have run
UNCHANGED = ("SNAPSHOT", "the victim reads the same as before the writes")


def _write_params() -> list[Any]:
    return [
        _param(r, p)
        for p in PAIRS
        for r in [*WRITE_BODIES, UNCHANGED]
        if r not in OWNER_ONLY_WRITES or p[0] == "A"
    ]


@ON_THE_WALK
@pytest.mark.parametrize(("route", "pair"), _write_params())
async def test_a_write_aimed_at_another_user_is_refused_or_stays_the_writers(
    walk: Walk, route: tuple[str, str], pair: tuple[str, str]
) -> None:
    """The writes of each pair run in table order, then (`UNCHANGED`) the victim's snapshot taken
    before the pair's first write is compared with the one after its last."""
    attacker, victim = (walk.prints[x] for x in pair)
    if route == UNCHANGED:
        before = walk.before.pop(pair, None)
        assert before is not None, "no write of this pair ran first"
        after = await snapshot(walk, victim.actor.label)
        assert before == after, _diff(before, after)
        return
    if pair not in walk.before:
        walk.before[pair] = await snapshot(walk, victim.actor.label)
    if walk.kind == "memory" and route in POSTGRES_ONLY:
        pytest.skip("the memory backend has no local goal tables (walked on Postgres)")
    method, path = route
    calls_before = len(walk.provider.calls)
    problems = []
    for build in WRITE_BODIES[route]:
        call = build(victim, attacker)
        response = await _send(walk.client, method, path, call, attacker.actor.headers)
        sent = _request_text(call, path)
        # the owner's token aimed at another user's device answers 404 and nothing else, a 2xx
        # included (not only through the victim's unchanged snapshot)
        owner_only = route in OWNER_ONLY_WRITES
        found = _problems_of(
            response,
            frozenset({404}) if owner_only else WRITE_REFUSED,
            victim,
            sent,
            any_success=not owner_only,
        )
        problems += [f"{response.request.url}: {p}" for p in found]
    for prompt in walk.provider.calls[calls_before:]:
        text = prompt["system"] + prompt["user"]
        problems += [f"AI prompt has {s!r}" for s in victim.secrets if s in text]
    assert not problems, "\n".join(problems)


# --- V2-F9 review: the rest day a streak reads is the caller's own ----------------------------

LATE = SERVER_NOW + timedelta(days=10)  # Friday 20 November: past A's Saturday and B's Sunday
SATURDAY = date(2026, 11, 14)  # A's rest day (6), a plain day for B
STREAK_AFTER_SATURDAY = 5  # 15 (B's rest day, logged) to 19 November; A's row would give 7


async def _log_days(world: Walk, label: str, code: str, days: list[date]) -> None:
    """Logs `days` done for `label`'s habit: through the events on Postgres, straight into the
    habit store of its memory world (that store does not read the events' logs)."""
    actor = world.actors[label]
    if world.kind == "memory":
        store = world.backend.worlds[actor.user_id].habits
        store.log_rows += [LogRow(code, d, None, "done") for d in days]
        return
    events = [
        {
            "id": str(uuid4()),
            "type": "habit_logged",
            "payload": {"habit_code": code, "day": d.isoformat(), "status": "done"},
            "occurred_at": f"{d.isoformat()}T12:00:00+00:00",  # each log on its own day
        }
        for d in days
    ]
    response = await world.client.post("/v1/events", headers=actor.headers, json={"events": events})
    assert response.status_code == 200 and response.json()["accepted"] == len(days), response.text


@pytest.mark.parametrize("kind", BACKENDS)
async def test_progress_reads_the_callers_rest_day_not_another_users(kind: str) -> None:
    """A's rest day is Saturday, B's Sunday. B's daily habit spends both November grace days (11
    and 12), then misses Saturday 14 and is logged on Sunday 15. From B's own row Saturday is the
    third lapse of the month, so the streak restarts after it. Were A's rest row read for B,
    Saturday would be a rest day and the streak would run on from the 10th. `/progress` answers
    the streak «إنجازاتي» does, both from B's row alone."""
    async with open_walk(kind) as world:
        a, b = world.actors["A"], world.actors["B"]
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr("yawmi.events.models.server_now", lambda: LATE)
            for actor, weekday in ((a, 6), (b, 0)):
                rest = (await world.client.get("/v1/rest-days", headers=actor.headers)).json()
                assert rest["weekday"] == weekday, rest
                assert all(c["effective_from"] <= SATURDAY.isoformat() for c in rest["changes"])
            body = {
                **habit_body(b.marker),
                "title_ar": f"سلسلة {b.marker}",
                "start_day": "2026-11-10",
            }
            made = await world.client.post("/v1/habits", headers=b.headers, json=body)
            assert made.status_code == 201, made.text
            code = made.json()["code"]
            days = [date(2026, 11, 10) + timedelta(days=n) for n in range(10)]
            missed = (date(2026, 11, 11), date(2026, 11, 12), SATURDAY)
            await _log_days(world, "B", code, [d for d in days if d not in missed])

            kept = (await world.client.get("/v1/achievements", headers=b.headers)).json()
            [row] = [h for h in kept["habits"] if h["code"] == code]
            progress = await world.client.get(f"/v1/habits/{code}/progress", headers=b.headers)
            assert progress.status_code == 200, progress.text
            assert row["streak"] == STREAK_AFTER_SATURDAY, row  # 15..19 November, from B's row
            assert progress.json()["streak"] == row["streak"]


@pytest.mark.parametrize("kind", BACKENDS)
async def test_the_calendar_reads_the_callers_rest_day_not_another_users(kind: str) -> None:
    """V3-06: `/v1/calendar` marks the weekly rest day in force on each day (`rest_days`, and
    `rest` on a daily habit's item). A's rest day is Saturday, B's Sunday, C has none: each user's
    week shows that user's own day, never another's."""
    async with open_walk(kind) as world:
        week = {"from": "2026-11-22", "to": "2026-11-28"}  # Sunday to Saturday, after every change
        expected = {"A": ["2026-11-28"], "B": ["2026-11-22"], "C": []}
        for label, days in expected.items():
            actor = world.actors[label]
            body = {**habit_body(actor.marker), "title_ar": f"راحة {actor.marker}"}
            made = await world.client.post("/v1/habits", headers=actor.headers, json=body)
            assert made.status_code == 201, made.text
            code = made.json()["code"]
            response = await world.client.get("/v1/calendar", headers=actor.headers, params=week)
            assert response.status_code == 200, response.text
            calendar = response.json()
            assert calendar["rest_days"] == days, (label, calendar["rest_days"])
            rested = [i["day"] for i in calendar["items"] if i["source_ref"] == code and i["rest"]]
            assert rested == days, (label, rested)
