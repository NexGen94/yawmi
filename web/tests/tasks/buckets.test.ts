import { afterEach, describe, expect, it } from 'vitest';

import { bucketTasks, DONE_WINDOW_DAYS, doneDayOf } from '../../src/tasks/buckets';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { applyOverlay } from '../../src/tasks/overlay';
import { serverTask } from './fixtures';

const items = (tasks: ReturnType<typeof serverTask>[]) => applyOverlay(tasks, []);

const OVERDUE = serverTask({ n: 1, title: 'متأخرة', due_day: '2026-11-28' });
const TODAY = serverTask({ n: 2, title: 'اليوم', due_day: '2026-12-01' });
const LATER = serverTask({ n: 3, title: 'قادمة', due_day: '2026-12-03' });
const NODATE = serverTask({ n: 4, title: 'بلا موعد' });
// 09:00Z is noon in Riyadh on 11-30; 21:30Z is 00:30 on 12-01 in Riyadh
const DONE_NOV30 = serverTask({ n: 5, title: 'أمس', done_at: '2026-11-30T09:00:00Z' });
const DONE_DEC1 = serverTask({ n: 6, title: 'الليلة', done_at: '2026-11-30T21:30:00Z' });
const DONE_OLD = serverTask({ n: 7, title: 'قديمة', done_at: '2026-10-15T09:00:00Z' });
const ARCHIVED = serverTask({ n: 8, title: 'مؤرشفة', due_day: '2026-12-01', archived: true });
const ALL = [OVERDUE, TODAY, LATER, NODATE, DONE_NOV30, DONE_DEC1, DONE_OLD, ARCHIVED];

const titles = (list: { title: string }[]) => list.map((t) => t.title);

describe('bucketTasks: the lists of the page, from the day passed in', () => {
  it('splits by today = 2026-12-01 and puts the done ones newest first', () => {
    const b = bucketTasks(items(ALL), '2026-12-01');
    expect(titles(b.overdue)).toEqual(['متأخرة']);
    expect(titles(b.today)).toEqual(['اليوم']);
    expect(titles(b.upcoming)).toEqual(['قادمة']);
    expect(titles(b.nodate)).toEqual(['بلا موعد']);
    // the 21:30Z one is 12-01 in Riyadh, so it comes before 11-30
    expect(titles(b.done)).toEqual(['الليلة', 'أمس']);
  });

  it('leaves out a done task older than the window and an archived one', () => {
    const b = bucketTasks(items(ALL), '2026-12-01');
    const all = [...b.overdue, ...b.today, ...b.upcoming, ...b.nodate, ...b.done];
    expect(titles(all)).not.toContain('قديمة');
    expect(titles(all)).not.toContain('مؤرشفة');
    expect(DONE_WINDOW_DAYS).toBe(30);
  });

  it('moves with the day it is given: on 2026-12-03 the task due that day is «today»', () => {
    const b = bucketTasks(items(ALL), '2026-12-03');
    expect(titles(b.today)).toEqual(['قادمة']);
    expect(titles(b.overdue)).toEqual(['متأخرة', 'اليوم']);
    expect(b.upcoming).toEqual([]);
  });

  it('keeps a done task a day inside the window and drops one a day outside it', () => {
    const edge = serverTask({ n: 9, title: 'حد', done_at: '2026-11-02T09:00:00Z' }); // 29 days before 12-01
    const out = serverTask({ n: 10, title: 'خارج', done_at: '2026-11-01T09:00:00Z' }); // 30 days before
    const b = bucketTasks(items([edge, out]), '2026-12-01');
    expect(titles(b.done)).toEqual(['حد']);
  });

  it('orders the open ones by due day (no date last), then position, then id', () => {
    const a = serverTask({ n: 21, title: 'ب', due_day: '2026-12-05', position: 2 });
    const b = serverTask({ n: 22, title: 'أ', due_day: '2026-12-05', position: 1 });
    const c = serverTask({ n: 23, title: 'ج', due_day: '2026-12-04', position: 9 });
    const d = serverTask({ n: 24, title: 'د', position: 0 });
    const out = bucketTasks(items([a, b, c, d]), '2026-12-01');
    expect(titles(out.upcoming)).toEqual(['ج', 'أ', 'ب']);
    const tie1 = serverTask({ n: 31, title: 'س', position: 5 });
    const tie2 = serverTask({ n: 30, title: 'ص', position: 5 });
    expect(titles(bucketTasks(items([tie1, tie2]), '2026-12-01').nodate)).toEqual(['ص', 'س']);
  });
});

describe('doneDayOf: the day a task was done, in the zone of today', () => {
  it('reads the instant through the one function of lib/today.ts', () => {
    expect(doneDayOf(items([DONE_DEC1])[0]!)).toBe('2026-12-01');
    expect(doneDayOf(items([DONE_NOV30])[0]!)).toBe('2026-11-30');
    expect(doneDayOf(items([TODAY])[0]!)).toBeNull();
  });
});

describe('doneDayOf follows the zone of the person (W4)', () => {
  afterEach(() => resetCalendar());

  it('files a task done at 21:30Z on 11-30 on 11-30 in Los Angeles, not on Riyadh\'s 12-01', () => {
    setCalendar({ timeZone: 'America/Los_Angeles', weekStart: 'mon' });
    expect(doneDayOf({ done: true, done_at: '2026-11-30T21:30:00Z' })).toBe('2026-11-30');
  });

  it('keeps the Riyadh day by default', () => {
    expect(doneDayOf({ done: true, done_at: '2026-11-30T21:30:00Z' })).toBe('2026-12-01');
  });
});
