// What the goal page builds from its target (goals/target.ts): the milestones it lists, the titles its log shows, and
// the link that starts a habit from it. Apart from goals/target.ts, which the first load reads to name a task's goal,
// because only the goal page uses them (the first-load budget, tests/first-load-split.test.ts).

import type { GoalTarget } from './target';
import type { MilestoneFull, PaceOut } from './types';

/** The milestones a goal page lists and edits. */
export function milestonesOf(target: GoalTarget): MilestoneFull[] {
  return target.kind === 'milestone' ? [target.milestone] : target.milestones;
}

/** The titles of the pages whose edits the log shows, by page id. */
export function titlesOf(target: GoalTarget): Map<string, string> {
  const titles = new Map<string, string>();
  for (const m of milestonesOf(target)) titles.set(m.page_id, m.title);
  if (target.kind === 'card') titles.set(target.card.page_id, target.card.title);
  if (target.kind === 'outcome') for (const c of target.cards) titles.set(c.page_id, c.title);
  return titles;
}

const KPI_PERIOD: Record<string, 'day' | 'week' | 'month'> = { daily: 'day', weekly: 'week', monthly: 'month' };

/** The editor of habits opened on a draft for this goal (task 12's link: `goal` is a milestone or a
 *  card page, `kpi` and `period` ask for a numeric target). An outcome starts from its next open
 *  milestone, else its first card; none: `undefined`. The pace names the indicator the draft follows, when it has one. */
export function habitHref(target: GoalTarget, pace: PaceOut | null | undefined): string | undefined {
  // An outcome starts from its next open milestone, else from one of its cards (the server takes both).
  const goal =
    target.kind === 'outcome'
      ? (target.outcome.next_milestone?.page_id ?? target.cards[0]?.page_id)
      : target.kind === 'card'
        ? target.card.page_id
        : target.milestone.page_id;
  if (!goal) return undefined;
  const query = new URLSearchParams({ goal });
  if (target.kind === 'outcome' && pace?.kpi_code) {
    const frequency = target.outcome.kpis.find((k) => k.code === pace.kpi_code)?.frequency ?? '';
    query.set('kpi', pace.kpi_code);
    query.set('period', KPI_PERIOD[frequency] ?? 'week');
  }
  return `/habits/new?${query.toString()}`;
}
