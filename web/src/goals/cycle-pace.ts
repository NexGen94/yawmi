// The pace of the whole cycle (3.7, A7-10): what share of the cycle's milestones is done against the share of its
// days gone, and how many big goals are ahead, on pace or behind. A big goal with no milestone in the cycle has no
// pace and is not counted. Read from the plan alone; nothing is sent.

import type { CyclePosition } from './cycle';
import type { GoalsOut } from './types';

/** How far a goal's done share may stray from the days gone and still be «على الوتيرة». */
export const PACE_TOLERANCE = 0.1;

export interface CyclePace {
  /** 0..1: the cycle's milestones done. `null` when the cycle has none. */
  done: number | null;
  /** 0..1: the days of the cycle gone, today included. */
  elapsed: number;
  ahead: number;
  on: number;
  behind: number;
}

export function cyclePace(goals: GoalsOut, position: CyclePosition): CyclePace {
  const elapsed = position.phase === 'review' ? 1 : Math.min(1, position.index / position.length);
  const mine = goals.milestones.filter((m) => m.cycle_no === position.cycle.cycle_no);
  const byGoal = new Map<string, { total: number; done: number }>();
  for (const m of mine) {
    if (m.outcome_code === null || m.outcome_code === undefined) continue;
    const row = byGoal.get(m.outcome_code) ?? { total: 0, done: 0 };
    row.total += 1;
    if (m.done) row.done += 1;
    byGoal.set(m.outcome_code, row);
  }
  const out: CyclePace = {
    done: mine.length === 0 ? null : mine.filter((m) => m.done).length / mine.length,
    elapsed,
    ahead: 0,
    on: 0,
    behind: 0,
  };
  for (const { total, done } of byGoal.values()) {
    const share = done / total;
    if (share > elapsed + PACE_TOLERANCE) out.ahead += 1;
    else if (share < elapsed - PACE_TOLERANCE) out.behind += 1;
    else out.on += 1;
  }
  return out;
}
