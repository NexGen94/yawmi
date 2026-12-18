import { EVENING_FROM_HOUR, userHour } from '../lib/day-part';
import type { HabitGroup } from './useHabitsToday';

/** Design section 13, ruling 14: the three groups come from the habit's anchor. */
export const HABIT_GROUPS: readonly { key: HabitGroup; title: string }[] = [
  { key: 'after_wake', title: 'بعد الاستيقاظ' },
  { key: 'free', title: 'خلال اليوم' },
  { key: 'before_sleep', title: 'قبل النوم' },
];

/** From this hour on the person's clock «بعد الاستيقاظ» ends even if the morning was never saved. */
const MIDDAY_HOUR = 12;

/** The group that is «الآن»: «بعد الاستيقاظ» until the morning is saved or 12:00, then «خلال اليوم» until
 *  15:00, then «قبل النوم». The hour is on the person's clock, from the same function as the day part. */
export function currentGroup(now: Date = new Date(), morningSaved = false): HabitGroup {
  const hour = userHour(now);
  if (hour >= EVENING_FROM_HOUR) return 'before_sleep';
  if (morningSaved || hour >= MIDDAY_HOUR) return 'free';
  return 'after_wake';
}

/** The groups in the order the home page and the quick log show them: the current group first. */
export function groupsCurrentFirst(current: HabitGroup): readonly { key: HabitGroup; title: string }[] {
  return [...HABIT_GROUPS.filter((g) => g.key === current), ...HABIT_GROUPS.filter((g) => g.key !== current)];
}

/** On the habits board (V3-08, prototype V3-00) the groups are times of the day: «الصباح» until 09:00, «الضحى»
 *  until 12:00, then «المساء», which keeps the afternoon (the prototype has no fourth time). By the hour alone. */
const FORENOON_FROM_HOUR = 9;
export function boardGroupAt(now: Date = new Date()): HabitGroup {
  const hour = userHour(now);
  if (hour >= MIDDAY_HOUR) return 'before_sleep';
  return hour >= FORENOON_FROM_HOUR ? 'free' : 'after_wake';
}
