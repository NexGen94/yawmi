// The five lines of the horizons view (design 4.1): today, the week, the month, the cycle and the plan.
// A line with nothing in it says «لا شيء مستحق». The wording of each line is the design's.

import { toOrdinal } from '../domain/days';
import { periodBounds } from '../domain/periods';
import type { Day, WeekStart } from '../domain/types';
import { counted, openCountText } from '../lib/counts';
import { getWeekStart } from '../lib/calendar';
import { fmt } from '../lib/format';
import { dueReport } from './due';
import { cycleDayText, cyclePosition } from './cycle';
import { planSpan } from './span';
import type { GoalsOut } from './types';

export type HorizonKey = 'day' | 'week' | 'month' | 'cycle' | 'plan';

export interface HorizonLine {
  key: HorizonKey;
  label: string;
  /** `null`: not known yet (the day line waits for the journal and the habits). */
  text: string | null;
}

export const NOTHING_DUE = 'لا شيء مستحق';

// Where the day falls in the cycles: in goals/cycle.ts, which the home page imports alone (the rest of
// this file is the goals page's, and stays out of the first load: tests/chunks.test.ts).
export { cycleDayText, cyclePosition, cycleWords, type CyclePosition } from './cycle';

export interface HorizonInput {
  goals: GoalsOut;
  today: Day;
  /** Priorities of the morning still open today, or null while unknown. */
  openPriorities: number | null;
  /** Habits still to do today, or null while unknown. */
  habitsLeft: number | null;
  /** The day the person's week starts on; the calendar of the person when not given. */
  weekStart?: WeekStart;
}

const habitsLeftText = (n: number): string => (n === 0 ? 'لا عادات باقية' : counted(n, 'habit', 'باقية', 'باقيتان'));
const dueMilestonesText = (n: number): string => counted(n, 'milestone', 'مستحقة', 'مستحقتان');

function dayLine(openPriorities: number | null, habitsLeft: number | null): string | null {
  if (openPriorities === null || habitsLeft === null) return null;
  if (openPriorities === 0 && habitsLeft === 0) return NOTHING_DUE;
  return `${openCountText(openPriorities)}، و${habitsLeftText(habitsLeft)}`;
}

/** The milestones still ahead (today included) up to the last day of the period. The late ones are
 *  the due report's, not the period's. */
function dueIn(goals: GoalsOut, today: Day, period: 'week' | 'month', weekStart: WeekStart) {
  const end = periodBounds(today, period, weekStart).end;
  return dueReport(goals.milestones, today).upcoming.filter((i) => i.milestone.due_date !== null && i.milestone.due_date <= end);
}

/** The length of cycle `no` in days, from the plan: the home page and the goals page say the same
 *  number (the home page had a constant of 56 while the first cycle is 57 days). */
export function cycleLengthOf(goals: GoalsOut, no: number): number | undefined {
  const cycle = goals.cycles.find((c) => c.cycle_no === no);
  return cycle === undefined ? undefined : toOrdinal(cycle.end_date) - toOrdinal(cycle.start_date) + 1;
}

function cycleLine(goals: GoalsOut, today: Day): string {
  const first = [...goals.cycles].sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  if (first === undefined) return NOTHING_DUE;
  if (toOrdinal(today) < toOrdinal(first.start_date)) return `تبدأ الدورة ${fmt.num(first.cycle_no)} في ${fmt.day(first.start_date)}`;
  const position = cyclePosition(goals, today);
  if (position === undefined) return NOTHING_DUE;
  return `الدورة ${fmt.num(position.cycle.cycle_no)}: ${cycleDayText(position)} · ${position.cycle.theme}`;
}

/** «1877 يوماً»: the count of days is written without a grouping comma, as the design's line is. */
function daysText(n: number): string {
  return fmt.count(n, 'day').replace(fmt.num(n), fmt.num(n, { useGrouping: false }));
}

function planLine(goals: GoalsOut, today: Day): string {
  const total = goals.milestones.length;
  if (total === 0) return NOTHING_DUE;
  const done = goals.milestones.filter((m) => m.done).length;
  const last = planSpan(goals, today).end;
  const left = toOrdinal(last) - toOrdinal(today);
  const progress = `${fmt.num(done)} من ${fmt.num(total)} محطة`;
  return left > 0 ? `${progress} · ${daysText(left)} حتى ${fmt.day(last)}` : progress;
}

export function horizonLines({ goals, today, openPriorities, habitsLeft, weekStart }: HorizonInput): HorizonLine[] {
  const startsOn = weekStart ?? getWeekStart();
  const week = dueIn(goals, today, 'week', startsOn);
  const month = dueIn(goals, today, 'month', startsOn);
  const nearest = week[0]?.milestone.title;
  return [
    { key: 'day', label: 'اليوم', text: dayLine(openPriorities, habitsLeft) },
    {
      key: 'week',
      label: 'الأسبوع',
      text: week.length === 0 || nearest === undefined ? NOTHING_DUE : `${dueMilestonesText(week.length)}، أقربها ${nearest}`,
    },
    { key: 'month', label: 'الشهر', text: month.length === 0 ? NOTHING_DUE : dueMilestonesText(month.length) },
    { key: 'cycle', label: 'الدورة', text: cycleLine(goals, today) },
    { key: 'plan', label: 'الخطة', text: planLine(goals, today) },
  ];
}
