// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import {
  addMonths,
  agendaSpan,
  monthSpan,
  monthWeeks,
  parseDay,
  parseView,
  startOfWeek,
  summarize,
  weekSpan,
} from '../../src/pages/calendar/model';
import { habit, item } from '../helpers/calendar-fixtures';

// The pure part of the calendar: spans, steps and keys by ordinal arithmetic (never local `Date`
// math), the address, and the one summary of a day.

describe('weeks follow the first day of the person', () => {
  it('the start of the week of Tuesday 2026-11-10', () => {
    expect(startOfWeek('2026-11-10', 'sun')).toBe('2026-11-08');
    expect(startOfWeek('2026-11-10', 'mon')).toBe('2026-11-09');
    expect(startOfWeek('2026-11-10', 'sat')).toBe('2026-11-07');
  });

  it('a first day is its own week start', () => {
    expect(startOfWeek('2026-11-08', 'sun')).toBe('2026-11-08');
    expect(startOfWeek('2026-11-09', 'mon')).toBe('2026-11-09');
    expect(startOfWeek('2026-11-07', 'sat')).toBe('2026-11-07');
  });

  it('weekSpan is seven days from the week start', () => {
    expect(weekSpan('2026-11-10', 'mon')).toEqual({ from: '2026-11-09', to: '2026-11-15', days: 7 });
  });
});

describe('months and their rows', () => {
  it('November 2026 is five rows from a Sunday, six from a Monday', () => {
    expect(monthWeeks('2026-11-10', 'sun')).toHaveLength(5);
    expect(monthWeeks('2026-11-10', 'mon')).toHaveLength(6);
    expect(monthWeeks('2026-11-10', 'sun')[0]?.[0]).toBe('2026-11-01');
    expect(monthWeeks('2026-11-10', 'mon')[0]?.[0]).toBe('2026-10-26');
  });

  it('August 2026 from a Sunday is six rows, 42 days', () => {
    const weeks = monthWeeks('2026-08-15', 'sun');
    expect(weeks).toHaveLength(6);
    expect(weeks[0]?.[0]).toBe('2026-07-26');
    expect(weeks[5]?.[6]).toBe('2026-09-05');
    expect(monthSpan('2026-08-15', 'sun')).toEqual({ from: '2026-07-26', to: '2026-09-05', days: 42 });
  });

  it('no month, whatever the week start, needs more than 42 days (inside the cap of 62)', () => {
    for (const weekStart of ['sat', 'sun', 'mon'] as const) {
      for (let m = 1; m <= 12; m++) {
        const day = `2026-${String(m).padStart(2, '0')}-15`;
        expect(monthSpan(day, weekStart).days).toBeLessThanOrEqual(42);
      }
    }
  });

  it('addMonths clamps the day to the last day of the month it lands in', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('the agenda is 14 days from the day', () => {
    expect(agendaSpan('2026-11-10')).toEqual({ from: '2026-11-10', to: '2026-11-23', days: 14 });
  });
});

describe('the address', () => {
  it('a view is one of three; anything else is the default of the width', () => {
    expect(parseView('week', true)).toBe('week');
    expect(parseView('month', false)).toBe('month');
    expect(parseView('agenda', true)).toBe('agenda');
    expect(parseView('bogus', true)).toBe('month');
    expect(parseView(undefined, false)).toBe('week');
  });

  it('a day is a real calendar day or nothing', () => {
    expect(parseDay('2026-11-10')).toBe('2026-11-10');
    expect(parseDay('2026-02-30')).toBeUndefined();
    expect(parseDay('nope')).toBeUndefined();
    expect(parseDay(undefined)).toBeUndefined();
  });
});

describe('the summary of a day', () => {
  const today = '2026-11-10';

  it('a habit with no log is «not logged» before today and «scheduled» from today on; `missed` is the first', () => {
    const items = [habit('2026-11-05', 'none'), habit('2026-11-06', 'missed'), habit('2026-11-10', 'none'), habit('2026-11-12', 'none')];
    expect(summarize('2026-11-05', items, today).habits.unlogged).toBe(1);
    expect(summarize('2026-11-06', items, today).habits.unlogged).toBe(1);
    expect(summarize('2026-11-10', items, today).habits.scheduled).toBe(1);
    expect(summarize('2026-11-12', items, today).habits.scheduled).toBe(1);
    expect(summarize('2026-11-12', items, today).habits.unlogged).toBe(0);
  });

  it('skip and vacation are rest days; done is done', () => {
    const day = [habit('2026-11-09', 'skip', 'أ', 'a'), habit('2026-11-09', 'vacation', 'ب', 'b'), habit('2026-11-09', 'done', 'ج', 'c')];
    const s = summarize('2026-11-09', day, today);
    expect(s.habits).toMatchObject({ rest: 2, done: 1, unlogged: 0, scheduled: 0 });
    expect(s.count).toBe(3);
  });

  it('counts the other kinds apart, and marks an open task before today as late', () => {
    const day = [
      item({ kind: 'task', day: '2026-11-08', title: 'تقرير' }),
      item({ kind: 'task', day: '2026-11-08', title: 'فاتورة', status: 'done' }),
      item({ kind: 'milestone', day: '2026-11-08', title: 'محطة' }),
      item({ kind: 'focus', day: '2026-11-08', title: 'تركيز', minutes: 25 }),
      item({ kind: 'breath', day: '2026-11-08', title: 'تنفس', minutes: 5 }),
      item({ kind: 'meditation', day: '2026-11-08', title: 'تأمل', minutes: 10 }),
      item({ kind: 'journal', day: '2026-11-08', title: 'يومية الصباح' }),
    ];
    const s = summarize('2026-11-08', day, today);
    expect(s.tasks).toMatchObject({ open: 1, done: 1, late: 1 });
    expect(s.milestones).toBe(1);
    expect(s.sessions).toBe(3);
    expect(s.journal).toBe(1);
    expect(s.count).toBe(7);
    expect(summarize('2026-11-10', [item({ kind: 'task', day: '2026-11-10', title: 'اليوم' })], today).tasks.late).toBe(0);
  });

  it('an empty day has no marks and a count of zero', () => {
    const s = summarize('2026-11-11', [], today);
    expect(s.count).toBe(0);
    expect(s.marks).toEqual([]);
  });

  it('the marks are the distinct kinds of the day, in a fixed order', () => {
    const day = [item({ kind: 'journal', day: '2026-11-09' }), item({ kind: 'task', day: '2026-11-09', title: 'م' }), habit('2026-11-09', 'done')];
    expect(summarize('2026-11-09', day, today).marks.map((m) => m.mark)).toEqual(['done', 'task', 'journal']);
  });
});
