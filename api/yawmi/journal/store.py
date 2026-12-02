"""Postgres reader for `GET /v1/journal` and `GET /v1/mood`."""

import json
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal, Protocol

import asyncpg

from yawmi.journal.log import LogItem, LogMood, LogPage, LogQuery, like_pattern, page_of

_SELECT_JOURNAL_ENTRIES = """
SELECT day, part, answers, logged_at
FROM yawmi.journal_entries
WHERE day BETWEEN $1 AND $2
ORDER BY day, part
"""

_SELECT_MOOD_LOGS = """
SELECT day, score, feelings, activities
FROM yawmi.mood_logs
WHERE day BETWEEN $1 AND $2
ORDER BY day
"""


# The log: every entry of the user numbered from the oldest before any filter (the partition keeps
# the numbering to their own rows on any role, whether or not the policy narrows the read), then
# the filters, newest first. `part = 'evening'` is the
# part rank (the morning comes first in a day). The search reads the text answers, the gratitude
# lines and the priority titles, never a field name.
SELECT_LOG = r"""
WITH numbered AS (
  SELECT user_id, day, part, answers, logged_at,
         row_number() OVER (PARTITION BY user_id ORDER BY day, part = 'evening') AS seq
  FROM yawmi.journal_entries
)
SELECT n.seq, n.day, n.part, n.answers, n.logged_at, m.score, m.feelings
FROM numbered AS n
LEFT JOIN yawmi.mood_logs AS m ON m.user_id = n.user_id AND m.day = n.day
WHERE (
    $1::text IS NULL
    OR concat_ws(
      E'\n',
      n.answers ->> 'note', n.answers ->> 'win', n.answers ->> 'learned',
      n.answers ->> 'enthusiasm',
      (
        SELECT string_agg(g, E'\n')
        FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(n.answers -> 'gratitude') = 'array'
            THEN n.answers -> 'gratitude' ELSE '[]'::jsonb END
        ) AS g
      ),
      (
        SELECT string_agg(p ->> 'title', E'\n')
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(n.answers -> 'priorities') = 'array'
            THEN n.answers -> 'priorities' ELSE '[]'::jsonb END
        ) AS p
      )
    ) ILIKE $1::text ESCAPE '\'
  )
  AND ($2::int[] IS NULL OR m.score = ANY($2::int[]))
  AND ($3::date IS NULL OR (n.day, n.part = 'evening') < ($3::date, $4::boolean))
ORDER BY n.day DESC, n.part = 'evening' DESC
LIMIT $5
"""

_SELECT_WRITTEN_DAYS = """
SELECT DISTINCT day
FROM yawmi.journal_entries
WHERE day BETWEEN $1 AND $2
ORDER BY day
"""


@dataclass(frozen=True)
class JournalRow:
    day: date
    part: Literal["morning", "evening"]
    answers: dict[str, Any]
    logged_at: datetime


@dataclass(frozen=True)
class MoodRow:
    day: date
    score: int
    feelings: list[str]
    activities: list[str]


class JournalReader(Protocol):
    async def entries(self, first: date, last: date) -> list[JournalRow]: ...

    async def moods(self, first: date, last: date) -> list[MoodRow]: ...

    async def written_days(self, first: date, last: date) -> list[date]:
        """The days in `[first, last]` with at least one entry, once each, oldest first."""
        ...

    async def log(self, query: LogQuery) -> LogPage:
        """The day log: at most `query.limit` entries, newest first, with the cursor of the next
        page (`GET /v1/journal/log`)."""
        ...


def _json_obj(raw: object) -> dict[str, Any]:
    val = json.loads(raw) if isinstance(raw, str) else raw
    return dict(val) if isinstance(val, dict) else {}


def _json_str_list(raw: object) -> list[str]:
    val = json.loads(raw) if isinstance(raw, str) else raw
    return [str(x) for x in val] if isinstance(val, list) else []


class AsyncpgJournalReader:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def entries(self, first: date, last: date) -> list[JournalRow]:
        rows = await self._pool.fetch(_SELECT_JOURNAL_ENTRIES, first, last)
        return [
            JournalRow(
                day=r["day"],
                part=r["part"],
                answers=_json_obj(r["answers"]),
                logged_at=r["logged_at"],
            )
            for r in rows
        ]

    async def written_days(self, first: date, last: date) -> list[date]:
        rows = await self._pool.fetch(_SELECT_WRITTEN_DAYS, first, last)
        return [r["day"] for r in rows]

    async def log(self, query: LogQuery) -> LogPage:
        after_day, after_part = query.after or (None, None)
        rows = await self._pool.fetch(
            SELECT_LOG,
            None if query.q is None else like_pattern(query.q),
            None if query.moods is None else sorted(query.moods),
            after_day,
            after_part == "evening",
            query.limit + 1,  # one more than the page: whether there is a next one
        )
        items = [
            LogItem(
                seq=int(r["seq"]),
                day=r["day"],
                part=r["part"],
                answers=_json_obj(r["answers"]),
                mood=None
                if r["score"] is None
                else LogMood(int(r["score"]), _json_str_list(r["feelings"])),
                logged_at=r["logged_at"],
            )
            for r in rows
        ]
        return page_of(items, query.limit)

    async def moods(self, first: date, last: date) -> list[MoodRow]:
        rows = await self._pool.fetch(_SELECT_MOOD_LOGS, first, last)
        return [
            MoodRow(
                day=r["day"],
                score=int(r["score"]),
                feelings=_json_str_list(r["feelings"]),
                activities=_json_str_list(r["activities"]),
            )
            for r in rows
        ]
