// «نظرة على العادات» (V3-08, §3.6, A5-20..25): the habits in force × the days of a week or a month, each day in
// the states of the habit page's grid (`dayStates`), and the numbers of that period.

import { fromOrdinal, toOrdinal } from '../../domain/days';
import { periodBounds } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';
import type { HabitLogOut } from '../../data/pending';
import type { HabitOut } from '../../habits/types';
import type { DayState } from '../../charts/Heatmap';
import { dayStates, type GridDay } from './dayStates';

export type OverviewSpan = 'week' | 'month';

export interface OverviewPeriod {
  first: Day;
  days: number;
}

/** A day of the card: its state, or `unknown` for a day before the logs the page read (not drawn as a miss). */
export interface OverviewCell extends Omit<GridDay, 'state'> {
  state: DayState | 'unknown';
}

export interface OverviewRow {
  code: string;
  title: string;
  /** Judged day by day (a weekly or monthly habit is judged on its period). */
  daily: boolean;
  cells: OverviewCell[];
}

export interface OverviewNumbers {
  /** Done of the days that could be judged (done or missed); null when there were none. */
  rate: number | null;
  /** The days logged done (a slip of an abstain habit is not one). */
  logged: number;
  /** The longest run of done days of one habit; a day off or rested neither breaks it nor adds to it. */
  longest: number;
  /** The days, up to today, on which every habit that could be judged was done (today once nothing daily waits). */
  fullDays: number;
}

/** The week or month `offset` periods from the one holding `today` (0 now, -1 the one before). */
export function periodOf(span: OverviewSpan, today: Day, offset: number, weekStart: WeekStart): OverviewPeriod {
  if (span === 'week') {
    const { start } = periodBounds(fromOrdinal(toOrdinal(today) + offset * 7), 'week', weekStart);
    return { first: start, days: 7 };
  }
  const [y, m] = today.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) + offset;
  const first = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
  const { start, end } = periodBounds(first, 'month', weekStart);
  return { first: start, days: toOrdinal(end) - toOrdinal(start) + 1 };
}

function inForce(habit: HabitOut, period: OverviewPeriod): boolean {
  const last = fromOrdinal(toOrdinal(period.first) + period.days - 1);
  if (!habit.active) return false;
  if (habit.start_day > last) return false;
  return habit.end_day === null || habit.end_day >= period.first;
}

/** Today is not over: a day short of its target today is still open (`none`), not a miss, so it is neither drawn nor
 *  counted as one. A slip logged today is already a miss. */
function openToday(habit: HabitOut, cells: GridDay[], today: Day): GridDay[] {
  if (habit.polarity === 'abstain') return cells;
  return cells.map((c) => (c.day === today && c.state === 'missed' ? { ...c, state: 'none' } : c));
}

/** A day before `known`, the first day of the logs the page read, is not known: whatever was logged on it is not in
 *  `logs`, so it is neither a miss nor done. A day before the habit's start stays off. */
function unknownBefore(cells: GridDay[], known: Day | undefined): OverviewCell[] {
  if (known === undefined) return cells;
  return cells.map((c) => (c.day < known && c.state !== 'off' && c.state !== 'future' ? { day: c.day, state: 'unknown' } : c));
}

export function overviewOf(
  habits: readonly HabitOut[],
  logs: readonly HabitLogOut[],
  period: OverviewPeriod,
  today: Day,
  known?: Day,
): { rows: OverviewRow[]; numbers: OverviewNumbers } {
  const shown = habits.filter((h) => inForce(h, period));
  const rows = shown.map((h) => ({
    code: h.code,
    title: h.title_ar,
    daily: h.period === 'day',
    cells: unknownBefore(openToday(h, dayStates(h, logs, period.first, today, period.days), today), known),
  }));
  let judged = 0;
  let done = 0;
  let longest = 0;
  for (const row of rows) {
    let run = 0;
    for (const cell of row.cells) {
      if (cell.state === 'done') {
        done += 1;
        judged += 1;
        run += 1;
        longest = Math.max(longest, run);
      } else if (cell.state === 'missed') {
        judged += 1;
        run = 0;
      } else if (cell.state === 'unknown') {
        run = 0;
      }
    }
  }
  let fullDays = 0;
  for (let i = 0; i < period.days; i += 1) {
    // today is full only once no daily habit is still waiting for its log
    if (rows.some((r) => r.daily && r.cells[i]?.state === 'none')) continue;
    const states = rows.map((r) => r.cells[i]?.state).filter((s) => s === 'done' || s === 'missed');
    if (states.length > 0 && states.every((s) => s === 'done')) fullDays += 1;
  }
  const last = fromOrdinal(toOrdinal(period.first) + period.days - 1);
  const codes = new Set(shown.filter((h) => h.polarity !== 'abstain').map((h) => h.code));
  const logged = logs.filter((l) => codes.has(l.habit_code) && l.status === 'done' && l.day >= period.first && l.day <= last && l.day <= today).length;
  return { rows, numbers: { rate: judged === 0 ? null : done / judged, logged, longest, fullDays } };
}
