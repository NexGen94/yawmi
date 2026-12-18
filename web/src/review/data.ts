// What the three tabs of the review read. Each tab is one query with its own saved copy (the key
// names the day of the person, so a copy never answers for another day), and the events still in the outbox
// are laid over what the server sent, so a journal or a mood saved without a connection counts.

import { fromOrdinal, toOrdinal } from '../domain/days';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { unwrap } from '../api/unwrap';
import { getWeekStart } from '../lib/calendar';
import { applyPendingJournal, applyPendingLogs, applyPendingMood, type HabitLogOut, type JournalEntryOut, type MoodLogOut } from '../data/pending';
import { type QueryResult, useQuery } from '../data/query';
import type { Day, WeekStart } from '../domain/types';
import type { HabitOut } from '../habits/types';
import { listPending, onOutboxChange, type OutboxEvent } from '../sync/outbox';
import { useWeekStart } from './log';
import { daysBefore } from './mood-stats';
import { weekBounds } from './week';

type InsightOut = components['schemas']['InsightOut'];

/** The logs the week tab reads: the 62 days before today, as `habits/todayData` reads them for the home
 *  page (a month plus a margin, what a period's progress needs). Kept here, not imported from there:
 *  importing it from this lazy page moved the whole group of rule modules out of the first-load
 *  chunk into one of its own (+108 bytes gzip). `tests/review/data.test.ts` keeps the two equal. */
export const LOG_WINDOW_DAYS = 62;
export const logsFromWeek = (today: Day): Day => daysBefore(today, LOG_WINDOW_DAYS);
/** The journal tab reads this many days back: a half year, at most 400 as the server allows. */
export const JOURNAL_DAYS = 180;

/** Where the journal tab starts reading: the first day of the month that holds the day `JOURNAL_DAYS - 1`
 *  back, so the oldest month it shows is whole (its card counts all of its days). At most 209 days
 *  back, inside the 400 the server allows. */
export const journalFrom = (today: Day): Day => `${daysBefore(today, JOURNAL_DAYS - 1).slice(0, 7)}-01`;

/** The week tab's copy is one day and one week start: its journal range begins on the start of the week. */
export const weekQueryKey = (today: Day, weekStart: WeekStart = getWeekStart()): string => `review-week:${weekStart}:${today}`;
export const journalQueryKey = (today: Day): string => `review-journal:${today}`;
export const moodQueryKey = (today: Day): string => `review-mood:${today}`;

/** How often a tab with something waiting in the outbox looks at it again, in ms. A flush that sends the
 *  events does not announce it (`onOutboxChange` speaks for the quarantine and for a refusal), so the tab
 *  asks while anything waits, as the tasks and the habits do. Mutable for tests only. */
export const reviewPoll = { pendingMs: 2000 };

interface Waiting {
  /** The events waiting in the outbox now. */
  pending: OutboxEvent[];
  /** How many times events have left the outbox since the tab opened (sent, or moved to quarantine). */
  left: number;
}

/** The events waiting in the outbox, read when the tab opens. With `watch` (the journal tab, which shows the
 *  marker «بانتظار الإرسال»): again when the outbox says it changed, and every `reviewPoll.pendingMs` while
 *  anything waits, and `left` counts the times events left it, so that the tab reads its server copy again
 *  (`useReloadWhenSent`), which now holds what was sent. The week and the mood tabs do not watch: reading
 *  them again puts their page in «loading», which would take a ritual being typed out from under the hands. */
function usePending(today: Day, watch: boolean): Waiting {
  const [state, setState] = useState<Waiting>({ pending: [], left: 0 });
  const known = useRef<OutboxEvent[]>([]);
  const latest = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const asked = ++latest.current;
    const now = await listPending();
    // a newer look began after this one: it is the one to believe
    if (!alive.current || asked !== latest.current) return;
    const ids = new Set(now.map((event) => event.id));
    const left = known.current.some((event) => !ids.has(event.id));
    known.current = now;
    setState((was) => ({ pending: now, left: left ? was.left + 1 : was.left }));
  }, []);

  useEffect(() => {
    void refresh().catch(() => undefined);
    return watch ? onOutboxChange(() => void refresh().catch(() => undefined)) : undefined;
  }, [refresh, today, watch]);

  const waiting = watch && state.pending.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refresh().catch(() => undefined), reviewPoll.pendingMs);
    return () => clearInterval(timer);
  }, [waiting, refresh]);

  return state;
}

/** Reads the tab's server copy again each time events left the outbox: what was waiting is now there. */
export function useReloadWhenSent(left: number, reload: () => void): void {
  const seen = useRef(left);
  useEffect(() => {
    if (left === seen.current) return;
    seen.current = left;
    reload();
  }, [left, reload]);
}

// ---------- the week ----------

interface WeekBundle {
  today: Day;
  habits: HabitOut[];
  logs: HabitLogOut[];
  journal: JournalEntryOut[];
  /** The stored weekly reviews, newest first. */
  reviews: InsightOut[];
}

async function loadWeek(today: Day, weekStart: WeekStart): Promise<WeekBundle> {
  const { start } = weekBounds(today, weekStart);
  const [habits, logs, journal, reviews] = await Promise.all([
    api.GET('/v1/habits').then(unwrap),
    api.GET('/v1/habit-logs', { params: { query: { from: logsFromWeek(today), to: today } } }).then(unwrap),
    api.GET('/v1/journal', { params: { query: { from: start, to: today } } }).then(unwrap),
    api.GET('/v1/reviews', { params: { query: { kind: 'weekly' } } }).then(unwrap),
  ]);
  return { today, habits, logs: logs.logs, journal: journal.entries, reviews: reviews.items };
}

export interface WeekData {
  query: QueryResult<WeekBundle>;
  habits: HabitOut[];
  logs: HabitLogOut[];
  journal: JournalEntryOut[];
  reviews: InsightOut[];
}

export function useWeekData(today: Day): WeekData {
  const weekStart = useWeekStart();
  const query = useQuery(weekQueryKey(today, weekStart), () => loadWeek(today, weekStart));
  const { pending } = usePending(today, false);
  const bundle = query.data;
  const derived = useMemo(
    () => ({
      habits: bundle?.habits ?? [],
      logs: bundle === undefined ? [] : applyPendingLogs(bundle.logs, pending, today),
      journal: bundle === undefined ? [] : applyPendingJournal(bundle.journal, pending),
      reviews: bundle?.reviews ?? [],
    }),
    [bundle, pending, today],
  );
  return { query, ...derived };
}

// ---------- the journal ----------

interface JournalBundle {
  journal: JournalEntryOut[];
  mood: MoodLogOut[];
  /** The habits and their logs over the same days: the month cards count the habit days kept. */
  habits: HabitOut[];
  logs: HabitLogOut[];
}

async function loadJournal(today: Day): Promise<JournalBundle> {
  const from = journalFrom(today);
  const [journal, mood, habits, logs] = await Promise.all([
    api.GET('/v1/journal', { params: { query: { from, to: today } } }).then(unwrap),
    api.GET('/v1/mood', { params: { query: { from, to: today } } }).then(unwrap),
    api.GET('/v1/habits').then(unwrap),
    api.GET('/v1/habit-logs', { params: { query: { from, to: today } } }).then(unwrap),
  ]);
  return { journal: journal.entries, mood: mood.logs, habits, logs: logs.logs };
}

export interface JournalData {
  query: QueryResult<JournalBundle>;
  /** The events still in the outbox, for the log of entries (it lays them over what the server sent). */
  pending: OutboxEvent[];
  /** How many times events have left the outbox since the tab opened: the log reads its pages again then. */
  left: number;
  journal: JournalEntryOut[];
  mood: MoodLogOut[];
  habits: HabitOut[];
  logs: HabitLogOut[];
}

export function useJournalData(today: Day): JournalData {
  const query = useQuery(journalQueryKey(today), () => loadJournal(today));
  const { pending, left } = usePending(today, true);
  useReloadWhenSent(left, query.reload);
  const bundle = query.data;
  const derived = useMemo(
    () => ({
      journal: bundle === undefined ? [] : applyPendingJournal(bundle.journal, pending),
      mood: bundle === undefined ? [] : applyPendingMood(bundle.mood, pending),
      habits: bundle?.habits ?? [],
      logs: bundle === undefined ? [] : applyPendingLogs(bundle.logs, pending, today),
    }),
    [bundle, pending, today],
  );
  return { query, pending, left, ...derived };
}

// ---------- the mood ----------

interface MoodBundle {
  habits: HabitOut[];
  logs: HabitLogOut[];
  mood: MoodLogOut[];
}

/** The first day of the calendar year of `day`. */
export const yearStart = (day: Day): Day => `${day.slice(0, 4)}-01-01`;

async function loadMood(today: Day): Promise<MoodBundle> {
  // the year for its grid, and never less than the last 30 days for the «7 / 30» card (early in January)
  const back30 = fromOrdinal(toOrdinal(today) - 29);
  const from = back30 < yearStart(today) ? back30 : yearStart(today);
  const [habits, logs, mood] = await Promise.all([
    api.GET('/v1/habits').then(unwrap),
    api.GET('/v1/habit-logs', { params: { query: { from, to: today } } }).then(unwrap),
    api.GET('/v1/mood', { params: { query: { from, to: today } } }).then(unwrap),
  ]);
  return { habits, logs: logs.logs, mood: mood.logs };
}

export interface MoodData {
  query: QueryResult<MoodBundle>;
  habits: HabitOut[];
  logs: HabitLogOut[];
  mood: MoodLogOut[];
}

export function useMoodData(today: Day): MoodData {
  const query = useQuery(moodQueryKey(today), () => loadMood(today));
  const { pending } = usePending(today, false);
  const bundle = query.data;
  const derived = useMemo(
    () => ({
      habits: bundle?.habits ?? [],
      logs: bundle === undefined ? [] : applyPendingLogs(bundle.logs, pending, today),
      mood: bundle === undefined ? [] : applyPendingMood(bundle.mood, pending),
    }),
    [bundle, pending, today],
  );
  return { query, ...derived };
}
