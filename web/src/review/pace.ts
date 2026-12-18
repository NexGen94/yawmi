// «وتيرة الدورة» on the review page (V3-09, plan 3.12): the milestones of today's cycle done against those due by
// today, and the days of the cycle gone. The same cycle rule as every page (goals/cycle.ts).

import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { cyclePosition } from '../goals/cycle';
import type { GoalsOut } from '../goals/types';

export interface CyclePace {
  cycleNo: number;
  /** Milestones of the cycle, all of them. */
  total: number;
  /** Those due by today (their date is today or earlier). */
  due: number;
  /** Of those due, the ones done. */
  doneDue: number;
  /** The day of the cycle and its length (in the review week: the whole cycle is gone). */
  day: number;
  length: number;
}

/** The pace of the cycle that holds `today`, or undefined when today is in none. */
export function cyclePace(goals: GoalsOut, today: Day): CyclePace | undefined {
  const position = cyclePosition(goals, today);
  if (position === undefined) return undefined;
  const { cycle } = position;
  const length = toOrdinal(cycle.end_date) - toOrdinal(cycle.start_date) + 1;
  const day = position.phase === 'work' ? position.index : length;
  const mine = goals.milestones.filter((m) => m.cycle_no === cycle.cycle_no);
  const due = mine.filter((m) => m.due_date != null && m.due_date <= today);
  return { cycleNo: cycle.cycle_no, total: mine.length, due: due.length, doneDue: due.filter((m) => m.done === true).length, day, length };
}
