// The calendar's arithmetic, pure: the spans a view asks the server for, the steps and the keys, the
// address, and the one summary of a day. Days are `YYYY-MM-DD` strings and every sum goes through the
// ordinals of `domain/days` (pure UTC), never local `Date` math, so a zone or a clock change cannot move
// a day. The week start is the person's (`lib/calendar`), always an argument here, never a constant.

import { daysInMonthOf, floorMod, fromOrdinal, toOrdinal, weekdayOf } from '../../domain/days';
import { WEEK_START_DAY } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';
import type { CalendarItem } from './data';

export type CalView = 'week' | 'month' | 'agenda';
export const VIEWS: readonly CalView[] = ['week', 'month', 'agenda'];

/** The agenda shows this many days from the selected one. */
export const AGENDA_DAYS = 14;
/** The server answers at most this many days in one reply (`to - from <= 61`). */
export const MAX_SPAN_DAYS = 62;

export interface Span {
  from: Day;
  to: Day;
  days: number;
}

// ---------- the address ----------

/** The view of `?view=`: one of the three, else the default of the width (week on a phone, month above). */
export function parseView(raw: unknown, wide: boolean): CalView {
  return VIEWS.find((v) => v === raw) ?? (wide ? 'month' : 'week');
}

/** The day of `?day=` when it is a real calendar day (2026-02-30 is not), else nothing. */
export function parseDay(raw: unknown): Day | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    toOrdinal(raw);
    return raw;
  } catch {
    return undefined;
  }
}

// ---------- days, weeks, months ----------

export const addDays = (day: Day, n: number): Day => fromOrdinal(toOrdinal(day) + n);

/** The first day of the week that holds `day`, for a week that starts on `weekStart`. */
export function startOfWeek(day: Day, weekStart: WeekStart): Day {
  const ord = toOrdinal(day);
  return fromOrdinal(ord - floorMod(weekdayOf(ord) - WEEK_START_DAY[weekStart], 7));
}

/** `n` months from `day`, the day of the month kept unless the new month is shorter (31 January + 1 month
 *  is 28 February, 29 in a leap year). */
export function addMonths(day: Day, n: number): Day {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7)) - 1 + n;
  const shifted = year + Math.floor(month / 12);
  const m = floorMod(month, 12);
  const first = toOrdinal(`${String(shifted).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-01`);
  const last = daysInMonthOf(first);
  return fromOrdinal(first + Math.min(Number(day.slice(8, 10)), last) - 1);
}

export const firstOfMonth = (day: Day): Day => `${day.slice(0, 7)}-01`;
export const lastOfMonth = (day: Day): Day => {
  const first = toOrdinal(firstOfMonth(day));
  return fromOrdinal(first + daysInMonthOf(first) - 1);
};

/** The seven days of the week that holds `day`. */
export function weekDays(day: Day, weekStart: WeekStart): Day[] {
  const first = toOrdinal(startOfWeek(day, weekStart));
  return Array.from({ length: 7 }, (_, i) => fromOrdinal(first + i));
}

/** The rows of a month grid: whole weeks, from the one that holds the 1st to the one that holds the last
 *  day (four to six rows). */
export function monthWeeks(day: Day, weekStart: WeekStart): Day[][] {
  const last = toOrdinal(lastOfMonth(day));
  const rows: Day[][] = [];
  for (let first = toOrdinal(startOfWeek(firstOfMonth(day), weekStart)); first <= last; first += 7) {
    rows.push(Array.from({ length: 7 }, (_, i) => fromOrdinal(first + i)));
  }
  return rows;
}

// ---------- the spans a view asks for ----------

const spanOf = (from: Day, to: Day): Span => ({ from, to, days: toOrdinal(to) - toOrdinal(from) + 1 });

export function weekSpan(day: Day, weekStart: WeekStart): Span {
  const days = weekDays(day, weekStart);
  return spanOf(days[0] ?? day, days[6] ?? day);
}

export function monthSpan(day: Day, weekStart: WeekStart): Span {
  const rows = monthWeeks(day, weekStart);
  return spanOf(rows[0]?.[0] ?? day, rows[rows.length - 1]?.[6] ?? day);
}

export function agendaSpan(day: Day): Span {
  return spanOf(day, addDays(day, AGENDA_DAYS - 1));
}

export function spanFor(view: CalView, day: Day, weekStart: WeekStart): Span {
  return view === 'week' ? weekSpan(day, weekStart) : view === 'month' ? monthSpan(day, weekStart) : agendaSpan(day);
}

/** The days the header names: the month itself for the month view,
 *  not the weeks around it. */
export function periodDays(view: CalView, day: Day, weekStart: WeekStart): { first: Day; last: Day } {
  if (view === 'month') return { first: firstOfMonth(day), last: lastOfMonth(day) };
  const { from, to } = spanFor(view, day, weekStart);
  return { first: from, last: to };
}

/** Where a step by the buttons (previous, next) goes: a month, a week or the agenda's 14 days. */
export function stepDay(view: CalView, day: Day, direction: 1 | -1): Day {
  return view === 'month' ? addMonths(day, direction) : addDays(day, direction * (view === 'week' ? 7 : AGENDA_DAYS));
}

// ---------- keys ----------

/** The day a key of the grid moves to, or nothing for a key it does not own. `step` is what
 *  `ui/direction.rowStep` says for the key on this row (+1 forward in reading order, -1 back), so the
 *  arrows follow the direction the eye sees: in a right-to-left row ArrowRight is the earlier day. Up and
 *  Down are a week. Home and End are the ends of the shown week; PageUp and PageDown a month in the
 *  month view (the day clamped to the month) and a week in the week view. */
export function keyTarget(key: string, day: Day, view: 'week' | 'month', weekStart: WeekStart, step: -1 | 0 | 1): Day | undefined {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      return step === 0 ? undefined : addDays(day, step);
    case 'ArrowUp':
    case 'ArrowDown':
      return step === 0 ? undefined : addDays(day, step * 7);
    case 'Home':
      return startOfWeek(day, weekStart);
    case 'End':
      return addDays(startOfWeek(day, weekStart), 6);
    case 'PageUp':
      return view === 'month' ? addMonths(day, -1) : addDays(day, -7);
    case 'PageDown':
      return view === 'month' ? addMonths(day, 1) : addDays(day, 7);
    default:
      return undefined;
  }
}

// ---------- the summary of a day ----------

/** The marks of a day, in the order they are drawn. A shape each (never colour alone). */
export type Mark = 'done' | 'scheduled' | 'unlogged' | 'rest' | 'appointment' | 'task' | 'milestone' | 'session' | 'journal';
export const MARK_ORDER: readonly Mark[] = ['done', 'scheduled', 'unlogged', 'rest', 'appointment', 'task', 'milestone', 'session', 'journal'];

export interface DaySummary {
  day: Day;
  today: boolean;
  past: boolean;
  /** How many items the day holds (the habits one by one). */
  count: number;
  habits: { done: number; rest: number; unlogged: number; scheduled: number };
  tasks: { open: number; done: number; late: number };
  /** The appointments of the day (one that spans days counts on each of them). */
  appointments: number;
  milestones: number;
  sessions: number;
  journal: number;
  /** The distinct marks of the day with how many items each stands for. */
  marks: { mark: Mark; n: number }[];
}

/** A habit item's state for display. `skip` and `vacation` are a rest day; `done` is done; everything
 *  else (`none`, a stored `missed`, any value the server may add) is a day with no log: «not logged»
 *  before today and «scheduled» from today on. Never blame, never a fourth word. */
export type HabitState = 'done' | 'rest' | 'unlogged' | 'scheduled';
export function habitState(status: CalendarItem['status'], day: Day, today: Day, rest = false): HabitState {
  if (status === 'done') return 'done';
  // a skip or vacation log, or the weekly rest day in force on that day for this habit (V3-06: the
  // server says so on the item, `rest`; a saved copy from before it has no such field and rests nothing)
  if (status === 'skip' || status === 'vacation' || rest) return 'rest';
  return day < today ? 'unlogged' : 'scheduled';
}

export const isSession = (kind: CalendarItem['kind']): boolean => kind === 'focus' || kind === 'breath' || kind === 'meditation';

/** The one summary of `day` from the items of the span (the items of other days are ignored). */
export function summarize(day: Day, items: readonly CalendarItem[], today: Day): DaySummary {
  const here = items.filter((i) => i.day === day);
  const habits = { done: 0, rest: 0, unlogged: 0, scheduled: 0 };
  const tasks = { open: 0, done: 0, late: 0 };
  let appointments = 0;
  let milestones = 0;
  let sessions = 0;
  let journal = 0;
  for (const item of here) {
    if (item.kind === 'habit') habits[habitState(item.status, day, today, item.rest === true)]++;
    else if (item.kind === 'task') {
      if (item.status === 'done') tasks.done++;
      else {
        tasks.open++;
        if (day < today) tasks.late++;
      }
    } else if (item.kind === 'appointment') appointments++;
    else if (item.kind === 'milestone') milestones++;
    else if (item.kind === 'journal') journal++;
    else if (isSession(item.kind)) sessions++;
  }
  const counts: Record<Mark, number> = {
    done: habits.done,
    scheduled: habits.scheduled,
    unlogged: habits.unlogged,
    rest: habits.rest,
    appointment: appointments,
    task: tasks.open + tasks.done,
    milestone: milestones,
    session: sessions,
    journal,
  };
  return {
    day,
    today: day === today,
    past: day < today,
    count: here.length,
    habits,
    tasks,
    appointments,
    milestones,
    sessions,
    journal,
    marks: MARK_ORDER.filter((m) => counts[m] > 0).map((mark) => ({ mark, n: counts[mark] })),
  };
}

/** The items of the span grouped by day, in the order the server sent them (day, untimed before timed,
 *  start, kind, id: it is already total). */
export function groupByDay(items: readonly CalendarItem[]): Map<Day, CalendarItem[]> {
  const out = new Map<Day, CalendarItem[]>();
  for (const item of items) {
    const list = out.get(item.day);
    if (list) list.push(item);
    else out.set(item.day, [item]);
  }
  return out;
}
