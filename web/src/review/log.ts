// What the journal tab's entries read (W13): the day log from the server, a page at a time
// (`GET /v1/journal/log`: the number `seq` of each entry, a search `q`, a filter by `mood`, and a
// cursor), with the entries still in the outbox laid over it. The first page is one query with its
// own saved copy; «عرض المزيد» adds the next pages to it, and a reload starts again from the first.

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { unwrap } from '../api/unwrap';
import { applyPendingJournal, type JournalEntryOut, type MoodLogOut } from '../data/pending';
import { type QueryResult, useQuery } from '../data/query';
import type { Day, WeekStart } from '../domain/types';
import { getWeekStart, subscribeCalendar } from '../lib/calendar';
import type { OutboxEvent } from '../sync/outbox';
import { weekBounds } from './week';

export type LogItem = components['schemas']['LogEntryOut'];
export type LogPage = components['schemas']['JournalLogOut'];
export type Part = LogItem['part'];

/** The longest search the server takes (H-13 §3). */
export const MAX_QUERY = 80;
/** The moods a filter may name, `mood=1` to `mood=5`. */
export const MOODS = [1, 2, 3, 4, 5] as const;

export interface LogFilters {
  /** The trimmed search, or null when there is none. */
  q: string | null;
  /** The chosen moods, ascending. */
  moods: readonly number[];
}

export const NO_FILTERS: LogFilters = { q: null, moods: [] };
export const filtersOn = (f: LogFilters): boolean => f.q !== null || f.moods.length > 0;

/** An entry of the log as the page draws it: a server entry, or one that is still in the outbox. */
export interface LogRow {
  day: Day;
  part: Part;
  answers: JournalEntryOut['answers'];
  /** The number of the entry, from the oldest. Null for an entry the server has not seen yet. */
  seq: number | null;
  mood: { score: number; feelings: string[] } | null;
  /** The words shown are still waiting in the outbox. */
  pending: boolean;
}

const rowKey = (r: { day: Day; part: Part }): string => `${r.day}:${r.part}`;

/** Newest day first, and the evening before the morning of the same day. */
export function newestFirst(a: { day: Day; part: Part }, b: { day: Day; part: Part }): number {
  if (a.day !== b.day) return a.day < b.day ? 1 : -1;
  if (a.part === b.part) return 0;
  return a.part === 'evening' ? -1 : 1;
}

/**
 * The entries to draw: the pages read so far, with what the outbox holds laid over them, by day and
 * part. A pending edit of an entry on a loaded page keeps its number and place; a pending entry the
 * server has not seen has no number and sits by its day. The same day and part is never twice (a later
 * page, or a refetch, may return it again). With a filter on, nothing pending is added: the server did
 * the filtering and never saw it. `moods` gives the mood of a day to an entry that carries none.
 */
export function mergeLog(
  items: readonly LogItem[],
  pending: readonly OutboxEvent[],
  filtered: boolean,
  moods: ReadonlyMap<Day, MoodLogOut> = new Map(),
): LogRow[] {
  const rows = new Map<string, LogRow>();
  for (const item of items) {
    if (rows.has(rowKey(item))) continue;
    rows.set(rowKey(item), { day: item.day, part: item.part, answers: item.answers, seq: item.seq, mood: item.mood, pending: false });
  }
  if (!filtered) {
    for (const entry of applyPendingJournal([], [...pending])) {
      const mine = rows.get(rowKey(entry));
      rows.set(rowKey(entry), { day: entry.day, part: entry.part, answers: entry.answers, seq: mine?.seq ?? null, mood: mine?.mood ?? null, pending: true });
    }
  }
  return [...rows.values()]
    .map((row) => {
      const logged = row.mood === null ? moods.get(row.day) : undefined;
      return logged === undefined ? row : { ...row, mood: { score: logged.score, feelings: logged.feelings } };
    })
    .sort(newestFirst);
}

export interface WeekGroup {
  start: Day;
  end: Day;
  rows: LogRow[];
}

/** The rows (newest first) in the weeks of the person's own week start, newest week first. */
export function groupByWeek(rows: readonly LogRow[], weekStart: WeekStart): WeekGroup[] {
  const groups: WeekGroup[] = [];
  for (const row of rows) {
    const { start, end } = weekBounds(row.day, weekStart);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.start === start) last.rows.push(row);
    else groups.push({ start, end, rows: [row] });
  }
  return groups;
}

/** The parts of `today` that have an entry, in any of the lists. */
export function todayParts(today: Day, ...lists: readonly (readonly { day: Day; part: Part }[])[]): { morning: boolean; evening: boolean } {
  const done = { morning: false, evening: false };
  for (const list of lists) for (const entry of list) if (entry.day === today) done[entry.part] = true;
  return done;
}

/** The week start of the person, following a change of the setting while the page is open. */
export function useWeekStart(): WeekStart {
  const [, setTick] = useState(0);
  useEffect(() => subscribeCalendar(() => setTick((n) => n + 1)), []);
  return getWeekStart();
}

const queryKey = (f: LogFilters): string => `journal-log:${f.moods.join(',')}:${f.q ?? ''}`;

interface More {
  /** The first page these pages follow: a new first page drops them. */
  base: LogPage | undefined;
  items: LogItem[];
  next: string | null;
  busy: boolean;
  failed: boolean;
}

export interface JournalLog {
  /** The first page, with its states (loading, ready, error, offline and the saved copy). */
  query: QueryResult<LogPage>;
  /** Every entry read so far, in the order the server gave. */
  items: LogItem[];
  /** The cursor of the next page; null when the last page is read. */
  next: string | null;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore(): void;
}

export function useJournalLog(filters: LogFilters): JournalLog {
  // Only the first page with no search and no mood is kept on the device: a copy for each search would
  // pile up journal text and search words that nothing ever clears but signing out.
  const query = useQuery<LogPage>(
    queryKey(filters),
    (signal) =>
      api
        .GET('/v1/journal/log', {
          params: { query: { ...(filters.q === null ? {} : { q: filters.q }), ...(filters.moods.length === 0 ? {} : { mood: [...filters.moods] }) } },
          signal,
        })
        .then(unwrap),
    { cache: !filtersOn(filters) },
  );
  const [more, setMore] = useState<More>({ base: undefined, items: [], next: null, busy: false, failed: false });
  const latest = useRef(query.data);
  latest.current = query.data;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const base = query.data;
  // pages that follow another first page are not these pages
  const mine: More = more.base === base ? more : { base, items: [], next: base?.next_cursor ?? null, busy: false, failed: false };

  const loadMore = useCallback(() => {
    if (base === undefined || mine.next === null || mine.busy) return;
    const cursor = mine.next;
    setMore({ ...mine, busy: true, failed: false });
    const f = filtersRef.current;
    void api
      .GET('/v1/journal/log', {
        params: { query: { cursor, ...(f.q === null ? {} : { q: f.q }), ...(f.moods.length === 0 ? {} : { mood: [...f.moods] }) } },
      })
      .then(unwrap)
      .then((page) => {
        if (latest.current !== base) return;
        setMore({ base, items: [...mine.items, ...page.items], next: page.next_cursor, busy: false, failed: false });
      })
      .catch(() => {
        if (latest.current !== base) return;
        setMore({ ...mine, busy: false, failed: true });
      });
  }, [base, mine.next, mine.busy, mine.items]);

  return {
    query,
    items: [...(base?.items ?? []), ...mine.items],
    next: base === undefined ? null : mine.next,
    loadingMore: mine.busy,
    moreFailed: mine.failed,
    loadMore,
  };
}

// ---------- the writing days ----------

export type WritingStats = components['schemas']['WritingStatsOut'];

/** The month the indicator counts: the Gregorian month of the person's today. */
export const statsMonth = (today: Day): string => today.slice(0, 7);

export function useWritingStats(today: Day): QueryResult<WritingStats> {
  const month = statsMonth(today);
  return useQuery<WritingStats>(`journal-stats:${month}`, (signal) =>
    api.GET('/v1/journal/stats', { params: { query: { month } }, signal }).then(unwrap),
  );
}
