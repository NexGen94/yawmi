// The four figures of the week of the plan (V3-09, plan 3.12): the focus in hours and the mood out of 5, read for the
// week up to today. Each is a read of its own and fails alone (the card shows a dash). The habits come from the week's
// summary and the mindful minutes from the home strip's read (useMindfulWeek), so nothing is read twice.

import { api } from '../api/client';
import { isNamedStyle } from '../breath/styles';
import { readAllPages } from '../api/pages';
import { unwrap } from '../api/unwrap';
import { type QueryResult, useQuery } from '../data/query';
import type { Day } from '../domain/types';
import { moodAverage } from './mood-stats';

/** The minutes of the focus sessions ended in the days `start` to `today`, as hours. */
export function useFocusHours(start: Day, today: Day): QueryResult<number> {
  return useQuery<number>(`review-focus:${start}:${today}`, async (signal) => {
    const rows = await readAllPages(
      (cursor) => api.GET('/v1/focus/sessions', { params: { query: { from: start, to: today, ...(cursor ? { cursor } : {}) } }, signal }).then(unwrap),
      undefined,
      signal,
    );
    return rows.filter((s) => s.ended_at !== null).reduce((sum, s) => sum + (s.actual_minutes ?? 0), 0) / 60;
  });
}

/** The average mood of the days `start` to `today` (the last log of a day wins), or null when none is logged. */
export function useMoodAverage(start: Day, today: Day): QueryResult<number | null> {
  return useQuery<number | null>(`review-mood:${start}:${today}`, async (signal) => {
    const { logs } = await api.GET('/v1/mood', { params: { query: { from: start, to: today } }, signal }).then(unwrap);
    const byDay = new Map<string, number>();
    for (const log of logs) byDay.set(log.day, log.score);
    return moodAverage([...byDay.values()].map((score) => ({ score })));
  });
}

/** The minutes of breathing (the six styles) and meditation completed in the days `start` to `end`: the home strip's
 *  count (useMindfulWeek) for any span, here the same days of the week before. */
export function useMindfulMinutes(start: Day, end: Day): QueryResult<number> {
  return useQuery<number>(`review-mindful:${start}:${end}`, async (signal) => {
    const rows = await readAllPages(
      (cursor) => api.GET('/v1/breath/sessions', { params: { query: { from: start, to: end, ...(cursor ? { cursor } : {}) } }, signal }).then(unwrap),
      undefined,
      signal,
    );
    const seconds = rows
      .filter((s) => s.completed && s.duration_seconds !== null && (s.kind === 'meditation' || isNamedStyle(s.pattern)))
      .reduce((sum, s) => sum + (s.duration_seconds ?? 0), 0);
    return Math.round(seconds / 60);
  });
}
