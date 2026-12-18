// «الأنماط» (V3-08, §3.6, A5-67..70): the share done on each weekday of a span of a habit's days, and its strongest
// and weakest day. Only a day done or missed is judged: a rest, a skip, a day off and today not yet logged are not.

import type { WeekStart } from '../../domain/types';
import { WEEKDAYS } from '../../habits/days';
import { fmt } from '../../lib/format';
import type { GridDay } from './dayStates';

const FIRST: Record<WeekStart, number> = { sun: 0, mon: 1, sat: 6 };

export interface WeekdayShare {
  /** 0 Sunday … 6 Saturday. */
  weekday: number;
  /** Done of the judged days, or null when none was judged. */
  rate: number | null;
}

/** `today`, when given, counts only once it is done: a day not over is not a weak day. */
export function weekdayPattern(cells: readonly GridDay[], weekStart: WeekStart, today?: string): WeekdayShare[] {
  const done = new Array<number>(7).fill(0);
  const judged = new Array<number>(7).fill(0);
  for (const c of cells) {
    if (c.state !== 'done' && c.state !== 'missed') continue;
    if (c.day === today && c.state !== 'done') continue;
    const w = new Date(`${c.day}T12:00:00Z`).getUTCDay();
    judged[w] = (judged[w] ?? 0) + 1;
    if (c.state === 'done') done[w] = (done[w] ?? 0) + 1;
  }
  return Array.from({ length: 7 }, (_, i) => {
    const weekday = (FIRST[weekStart] + i) % 7;
    const n = judged[weekday] ?? 0;
    return { weekday, rate: n === 0 ? null : (done[weekday] ?? 0) / n };
  });
}

export function weekdayName(weekday: number): string {
  return WEEKDAYS[weekday] ?? '';
}

/** «أقوى يوم: الأحد (86%) · أضعفه: السبت (55%)», or why there is nothing to say. */
export function patternWords(pattern: readonly WeekdayShare[]): string {
  const judged = pattern.filter((p): p is WeekdayShare & { rate: number } => p.rate !== null);
  if (judged.length === 0) return 'لا أيام تُقاس في هذه المدة.';
  const [first] = judged as [WeekdayShare & { rate: number }];
  const strong = judged.reduce((a, b) => (b.rate > a.rate ? b : a), first);
  const weak = judged.reduce((a, b) => (b.rate < a.rate ? b : a), first);
  if (strong.rate === weak.rate) return 'لا فرق بين الأيام بعد.';
  return `أقوى يوم: ${weekdayName(strong.weekday)} (${fmt.pct(strong.rate)}) · أضعفه: ${weekdayName(weak.weekday)} (${fmt.pct(weak.rate)})`;
}
