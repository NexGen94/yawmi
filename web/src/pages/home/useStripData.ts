// What the strip of indicators reads beyond the day of the habits: the minutes of breathing and meditation
// this week, and today's mood. Each is a read of its own with a key of its own (the breathing page keeps a
// year under `breath-sessions`; this is one week), and each fails alone: the tile shows a dash, the page
// stays whole.

import { api } from '../../api/client';
import { readAllPages } from '../../api/pages';
import { unwrap } from '../../api/unwrap';
import { isNamedStyle } from '../../breath/patterns';
import { type QueryResult, useQuery } from '../../data/query';
import { periodBounds } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';

/** The minutes of breathing (the six styles) and meditation completed in the week of `day`. */
export function useMindfulWeek(day: Day, weekStart: WeekStart): QueryResult<number> {
  const { start } = periodBounds(day, 'week', weekStart);
  return useQuery<number>(`home-mindful:${start}`, async (signal) => {
    const rows = await readAllPages(
      (cursor) => api.GET('/v1/breath/sessions', { params: { query: { from: start, to: day, ...(cursor ? { cursor } : {}) } }, signal }).then(unwrap),
      undefined,
      signal,
    );
    const seconds = rows
      .filter((s) => s.completed && s.duration_seconds !== null && (s.kind === 'meditation' || isNamedStyle(s.pattern)))
      .reduce((sum, s) => sum + (s.duration_seconds ?? 0), 0);
    return Math.round(seconds / 60);
  });
}

/** The latest mood score logged on `day` (1 to 5), or null when none is. */
export function useMoodToday(day: Day): QueryResult<number | null> {
  return useQuery<number | null>(`home-mood:${day}`, async (signal) => {
    const { logs } = await api.GET('/v1/mood', { params: { query: { from: day, to: day } }, signal }).then(unwrap);
    const last = logs[logs.length - 1];
    return last ? last.score : null;
  });
}
