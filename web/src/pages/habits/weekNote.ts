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

interface Tally {
  done: number;
  judged: number;
}

interface Break {
  title: string;
  days: number;
}

/** The longest run of missed days in a row's cells; a day neither done nor missed does not end it. */
function longestBreak(cells: readonly { state: string }[]): number {
  let run = 0;
  let longest = 0;
  for (const cell of cells) {
    if (cell.state === 'missed') run += 1;
    else if (cell.state === 'done') run = 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

function tallyOf(cells: readonly { state: string }[], into: Tally): void {
  for (const cell of cells) {
    if (cell.state === 'done' || cell.state === 'missed') into.judged += 1;
    if (cell.state === 'done') into.done += 1;
  }
}

/** «عادات المساء أضعف هذا الأسبوع: 33% مقابل 100% للصباح.», or nothing when one time of the day is judged or all
 *  are alike. */
function weakestLine(judged: readonly { group: HabitGroup; rate: number }[]): string | null {
  const [first] = judged;
  if (judged.length < 2 || first === undefined) return null;
  const weak = judged.reduce((a, b) => (b.rate < a.rate ? b : a), first);
  const strong = judged.reduce((a, b) => (b.rate > a.rate ? b : a), first);
  if (weak.rate >= strong.rate) return null;
  const strongWord = TIME_WORDS[strong.group].replace(/^ال/, '');
  return `عادات ${TIME_WORDS[weak.group]} أضعف هذا الأسبوع: ${fmt.pct(weak.rate)} مقابل ${fmt.pct(strong.rate)} لل${strongWord}.`;
}

export function weekNote(habits: readonly HabitOut[], logs: readonly HabitLogOut[], today: string, weekStart: WeekStart): string[] {
  const { rows } = overviewOf(habits, logs, periodOf('week', today, 0, weekStart), today, logsFrom(today));
  const anchor = new Map(habits.map((h) => [h.code, h.anchor]));
  const tally = new Map<HabitGroup, Tally>();
  let longest: Break | null = null;
  for (const row of rows.filter((r) => r.daily)) {
    const group = anchor.get(row.code) ?? 'free';
    const t = tally.get(group) ?? { done: 0, judged: 0 };
    tallyOf(row.cells, t);
    tally.set(group, t);
    const days = longestBreak(row.cells);
    if (days >= BREAK_DAYS && (longest === null || days > longest.days)) longest = { title: row.title, days };
  }
  const judged = [...tally.entries()].filter(([, t]) => t.judged > 0).map(([group, t]) => ({ group, rate: t.done / t.judged }));
  if (judged.length === 0) return ['لا أيام تُقاس هذا الأسبوع بعد.'];
  const lines: string[] = [];
  const weakest = weakestLine(judged);
  if (weakest !== null) lines.push(weakest);
  if (longest !== null) lines.push(`أطول انقطاع هذا الأسبوع: «${longest.title}»، ${fmt.count(longest.days, 'day')}.`);
  return lines.length > 0 ? lines : ['لا انقطاع يُذكر هذا الأسبوع حتى الآن.'];
}
