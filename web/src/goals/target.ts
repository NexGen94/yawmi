// What a goal page is about. `/goals/:ref` takes an outcome code (G-<8 hex>), a card or a milestone
// (its page id): the tree and the table link to all three. This resolves the reference against
// the plan, and builds the link that starts a habit from it.

import type { CardFull, GoalOutcome, GoalsOut, MilestoneFull } from './types';

export type GoalTarget =
  | { kind: 'outcome'; ref: string; outcome: GoalOutcome; milestones: MilestoneFull[]; cards: CardFull[] }
  | { kind: 'card'; ref: string; card: CardFull; milestones: MilestoneFull[] }
  | { kind: 'milestone'; ref: string; milestone: MilestoneFull; outcome: GoalOutcome | undefined; cards: CardFull[] };

/** A reference to an outcome by its code (G-<8 hex>). */
export const isOutcomeRef = (ref: string): boolean => /^G-[0-9a-f]{8}$/.test(ref);

/** The outcome, card or milestone `ref` names; `undefined` when the plan has none. */
export function resolveGoal(goals: GoalsOut, ref: string): GoalTarget | undefined {
  const outcome = goals.outcomes.find((o) => o.code === ref);
  if (outcome) {
    return {
      kind: 'outcome',
      ref,
      outcome,
      milestones: goals.milestones.filter((m) => m.outcome_code === ref),
      cards: goals.cards.filter((c) => c.outcome_codes.includes(ref)),
    };
  }
  const card = goals.cards.find((c) => c.page_id === ref);
  if (card) return { kind: 'card', ref, card, milestones: goals.milestones.filter((m) => m.card_page_ids.includes(ref)) };
  const milestone = goals.milestones.find((m) => m.page_id === ref);
  if (milestone) {
    return {
      kind: 'milestone',
      ref,
      milestone,
      outcome: goals.outcomes.find((o) => o.code === milestone.outcome_code),
      cards: goals.cards.filter((c) => milestone.card_page_ids.includes(c.page_id)),
    };
  }
  return undefined;
}

export function titleOf(target: GoalTarget): string {
  if (target.kind === 'outcome') return target.outcome.title;
  if (target.kind === 'card') return target.card.title;
  return target.milestone.title;
}
