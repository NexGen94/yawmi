// The due day of a task in words («اليوم»، «غداً»، «بعد 4 أيام»، «متأخرة يومين»), with the whole Gregorian
// date for the accessible name. The home page imports this alone; tasks/words.ts re-exports it.

import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { fmt } from '../lib/format';

/** «28 نوفمبر». */
export const shortDay = (iso: Day): string => fmt.dayShort(iso);

/** The whole date: «الثلاثاء، 1 ديسمبر 2026». */
export const fullDay = (iso: Day): string => fmt.day(iso);

/** A number of days after «بعد» or «متأخرة»: «يوماً واحداً»، «يومين»، «4 أيام»، «12 يوماً». */
function daysWord(n: number): string {
  if (n === 1) return 'يوماً واحداً';
  if (n === 2) return fmt.countAfter(2, 'day');
  return fmt.count(n, 'day');
}

export interface DayWord {
  /** What the row shows. */
  text: string;
  /** The whole date, for the accessible name of a word that is not a date; null when `text` is one. */
  full: string | null;
}

/** The due day of an open task in words, from `today`. A day a week or more ahead is its date. */
export function dueWord(due: Day | null, today: Day): DayWord {
  if (due === null) return { text: 'بلا موعد', full: null };
  const d = toOrdinal(due) - toOrdinal(today);
  if (d < 0) return { text: `متأخرة ${daysWord(-d)}`, full: fullDay(due) };
  if (d === 0) return { text: 'اليوم', full: fullDay(due) };
  if (d === 1) return { text: 'غداً', full: fullDay(due) };
  if (d < 7) return { text: `بعد ${daysWord(d)}`, full: fullDay(due) };
  return { text: shortDay(due), full: null };
}
