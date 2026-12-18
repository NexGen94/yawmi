import { describe, expect, it } from 'vitest';

import type { GridDay } from '../../src/pages/habits/dayStates';
import { patternWords, weekdayPattern } from '../../src/pages/habits/patterns';

// V3-08 (§3.6, A5-67..70): «الأنماط», the share done on each weekday of a span, and its strongest and weakest day.

// 2026-11-01 is a Sunday
const cell = (day: string, state: GridDay['state']): GridDay => ({ day, state });

describe('the share done by weekday', () => {
  const cells = [
    cell('2026-11-01', 'done'), // Sunday
    cell('2026-11-02', 'done'), // Monday
    cell('2026-11-03', 'missed'), // Tuesday
    cell('2026-11-06', 'skipped'), // Friday: a rest is neither done nor missed
    cell('2026-11-08', 'done'), // Sunday
    cell('2026-11-09', 'missed'), // Monday
    cell('2026-11-10', 'none'), // today, not yet logged
  ];

  it('one entry per weekday from the first day of the week, null where nothing could be judged', () => {
    const pattern = weekdayPattern(cells, 'sat');
    expect(pattern.map((p) => p.weekday)).toEqual([6, 0, 1, 2, 3, 4, 5]);
    expect(pattern.map((p) => p.rate)).toEqual([null, 1, 0.5, 0, null, null, null]);
  });

  it('says the strongest and the weakest day', () => {
    expect(patternWords(weekdayPattern(cells, 'sat'))).toBe('أقوى يوم: الأحد (100%) · أضعفه: الثلاثاء (0%)');
  });

  it('says so when there is nothing to compare', () => {
    expect(patternWords(weekdayPattern([cell('2026-11-01', 'done')], 'sat'))).toBe('لا فرق بين الأيام بعد.');
    expect(patternWords(weekdayPattern([], 'sat'))).toBe('لا أيام تُقاس في هذه المدة.');
  });
});

describe('today in the pattern', () => {
  it('today counts only once it is done: a day not over is not a weak day', () => {
    const cells = [cell('2026-11-03', 'done'), cell('2026-11-10', 'missed')]; // two Tuesdays, the 10th today
    expect(weekdayPattern(cells, 'sat', '2026-11-10').find((p) => p.weekday === 2)?.rate).toBe(1);
    expect(weekdayPattern([cell('2026-11-10', 'done')], 'sat', '2026-11-10').find((p) => p.weekday === 2)?.rate).toBe(1);
  });
});
