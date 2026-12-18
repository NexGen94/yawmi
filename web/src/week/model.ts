// The arithmetic of «هذا الأسبوع» (D-158 م3), pure: which seven days the page shows, its address, and
// what each section draws from the data it is given. Days are `YYYY-MM-DD` strings and every sum goes
// through the calendar's own helpers (ordinals of `domain/days`), so a zone or a clock change cannot move
// a day. The week start is the person's (`lib/calendar`), always an argument here, never a constant.

import { byDue } from '../tasks/buckets';
import type { TaskItem } from '../tasks/types';
import { toDomainLogs, type HabitLogOut } from '../data/pending';
import { fromOrdinal, toOrdinal } from '../domain/days';
import { periodProgress } from '../domain/habits';
import { periodBounds } from '../domain/periods';
import type { Day, Period, WeekStart } from '../domain/types';
import type { GoalOutcome, GoalsOut, MilestoneFull } from '../goals/types';
import { habitSpecOf } from '../habits/spec';
import { LOG_WINDOW_DAYS } from '../habits/todayData';
import type { HabitOut, HabitUnit } from '../habits/types';
import type { CalendarItem } from '../pages/calendar/data';
import { addDays, habitState, type HabitState, parseDay, startOfWeek, summarize } from '../pages/calendar/model';

// ---------- the week and its address ----------

/** The first day of the week the page shows: the week that holds `?start=` when it is a real day (a day
 *  in the middle of a week is snapped to that week's first day), else the week of today. */
export function weekFirst(raw: unknown, today: Day, weekStart: WeekStart): Day {
  return startOfWeek(parseDay(raw) ?? today, weekStart);
}

/** The seven days from `first`. */
export function weekDaysFrom(first: Day): Day[] {
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

export const stepWeek = (first: Day, direction: 1 | -1): Day => addDays(first, direction * 7);

/** The address of the week that starts on `first`: bare for the week of today, `?start=` otherwise. */
export function weekAddress(first: Day, today: Day, weekStart: WeekStart): string {
  return first === startOfWeek(today, weekStart) ? '/week' : `/week?start=${first}`;
}

/** The day a quick add lands on: today when the week holds it, else the week's first day. */
export const addDay = (days: readonly Day[], today: Day): Day => (days.includes(today) ? today : (days[0] ?? today));

// ---------- the strip of the seven days ----------

export interface DayStat {
  day: Day;
  today: boolean;
  past: boolean;
  /** Habits due that day (a rest day is not due) and how many of them are done. */
  habits: { done: number; due: number };
  /** `habits.done / habits.due`, or null with nothing due. */
  ratio: number | null;
  /** Tasks due that day (from the task list, done or not) and how many are done. */
  tasks: { due: number; done: number };
  /** The weekly rest day in force on that day (V3-06: from the server's `rest_days`, each change from its
   *  own day on), false when it is not known. */
  rest: boolean;
}

const live = (task: TaskItem): boolean => !task.archived;

export function dayStats(
  days: readonly Day[],
  items: readonly CalendarItem[],
  tasks: readonly TaskItem[],
  today: Day,
  restDays: ReadonlySet<Day> | null = null,
): DayStat[] {
  return days.map((day) => {
    const { habits } = summarize(day, items, today);
    const due = habits.done + habits.unlogged + habits.scheduled;
    const own = tasks.filter((t) => live(t) && t.due_day === day);
    return {
      day,
      today: day === today,
      past: day < today,
      habits: { done: habits.done, due },
      ratio: due === 0 ? null : habits.done / due,
      tasks: { due: own.length, done: own.filter((t) => t.done).length },
      rest: restDays?.has(day) ?? false,
    };
  });
}

// ---------- the tasks, by day ----------

export interface WeekTasks {
  /** Open tasks due before the week, shown first, and only on the week of today. */
  overdue: TaskItem[];
  /** Each day of the week with its tasks: open first (by due, then place), done after. */
  byDay: { day: Day; tasks: TaskItem[] }[];
  /** Every task the page lists. */
  count: number;
}

const openFirst = (a: TaskItem, b: TaskItem): number => Number(a.done) - Number(b.done) || byDue(a, b);

export function weekTasks(tasks: readonly TaskItem[], days: readonly Day[], today: Day): WeekTasks {
  const first = days[0] ?? today;
  const current = days.includes(today);
  const shown = tasks.filter(live);
  const overdue = current ? shown.filter((t) => !t.done && t.due_day !== null && t.due_day < first).sort(byDue) : [];
  const byDay = days.map((day) => ({ day, tasks: shown.filter((t) => t.due_day === day).sort(openFirst) }));
  return { overdue, byDay, count: overdue.length + byDay.reduce((n, d) => n + d.tasks.length, 0) };
}

// ---------- the habits, habit by day ----------

/** A habit's day: the calendar's four states, or `off` when it is not scheduled that day. */
export type CellState = HabitState | 'off';

export interface HabitRow {
  /** The habit's code, or null for an item that has none (it is then grouped by its name). */
  code: string | null;
  title: string;
  cells: { day: Day; state: CellState }[];
  /** Days of the week it is done, and days it is due (rest days left out). */
  done: number;
  due: number;
}

const LOGGED_STATUSES: ReadonlySet<string> = new Set(['done', 'skip', 'vacation', 'missed']);

/**
 * The calendar's habit items with the person's logs over them (V3-06 review): the logs with the outbox
 * applied, the same reading the figures and /habits use, so a log not yet sent shows in the grid as it
 * does in the figure. A day with no log keeps the server's status; the rest in force stays as the server
 * named it.
 */
export function withLogs(items: readonly CalendarItem[], logs: readonly HabitLogOut[]): CalendarItem[] {
  const byKey = new Map<string, string>();
  for (const log of logs) if (LOGGED_STATUSES.has(log.status)) byKey.set(`${log.habit_code}|${log.day}`, log.status);
  const seen = new Set<string>();
  const sibling = new Map<string, CalendarItem>();
  const out = items.map((item) => {
    if (item.kind !== 'habit' || item.source_ref === null) return item;
    const key = `${item.source_ref}|${item.day}`;
    seen.add(key);
    if (!sibling.has(item.source_ref)) sibling.set(item.source_ref, item);
    const status = byKey.get(key);
    return status === undefined || status === item.status ? item : { ...item, status: status as CalendarItem['status'] };
  });
  // a log on a day the server had no item for (off the habit's days, not sent yet): the server names a
  // logged day too, so it is drawn as the server will draw it, from a row the page already has
  for (const [key, status] of byKey) {
    if (seen.has(key)) continue;
    const [code, day] = key.split('|') as [string, Day];
    const like = sibling.get(code);
    if (like === undefined) continue;
    out.push({ ...like, id: `habit:${code}:${day}`, day, rest: false, status: status as CalendarItem['status'] });
  }
  return out;
}

export function habitGrid(items: readonly CalendarItem[], days: readonly Day[], today: Day): HabitRow[] {
  // one row per habit: by its code, or by its name when the item has no code (as the calendar does)
  const byKey = new Map<string, { code: string | null; title: string; states: Map<Day, HabitState> }>();
  for (const item of items) {
    if (item.kind !== 'habit' || !days.includes(item.day)) continue;
    const key = item.source_ref === null ? `title:${item.title}` : `code:${item.source_ref}`;
    const row = byKey.get(key) ?? { code: item.source_ref, title: item.title, states: new Map<Day, HabitState>() };
    row.states.set(item.day, habitState(item.status, item.day, today, item.rest === true));
    byKey.set(key, row);
  }
  const rows = [...byKey.values()].map(({ code, title, states }) => {
    const cells = days.map((day) => ({ day, state: states.get(day) ?? ('off' as const) }));
    const done = cells.filter((c) => c.state === 'done').length;
    const due = cells.filter((c) => c.state !== 'off' && c.state !== 'rest').length;
    return { code, title, cells, done, due };
  });
  return rows.sort((a, b) => a.title.localeCompare(b.title, 'ar') || (a.code ?? '').localeCompare(b.code ?? ''));
}

// ---------- the goals and their milestones ----------

export interface GoalWeek {
  code: string;
  title: string;
  /** Milestones done ÷ all, or null with no milestone. */
  completion: number | null;
  /** Its milestones due this week, by day. */
  milestones: MilestoneFull[];
  /** Its target day is before the person's day and it is not finished: still running, said late (neutral). */
  late: boolean;
}

export interface WeekGoals {
  /** The running goals: those with a milestone due this week first (by that day), then the others. */
  goals: GoalWeek[];
  /** Milestones due this week whose goal is not among the running ones (none, or not known). */
  others: MilestoneFull[];
  /** Every milestone due this week. */
  due: number;
}

/** A goal still running: its milestones not all done. A goal's status is free text with no closed value,
 *  so it is not read. One past its target day still runs (its milestones keep their goal's name) and is
 *  marked late (lead ruling Q-1 on V2-P4). */
const running = (goal: GoalOutcome): boolean => goal.completion !== 1;

const byDueDate = (a: MilestoneFull, b: MilestoneFull): number =>
  (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.page_id.localeCompare(b.page_id);

export function weekGoals(data: GoalsOut, days: readonly Day[], today: Day): WeekGoals {
  const first = days[0] ?? '';
  const last = days[days.length - 1] ?? '';
  const due = data.milestones
    .filter((m) => m.due_date !== null && m.due_date >= first && m.due_date <= last)
    .sort(byDueDate);
  const goals = data.outcomes
    .filter(running)
    .map((g) => ({
      code: g.code,
      title: g.title,
      completion: g.completion,
      milestones: due.filter((m) => m.outcome_code === g.code),
      // the person's day decides, not the week on screen: a target day passed is late on any week shown
      late: g.target_date < today,
    }));
  const soonest = (g: GoalWeek): string => g.milestones[0]?.due_date ?? '9999';
  goals.sort((a, b) => soonest(a).localeCompare(soonest(b)));
  const listed = new Set(goals.map((g) => g.code));
  return { goals, others: due.filter((m) => m.outcome_code === null || !listed.has(m.outcome_code)), due: due.length };
}

// ---------- the figure of each habit for the week (V3-06) ----------

export interface HabitFigure {
  /** The habit's own period: a weekly or monthly one is counted in its unit, a daily one in days. */
  period: Period;
  unit: HabitUnit | 'day';
  done: number;
  target: number;
  /** What is left to reach the target, never below zero. */
  remaining: number;
}

/** The day whose period the figure reads: today on the week of today, the week's last day on a week
 *  gone by, its first day on a week ahead. */
function anchorOf(days: readonly Day[], today: Day): Day {
  const first = days[0] ?? today;
  const last = days[days.length - 1] ?? today;
  if (today < first) return first;
  return today > last ? last : today;
}

/** A habit's figure for the week on screen, or null when it cannot be said: the habit is not known, the
 *  rules refuse it, or its period starts before the logs the page reads (the last 62 days, those of
 *  `/habits`). A weekly or monthly habit is its period's progress, the same rules and the same logs as
 *  `/habits` (`periodProgress`), so the two pages give one figure. A daily habit is its days: done of
 *  the days due, where the rest day in force, a skip and a vacation are not due (`habitGrid`). An
 *  abstain habit counts its kept days: those gone by with no slip logged. */
/** The week's target with its real rest days taken out, in one step with the domain's clip (V3-06
 *  review round 2): min(T, max(1, ceil(T·k/L))), k the days of the week inside the habit's own span
 *  less the rest days among them, L the week's seven. Only for a weekly every-day build habit, the one
 *  the rest day applies to (`rest_applies` on the server); anything else keeps the domain's target. A
 *  month keeps its own: the page knows one week's rest days. */
function withoutRest(domainTarget: number, habit: HabitOut, restDays: ReadonlySet<Day> | null, start: Day, end: Day): number {
  if (restDays === null || habit.period !== 'week' || habit.polarity === 'abstain' || habit.schedule_kind !== 'every_day') return domainTarget;
  const first = toOrdinal(start);
  const last = toOrdinal(end);
  const from = Math.max(first, toOrdinal(habit.start_day));
  const to = habit.end_day === null ? last : Math.min(last, toOrdinal(habit.end_day));
  const resting = [...restDays].filter((day) => toOrdinal(day) >= from && toOrdinal(day) <= to).length;
  if (resting === 0) return domainTarget;
  const eligible = to - from + 1 - resting;
  if (eligible <= 0) return domainTarget;
  const target = habit.target_per_period;
  const length = last - first + 1;
  return Math.min(target, Math.max(1, Math.ceil((target * eligible) / length - 1e-9)));
}

export function habitFigure(
  row: HabitRow,
  habit: HabitOut | undefined,
  logs: readonly HabitLogOut[],
  days: readonly Day[],
  today: Day,
  weekStart: WeekStart,
  restDays: ReadonlySet<Day> | null = null,
): HabitFigure | null {
  if (habit === undefined) return null;
  if (habit.period === 'day') {
    const due = row.cells.filter((c) => c.state !== 'off' && c.state !== 'rest');
    if (habit.polarity === 'abstain') {
      const kept = due.filter((c) => c.day < today && c.state !== 'done').length;
      const ahead = due.filter((c) => c.day >= today).length;
      return { period: 'day', unit: 'day', done: kept, target: due.length, remaining: ahead };
    }
    return { period: 'day', unit: 'day', done: row.done, target: row.due, remaining: Math.max(0, row.due - row.done) };
  }
  const anchor = anchorOf(days, today);
  const { start } = periodBounds(anchor, habit.period, weekStart);
  if (start < fromOrdinal(toOrdinal(today) - LOG_WINDOW_DAYS)) return null;
  try {
    const progress = periodProgress(habitSpecOf(habit, today), toDomainLogs([...logs], habit.code), anchor, weekStart);
    const target = withoutRest(progress.target, habit, restDays, start, periodBounds(anchor, habit.period, weekStart).end);
    return {
      period: habit.period,
      unit: habit.unit,
      done: progress.done,
      target,
      remaining: Math.max(0, target - progress.done),
    };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
