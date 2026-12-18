// A rest day, today only (م5): which habits it would cover. One log per habit and day is all the server
// keeps (`ON CONFLICT (user_id, habit_code, day)`), so a rest would overwrite a log made today: a habit
// qualifies only when it is due and loggable today and holds nothing for today, sent or still in the
// outbox. A partly logged count or duration habit, and one that is done, skipped or already resting,
// are left as they are.

import { fromOrdinal, toOrdinal } from '../domain/days';
import { isScheduled } from '../domain/periods';
import type { HabitLogOut } from '../data/pending';
import { loggableToday } from './HabitRow';
import { habitSpecOf } from './spec';
import type { HabitTodayItem } from './useHabitsToday';

export function restCandidates(items: readonly HabitTodayItem[]): HabitTodayItem[] {
  return items.filter((item) => loggableToday(item) && item.statusToday === null && item.unsent !== true);
}

/** How far back a rest can start: the server takes a day up to 7 days back and none ahead of today. */
export const REST_BACK_DAYS = 7;

/** A rest of several days (V3-08): from `start`, `days` long, with an optional reason. */
export interface RestChoice {
  start: string;
  days: number;
  reason: 'vacation' | 'sick' | 'travel' | null;
}

export const REST_REASON_WORD: Record<NonNullable<RestChoice['reason']>, string> = { vacation: 'إجازة', sick: 'مرض', travel: 'سفر' };

/** The days of a rest that can be kept: from its start to its end, and not past today. */
export function restDaysOf(choice: Pick<RestChoice, 'start' | 'days'>, today: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < choice.days; i += 1) {
    const day = fromOrdinal(toOrdinal(choice.start) + i);
    if (day > today) break;
    out.push(day);
  }
  return out;
}

/** Each habit and day a rest covers: a habit in force, scheduled that day, holding nothing that day (sent or in the
 *  outbox, `logs` has both). Today follows `restCandidates`. A day with a log is never written over. */
export function restPlan(items: readonly HabitTodayItem[], logs: readonly HabitLogOut[], choice: RestChoice, today: string): { code: string; day: string }[] {
  const held = new Set(logs.map((l) => `${l.habit_code}:${l.day}`));
  const todays = new Set(restCandidates(items).map((i) => i.habit.code));
  const covers = (item: HabitTodayItem, day: string): boolean => {
    const { habit } = item;
    if (day === today) return todays.has(habit.code);
    if (item.state === 'archived' || habit.polarity === 'abstain') return false;
    return !held.has(`${habit.code}:${day}`) && isScheduled(day, habitSpecOf(habit, today));
  };
  return restDaysOf(choice, today).flatMap((day) => items.filter((item) => covers(item, day)).map((item) => ({ code: item.habit.code, day })));
}
