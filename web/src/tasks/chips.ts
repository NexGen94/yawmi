// The date chips of the quick add and the form: اليوم · غداً · هذا الأسبوع · بلا موعد.

import { fromOrdinal, toOrdinal } from '../domain/days';
import { periodBounds } from '../domain/periods';
import type { Day, WeekStart } from '../domain/types';
import type { Scope } from './types';

// W4: replace with the user's week start. Until the per-user setting exists, the week begins on Sunday
// (design section 13), as on home and the habits pages.
export const DEFAULT_WEEK_START: WeekStart = 'sun';

export type ChipId = 'today' | 'tomorrow' | 'week' | 'none';

export interface DueChip {
  id: ChipId;
  label: string;
  due: Day | null;
}

/** The chips for `today`; «هذا الأسبوع» is the last day of the current week. */
export function dueChips(today: Day, weekStart: WeekStart = DEFAULT_WEEK_START): DueChip[] {
  return [
    { id: 'today', label: 'اليوم', due: today },
    { id: 'tomorrow', label: 'غداً', due: fromOrdinal(toOrdinal(today) + 1) },
    { id: 'week', label: 'هذا الأسبوع', due: periodBounds(today, 'week', weekStart).end },
    { id: 'none', label: 'بلا موعد', due: null },
  ];
}

/** The chip the quick add starts on, by scope. */
export const DEFAULT_CHIP: Record<Scope, ChipId> = { today: 'today', upcoming: 'tomorrow', nodate: 'none', done: 'today' };
