import { describe, expect, it } from 'vitest';

import { DEFAULT_CHIP, DEFAULT_WEEK_START, dueChips } from '../../src/tasks/chips';

const chip = (today: string, weekStart: 'sat' | 'sun' | 'mon', id: string) => dueChips(today, weekStart).find((c) => c.id === id)?.due;

describe('the date chips of the quick add and the form', () => {
  it('«هذا الأسبوع» is the last day of the current week (2026-12-01 is a Tuesday)', () => {
    expect(chip('2026-12-01', 'sun', 'week')).toBe('2026-12-05');
    expect(chip('2026-12-01', 'sat', 'week')).toBe('2026-12-04');
    expect(chip('2026-12-01', 'mon', 'week')).toBe('2026-12-06');
  });

  it('has اليوم · غداً · هذا الأسبوع · بلا موعد, in that order', () => {
    const chips = dueChips('2026-12-01', 'sun');
    expect(chips.map((c) => c.label)).toEqual(['اليوم', 'غداً', 'هذا الأسبوع', 'بلا موعد']);
    expect(chips.map((c) => c.due)).toEqual(['2026-12-01', '2026-12-02', '2026-12-05', null]);
  });

  it('crosses a month end for tomorrow', () => {
    expect(chip('2026-12-31', 'sun', 'tomorrow')).toBe('2027-01-01');
  });

  it('starts each scope on its chip, and names one default week start', () => {
    expect(DEFAULT_CHIP).toEqual({ today: 'today', upcoming: 'tomorrow', nodate: 'none', done: 'today' });
    expect(DEFAULT_WEEK_START).toBe('sun');
  });
});
