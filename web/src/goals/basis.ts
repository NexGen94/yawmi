// What the pace of an outcome is measured on: the same rule as the server's (`load_pace` in
// api/yawmi/goals/service.py, design 9.4), so the home page never says what the goal page denies.
// A cumulative KPI of the outcome with a positive target is the basis (the first by code), and it is
// expected to climb on a straight line to its target. Every other outcome is paced on its milestones,
// and what is expected today is the count of them due on or before today (`milestones_due`; Task 25,
// I-2): the line over all of them marked every such outcome behind from the plan's second day. The
// readings come from the plan itself (`kpis[].latest`), so there is no request per goal.

import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import type { GoalOutcome } from './types';

/** The units that count what is finished, so the KPI is a total reached by the due day
 *  (`TOTAL_UNITS` of the server, `api/yawmi/domain/habits.py`): never the code, which is the user's own word. */
export const TOTAL_UNITS: ReadonlySet<string> = new Set(['كتاب', 'مشروع', 'ورشة']);

interface KpiShape {
  unit: string;
  frequency: string;
}

/** A KPI that is a total by the due day (`is_total_unit`). */
export const isTotal = (k: Pick<KpiShape, 'unit'>): boolean => TOTAL_UNITS.has(k.unit.trim());

/** A total whose line is the current calendar year's: its frequency is not the cycle's (`is_yearly_total`). */
export const isYearlyTotal = (k: KpiShape): boolean => isTotal(k) && k.frequency !== 'cycle';

export interface PaceBasis {
  start: Day;
  due: Day;
  /** Where the outcome stands; `null` when there is nothing to measure yet (it is then not judged). */
  current: number | null;
  target: number;
  /** `milestones`: what is expected today is `expected`, a count. `kpi`: it is the line from `start` to `due`. */
  kind: 'kpi' | 'milestones';
  /** On the milestone basis, the milestones due on or before today. */
  expected: number | null;
}

/** The first and last day of the line of the yearly KPI: from 1 January (or the plan start, if later) to 31 December. */
function yearSpan(today: Day, planStart: Day): [Day, Day] {
  const year = today.slice(0, 4);
  const january = `${year}-01-01`;
  return [january > planStart ? january : planStart, `${year}-12-31`];
}

/** `planStart` is where every pace line begins: the first day of the user's first cycle (or today with none). */
export function paceBasis(outcome: GoalOutcome, today: Day, planStart: Day): PaceBasis {
  const usable = outcome.kpis
    .filter((k) => k.target !== null && Number.isFinite(k.target) && k.target > 0 && k.direction === 'up' && isTotal(k))
    .sort((a, b) => a.code.localeCompare(b.code));
  const chosen = usable[0];
  if (chosen === undefined || chosen.target === null) {
    const total = outcome.milestones_total;
    return {
      start: planStart,
      due: outcome.target_date,
      current: total > 0 ? outcome.milestones_done : null,
      target: total,
      kind: 'milestones',
      expected: outcome.milestones_due,
    };
  }
  const [start, due] = isYearlyTotal(chosen) ? yearSpan(today, planStart) : [planStart, outcome.target_date];
  const latest = chosen.latest;
  // the server reads the readings of the line itself: one before its start is not one
  const reading = latest !== null && latest.day >= start && toOrdinal(latest.day) <= toOrdinal(today) ? latest.value : null;
  return { start, due, current: reading, target: chosen.target, kind: 'kpi', expected: null };
}

