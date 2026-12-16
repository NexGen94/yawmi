// V2-P5: the pure parts of the one-page morning and evening, the planning step and «سجلي».
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { ENTHUSIASM, levelOf, wordOf } from '../../src/pages/day/enthusiasm';
import { LIMITS } from '../../src/pages/day/limits';
import { daysPhrase, filterLog, logDays, logSeries, parseFilter } from '../../src/pages/day/log-data';
import { moveTasks, openTasksOf, splitByPriorities } from '../../src/pages/day/move-tasks';
import { chosenItems, planItems, priorityTitle } from '../../src/pages/day/ritual';
import type { TaskItem } from '../../src/tasks/types';

const task = (n: number, over: Partial<TaskItem> = {}): TaskItem => ({
  id: `t${n}`,
  title: `مهمة ${n}`,
  due_day: null,
  goal_ref: null,
  note: null,
  done: false,
  done_at: null,
  archived: false,
  position: n,
  pending: false,
  pendingSave: false,
  ...over,
});

const entry = (day: string, part: 'morning' | 'evening', answers: Record<string, unknown>) => ({
  day,
  part,
  answers,
  logged_at: `${day}T10:00:00Z`,
});

describe('enthusiasm: five points saved as their word', () => {
  it('has five levels, low to high, each word within the limit of the server', () => {
    expect(ENTHUSIASM.map((e) => e.level)).toEqual([1, 2, 3, 4, 5]);
    expect(ENTHUSIASM.map((e) => e.word)).toEqual(['منخفض جداً', 'منخفض', 'متوسط', 'عالٍ', 'عالٍ جداً']);
    for (const e of ENTHUSIASM) expect([...e.word].length).toBeLessThanOrEqual(LIMITS.enthusiasm);
  });

  it('reads a saved word back as its level, and anything else as no level', () => {
    expect(levelOf('متوسط')).toBe(3);
    expect(levelOf(' عالٍ جداً ')).toBe(5);
    expect(levelOf('جلسة تركيز طويلة')).toBeNull();
    expect(levelOf('')).toBeNull();
    expect(levelOf(null)).toBeNull();
    expect(levelOf(4)).toBeNull();
    expect(wordOf(1)).toBe('منخفض جداً');
  });
});

describe('the planning step: late first, then due today', () => {
  const DAY = '2026-11-10';
  const tasks = [
    task(1, { due_day: '2026-11-10' }),
    task(2, { due_day: '2026-11-08' }),
    task(3, { due_day: '2026-11-11' }),
    task(4, { due_day: null }),
    task(5, { due_day: '2026-11-09', done: true, done_at: '2026-11-09T08:00:00Z' }),
    task(6, { due_day: '2026-11-07', archived: true }),
    task(7, { due_day: '2026-11-09' }),
  ];

  it('lists the open tasks that are late (oldest first) and then those due today, nothing else', () => {
    const items = planItems(tasks, DAY);
    expect(items.map((i) => [i.task.id, i.late])).toEqual([
      ['t2', true],
      ['t7', true],
      ['t1', false],
    ]);
  });

  it('chooses the tasks due today until the person changes the choice; a late one only when picked', () => {
    const items = planItems(tasks, DAY);
    expect(chosenItems(null, items).map((i) => i.task.id)).toEqual(['t1']);
    expect(chosenItems(['t7', 't1', 'gone'], items).map((i) => i.task.id)).toEqual(['t7', 't1']);
    expect(chosenItems([], items)).toEqual([]);
  });

  it('cuts a task title to the length of a priority, by characters, so the morning is never refused', () => {
    const long = 'أ'.repeat(LIMITS.title + 30);
    expect([...priorityTitle(long)].length).toBe(LIMITS.title);
    expect(priorityTitle('  قصير  ')).toBe('قصير');
    const emoji = '🌱'.repeat(LIMITS.title + 1);
    expect([...priorityTitle(emoji)].length).toBe(LIMITS.title);
  });
});

describe('moving the open tasks to tomorrow', () => {
  const DAY = '2026-11-10';

  it('offers the open tasks due on the day or before it, oldest first', () => {
    const list = openTasksOf(
      [
        task(1, { due_day: '2026-11-10' }),
        task(2, { due_day: '2026-11-11' }),
        task(3, { due_day: '2026-11-02' }),
        task(4, { due_day: null }),
        task(5, { due_day: '2026-11-10', done: true, done_at: '2026-11-10T08:00:00Z' }),
        task(6, { due_day: '2026-11-09', archived: true }),
      ],
      DAY,
    );
    expect(list.map((t) => t.id)).toEqual(['t3', 't1']);
  });

  it('queues the whole state of each chosen task with the next day, and returns the event ids', async () => {
    const save = vi.fn(async (t: { id: string }) => ({ id: t.id, eventId: `e-${t.id}` }));
    const tasks = [task(1, { due_day: DAY, goal_ref: 'G-00000001', note: 'ملاحظة' }), task(2, { due_day: '2026-11-08' })];
    const ids = await moveTasks(tasks, ['t1', 't2', 'gone'], '2026-11-11', save, () => true);
    expect(ids).toEqual(['e-t1', 'e-t2']);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]?.[0]).toEqual({
      id: 't1',
      title: 'مهمة 1',
      due_day: '2026-11-11',
      goal_ref: 'G-00000001',
      note: 'ملاحظة',
      due_time: null,
      alert_minutes: [],
      done: false,
      archived: false,
    });
  });

  it('a moved task keeps its time and its alerts on the next day', async () => {
    const save = vi.fn(async (t: { id: string }) => ({ id: t.id, eventId: `e-${t.id}` }));
    const tasks = [task(1, { due_day: DAY, due_time: '18:30', alert_minutes: [0, 60] })];
    await moveTasks(tasks, ['t1'], '2026-11-11', save, () => true);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ due_day: '2026-11-11', due_time: '18:30', alert_minutes: [0, 60] });
  });

  it('skips a task that was done meanwhile, and stops once the person of the tab changed', async () => {
    const save = vi.fn(async (t: { id: string }) => ({ id: t.id, eventId: `e-${t.id}` }));
    const tasks = [task(1, { due_day: DAY, done: true, done_at: `${DAY}T09:00:00Z` }), task(2, { due_day: DAY }), task(3, { due_day: DAY })];
    let holds = true;
    save.mockImplementation(async (t: { id: string }) => {
      holds = false;
      return { id: t.id, eventId: `e-${t.id}` };
    });
    const ids = await moveTasks(tasks, ['t1', 't2', 't3'], '2026-11-11', save, () => holds);
    expect(ids).toEqual(['e-t2']);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('daysPhrase: a count of days with the noun in agreement', () => {
  it.each([
    [1, 'يوم واحد'],
    [2, 'يومان'],
    [3, '3 أيام'],
    [10, '10 أيام'],
    [11, '11 يوماً'],
    [90, '90 يوماً'],
    [99, '99 يوماً'],
    [100, '100 يوم'],
    [101, '101 يوم'],
    [103, '103 أيام'],
    [111, '111 يوماً'],
  ])('%i → %s', (n, phrase) => {
    expect(daysPhrase(n)).toBe(phrase);
  });
});

describe('a morning priority and the open task it came from (S2)', () => {
  const DAY = '2026-11-10';

  it('one task for each priority: of two open tasks of the same title, the earliest due; the other stays open', () => {
    const tasks = openTasksOf(
      [task(1, { title: 'إرسال الملف', due_day: DAY }), task(2, { title: 'إرسال الملف', due_day: '2026-11-08' }), task(3, { due_day: DAY })],
      DAY,
    );
    const { byPriority, rest } = splitByPriorities(tasks, ['إرسال الملف'], null);
    expect(byPriority.map((t) => t?.id)).toEqual(['t2']);
    expect(rest.map((t) => t.id)).toEqual(['t1', 't3']);
  });

  it('prefers the task the morning picked, when there is one of that title', () => {
    const tasks = openTasksOf([task(1, { title: 'إرسال الملف', due_day: DAY }), task(2, { title: 'إرسال الملف', due_day: '2026-11-08' })], DAY);
    const { byPriority, rest } = splitByPriorities(tasks, ['إرسال الملف'], ['t1']);
    expect(byPriority.map((t) => t?.id)).toEqual(['t1']);
    expect(rest.map((t) => t.id)).toEqual(['t2']);
  });

  it('two priorities of one title take two tasks, and a priority with no task of its title takes none', () => {
    const tasks = openTasksOf([task(1, { title: 'قراءة', due_day: DAY }), task(2, { title: 'قراءة', due_day: DAY })], DAY);
    const { byPriority, rest } = splitByPriorities(tasks, ['قراءة', 'قراءة', 'رياضة'], null);
    expect(byPriority.map((t) => t?.id ?? null)).toEqual(['t1', 't2', null]);
    expect(rest).toEqual([]);
  });

  it('a task renamed after the morning is no longer that priority: it stays in the open tasks', () => {
    const tasks = openTasksOf([task(1, { title: 'إرسال الملف النهائي', due_day: DAY })], DAY);
    const { byPriority, rest } = splitByPriorities(tasks, ['إرسال الملف'], ['t1']);
    expect(byPriority).toEqual([null]);
    expect(rest.map((t) => t.id)).toEqual(['t1']);
  });
});

describe('«سجلي»: the enthusiasm and the gratitude of each day', () => {
  const entries = [
    entry('2026-11-08', 'morning', { enthusiasm: 'عالٍ', gratitude: ['الصحة'] }),
    entry('2026-11-08', 'evening', { gratitude: ['العائلة', 'الصحة'] }),
    entry('2026-11-09', 'morning', { enthusiasm: 'جلسة تركيز طويلة', gratitude: [] }),
    entry('2026-11-10', 'morning', { enthusiasm: null, gratitude: ['القهوة'] }),
    entry('2026-11-07', 'evening', { win: 'لا شيء من الاثنين' }),
  ];

  it('makes one row a day, newest first, merging the gratitude of both sides once', () => {
    expect(logDays(entries)).toEqual([
      { day: '2026-11-10', level: null, text: null, gratitude: ['القهوة'] },
      { day: '2026-11-09', level: null, text: 'جلسة تركيز طويلة', gratitude: [] },
      { day: '2026-11-08', level: 4, text: null, gratitude: ['الصحة', 'العائلة'] },
    ]);
  });

  it('filters by enthusiasm or by gratitude, and «الكل» keeps every row', () => {
    const days = logDays(entries);
    expect(filterLog(days, 'all')).toHaveLength(3);
    expect(filterLog(days, 'enth').map((d) => d.day)).toEqual(['2026-11-09', '2026-11-08']);
    expect(filterLog(days, 'grat').map((d) => d.day)).toEqual(['2026-11-10', '2026-11-08']);
  });

  it('reads the filter from the address, and an unknown one is «الكل»', () => {
    expect(parseFilter('?show=enth')).toBe('enth');
    expect(parseFilter('?show=grat')).toBe('grat');
    expect(parseFilter('?show=x')).toBe('all');
    expect(parseFilter('')).toBe('all');
  });

  it('draws thirty days oldest first, with a gap where no level was chosen', () => {
    const series = logSeries(logDays(entries), '2026-11-10');
    expect(series).toHaveLength(30);
    expect(series.at(-1)).toBeNull();
    expect(series.at(-2)).toBeNull();
    expect(series.at(-3)).toBe(4);
    expect(series.slice(0, 27).every((v) => v === null)).toBe(true);
  });
});

describe('the words of the enthusiasm points', () => {
  // the floor of the app's text is 12px (--fs-small): Arabic letterforms at 11px are hard to read
  it('never go below the 12px floor, on a narrow screen either', () => {
    const css = readFileSync(new URL('../../src/pages/day/day.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/\.day-level-word\s*\{[^}]*var\(--fs-min\)/);
    expect(css).toMatch(/@media \(width < 560px\)\s*\{\s*\.day-level-word\s*\{[^}]*font-size:\s*var\(--fs-small\)/);
  });
});
