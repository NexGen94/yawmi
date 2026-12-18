// The numbers the indicators say beyond today's count, from what the page already holds: no request of their own.

import { toDomainLogs, type HabitLogOut } from '../../data/pending';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import { aggregate, geq, isSkipped } from '../../domain/habits';
import { isScheduledOrd, scheduleOf } from '../../domain/periods';
import type { Day } from '../../domain/types';
import { habitSpecOf } from '../../habits/spec';
import { countsInRing, type HabitTodayItem } from '../../habits/useHabitsToday';
import { bucketTasks, doneDayOf } from '../../tasks/buckets';
import type { TaskItem } from '../../tasks/types';

/**
 * «7 أيام: 74%»: of the scheduled days of the seven days before today, the share where the habit reached its daily
 * target. Daily build habits only (a weekly or monthly target has no day to reach, and an abstain habit is outside the
 * ring); a skip or a rest day is neither reached nor missed. Null when no such day exists: the tile then says a dash,
 * never a number it does not have.
 */
export function weekRate(items: readonly HabitTodayItem[], logs: readonly HabitLogOut[], today: Day): number | null {
  const last = toOrdinal(today) - 1;
  const first = last - 6;
  let reached = 0;
  let counted = 0;
  for (const item of items) {
    const { habit } = item;
    if (!countsInRing(habit) || habit.period !== 'day') continue;
    let spec;
    try {
      spec = habitSpecOf(habit);
    } catch {
      continue;
    }
    const schedule = scheduleOf(spec);
    const days = aggregate(spec, schedule, toDomainLogs([...logs], habit.code), last);
    for (let day = first; day <= last; day += 1) {
      if (!isScheduledOrd(day, schedule)) continue;
      const total = days.get(day);
      if (isSkipped(total)) continue;
      counted += 1;
      if (total !== undefined && geq(total.done, spec.targetPerPeriod)) reached += 1;
    }
  }
  return counted > 0 ? reached / counted : null;
}

/** The day before `day`. */
export const yesterdayOf = (day: Day): Day => fromOrdinal(toOrdinal(day) - 1);

export interface TaskCounts {
  /** Done today, of the tasks of today (late and due today, open or done today). */
  done: number;
  total: number;
  /** Still open: late and due today. */
  left: number;
  late: number;
}

/** The figures of the tasks tile: the same buckets as the tasks card, so the two never disagree. */
export function taskCounts(tasks: readonly TaskItem[], today: Day): TaskCounts {
  const buckets = bucketTasks(tasks, today);
  const done = buckets.done.filter((t) => doneDayOf(t) === today).length;
  const left = buckets.overdue.length + buckets.today.length;
  return { done, total: left + done, left, late: buckets.overdue.length };
}
