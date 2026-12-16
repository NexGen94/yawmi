// Where a day falls in the plan's cycles, and how every page says it. The home page imports this alone;
// the horizons of the goals page (goals/horizons.ts) re-export it.

import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { fmt } from '../lib/format';
import type { GoalsOut } from './types';

export interface CyclePosition {
  cycle: GoalsOut['cycles'][number];
  /** `work`: a day of the cycle. `review`: a day of the 7-day review week after it, which the server
   *  counts in the cycle too (`day_in_cycle` runs on through it: 58 to 64 for the first cycle). */
  phase: 'work' | 'review';
  /** The day's number in its phase: in the cycle, or in the review week. */
  index: number;
  /** The length of the phase in days: the cycle's, or the review week's (7). */
  length: number;
}

/**
 * Where the day falls in the cycles: the same rule as the server's (`current_cycle` in
 * api/yawmi/today/assemble.py): the cycle whose span, review week included, holds the day (the lowest
 * number on overlap). `undefined` before the plan, or past its last review week.
 */
export function cyclePosition(goals: GoalsOut, today: Day): CyclePosition | undefined {
  const now = toOrdinal(today);
  const cycles = [...goals.cycles].sort((a, b) => a.cycle_no - b.cycle_no);
  const cycle = cycles.find((c) => now >= toOrdinal(c.start_date) && now <= toOrdinal(c.review_end));
  if (cycle === undefined) return undefined;
  const end = toOrdinal(cycle.end_date);
  if (now <= end) return { cycle, phase: 'work', index: now - toOrdinal(cycle.start_date) + 1, length: end - toOrdinal(cycle.start_date) + 1 };
  return { cycle, phase: 'review', index: now - end, length: toOrdinal(cycle.review_end) - end };
}

/** «اليوم 15 من 57» in the cycle, «أسبوع المراجعة، اليوم 2 من 7» in its review week: said the same on
 *  every page (`joiner` sits between the two parts of the second). */
export function cycleDayText({ phase, index, length }: CyclePosition, joiner = '، '): string {
  const day = `اليوم ${fmt.num(index)} من ${fmt.num(length)}`;
  return phase === 'review' ? `أسبوع المراجعة${joiner}${day}` : day;
}

/**
 * «الدورة 1 · اليوم 15 من 57», or «الدورة 1 · أسبوع المراجعة · اليوم 2 من 7» in the review week after
 * the cycle (the server counts that week in the cycle, so its own day number runs on to 64). The
 * words come from the plan's cycles, the same on every page; without the plan there is the server's day
 * alone rather than a guess, and without a day just the cycle.
 */
export function cycleWords(cycle: number, dayInCycle: number | null, today: Day, goals: GoalsOut | undefined): string {
  const position = goals === undefined ? undefined : cyclePosition(goals, today);
  if (position !== undefined && position.cycle.cycle_no === cycle) return `الدورة ${fmt.num(cycle)} · ${cycleDayText(position, ' · ')}`;
  return dayInCycle === null ? `الدورة ${fmt.num(cycle)}` : `الدورة ${fmt.num(cycle)} · اليوم ${fmt.num(dayInCycle)}`;
}
