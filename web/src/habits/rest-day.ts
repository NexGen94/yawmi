// A rest day, today only (م5): which habits it would cover. One log per habit and day is all the server
// keeps (`ON CONFLICT (user_id, habit_code, day)`), so a rest would overwrite a log made today: a habit
// qualifies only when it is due and loggable today and holds nothing for today, sent or still in the
// outbox. A partly logged count or duration habit, and one that is done, skipped or already resting,
// are left as they are.

import { loggableToday } from './HabitRow';
import type { HabitTodayItem } from './useHabitsToday';

export function restCandidates(items: readonly HabitTodayItem[]): HabitTodayItem[] {
  return items.filter((item) => loggableToday(item) && item.statusToday === null && item.unsent !== true);
}
