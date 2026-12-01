// The days a plan covers, read from the user's own data (W1, D-102): no plan starts or ends on a
// date built into the code. See `planSpan` and `timelineSpan` below. With nothing dated the plan is
// one day, today.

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
  const ends = datedOrdinals(source).ends;
  const start = starts.length > 0 ? Math.min(...starts) : toOrdinal(today);
  const end = Math.max(start, ...ends);
  return { start: fromOrdinal(start), end: fromOrdinal(end) };
}

/** The days a chart of the plan draws: `planSpan`, reaching back to the earliest day anything is
 *  dated on, so no milestone falls off the left edge when it is older than the plan's start. */
export function timelineSpan(source: SpanSource, today: Day): PlanSpan {
  const plan = planSpan(source, today);
  const { starts, ends } = datedOrdinals(source);
  const first = Math.min(toOrdinal(plan.start), ...starts, ...ends);
  return { start: fromOrdinal(first), end: plan.end };
}

function datedOrdinals(source: SpanSource): { starts: number[]; ends: number[] } {
  const starts = source.cycles.map((c) => ordinalOf(c.start_date)).filter((n): n is number => n !== null);
  const ends = [
    ...source.cycles.map((c) => ordinalOf(c.end_date)),
    ...source.milestones.map((m) => (m.due_date === null ? null : ordinalOf(m.due_date))),
    ...(source.outcomes ?? []).map((o) => ordinalOf(o.target_date)),
  ].filter((n): n is number => n !== null);
  return { starts, ends };
}
