// What each state of a day is called in the week strip and the year grid: one word per state, so the
// state is never told by shape or colour alone. A missed day is neutral («لم يكتمل»): no red, no blame.

import type { DayState } from '../../charts/Heatmap';

const WORDS: Record<DayState, string> = {
  done: 'منجزة',
  missed: 'لم يكتمل',
  skipped: 'يوم راحة أو تخطٍّ',
  off: 'غير مجدولة',
  none: 'لا تسجيل',
  future: 'لم يأتِ بعد',
};

/** For an abstain habit a kept day is «منجزة» and the one mark against it is a slip. */
const ABSTAIN_MISSED = 'انزلاق مسجَّل';

export function dayWord(state: DayState, abstain = false): string {
  return state === 'missed' && abstain ? ABSTAIN_MISSED : WORDS[state];
}
