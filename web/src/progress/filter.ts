// The habits page's status filter: which states a filter shows, and how many each one counts. Apart from
// progress/state.ts, which the first load reads for a habit's state, because only the habits page filters (the
// first-load budget, tests/first-load-split.test.ts).

import type { HabitState, StatusFilterValue } from './state';

/** «فعّالة» is active; «منجزة» is done and ended; «قيد الاستحقاق» is late; «الكل» is all six states. */
export function matchesFilter(state: HabitState, filter: StatusFilterValue): boolean {
  switch (filter) {
    case 'active':
      return state === 'active';
    case 'done':
      return state === 'done' || state === 'ended';
    case 'late':
      return state === 'late';
    case 'all':
      return true;
  }
}

const FILTERS: readonly StatusFilterValue[] = ['active', 'done', 'late', 'all'];

export function countByFilter(states: readonly HabitState[]): Record<StatusFilterValue, number> {
  const counts: Record<StatusFilterValue, number> = { active: 0, done: 0, late: 0, all: 0 };
  for (const state of states) for (const filter of FILTERS) if (matchesFilter(state, filter)) counts[filter] += 1;
  return counts;
}
