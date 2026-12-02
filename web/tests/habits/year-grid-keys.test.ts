import { describe, expect, it } from 'vitest';

import { nextIndex, YEAR_DAYS } from '../../src/pages/habits/yearGrid';

const LAST = YEAR_DAYS - 1;
// A column is 7 days: the row of index i is i % 7. The WAI-ARIA grid pattern stops at the edge of a row.
describe('the year grid keys: ArrowUp and ArrowDown stay inside their column', () => {
  it('ArrowDown on the last row of a column does not wrap to the first row of the next', () => {
    expect(nextIndex('ArrowDown', 6, 0, LAST, true)).toBe(6);
    expect(nextIndex('ArrowDown', 13, 0, LAST, true)).toBe(13);
    expect(nextIndex('ArrowDown', LAST, 0, LAST, true)).toBe(LAST);
  });

  it('ArrowUp on the first row of a column does not wrap to the last row of the previous', () => {
    expect(nextIndex('ArrowUp', 7, 0, LAST, true)).toBe(7);
    expect(nextIndex('ArrowUp', 0, 0, LAST, true)).toBe(0);
    // the phone window starts on a column edge too
    expect(nextIndex('ArrowUp', 182, 182, LAST, true)).toBe(182);
  });

  it('inside a column they still move one day', () => {
    expect(nextIndex('ArrowDown', 5, 0, LAST, true)).toBe(6);
    expect(nextIndex('ArrowUp', 6, 0, LAST, true)).toBe(5);
    expect(nextIndex('ArrowDown', 14, 0, LAST, false)).toBe(15);
  });

  it('the other keys are as they were', () => {
    expect(nextIndex('ArrowRight', 20, 0, LAST, true)).toBe(13);
    expect(nextIndex('ArrowLeft', 20, 0, LAST, true)).toBe(27);
    expect(nextIndex('PageUp', 100, 0, LAST, true)).toBe(72);
    expect(nextIndex('Home', 100, 0, LAST, true)).toBe(0);
    expect(nextIndex('End', 100, 0, LAST, true)).toBe(LAST);
    expect(nextIndex('x', 100, 0, LAST, true)).toBeNull();
  });
});
