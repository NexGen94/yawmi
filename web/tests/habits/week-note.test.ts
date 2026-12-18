import { describe, expect, it } from 'vitest';

import type { HabitLogOut } from '../../src/data/pending';
import { weekNote } from '../../src/pages/habits/weekNote';
import { habit } from '../helpers/today-fixtures';

// V3-08 (prototype V3-00): «ملاحظة الأسبوع» on the board, one or two plain sentences from this week's logs: the
// weakest time of the day, and the longest break of a habit. Said without a question, an order or an address.

const TODAY = '2026-11-10'; // a Tuesday; the week from Saturday the 7th
const done = (habit_code: string, day: string): HabitLogOut => ({ habit_code, day, status: 'done', value: null }) as HabitLogOut;
const WAKE = habit('wake', 'تمارين الإطالة', { start_day: '2026-10-01', anchor: 'after_wake' });
const NIGHT = habit('night', 'بلا شاشات', { start_day: '2026-10-01', anchor: 'before_sleep' });

describe('«ملاحظة الأسبوع»', () => {
  it('names the weakest time of the day and the longest break of the week', () => {
    const logs = ['2026-11-07', '2026-11-08', '2026-11-09'].map((d) => done('wake', d)).concat([done('night', '2026-11-07')]);
    const note = weekNote([WAKE, NIGHT], logs, TODAY, 'sat');
    expect(note).toEqual(['عادات المساء أضعف هذا الأسبوع: 33% مقابل 100% للصباح.', 'أطول انقطاع هذا الأسبوع: «بلا شاشات»، يومان.']);
  });

  it('a break of one day is not news, and one time of the day alone is not compared', () => {
    const logs = ['2026-11-07', '2026-11-09'].map((d) => done('wake', d));
    expect(weekNote([WAKE], logs, TODAY, 'sat')).toEqual(['لا انقطاع يُذكر هذا الأسبوع حتى الآن.']);
  });

  it('today not yet logged is not a miss, and with nothing to judge it says so', () => {
    const fresh = habit('fresh', 'جديدة', { start_day: TODAY, anchor: 'free' });
    expect(weekNote([fresh], [], TODAY, 'sat')).toEqual(['لا أيام تُقاس هذا الأسبوع بعد.']);
  });

  it('never asks or orders', () => {
    const logs = [done('wake', '2026-11-07')];
    for (const line of weekNote([WAKE, NIGHT], logs, TODAY, 'sat')) {
      expect(line).not.toContain('؟');
      expect(line).not.toContain('!');
    }
  });
});
