import { describe, expect, it } from 'vitest';

import type { HabitLogOut } from '../../src/data/pending';
import { overviewOf, periodOf } from '../../src/pages/habits/overview';
import { habit } from '../helpers/today-fixtures';

// V3-08 (§3.6, A5-20..25): «نظرة على العادات», the habits × the days of a week or a month, and the numbers of that
// period: the share done, the logs, the longest run, the full days.

const TODAY = '2026-11-10'; // a Tuesday
const READ = habit('read', 'القراءة', { start_day: '2026-10-01' });
const WALK = habit('walk', 'المشي', { start_day: '2026-10-01' });
const done = (habit_code: string, day: string): HabitLogOut => ({ habit_code, day, status: 'done', value: null }) as HabitLogOut;

describe('the period of the card', () => {
  it('a week from the first day of the week, and the one before with a step back', () => {
    expect(periodOf('week', TODAY, 0, 'sat')).toEqual({ first: '2026-11-07', days: 7 });
    expect(periodOf('week', TODAY, -1, 'sat')).toEqual({ first: '2026-10-31', days: 7 });
  });

  it('a month from its first day, its own length', () => {
    expect(periodOf('month', TODAY, 0, 'sat')).toEqual({ first: '2026-11-01', days: 30 });
    expect(periodOf('month', TODAY, -1, 'sat')).toEqual({ first: '2026-10-01', days: 31 });
  });
});

describe('the numbers of the period', () => {
  const week = periodOf('week', TODAY, 0, 'sat'); // 7..13 November, today the 10th
  const logs = [
    done('read', '2026-11-07'),
    done('read', '2026-11-08'),
    done('read', '2026-11-09'),
    done('read', '2026-11-10'),
    done('walk', '2026-11-07'),
    done('walk', '2026-11-09'),
  ];
  const view = overviewOf([READ, WALK], logs, week, TODAY);

  it('a row per habit, a cell per day, the days after today to come', () => {
    expect(view.rows.map((r) => r.title)).toEqual(['القراءة', 'المشي']);
    expect(view.rows[0]?.cells.map((c) => c.state)).toEqual(['done', 'done', 'done', 'done', 'future', 'future', 'future']);
    expect(view.rows[1]?.cells.map((c) => c.state)).toEqual(['done', 'missed', 'done', 'none', 'future', 'future', 'future']);
  });

  it('the share done counts the days that could be judged: 6 of 7 (today, not yet logged, is not one)', () => {
    expect(view.numbers.rate).toBeCloseTo(6 / 7);
  });

  it('the logs, the longest run of one habit, and the days every habit was done', () => {
    expect(view.numbers.logged).toBe(6);
    expect(view.numbers.longest).toBe(4);
    expect(view.numbers.fullDays).toBe(2);
  });

  it('a habit not in force is left out, and a period with nothing to judge has no share', () => {
    const old = habit('old', 'قديمة', { active: false });
    const empty = overviewOf([old], [], periodOf('week', TODAY, 1, 'sat'), TODAY);
    expect(empty.rows).toEqual([]);
    expect(empty.numbers.rate).toBeNull();
  });
});

describe('today, while it is not over', () => {
  const week = periodOf('week', TODAY, 0, 'sat');
  const MINUTES = habit('english', 'الإنجليزية', { start_day: '2026-10-01', kind: 'duration', unit: 'min', target_per_period: 45 });
  const SUGAR = habit('sugar', 'ترك السكر', { start_day: '2026-10-01', polarity: 'abstain' });

  it('a day partly done today is still open: not a miss, not judged', () => {
    const logs = [
      { habit_code: 'english', day: '2026-11-09', status: 'done', value: 45 },
      { habit_code: 'english', day: TODAY, status: 'done', value: 20 },
    ] as HabitLogOut[];
    const view = overviewOf([MINUTES], logs, week, TODAY);
    expect(view.rows[0]?.cells[3]?.state).toBe('none');
    // the 7th and 8th missed, the 9th done; today is not counted
    expect(view.numbers.rate).toBeCloseTo(1 / 3);
  });

  it('a slip logged today is a miss already', () => {
    const view = overviewOf([SUGAR], [{ habit_code: 'sugar', day: TODAY, status: 'done', value: null } as HabitLogOut], week, TODAY);
    expect(view.rows[0]?.cells[3]?.state).toBe('missed');
  });
});

describe('days before the logs the page holds', () => {
  it('are not known: neither drawn nor counted as misses', () => {
    const october = periodOf('month', TODAY, -1, 'sat'); // 1..31 October
    const logs = [done('read', '2026-10-05'), done('read', '2026-10-12'), done('read', '2026-10-13')];
    // the page holds logs from the 12th: the 5th was done, but it is not in what the page read
    const view = overviewOf([READ], logs, october, TODAY, '2026-10-12');
    const cells = view.rows[0]?.cells ?? [];
    expect(cells.slice(0, 11).every((c) => c.state === 'unknown')).toBe(true);
    expect(cells[11]?.state).toBe('done');
    // judged from the 12th to the 31st: 20 days, 2 done
    expect(view.numbers.rate).toBeCloseTo(2 / 20);
    // a day not known is neither a full day nor part of a run
    expect(view.numbers.fullDays).toBe(2);
    expect(view.numbers.longest).toBe(2);
  });
});
