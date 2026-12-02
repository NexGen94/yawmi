// The calendar of the person signed in (W4): the time zone that decides their day and the day their
// week starts on. One module-level value, like the digits (`lib/format`): everything that asks
// "which day is it" or "which week is this" reads it here, never a constant and never the
// browser's own zone. Asia/Riyadh and Sunday are only the defaults of a person who has not chosen.
//
// The value is the server's (`GET /v1/settings`: `time_zone`, `week_start`), put in force by
// `settings/calendar.ts`. An unknown zone or week start is ignored, so a bad value can never stop a
// page from drawing.

import { DEFAULT_TZ, dayAtMs, isKnownZone } from '../domain/days';
import type { Day, WeekStart } from '../domain/types';

export interface Calendar {
  timeZone: string;
  weekStart: WeekStart;
}

export const DEFAULT_WEEK_START: WeekStart = 'sun';
const WEEK_STARTS: readonly WeekStart[] = ['sat', 'sun', 'mon'];
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const DEFAULT_OFFSET_MS = 180 * MS_PER_MINUTE; // Asia/Riyadh: UTC+3, no daylight saving

let current: Calendar = { timeZone: DEFAULT_TZ, weekStart: DEFAULT_WEEK_START };
const listeners = new Set<() => void>();

export const isWeekStart = (value: unknown): value is WeekStart =>
  typeof value === 'string' && (WEEK_STARTS as readonly string[]).includes(value);

export const getCalendar = (): Calendar => current;
export const getTimeZone = (): string => current.timeZone;
export const getWeekStart = (): WeekStart => current.weekStart;

/** Puts a calendar in force (an unknown zone or week start is left as it was); true when it changed. */
export function setCalendar(next: { timeZone?: unknown; weekStart?: unknown }): boolean {
  const timeZone =
    typeof next.timeZone === 'string' && isKnownZone(next.timeZone) ? next.timeZone : current.timeZone;
  const weekStart = isWeekStart(next.weekStart) ? next.weekStart : current.weekStart;
  if (timeZone === current.timeZone && weekStart === current.weekStart) return false;
  current = { timeZone, weekStart };
  for (const listener of [...listeners]) listener();
  return true;
}

/** Back to the defaults (the person signed out: the next one's calendar is not this one's). */
export function resetCalendar(): void {
  setCalendar({ timeZone: DEFAULT_TZ, weekStart: DEFAULT_WEEK_START });
}

export function subscribeCalendar(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The offset of `tz` from UTC at the instant `ms`, in milliseconds (positive east of Greenwich). */
export function offsetMsAt(ms: number, tz: string = current.timeZone): number {
  if (tz === DEFAULT_TZ) return DEFAULT_OFFSET_MS;
  const second = Math.floor(ms / 1000) * 1000;
  const day = dayAtMs(second, tz);
  const [y, m, d] = day.split('-').map(Number);
  const dayStartUtc = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  // the local clock reading at `second`, from the time-of-day fields of the zone's formatter
  const parts = clockFormat(tz).formatToParts(new Date(second));
  const field = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const clock = ((field('hour') % 24) * 3600 + field('minute') * 60 + field('second')) * 1000;
  return dayStartUtc + clock - second;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
function clockFormat(tz: string): Intl.DateTimeFormat {
  let format = clocks.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    clocks.set(tz, format);
  }
  return format;
}

/** The hour (0 to 23) of the instant `ms` on the clock of `tz` (the person's zone by default). */
export function hourAtMs(ms: number, tz: string = current.timeZone): number {
  return Math.floor((((ms + offsetMsAt(ms, tz)) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY / MS_PER_HOUR);
}

/** Today in the person's zone: the `YYYY-MM-DD` day `now` falls on. */
export function userToday(now: Date = new Date()): Day {
  return dayAtMs(now.getTime(), current.timeZone);
}

/** The day of a queued event: the zone it was stamped with, else the person's own. */
export function eventDay(event: { occurred_at: string; tz?: string | null }): Day {
  const zone = typeof event.tz === 'string' && isKnownZone(event.tz) ? event.tz : current.timeZone;
  return dayAtMs(Date.parse(event.occurred_at), zone);
}

/** Milliseconds from `now` to the next midnight of `tz`. A clock change before that midnight (the
 *  daylight saving day is 23 or 25 hours long) moves it, and the wait is corrected for it. */
export function msToLocalMidnight(now: number, tz: string = current.timeZone): number {
  const offset = offsetMsAt(now, tz);
  const local = now + offset;
  let wait = MS_PER_DAY - (((local % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY);
  const then = offsetMsAt(now + wait, tz);
  if (then !== offset) wait += offset - then;
  return wait;
}
