// The goals a task can belong to: the plan's outcomes and cards (the refs the server accepts besides a
// milestone's page). Read from `GET /v1/goals`, shared with the goals pages; nothing is edited here.

import type { GoalsOut } from '../goals/types';
import { resolveGoal, titleOf } from '../goals/target';

export interface GoalChoice {
  ref: string;
  title: string;
}

/** The big goals (outcomes) and then the small ones (cards), in the order the plan has them. */
export function goalChoices(goals: GoalsOut | undefined): GoalChoice[] {
  if (goals === undefined) return [];
  return [
    ...goals.outcomes.map((o) => ({ ref: o.code, title: o.title })),
    ...goals.cards.map((c) => ({ ref: c.page_id, title: c.title })),
  ];
}

/** The title of the goal `ref` names (an outcome, a card or a milestone), or null when the plan has none. */
export function goalTitle(goals: GoalsOut | undefined, ref: string): string | null {
  if (goals === undefined) return null;
  const target = resolveGoal(goals, ref);
  return target === undefined ? null : titleOf(target);
}
