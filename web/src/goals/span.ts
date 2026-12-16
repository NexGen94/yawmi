// The days a plan covers, read from the user's own data (W1, D-102): no plan starts or ends on a
// date built into the code. See `planSpan` below. With nothing dated the plan is one day, today.

import { fromOrdinal, toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';

export interface PlanSpan {
  start: Day;
  end: Day;
}

export interface SpanSource {
  cycles: readonly { start_date: Day; end_date: Day }[];
  milestones: readonly { due_date: Day | null }[];
  outcomes?: readonly { target_date: Day }[];
}

/** The server's absolute bound for a goal date (`FIRST_DAY` and `LAST_DAY` in habits/models.py). */
export const FIRST_DAY: Day = '2000-01-01';
export const LAST_DAY: Day = '2099-12-31';

const ordinalOf = (day: Day): number | null => {
  try {
    return toOrdinal(day);
  } catch {
    return null;
  }
};

/** The plan's own days: it starts on the first day of the first cycle, else `today` (the server's
 *  `plan_start` in api/yawmi/goals/service.py: the two must agree, they draw the same pace line),
 *  and ends on the last day any cycle, milestone or big goal mentions; `end` is never before `start`. */
export function planSpan(source: SpanSource, today: Day): PlanSpan {
  const starts = source.cycles.map((c) => ordinalOf(c.start_date)).filter((n): n is number => n !== null);
  const ends = datedEnds(source);
  const start = starts.length > 0 ? Math.min(...starts) : toOrdinal(today);
  const end = Math.max(start, ...ends);
  return { start: fromOrdinal(start), end: fromOrdinal(end) };
}

/** Every day a cycle ends on, a milestone is due on or a big goal is aimed at. */
function datedEnds(source: SpanSource): number[] {
  return [
    ...source.cycles.map((c) => ordinalOf(c.end_date)),
    ...source.milestones.map((m) => (m.due_date === null ? null : ordinalOf(m.due_date))),
    ...(source.outcomes ?? []).map((o) => ordinalOf(o.target_date)),
  ].filter((n): n is number => n !== null);
}
