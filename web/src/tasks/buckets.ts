// The lists of the tasks page, computed from the day passed in (never read here): overdue, today, upcoming,
// no date, and done in the last 30 days. The day a task was done is the day of its instant in the zone of
// the person (`userToday` of lib/today.ts, W4), so the page keeps ONE zone and this file holds no zone constant.

import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { userToday } from '../lib/today';
import type { TaskItem } from './types';

/** A done task shows in «المنجزة» for this many days, today included. */
export const DONE_WINDOW_DAYS = 30;

export interface Buckets {
  overdue: TaskItem[];
  today: TaskItem[];
  upcoming: TaskItem[];
  nodate: TaskItem[];
  done: TaskItem[];
}

/** The day a done task was done, or null for an open one. */
export function doneDayOf(task: Pick<TaskItem, 'done' | 'done_at'>): Day | null {
  if (!task.done) return null;
  return task.done_at === null ? null : userToday(new Date(task.done_at));
}

/** Due day ascending, a task without a day last; then position; then id. */
export function byDue(a: TaskItem, b: TaskItem): number {
  if (a.due_day !== b.due_day) {
    if (a.due_day === null) return 1;
    if (b.due_day === null) return -1;
    return a.due_day < b.due_day ? -1 : 1;
  }
  if (a.position !== b.position) return a.position - b.position;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Newest done first (by the instant), then id. */
export function byDoneAt(a: TaskItem, b: TaskItem): number {
  const x = a.done_at ?? '';
  const y = b.done_at ?? '';
  if (x !== y) return x < y ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function bucketTasks(tasks: readonly TaskItem[], today: Day): Buckets {
  const out: Buckets = { overdue: [], today: [], upcoming: [], nodate: [], done: [] };
  for (const task of tasks) {
    if (task.archived) continue;
    if (task.done) {
      const day = doneDayOf(task);
      if (day === null || toOrdinal(today) - toOrdinal(day) < DONE_WINDOW_DAYS) out.done.push(task);
    } else if (task.due_day === null) out.nodate.push(task);
    else if (task.due_day < today) out.overdue.push(task);
    else if (task.due_day === today) out.today.push(task);
    else out.upcoming.push(task);
  }
  for (const key of ['overdue', 'today', 'upcoming', 'nodate'] as const) out[key].sort(byDue);
  out.done.sort(byDoneAt);
  return out;
}
