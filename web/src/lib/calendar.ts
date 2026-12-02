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

/** The day of the instant `ms` for a queued event: in the zone the event was stamped with, else the
 *  person's own. For a day that is not the event's own time (a focus session's start), where the
 *  server files it by the event's zone too. */
export function eventDayAt(ms: number, event: { tz?: string | null }): Day {
  const zone = typeof event.tz === 'string' && isKnownZone(event.tz) ? event.tz : current.timeZone;
  return dayAtMs(ms, zone);
}

/** The day of a queued event: the zone it was stamped with, else the person's own. */
export function eventDay(event: { occurred_at: string; tz?: string | null }): Day {
  return eventDayAt(Date.parse(event.occurred_at), event);
}

/** Milliseconds from `now` to the first instant of the next day of `tz`. Found by looking for the
 *  change of day itself, not by adding up the offsets: where the clock changes at midnight (Santiago,
 *  Havana) the next day starts at 01:00, or the day lasts an hour more, and a sum of offsets gives a
 *  negative or a short wait. A day is never longer than a day and a half, so the search is bounded. */
export function msToLocalMidnight(now: number, tz: string = current.timeZone): number {
  const today = dayAtMs(now, tz);
  let low = 0; // the day of `now + low` is today
  let high = MS_PER_DAY + MS_PER_DAY / 2; // and the day of `now + high` is a later one
  if (dayAtMs(now + high, tz) === today) return MS_PER_DAY; // a zone that never changes its day: wait a day
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (dayAtMs(now + middle, tz) === today) low = middle;
    else high = middle;
  }
  return high;
}
