// Calendar days as `YYYY-MM-DD` strings (port of api/yawmi/domain/days.py plus the date helpers
// the rules need). A day is a count of days since 1970-01-01 (its "ordinal"), and Date is used only
// through its UTC methods. Nothing here reads the browser's own zone: the zone of a day is always
// the one passed in (the user's, W4), and an instant becomes a day through `Intl.DateTimeFormat`
// with that explicit `timeZone`, so daylight saving follows the tz database, not a constant.

import type { Day } from './types';

const MS_PER_DAY = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The zone of a user who has not chosen one (the server's default too). */
export const DEFAULT_TZ = 'Asia/Riyadh';

// Asia/Riyadh is UTC+3 with no daylight saving: a constant offset gives the same day as the IANA
// rules (for the years the app covers) without building a formatter for the commonest zone.
const DEFAULT_TZ_OFFSET_MS = 180 * 60_000;

// An IANA name: starts with a capital (so `constructor`, `localtime` and the like are no zone),
// then letters, digits, `_`, `+`, `-` and `/`. `Intl` alone would also take `+03:00` and any case.
const ZONE_NAME = /^[A-Z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
const formats = new Map<string, Intl.DateTimeFormat>();

function zoneFormat(tz: string): Intl.DateTimeFormat {
  const known = formats.get(tz);
  if (known) return known;
  const unknown = () => new RangeError(`unknown tz: ${JSON.stringify(tz)}`);
  if (typeof tz !== 'string' || !ZONE_NAME.test(tz)) throw unknown();
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    throw unknown();
  }
  formats.set(tz, format);
  return format;
}

/** Whether `tz` names a zone this browser's tz database knows (what `dayKey` accepts). */
export function isKnownZone(tz: string): boolean {
  try {
    zoneFormat(tz);
    return true;
  } catch {
    return false;
  }
}

/** The `YYYY-MM-DD` day that the instant `ms` (milliseconds since the epoch) falls on in `tz`. */
export function dayAtMs(ms: number, tz: string): Day {
  if (tz === DEFAULT_TZ) return fromOrdinal(Math.floor((ms + DEFAULT_TZ_OFFSET_MS) / MS_PER_DAY));
  const parts = zoneFormat(tz).formatToParts(new Date(ms));
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

// An ISO 8601 instant with an explicit zone: `Z` or `±HH:MM`, optional fractional seconds of any
// length. A naive instant would be read in the browser's zone, so it is refused, as the reference
// does. The parts are checked and combined here, not by `Date.parse`, whose handling of impossible
// dates, hour 24 and fractions longer than three digits differs between engines.
const INSTANT_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/** The days since 1970-01-01 of a `YYYY-MM-DD` string; throws on anything else. */
export function toOrdinal(day: Day): number {
  const match = DAY_PATTERN.exec(day);
  if (match) {
    const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const time = new Date(0).setUTCFullYear(year, month - 1, date);
    // Rejects 2027-02-29, month 13 and the like: Date would roll them over silently.
    if (fromOrdinal(time / MS_PER_DAY) === day) return time / MS_PER_DAY;
  }
  throw new RangeError(`not a calendar day (YYYY-MM-DD): ${JSON.stringify(day)}`);
}

/** The `YYYY-MM-DD` string of a day ordinal. */
export function fromOrdinal(ordinal: number): Day {
  const date = new Date(ordinal * MS_PER_DAY);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Day of the week of an ordinal: 0 = Sunday ... 6 = Saturday, the bit of `weekday_mask`. */
export function weekdayOf(ordinal: number): number {
  return new Date(ordinal * MS_PER_DAY).getUTCDay();
}

/** Months since year 0 of an ordinal (year × 12 + zero-based month), to count whole months. */
export function monthIndexOf(ordinal: number): number {
  const date = new Date(ordinal * MS_PER_DAY);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/** Day of the month (1..31) of an ordinal. */
export function dayOfMonthOf(ordinal: number): number {
  return new Date(ordinal * MS_PER_DAY).getUTCDate();
}

/** Number of days in the month of an ordinal (February of a leap year has 29). */
export function daysInMonthOf(ordinal: number): number {
  const date = new Date(ordinal * MS_PER_DAY);
  date.setUTCMonth(date.getUTCMonth() + 1, 0); // day 0 of next month = last day of this one
  return date.getUTCDate();
}

/** Python's `%`: the result has the sign of the divisor, so -1 mod 7 is 6. */
export function floorMod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/**
 * The calendar day `instantIso` falls on in `tz`. The day follows the instant, not the offset it
 * was written with: `2026-11-09T23:30:00+03:00` is 20:30Z, so still 2026-11-09 in Riyadh.
 *
 * `tz` is required (the reference has no default) and must be an IANA zone the browser knows
 * (`isKnownZone`); the day follows the zone's rules at that instant, daylight saving included.
 * The date part must be a real calendar day, the hour 0..23, minutes and seconds 0..59, the offset
 * below 24 hours; a fraction is truncated to milliseconds, never rounded up into the next second.
 */
export function dayKey(instantIso: string, tz: string): Day {
  zoneFormat(tz); // throws RangeError for an unknown zone, before the instant is read
  const invalid = () =>
    new RangeError(`instant must be ISO 8601 with Z or an offset: ${JSON.stringify(instantIso)}`);
  const match = INSTANT_PATTERN.exec(instantIso);
  if (!match) throw invalid();
  const [, date = '', hh, mm, ss, fraction = '', sign, oh, om] = match;
  const [hour, minute, second] = [Number(hh), Number(mm), Number(ss)];
  const [offsetHours, offsetMinutes] = [Number(oh ?? 0), Number(om ?? 0)];
  if (hour > 23 || minute > 59 || second > 59 || offsetHours > 23 || offsetMinutes > 59) throw invalid();
  const millis = Number(fraction.slice(0, 3).padEnd(3, '0'));
  const written = toOrdinal(date) * MS_PER_DAY + ((hour * 60 + minute) * 60 + second) * 1000 + millis;
  const zoneMinutes = (sign === '-' ? -1 : 1) * (offsetHours * 60 + offsetMinutes);
  const utc = written - zoneMinutes * 60_000;
  return dayAtMs(utc, tz);
}
