"""The day log (`GET /v1/journal/log`): its query, its cursor and the search text of an entry.

Pure helpers shared by the Postgres reader (which does the same in SQL) and the in-memory one.

* An entry's `seq` is its place in the user's whole journal from the oldest (1), counted before
  any filter, so it never changes when a newer entry is added or when the log is filtered. Within
  a day the morning comes before the evening: `PART_RANK` is the one order of the parts, for the
  number, for the listing (newest first, so the evening above the morning) and for the cursor.
* The cursor is `YYYY-MM-DD:part` of the last entry of a page and means "after it, going back".
* The search matches the text a person wrote (`SEARCH_FIELDS` and the titles of the priorities),
  never a field name of the stored answers.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Literal

PART_RANK: dict[str, int] = {"morning": 0, "evening": 1}
SEARCH_FIELDS = ("note", "win", "learned", "enthusiasm")  # text answers, besides the lists below
MAX_QUERY = 80
DEFAULT_LIMIT = 20
MAX_LIMIT = 50

_CURSOR = re.compile(r"^(\d{4}-\d{2}-\d{2}):(morning|evening)$")


@dataclass(frozen=True)
class LogMood:
    score: int
    feelings: list[str]


@dataclass(frozen=True)
class LogItem:
    seq: int
    day: date
    part: Literal["morning", "evening"]
    answers: dict[str, Any]
    mood: LogMood | None
    logged_at: datetime


@dataclass(frozen=True)
class LogQuery:
    """`q` is already trimmed (1 to 80 characters) or `None`; `moods` is a set of 1 to 5 or
    `None`; `after` is the cursor's `(day, part)`."""

    limit: int = DEFAULT_LIMIT
    q: str | None = None
    moods: frozenset[int] | None = None
    after: tuple[date, str] | None = None


@dataclass(frozen=True)
class LogPage:
    items: list[LogItem] = field(default_factory=list)
    next_cursor: str | None = None


def parse_cursor(text: str) -> tuple[date, str] | None:
    """The `(day, part)` of a cursor, or `None` when it is not one."""
    found = _CURSOR.fullmatch(text)
    if found is None:
        return None
    try:
        return date.fromisoformat(found[1]), found[2]
    except ValueError:
        return None


def format_cursor(day: date, part: str) -> str:
    return f"{day.isoformat()}:{part}"


def like_pattern(text: str) -> str:
    """`text` as an `ILIKE ... ESCAPE '\\'` pattern that matches it anywhere, `%`, `_` and `\\`
    standing for themselves."""
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def search_text(answers: Mapping[str, Any]) -> str:
    """What a person wrote in an entry, as one text: the text answers, the gratitude lines and
    the priority titles."""
    parts: list[str] = [
        value for name in SEARCH_FIELDS if isinstance(value := answers.get(name), str)
    ]
    gratitude = answers.get("gratitude")
    if isinstance(gratitude, list):
        parts += [str(line) for line in gratitude]
    priorities = answers.get("priorities")
    if isinstance(priorities, list):
        parts += [str(p["title"]) for p in priorities if isinstance(p, dict) and "title" in p]
    return "\n".join(parts)


def page_of(items: list[LogItem], limit: int) -> LogPage:
    """A page from `limit + 1` items read newest first: the first `limit` and the cursor of the
    last of them when there is more."""
    if len(items) <= limit:
        return LogPage(items)
    page = items[:limit]
    return LogPage(page, format_cursor(page[-1].day, page[-1].part))


def build_log(
    entries: list[tuple[date, str, dict[str, Any], datetime]],
    moods: Mapping[date, LogMood],
    query: LogQuery,
) -> LogPage:
    """The in-memory log: `entries` are every `(day, part, answers, logged_at)` of one user."""
    ordered = sorted(entries, key=lambda e: (e[0], PART_RANK[e[1]]))
    numbered = [
        LogItem(i, day, part, answers, moods.get(day), logged_at)  # type: ignore[arg-type]
        for i, (day, part, answers, logged_at) in enumerate(ordered, start=1)
    ]
    needle = query.q.lower() if query.q is not None else None
    kept = [
        item
        for item in reversed(numbered)
        if (query.after is None or (item.day, PART_RANK[item.part]) < _after_key(query.after))
        and (needle is None or needle in search_text(item.answers).lower())
        and (query.moods is None or (item.mood is not None and item.mood.score in query.moods))
    ]
    return page_of(kept[: query.limit + 1], query.limit)


def _after_key(after: tuple[date, str]) -> tuple[date, int]:
    return after[0], PART_RANK[after[1]]
