// The roll-up of a big goal's small goals, as the server sends it in `GoalOutcome.aggregate` (L-10 Q2, Q3,
// Q4): the headline number is `aggregate.completion`, the weighted mean of the small goals that have a
// measure. The web only reads it: it never works a percentage out of the children, and a missing
// number is a dash, never 0%. The milestone ratio stays beside it as a secondary fact.

import type { ComponentChildren } from 'preact';

import { fmt } from '../lib/format';
import { DASH, pctOrDash } from './format';
import './rollup.css';
import type { GoalOutcome } from './types';

export type Rollup = GoalOutcome['aggregate'];

/** The roll-up of an outcome, or `null` for a saved copy written before the server sent it. */
export const rollupOf = (outcome: Pick<GoalOutcome, 'aggregate'>): Rollup | null => (outcome.aggregate as Rollup | undefined) ?? null;

/** The headline number of a big goal: the server's roll-up as a ratio, or `null` when nothing is measured. */
export function headline(outcome: Pick<GoalOutcome, 'aggregate'>): number | null {
  const value = rollupOf(outcome)?.completion;
  return value !== null && value !== undefined && Number.isFinite(value) ? value : null;
}

/** «83%» or a dash. */
export const headlineText = (outcome: Pick<GoalOutcome, 'aggregate'>): string => pctOrDash(headline(outcome));

/** «المحطات 4 من 6»: the milestones, the secondary fact. */
export const milestonesText = (outcome: Pick<GoalOutcome, 'milestones_done' | 'milestones_total'>): string =>
  `المحطات ${fmt.num(outcome.milestones_done)} من ${fmt.num(outcome.milestones_total)}`;

/** «يُقاس 2 من 3»: how many of the small goals have a measure and enter the mean. */
export const measuredText = (rollup: Rollup): string => `يُقاس ${fmt.num(rollup.children_counted)} من ${fmt.num(rollup.children_total)}`;

export const NO_CHILDREN = 'لا أهداف صغيرة مرتبطة بعد';
export const WEIGHTED = 'بأوزان مخصّصة';

/** The facts under the number of a big goal, one short line each: the milestones, how many small goals are
 *  measured, how many have no measure yet (said plainly, no blame) and whether the weights are the person's own. */
export function RollupFacts({ outcome, class: extra }: { outcome: GoalOutcome; class?: string }) {
  const rollup = rollupOf(outcome);
  const facts: ComponentChildren[] = [milestonesText(outcome)];
  if (rollup !== null) {
    if (rollup.children_total === 0) facts.push(NO_CHILDREN);
    else facts.push(`الأهداف الصغيرة: ${measuredText(rollup)}`);
    if (rollup.unmeasured > 0) facts.push(`بلا مقياس بعد: ${fmt.num(rollup.unmeasured)}`);
    if (rollup.weighted) facts.push(WEIGHTED);
  }
  // spans, not a list: the facts sit inside the summary of the tree row, which holds phrasing content only
  return (
    <span class={extra === undefined ? 'rollup-facts' : `rollup-facts ${extra}`}>
      {facts.map((fact, i) => (
        <span key={i} class="rollup-fact">
          {fact}
        </span>
      ))}
    </span>
  );
}

export { DASH };
