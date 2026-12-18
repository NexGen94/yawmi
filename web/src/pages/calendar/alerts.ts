// The alerts of an appointment or a task, the way Apple's Calendar offers them: a first and a second alert,
// each one of a fixed list of durations before the start (V2-P10). The server takes minutes, at most two,
// distinct, from 0 (at the start) to 40320 (four weeks). V3-06 took «قبل 10 دقائق» off the ready list (a
// stored 10 still reads, as any value off the list does). A task or an all-day appointment without a time is
// alerted at 09:00 of its day, so «عند الموعد» reads «يوم الموعد» there. Pure: the sheet, the task form
// and their tests read it.

import { offsetMsAt } from '../../lib/calendar';
import type { Day } from '../../domain/types';

export interface AlertOption {
  /** Minutes before the start; `''` is «بلا تنبيه». */
  value: string;
  label: string;
}

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const DURATIONS: readonly number[] = [5, 15, 30, HOUR, 2 * HOUR, DAY, 2 * DAY, WEEK, 2 * WEEK, 4 * WEEK];

/** An Arabic count, as the server's `duration_ar`: «ساعة» · «ساعتين» · «3 ساعات» to 10 · «11 ساعة». */
function count(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return `${n} ${n <= 10 ? few : many}`;
}

/** «قبل …» for minutes before the start, in its largest whole unit (a stored value off the list reads so too). */
export function alertWords(minutes: number): string {
  if (minutes % WEEK === 0) return `قبل ${count(minutes / WEEK, 'أسبوع', 'أسبوعين', 'أسابيع', 'أسبوعاً')}`;
  if (minutes % DAY === 0) return `قبل ${count(minutes / DAY, 'يوم', 'يومين', 'أيام', 'يوماً')}`;
  if (minutes % HOUR === 0) return `قبل ${count(minutes / HOUR, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  return `قبل ${count(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
}

/** The choices of one alert select. `timed`: the item has a time of its own. */
export function alertOptions(timed: boolean): AlertOption[] {
  return [
    { value: '', label: 'بلا تنبيه' },
    { value: '0', label: timed ? 'عند الموعد' : 'يوم الموعد (9:00)' },
    ...DURATIONS.map((minutes) => ({ value: String(minutes), label: alertWords(minutes) })),
  ];
}

/** The most minutes an alert can be before its start: four weeks, the server's bound (migration 0025). */
export const MAX_ALERT_MINUTES = 4 * WEEK;
/** The value of the select's «مخصص…» choice, and of a custom duration that is not one yet. */
export const ALERT_CUSTOM = 'custom';
export const ALERT_INVALID = 'invalid';

export type AlertUnit = 'minute' | 'hour' | 'day' | 'week';
export const ALERT_UNITS: readonly { value: AlertUnit; label: string; minutes: number }[] = [
  { value: 'minute', label: 'دقائق', minutes: 1 },
  { value: 'hour', label: 'ساعات', minutes: HOUR },
  { value: 'day', label: 'أيام', minutes: DAY },
  { value: 'week', label: 'أسابيع', minutes: WEEK },
];

/** A custom alert, `amount` of `unit` before the start, as the select's value: the minutes, or
 *  `ALERT_INVALID` when it is not a whole number from 1 or goes past four weeks. */
export function customMinutes(amount: string, unit: AlertUnit): string {
  const text = amount.trim();
  if (!/^\d+$/.test(text)) return ALERT_INVALID;
  const minutes = Number(text) * (ALERT_UNITS.find((u) => u.value === unit)?.minutes ?? 1);
  return minutes >= 1 && minutes <= MAX_ALERT_MINUTES ? String(minutes) : ALERT_INVALID;
}

/** The two selects as the server takes them: the chosen ones, the same one once. */
export function alertMinutes(first: string, second: string): number[] {
  const out: number[] = [];
  for (const value of [first, second]) {
    if (value === '') continue;
    const minutes = Number(value);
    if (!out.includes(minutes)) out.push(minutes);
  }
  return out;
}

/** The two selects of stored alerts (a value the list does not hold still shows: it is kept as it is). */
export function alertFields(minutes: readonly number[] | undefined): [string, string] {
  return [minutes?.[0] === undefined ? '' : String(minutes[0]), minutes?.[1] === undefined ? '' : String(minutes[1])];
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (text: string): boolean => TIME.test(text);

const DAY_MS = 86_400_000;

/** The instant of `HH:MM` on `day` in the zone `tz`, as an ISO string with its offset (`…+03:00`). The
 *  offset is the zone's at that instant: of the offsets a day before and a day after, the first that
 *  reads back as the time typed (the earlier of the two when the clock falls back and the time happens
 *  twice). A time the clock jumps over (02:30 on the day it springs from 02:00 to 03:00, 00:00 in
 *  Santiago or Cairo on such a day) moves forward by the jump, as the server's zoneinfo reads it. */
export function zonedInstant(day: Day, time: string, tz: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const before = offsetMsAt(wall - DAY_MS, tz);
  const after = offsetMsAt(wall + DAY_MS, tz);
  const reads = (offset: number): boolean => offsetMsAt(wall - offset, tz) === offset;
  // in a gap neither reads back: the offset before the jump lands just after it
  let offset = before;
  if (!reads(before) && reads(after)) offset = after;
  return isoAt(wall - offset, tz);
}

/** The instant `ms` as an ISO string with the offset of `tz` there and its wall clock (`…T01:30:00+03:00`). */
export function isoAt(ms: number, tz: string): string {
  const shown = offsetMsAt(ms, tz);
  const local = new Date(ms + shown);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const sign = shown < 0 ? '-' : '+';
  const abs = Math.abs(shown) / 60_000;
  const date = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  return `${date}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

const MINUTE_MS = 60_000;
const clockMinutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export interface TimedSpan {
  starts: string;
  ends: string;
  /** The wall clock the start and the end land on (a time the clock jumps over moves forward). */
  shownStart: string;
  shownEnd: string;
  /** The start or the end is not the time typed: the clock jumps over it on that day. */
  moved: boolean;
  /** The end is on a later local day than the start. */
  nextDay: boolean;
}

/** The instants of a timed appointment typed as `start`–`end` on `day` in `tz`. An end at or before the
 *  start on the clock is on the next day (23:00 to 01:00). A time the clock jumps over moves forward
 *  (`zonedInstant`); when that leaves the end at or before the start (00:30 to 01:15 on a day whose
 *  00:00 to 01:00 does not happen), the end keeps the duration typed, so it is never zero or negative. */
export function timedSpan(day: Day, start: string, end: string, tz: string): TimedSpan {
  const crosses = end <= start;
  const starts = zonedInstant(day, start, tz);
  let ends = zonedInstant(crosses ? nextDay(day) : day, end, tz);
  const startMs = Date.parse(starts);
  if (Date.parse(ends) <= startMs) {
    const typed = clockMinutes(end) - clockMinutes(start) + (crosses ? 24 * 60 : 0);
    ends = isoAt(startMs + typed * MINUTE_MS, tz);
  }
  const shownStart = starts.slice(11, 16);
  const shownEnd = ends.slice(11, 16);
  return { starts, ends, shownStart, shownEnd, moved: shownStart !== start || shownEnd !== end, nextDay: ends.slice(0, 10) > starts.slice(0, 10) };
}

/** The day after `day` (pure UTC arithmetic on the date alone). */
function nextDay(day: Day): Day {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** The hour after `time` on the clock (`23:30` gives `00:30`: the end is then on the next day). */
export function hourAfter(time: string): string {
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return `${String((hh + 1) % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
