"""One row in each owned table for a given user, for the tests that ask "does this user own data?".

`seed_row(pool, table, user_id)` inserts the row for `table` as `user_id`. `pool` must be a
superuser's: the row is written with `session_replication_role = replica` (foreign-key triggers
off), so no parent row of another table is needed, and it is committed (the caller deletes the
user's rows afterwards). Every table of
`yawmi.auth.users.OWNED_TABLES` has an entry; a test keeps `SEED` equal to it.
"""

import json
import uuid
from datetime import UTC, date, datetime
from typing import Any

import asyncpg

NOW = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)
DAY = date(2026, 11, 20)


def _id() -> uuid.UUID:
    return uuid.uuid4()


# `$1` is always the user; the rest are the table's own columns.
SEED: dict[str, tuple[str, tuple[Any, ...]]] = {
    "events": (
        (
            "INSERT INTO yawmi.events (user_id, id, device_id, type, payload, occurred_at)"
            " VALUES ($1, $2, $3, 'habit_logged', '{}', $4)"
        ),
        (_id(), _id(), NOW),
    ),
    "habits": (
        (
            "INSERT INTO yawmi.habits (user_id, code, title_ar, kind, target_per_period, period,"
            " start_day, created_by, outcome) VALUES ($1, 'h1', 'ع', 'boolean', 1, 'day', $2,"
            " 'user', 'G-00000001')"
        ),
        (DAY,),
    ),
    "habit_categories": (
        "INSERT INTO yawmi.habit_categories (user_id, id, name_ar) VALUES ($1, $2, 'فئة')",
        (_id(),),
    ),
    "habit_reminders": (
        (
            "INSERT INTO yawmi.habit_reminders (user_id, id, habit_code, at_time)"
            " VALUES ($1, $2, 'h1', '07:00')"
        ),
        (_id(),),
    ),
    "habit_logs": (
        (
            "INSERT INTO yawmi.habit_logs (user_id, id, habit_code, day, status, source, event_id,"
            " logged_at) VALUES ($1, $2, 'h1', $3, 'done', 'web', $4, $5)"
        ),
        (_id(), DAY, _id(), NOW),
    ),
    "push_subscriptions": (
        (
            "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
            " VALUES ($1, 'https://push.example/e', $2, 'k', 'a')"
        ),
        (_id(),),
    ),
    "reminder_sends": (
        "INSERT INTO yawmi.reminder_sends (user_id, reminder_id, day) VALUES ($1, $2, $3)",
        (_id(), DAY),
    ),
    "daily_metrics": (
        "INSERT INTO yawmi.daily_metrics (user_id, day, steps) VALUES ($1, $2, 1000)",
        (DAY,),
    ),
    "focus_sessions": (
        (
            "INSERT INTO yawmi.focus_sessions (user_id, id, device_id, habit_code, day, started_at,"
            " event_id) VALUES ($1, $2, $3, 'h1', $4, $5, $6)"
        ),
        (_id(), _id(), DAY, NOW, _id()),
    ),
    "breath_sessions": (
        (
            "INSERT INTO yawmi.breath_sessions (user_id, id, device_id, day, started_at, pattern,"
            " event_id) VALUES ($1, $2, $3, $4, $5, 'slow', $6)"
        ),
        (_id(), _id(), DAY, NOW, _id()),
    ),
    "ai_insights": (
        (
            "INSERT INTO yawmi.ai_insights (user_id, id, kind, day, provider, model, request_hash,"
            " lines) VALUES ($1, $2, 'day_close', $3, 'p', 'm', 'h', $4)"
        ),
        (_id(), DAY, json.dumps(["س"])),
    ),
    "user_settings": (
        "INSERT INTO yawmi.user_settings (user_id, key, value) VALUES ($1, 'k', '1')",
        (),
    ),
    "ai_consents": (
        (
            "INSERT INTO yawmi.ai_consents (user_id, provider, granted_at, device_id)"
            " VALUES ($1, 'anthropic', $2, $3)"
        ),
        (NOW, _id()),
    ),
    "ai_memory": (
        "INSERT INTO yawmi.ai_memory (user_id, id, kind, text) VALUES ($1, $2, 'note', 'ملاحظة')",
        (_id(),),
    ),
    "journal_entries": (
        (
            "INSERT INTO yawmi.journal_entries (user_id, day, part, answers, event_id, logged_at)"
            " VALUES ($1, $2, 'morning', '{}', $3, $4)"
        ),
        (DAY, _id(), NOW),
    ),
    "mood_logs": (
        "INSERT INTO yawmi.mood_logs (user_id, day, score, logged_at) VALUES ($1, $2, 3, $3)",
        (DAY, NOW),
    ),
    "goal_tasks": (
        "INSERT INTO yawmi.goal_tasks (user_id, id, goal_ref, title) VALUES ($1, $2, 'G-00000001', 'مهمة')",
        (_id(),),
    ),
    "indicators": (
        (
            "INSERT INTO yawmi.indicators (user_id, id, subject_kind, subject_ref, source, measure,"
            " period, display) VALUES ($1, $2, 'habit', 'h1', 'habit_logs', 'completion', 'week',"
            " 'ring')"
        ),
        (_id(),),
    ),
    "focus_plans": (
        (
            "INSERT INTO yawmi.focus_plans (user_id, id, title_ar, minutes, habit_code)"
            " VALUES ($1, $2, 'خطة', 25, 'h1')"
        ),
        (_id(),),
    ),
    "notice_sends": (
        "INSERT INTO yawmi.notice_sends (user_id, kind, ref, day) VALUES ($1, 'k', 'r', $2)",
        (DAY,),
    ),
    "outcomes": (
        (
            "INSERT INTO yawmi.outcomes (user_id, code, title, track, target_date, acceptance,"
            " external_id) VALUES ($1, 'G-00000001', 't', 'tr', $2, 'a', $3)"
        ),
        (date(2035, 12, 31), "n-o1"),
    ),
    "cycles": (
        (
            "INSERT INTO yawmi.cycles (user_id, cycle_no, stage_no, start_date, end_date,"
            " review_start, review_end, theme, gate) VALUES ($1, 1, 1, $2, $2, $2, $2, 't', 'g')"
        ),
        (DAY,),
    ),
    "cards": (
        "INSERT INTO yawmi.cards (user_id, id, title, external_id) VALUES ($1, $2, 'بطاقة', $3)",
        (_id(), "n-c1"),
    ),
    "card_outcomes": (
        "INSERT INTO yawmi.card_outcomes (user_id, card_id, outcome) VALUES ($1, $2, 'G-00000001')",
        (_id(),),
    ),
    "milestones": (
        (
            "INSERT INTO yawmi.milestones (user_id, id, title, outcome, cycle_no, external_id)"
            " VALUES ($1, $2, 'محطة', 'G-00000001', 1, $3)"
        ),
        (_id(), "n-m1"),
    ),
    "milestone_cards": (
        "INSERT INTO yawmi.milestone_cards (user_id, milestone_id, card_id) VALUES ($1, $2, $3)",
        (_id(), _id()),
    ),
    "kpis": (
        (
            "INSERT INTO yawmi.kpis (user_id, code, name, unit, direction, frequency, goal_code)"
            " VALUES ($1, 'k1', 'k', 'u', 'up', 'weekly', 'G-00000001')"
        ),
        (),
    ),
    "kpi_readings": (
        (
            "INSERT INTO yawmi.kpi_readings (user_id, id, kpi_code, reading_date, value)"
            " VALUES ($1, $2, 'k1', $3, 5)"
        ),
        (_id(), DAY),
    ),
    "goal_changes": (
        (
            "INSERT INTO yawmi.goal_changes (user_id, id, target_kind, target_id, field, new_value,"
            " note, device_id) VALUES ($1, $2, 'card', 'n-c1', 'title', '\"t\"', 'n', $3)"
        ),
        (_id(), _id()),
    ),
    "import_runs": (
        "INSERT INTO yawmi.import_runs (user_id, id, source) VALUES ($1, $2, 'mirror')",
        (_id(),),
    ),
    "import_items": (
        (
            "INSERT INTO yawmi.import_items (user_id, id, run_id, table_name, record_id, action)"
            " VALUES ($1, $2, $3, 'cards', 'n-c1', 'insert')"
        ),
        (_id(), _id()),
    ),
    "goal_ref_map": (
        (
            "INSERT INTO yawmi.goal_ref_map (user_id, old_ref, target_kind, new_ref)"
            " VALUES ($1, 'old', 'card', 'n-c1')"
        ),
        (),
    ),
    "goal_child_weights": (
        (
            "INSERT INTO yawmi.goal_child_weights (user_id, outcome, card_id, weight)"
            " VALUES ($1, 'G-00000001', $2, 10)"
        ),
        (_id(),),
    ),
    "ai_usage": (
        ("INSERT INTO yawmi.ai_usage (user_id, bucket, day, used) VALUES ($1, 'closure', $2, 1)"),
        (DAY,),
    ),
    "item_notes": (
        (
            "INSERT INTO yawmi.item_notes (user_id, id, item_kind, item_id, body)"
            " VALUES ($1, $2, 'habit', 'h1', 'ملاحظة')"
        ),
        (_id(),),
    ),
    "rest_days": (
        "INSERT INTO yawmi.rest_days (user_id, id, weekday, effective_from) VALUES ($1, $2, 6, $3)",
        (_id(), DAY),
    ),
    "achievements": (
        (
            "INSERT INTO yawmi.achievements (user_id, habit_code, kind, earned_on)"
            " VALUES ($1, 'h1', 'week', $2)"
        ),
        (DAY,),
    ),
    "appointments": (
        (
            "INSERT INTO yawmi.appointments (user_id, id, title, starts_at, ends_at)"
            " VALUES ($1, $2, 'موعد', $3::timestamptz, $3::timestamptz + interval '1 hour')"
        ),
        (_id(), NOW),
    ),
}


async def seed_row(pool: asyncpg.Pool, table: str, user_id: uuid.UUID) -> None:
    """Insert `SEED[table]` for `user_id` (a superuser's pool; foreign keys unchecked)."""
    sql, args = SEED[table]
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("SET LOCAL session_replication_role = replica")
        await conn.execute(sql, user_id, *args)
