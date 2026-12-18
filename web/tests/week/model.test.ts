import { describe, expect, it } from 'vitest';

import type { TaskItem } from '../../src/tasks/types';
import {
  addDay,
  dayStats,
  habitFigure,
  habitGrid,
  stepWeek,
  weekAddress,
  weekDaysFrom,
  weekFirst,
  weekGoals,
  weekTasks,
} from '../../src/week/model';
import { figureText } from '../../src/week/words';
import { withLogs } from '../../src/week/model';
import { habit, item } from '../helpers/calendar-fixtures';
import { EMPTY_GOALS, milestone, outcome } from '../helpers/goals-fixtures';
import { habit as habitOut, type HabitLogOut } from '../helpers/today-fixtures';

// The arithmetic of «هذا الأسبوع», pure: which seven days, the address, and what each section draws.
// 2026-11-10 is a Tuesday.

const TODAY = '2026-11-10';

function task(id: string, over: Partial<TaskItem> = {}): TaskItem {
  return {
    id,
    title: `مهمة ${id}`,
    due_day: null,
    goal_ref: null,
    note: null,
    done: false,
    done_at: null,
    archived: false,
    position: 0,
    pending: false,
    pendingSave: false,
    ...over,
  };
}

describe('week_start_from_preference', () => {
  it('starts on Sunday by default, Saturday or Monday when the person chose it', () => {
    expect(weekFirst(undefined, TODAY, 'sun')).toBe('2026-11-08');
    expect(weekFirst(undefined, TODAY, 'sat')).toBe('2026-11-07');
    expect(weekFirst(undefined, TODAY, 'mon')).toBe('2026-11-09');
  });

  it('lists the seven days from the first, in order', () => {
    expect(weekDaysFrom('2026-11-07')).toEqual([
      '2026-11-07',
      '2026-11-08',
      '2026-11-09',
      '2026-11-10',
      '2026-11-11',
      '2026-11-12',
      '2026-11-13',
    ]);
  });
});

describe('week_address', () => {
  it('reads ?start= as the week that holds that day, snapped to its first day', () => {
    expect(weekFirst('2026-11-15', TODAY, 'sun')).toBe('2026-11-15');
    expect(weekFirst('2026-11-18', TODAY, 'sun')).toBe('2026-11-15');
    expect(weekFirst('2026-11-18', TODAY, 'mon')).toBe('2026-11-16');
  });

  it('ignores a ?start= that is not a real day', () => {
    for (const raw of ['2026-02-30', 'غداً', '', 20261115, ['2026-11-15']]) {
      expect(weekFirst(raw, TODAY, 'sun'), String(raw)).toBe('2026-11-08');
    }
  });

  it('steps a week back and forth, across a month and a year', () => {
    expect(stepWeek('2026-11-08', 1)).toBe('2026-11-15');
    expect(stepWeek('2026-11-08', -1)).toBe('2026-11-01');
    expect(stepWeek('2026-12-27', 1)).toBe('2027-01-03');
  });

  it('drops ?start= for the week of today and keeps it for any other', () => {
    expect(weekAddress('2026-11-08', TODAY, 'sun')).toBe('/week');
    expect(weekAddress('2026-11-15', TODAY, 'sun')).toBe('/week?start=2026-11-15');
    expect(weekAddress('2026-11-01', TODAY, 'sun')).toBe('/week?start=2026-11-01');
  });

  it('adds to today when today is in the week, else to the first day', () => {
    expect(addDay(weekDaysFrom('2026-11-08'), TODAY)).toBe(TODAY);
    expect(addDay(weekDaysFrom('2026-11-15'), TODAY)).toBe('2026-11-15');
  });
});

describe('day_strip', () => {
  const days = weekDaysFrom('2026-11-08');

  it('gives each day its share of habits done (rest days left out), its tasks due and done, and marks today', () => {
    const items = [
      habit('2026-11-09', 'done', 'ماء', 'water'),
      habit('2026-11-09', 'none', 'مشي', 'walk'),
      habit('2026-11-09', 'skip', 'قراءة', 'read'),
      habit('2026-11-10', 'done', 'ماء', 'water'),
      item({ kind: 'task', day: '2026-11-09', title: 'من التقويم' }),
    ];
    const tasks = [
      task('a', { due_day: '2026-11-09', done: true, done_at: '2026-11-09T10:00:00Z' }),
      task('b', { due_day: '2026-11-09' }),
      task('c', { due_day: '2026-11-09', archived: true }),
      task('d', { due_day: '2026-11-11' }),
    ];
    const stats = dayStats(days, items, tasks, TODAY);
    expect(stats).toHaveLength(7);
    const monday = stats[1];
    expect(monday).toMatchObject({ day: '2026-11-09', today: false, past: true });
    expect(monday?.habits).toEqual({ done: 1, due: 2 });
    expect(monday?.ratio).toBe(0.5);
    // the tasks come from the task list, not the calendar's task items (which go stale after an add)
    expect(monday?.tasks).toEqual({ due: 2, done: 1 });
    expect(stats[2]).toMatchObject({ day: TODAY, today: true, ratio: 1, tasks: { due: 0, done: 0 } });
    expect(stats[3]?.tasks).toEqual({ due: 1, done: 0 });
  });

  it('has no share on a day with no habit due, or only rest days', () => {
    const stats = dayStats(days, [habit('2026-11-12', 'vacation')], [], TODAY);
    expect(stats[0]?.ratio).toBeNull();
    expect(stats[4]?.ratio).toBeNull();
    expect(stats[4]?.habits).toEqual({ done: 0, due: 0 });
  });
});

describe('group_tasks_by_day', () => {
  const days = weekDaysFrom('2026-11-08');

  it('puts the late ones from before the week first, then each day of the week with its own', () => {
    const tasks = [
      task('late', { due_day: '2026-11-02' }),
      task('late-done', { due_day: '2026-11-02', done: true, done_at: '2026-11-03T08:00:00Z' }),
      task('mon', { due_day: '2026-11-09' }),
      task('tue-2', { due_day: TODAY, position: 2 }),
      task('tue-done', { due_day: TODAY, position: 0, done: true, done_at: '2026-11-10T06:00:00Z' }),
      task('tue-1', { due_day: TODAY, position: 1 }),
      task('next', { due_day: '2026-11-15' }),
      task('none'),
      task('gone', { due_day: TODAY, archived: true }),
    ];
    const grouped = weekTasks(tasks, days, TODAY);
    expect(grouped.overdue.map((t) => t.id)).toEqual(['late']);
    expect(grouped.byDay.map((d) => d.day)).toEqual(days);
    expect(grouped.byDay[1]?.tasks.map((t) => t.id)).toEqual(['mon']);
    // open first, by their place in the list; done ones after
    expect(grouped.byDay[2]?.tasks.map((t) => t.id)).toEqual(['tue-1', 'tue-2', 'tue-done']);
    expect(grouped.byDay[0]?.tasks).toEqual([]);
    expect(grouped.count).toBe(5);
  });

  it('shows the late group only on the week of today', () => {
    const tasks = [task('late', { due_day: '2026-11-02' })];
    expect(weekTasks(tasks, weekDaysFrom('2026-11-15'), TODAY).overdue).toEqual([]);
    expect(weekTasks(tasks, weekDaysFrom('2026-11-01'), TODAY).overdue).toEqual([]);
  });

  it('counts nothing for an empty week', () => {
    const grouped = weekTasks([], days, TODAY);
    expect(grouped.count).toBe(0);
    expect(grouped.overdue).toEqual([]);
  });
});

describe('habit_grid', () => {
  const days = weekDaysFrom('2026-11-08');

  it('one row per habit, by name, with a state for each of the seven days', () => {
    const items = [
      habit('2026-11-09', 'done', 'مشي', 'walk'),
      habit('2026-11-09', 'done', 'ماء', 'water'),
      habit('2026-11-10', 'skip', 'ماء', 'water'),
      habit('2026-11-11', 'none', 'ماء', 'water'),
      habit('2026-11-08', 'missed', 'ماء', 'water'),
      item({ kind: 'task', day: '2026-11-09', title: 'ليست عادة' }),
    ];
    const rows = habitGrid(items, days, TODAY);
    expect(rows.map((r) => [r.code, r.title])).toEqual([
      ['water', 'ماء'],
      ['walk', 'مشي'],
    ]);
    expect(rows[0]?.cells.map((c) => c.state)).toEqual(['unlogged', 'done', 'rest', 'scheduled', 'off', 'off', 'off']);
    expect(rows[1]?.cells.map((c) => c.day)).toEqual(days);
    expect(rows[0]?.done).toBe(1);
    expect(rows[0]?.due).toBe(3);
  });

  it('groups a habit with no code by its name, and gives it no code', () => {
    const noCode = (day: string, status: 'done' | 'none') => ({ ...habit(day, status, 'قراءة'), source_ref: null });
    const rows = habitGrid([noCode('2026-11-09', 'done'), noCode('2026-11-11', 'none')], days, TODAY);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.code).toBeNull();
    expect(rows[0]?.cells.map((c) => c.state)).toEqual(['off', 'done', 'off', 'scheduled', 'off', 'off', 'off']);
  });

  it('has no row when no habit is due in the week', () => {
    expect(habitGrid([], days, TODAY)).toEqual([]);
  });
});

describe('week_goals', () => {
  const days = weekDaysFrom('2026-11-08');

  it('lists the running goals with their milestones due this week, the goals with one first', () => {
    const goals = {
      ...EMPTY_GOALS,
      outcomes: [
        outcome('G-00000001', { completion: 0.25, milestones_total: 4, milestones_done: 1 }),
        outcome('G-00000002', { completion: 0.5, milestones_total: 2, milestones_done: 1 }),
        outcome('G-00000003', { completion: 1, milestones_total: 1, milestones_done: 1 }),
        outcome('G-00000004', { target_date: '2026-10-01' }),
      ],
      milestones: [
        milestone('m1', 'محطة الخميس', { outcome_code: 'G-00000002', due_date: '2026-11-12' }),
        milestone('m2', 'محطة الاثنين', { outcome_code: 'G-00000002', due_date: '2026-11-09', done: true }),
        milestone('m3', 'محطة الأسبوع القادم', { outcome_code: 'G-00000001', due_date: '2026-11-16' }),
        milestone('m4', 'محطة بلا هدف', { outcome_code: null, due_date: '2026-11-10' }),
        milestone('m5', 'بلا موعد', { outcome_code: 'G-00000001', due_date: null }),
      ],
    };
    const week = weekGoals(goals, days, TODAY);
    expect(week.goals.map((g) => g.code)).toEqual(['G-00000002', 'G-00000001', 'G-00000004']);
    expect(week.goals.map((g) => g.late)).toEqual([false, false, true]);
    expect(week.goals[0]?.milestones.map((m) => m.page_id)).toEqual(['m2', 'm1']);
    expect(week.goals[0]?.title).toBe('الصحة النفسية');
    expect(week.goals[1]?.milestones).toEqual([]);
    expect(week.others.map((m) => m.page_id)).toEqual(['m4']);
    expect(week.due).toBe(3);
  });

  it('keeps an unfinished goal past its target day among the running ones, marked late', () => {
    const goals = {
      ...EMPTY_GOALS,
      outcomes: [outcome('G-00000004', { target_date: '2026-10-01', completion: 0.5 }), outcome('G-00000003', { completion: 1 })],
      milestones: [milestone('m1', 'محطة', { outcome_code: 'G-00000004', due_date: '2026-11-12' })],
    };
    const week = weekGoals(goals, days, TODAY);
    expect(week.goals.map((g) => [g.code, g.late])).toEqual([['G-00000004', true]]);
    expect(week.goals[0]?.milestones.map((m) => m.page_id)).toEqual(['m1']);
    expect(week.others).toEqual([]);
  });

  it('has nothing for a person with no goal', () => {
    const week = weekGoals(EMPTY_GOALS, days, TODAY);
    expect(week.goals).toEqual([]);
    expect(week.others).toEqual([]);
    expect(week.due).toBe(0);
  });
});

// ---------- V3-06: the weekly rest day in force, the goals against today, the figures ----------

const resting = (day: string, status: 'done' | 'none' | 'skip', title = 'ماء', source = 'water') =>
  item({ kind: 'habit', day, status, title, source, rest: true });

describe('rest_day_in_force', () => {
  const days = weekDaysFrom('2026-11-08');

  it('marks the day of the strip that is the rest day in force, and the habits resting there are not due', () => {
    const items = [habit('2026-11-12', 'done', 'ماء', 'water'), resting('2026-11-13', 'none')];
    const stats = dayStats(days, items, [], TODAY, new Set(['2026-11-13']));
    expect(stats.map((s) => s.rest)).toEqual([false, false, false, false, false, true, false]);
    expect(stats[5]).toMatchObject({ habits: { done: 0, due: 0 }, ratio: null });
    expect(stats[4]).toMatchObject({ habits: { done: 1, due: 1 }, ratio: 1 });
  });

  it('marks no day when the rest days are not known (a saved copy from before V3-06)', () => {
    const stats = dayStats(days, [], [], TODAY, null);
    expect(stats.every((s) => !s.rest)).toBe(true);
  });

  it('draws a habit resting on the rest day as rest, out of its due days; a log there keeps its state', () => {
    const items = [
      habit('2026-11-11', 'done', 'ماء', 'water'),
      resting('2026-11-13', 'none'),
      resting('2026-11-13', 'done', 'مشي', 'walk'),
      habit('2026-11-14', 'none', 'مشي', 'walk'),
    ];
    const [water, walk] = habitGrid(items, days, TODAY); // by name: ماء before مشي
    expect(water?.cells.map((c) => c.state)).toEqual(['off', 'off', 'off', 'done', 'off', 'rest', 'off']);
    expect([water?.done, water?.due]).toEqual([1, 1]);
    expect(walk?.cells[5]?.state).toBe('done');
    expect([walk?.done, walk?.due]).toEqual([1, 2]);
  });
});

describe('goal_late_against_today', () => {
  it('says a goal late when its target day is before the person\'s day, not before the week shown', () => {
    const goals = {
      ...EMPTY_GOALS,
      outcomes: [
        outcome('G-00000001', { target_date: '2026-11-09', completion: 0.5 }),
        outcome('G-00000002', { target_date: '2026-11-12', completion: 0.5 }),
        outcome('G-00000003', { target_date: TODAY, completion: 0.5 }),
      ],
    };
    const late = (first: string) =>
      Object.fromEntries(weekGoals(goals, weekDaysFrom(first), TODAY).goals.map((g) => [g.code, g.late]));
    // this week: the 9th is past, the 12th is ahead, today is not late yet
    expect(late('2026-11-08')).toEqual({ 'G-00000001': true, 'G-00000002': false, 'G-00000003': false });
    // a week back: the same answer, the person's day decides
    expect(late('2026-11-01')).toEqual({ 'G-00000001': true, 'G-00000002': false, 'G-00000003': false });
  });
});

describe('grid_and_figures_one_source', () => {
  // V3-06 review (MAJOR 3): the grid read the server's calendar items, the figures the logs with the
  // outbox over them; a log still in the outbox showed in one and not the other. Both read the logs now.
  const days = weekDaysFrom('2026-11-08');
  const log = (code: string, day: string, status: string): HabitLogOut => ({ day, habit_code: code, status, value: null }) as HabitLogOut;

  it('a log not yet sent shows in the grid as it does in the figure', () => {
    const items = [habit(TODAY, 'none', 'ماء', 'water'), habit('2026-11-11', 'none', 'ماء', 'water')];
    const [row] = habitGrid(withLogs(items, [log('water', TODAY, 'done')]), days, TODAY);
    expect(row!.cells.find((c) => c.day === TODAY)?.state).toBe('done');
    expect(row!.done).toBe(1);
  });

  it('a log not yet sent on a day the server had no item for shows in the grid too', () => {
    const items = [habit('2026-11-09', 'done', 'ماء', 'water')];
    const [row] = habitGrid(withLogs(items, [log('water', TODAY, 'done')]), days, TODAY);
    expect(row!.cells.find((c) => c.day === TODAY)?.state).toBe('done');
    expect(row!.done).toBe(2);
  });

  it('keeps the server\'s status where no log says otherwise, and a rest stays a rest', () => {
    const items = [habit('2026-11-09', 'done', 'ماء', 'water'), resting('2026-11-13', 'none')];
    const out = withLogs(items, [log('other', '2026-11-09', 'skip')]);
    expect(out.map((i) => i.status)).toEqual(['done', 'none']);
    expect(out[1]!.rest).toBe(true);
  });
});

describe('habit_figure_rest', () => {
  const days = weekDaysFrom('2026-11-08');
  const rest = new Set(['2026-11-13']);

  it('takes the real rest day out of a weekly every-day build target', () => {
    const daily7 = habitOut('steps', 'خطوات', { period: 'week', target_per_period: 7 });
    const [row] = habitGrid([habit('2026-11-08', 'done', 'خطوات', 'steps')], days, TODAY);
    expect(habitFigure(row!, daily7, [], days, TODAY, 'sun', rest)).toMatchObject({ target: 6, remaining: 6 });
    expect(habitFigure(row!, daily7, [], days, TODAY, 'sun', null)).toMatchObject({ target: 7 });
  });

  // V3-06 review round 2 (MAJOR 3): a clipped week was prorated twice (the domain's clip, then the rest
  // on top of it): 70 a week, from Monday, Friday a rest day, said 52. One formula: the days of the
  // clipped window less its rest days, of the week's seven: 70 · 5 / 7 = 50.
  it('a clipped week with a rest day is prorated once: 70 a week from Monday, Friday rest, is 50', () => {
    const weekly = habitOut('steps', 'خطوات', { period: 'week', target_per_period: 70, start_day: '2026-11-09' });
    const [row] = habitGrid([habit('2026-11-09', 'done', 'خطوات', 'steps')], days, TODAY);
    expect(habitFigure(row!, weekly, [], days, TODAY, 'sun', rest)).toMatchObject({ target: 50, remaining: 50 });
    expect(habitFigure(row!, weekly, [], days, TODAY, 'sun', null)?.target).toBe(60);
  });

  it('leaves a monthly habit\'s target as it is (the page knows the rest days of one week only)', () => {
    const monthly = habitOut('read', 'قراءة', { period: 'month', target_per_period: 30 });
    const [row] = habitGrid([habit('2026-11-08', 'done', 'قراءة', 'read')], days, TODAY);
    expect(habitFigure(row!, monthly, [], days, TODAY, 'sun', rest)?.target).toBe(30);
  });

});

describe('habit_figure', () => {
  const days = weekDaysFrom('2026-11-08');
  const log = (code: string, day: string, value: number | null = null): HabitLogOut => ({
    day,
    habit_code: code,
    status: 'done',
    value: value === null ? null : String(value),
  }) as HabitLogOut;

  it('gives a weekly habit its done, target and what is left in its own unit', () => {
    const english = habitOut('english', 'الإنجليزية', { period: 'week', kind: 'duration', unit: 'min', target_per_period: 150 });
    const logs = [log('english', '2026-11-08', 60), log('english', '2026-11-09', 30), log('english', '2026-11-01', 90)];
    const [row] = habitGrid([habit('2026-11-08', 'done', 'الإنجليزية', 'english')], days, TODAY);
    const figure = habitFigure(row!, english, logs, days, TODAY, 'sun');
    expect(figure).toEqual({ period: 'week', unit: 'min', done: 90, target: 150, remaining: 60 });
    expect(figureText(figure!)).toBe('90 من 150 دقيقة · بقي 60 دقيقة');
  });

  it('says a weekly target reached, with nothing left', () => {
    const walk = habitOut('walk', 'المشي', { period: 'week', target_per_period: 3 });
    const logs = ['2026-11-08', '2026-11-09', TODAY].map((d) => log('walk', d));
    const [row] = habitGrid([habit('2026-11-08', 'done', 'المشي', 'walk')], days, TODAY);
    const figure = habitFigure(row!, walk, logs, days, TODAY, 'sun');
    expect(figure).toMatchObject({ done: 3, target: 3, remaining: 0 });
    expect(figureText(figure!)).toBe('3 من 3 مرات · تم الهدف');
  });

  it('counts a daily habit in days, the rest day in force left out', () => {
    const water = habitOut('water', 'ماء');
    const items = [
      habit('2026-11-08', 'done'),
      habit('2026-11-09', 'done'),
      habit(TODAY, 'done'),
      habit('2026-11-11', 'none'),
      habit('2026-11-12', 'none'),
      resting('2026-11-13', 'none'),
      habit('2026-11-14', 'none'),
    ];
    const [row] = habitGrid(items, days, TODAY);
    const figure = habitFigure(row!, water, [], days, TODAY, 'sun');
    expect(figure).toEqual({ period: 'day', unit: 'day', done: 3, target: 6, remaining: 3 });
    expect(figureText(figure!)).toBe('3 من 6 أيام · بقي 3 أيام');
  });

  it('has no figure for a week before the logs it reads, nor for a habit it does not know', () => {
    const english = habitOut('english', 'الإنجليزية', { period: 'week', target_per_period: 3 });
    const old = weekDaysFrom('2026-08-02');
    const [row] = habitGrid([habit('2026-08-02', 'done', 'الإنجليزية', 'english')], old, TODAY);
    expect(habitFigure(row!, english, [], old, TODAY, 'sun')).toBeNull();
    const [current] = habitGrid([habit(TODAY, 'done', 'الإنجليزية', 'english')], days, TODAY);
    expect(habitFigure(current!, undefined, [], days, TODAY, 'sun')).toBeNull();
  });
});
