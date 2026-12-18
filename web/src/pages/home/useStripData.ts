// What the strip of indicators reads beyond the day of the habits: the minutes of breathing and of meditation
// this week, and today's mood. Each is a read of its own with a key of its own (the breathing page keeps a
// year under `breath-sessions`; this is one week), and each fails alone: the tile shows a dash, the page
// stays whole.

import { api } from '../../api/client';
import { readAllPages } from '../../api/pages';
import { unwrap } from '../../api/unwrap';
import { isNamedStyle } from '../../breath/styles';
import { type QueryResult, useQuery } from '../../data/query';
import { periodBounds } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';

export interface MindfulWeek {
  /** Minutes of the six breathing styles this week: what the breathing page counts against its weekly target. */
  breath: number;
  /** Minutes of meditation this week: it has no target of its own. */
  meditation: number;
}

/** The minutes of breathing (the six styles, the rule of `weekMinutes` in breath/calc.ts, which stays out of the first
 *  load) and of meditation completed in the week of `day` (the rows are read from the start of that week). */
export function useMindfulWeek(day: Day, weekStart: WeekStart): QueryResult<MindfulWeek> {
  const { start } = periodBounds(day, 'week', weekStart);
  return useQuery<MindfulWeek>(`home-mindful-v3:${start}:${day}`, async (signal) => {
    const rows = await readAllPages(
      (cursor) => api.GET('/v1/breath/sessions', { params: { query: { from: start, to: day, ...(cursor ? { cursor } : {}) } }, signal }).then(unwrap),
      undefined,
      signal,
    );
    const done = rows.filter((s) => s.completed && s.duration_seconds !== null && s.day >= start && s.day <= day);
    const seconds = (list: typeof done) => list.reduce((sum, s) => sum + (s.duration_seconds ?? 0), 0);
    return {
      breath: seconds(done.filter((s) => isNamedStyle(s.pattern))) / 60,
      meditation: seconds(done.filter((s) => s.kind === 'meditation')) / 60,
    };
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
