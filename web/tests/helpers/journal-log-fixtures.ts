import type { components } from '../../src/api/schema';
import { consent, json, settings, stubServer, type Handler } from './ai-fixtures';
import { goals } from './goals-fixtures';

// Shared by the tests of the day log and the writing-days indicator (W13): the replies of
// `GET /v1/journal/log` and `GET /v1/journal/stats`, and the other reads the review page makes, so a
// test lists only what it changes.

export type LogItem = components['schemas']['LogEntryOut'];
export type WritingStats = components['schemas']['WritingStatsOut'];

export const item = (
  seq: number,
  day: string,
  part: 'morning' | 'evening',
  answers: Record<string, unknown> = {},
  mood: LogItem['mood'] = null,
): LogItem => ({
  seq,
  day,
  part,
  answers,
  mood,
  logged_at: `${day}T${part === 'morning' ? '04' : '17'}:00:00Z`,
});

export const logPage = (items: LogItem[], next_cursor: string | null = null) => ({ items, next_cursor });

export const stats = (over: Partial<WritingStats> = {}): WritingStats => ({
  month: '2026-11',
  month_days: 30,
  days_elapsed: 25,
  days_written: 12,
  streak_current: 4,
  written_days: [],
  ...over,
});

/** The server of the journal tab: the log, the stats, and the reads the month cards and the shell make. */
export function serveJournalTab(over: Record<string, Handler> = {}) {
  return stubServer({
    'GET /v1/settings': () => json(settings()),
    'GET /v1/habits': () => json([]),
    'GET /v1/habit-logs': () => json({ logs: [] }),
    'GET /v1/journal': () => json({ entries: [] }),
    'GET /v1/mood': () => json({ logs: [] }),
    'GET /v1/reviews': () => json({ items: [] }),
    'GET /v1/goals': () => json(goals()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
    'GET /v1/journal/log': () => json(logPage([])),
    'GET /v1/journal/stats': () => json(stats()),
    ...over,
  });
}

/** The query of a recorded call, decoded. */
export const queryOf = (search: string): URLSearchParams => new URLSearchParams(search);
