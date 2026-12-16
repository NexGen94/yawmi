// «سجلي» (V2-P5, note 2ب): the enthusiasm and the gratitude of each day, from the journal the server already
// serves (`GET /v1/journal`), with the unsent saves laid over it. One row a day, newest first; the line of
// the last thirty days draws the chosen levels, with a gap where none was chosen.

import type { JournalEntryOut } from '../../data/pending';
import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { levelOf, type Level } from './enthusiasm';
import { addDays } from './part';

export type LogFilter = 'all' | 'enth' | 'grat';

export interface LogDay {
  day: Day;
  /** The chosen level of the morning, if one was chosen. */
  level: Level | null;
  /** The free line of enthusiasm of before (never a level word). */
  text: string | null;
  /** The gratitude of the day, morning then evening, each line once. */
  gratitude: string[];
}

/** The days of the line. */
export const SERIES_DAYS = 30;

const lines = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((g): g is string => typeof g === 'string').map((g) => g.trim()).filter((g) => g !== '') : [];

/** One row a day that has an enthusiasm or a gratitude line, newest first. */
export function logDays(entries: readonly JournalEntryOut[]): LogDay[] {
  const byDay = new Map<Day, LogDay>();
  const ordered = [...entries].sort((a, b) => (a.part === b.part ? 0 : a.part === 'morning' ? -1 : 1));
  for (const e of ordered) {
    const row = byDay.get(e.day) ?? { day: e.day, level: null, text: null, gratitude: [] };
    if (e.part === 'morning') {
      const raw = typeof e.answers.enthusiasm === 'string' ? e.answers.enthusiasm.trim() : '';
      row.level = levelOf(raw);
      row.text = row.level === null && raw !== '' ? raw : null;
    }
    for (const g of lines(e.answers.gratitude)) if (!row.gratitude.includes(g)) row.gratitude.push(g);
    byDay.set(e.day, row);
  }
  return [...byDay.values()]
    .filter((d) => d.level !== null || d.text !== null || d.gratitude.length > 0)
    .sort((a, b) => (a.day < b.day ? 1 : -1));
}

const hasEnthusiasm = (d: LogDay): boolean => d.level !== null || d.text !== null;

export function filterLog(days: readonly LogDay[], filter: LogFilter): LogDay[] {
  if (filter === 'enth') return days.filter(hasEnthusiasm);
  if (filter === 'grat') return days.filter((d) => d.gratitude.length > 0);
  return [...days];
}

/** The filter named by the address (`?show=enth|grat`); anything else is «الكل». */
export function parseFilter(search: string): LogFilter {
  const show = new URLSearchParams(search).get('show');
  return show === 'enth' || show === 'grat' ? show : 'all';
}

/** The levels of the thirty days that end on `today`, oldest first; null where none was chosen. */
export function logSeries(days: readonly LogDay[], today: Day): (Level | null)[] {
  const level = new Map(days.map((d) => [d.day, d.level]));
  return Array.from({ length: SERIES_DAYS }, (_, i) => level.get(addDays(today, i - (SERIES_DAYS - 1))) ?? null);
}

/** A count of days in Arabic with the noun in agreement: يوم واحد، يومان، 3–10 أيام، 11–99 يوماً، and the
 *  hundreds by their last two digits (100 يوم، 103 أيام، 111 يوماً). */
export function daysPhrase(n: number): string {
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  const tail = n % 100;
  const num = fmt.num(n);
  if (tail >= 3 && tail <= 10) return `${num} أيام`;
  if (tail >= 11) return `${num} يوماً`;
  return `${num} يوم`;
}
