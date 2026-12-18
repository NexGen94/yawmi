// «ملاحظة الأسبوع» (V3-08, prototype V3-00): one or two plain sentences from this week's logs on the board, the
// weakest time of the day and the longest break of a habit. Only a day done or missed is judged (as «نظرة على
// العادات»); today not yet logged is not a miss. Said without a question, an order or an address.

import type { WeekStart } from '../../domain/types';
import type { HabitLogOut } from '../../data/pending';
import { logsFrom } from '../../habits/todayData';
import type { HabitOut } from '../../habits/types';
import type { HabitGroup } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { overviewOf, periodOf } from './overview';

/** The times of the day as the board names its groups, after «عادات». */
const TIME_WORDS: Record<HabitGroup, string> = { after_wake: 'الصباح', free: 'الضحى', before_sleep: 'المساء' };

/** A break this long or longer is worth a line; one missed day is not news. */
const BREAK_DAYS = 2;

export function weekNote(habits: readonly HabitOut[], logs: readonly HabitLogOut[], today: string, weekStart: WeekStart): string[] {
  const { rows } = overviewOf(habits, logs, periodOf('week', today, 0, weekStart), today, logsFrom(today));
  const anchor = new Map(habits.map((h) => [h.code, h.anchor]));
  const tally = new Map<HabitGroup, { done: number; judged: number }>();
  let longest: { title: string; days: number } | null = null;
  for (const row of rows.filter((r) => r.daily)) {
    const group = anchor.get(row.code) ?? 'free';
    const t = tally.get(group) ?? { done: 0, judged: 0 };
    let run = 0;
    for (const cell of row.cells) {
      if (cell.state === 'done' || cell.state === 'missed') t.judged += 1;
      if (cell.state === 'done') t.done += 1;
      run = cell.state === 'missed' ? run + 1 : cell.state === 'done' ? 0 : run;
      if (run >= BREAK_DAYS && (longest === null || run > longest.days)) longest = { title: row.title, days: run };
    }
    tally.set(group, t);
  }
  const judged = [...tally.entries()].filter(([, t]) => t.judged > 0).map(([group, t]) => ({ group, rate: t.done / t.judged }));
  if (judged.length === 0) return ['لا أيام تُقاس هذا الأسبوع بعد.'];
  const lines: string[] = [];
  if (judged.length > 1) {
    const weak = judged.reduce((a, b) => (b.rate < a.rate ? b : a));
    const strong = judged.reduce((a, b) => (b.rate > a.rate ? b : a));
    if (weak.rate < strong.rate) {
      lines.push(`عادات ${TIME_WORDS[weak.group]} أضعف هذا الأسبوع: ${fmt.pct(weak.rate)} مقابل ${fmt.pct(strong.rate)} لل${TIME_WORDS[strong.group].replace(/^ال/, '')}.`);
    }
  }
  if (longest !== null) lines.push(`أطول انقطاع هذا الأسبوع: «${longest.title}»، ${fmt.count(longest.days, 'day')}.`);
  return lines.length > 0 ? lines : ['لا انقطاع يُذكر هذا الأسبوع حتى الآن.'];
}
