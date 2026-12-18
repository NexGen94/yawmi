// The calendar day of an ISO 8601 instant in a zone (`dayKey`): the reader of instants written with their offset (a
// goal's change, an event's time). Apart from domain/days.ts, which the first load reads, because only the lazy pages
// call it (the first-load budget, tests/chunks.test.ts).

import { dayAtMs, MS_PER_DAY, toOrdinal, zoneFormat } from './days';
import type { Day } from './types';

// An ISO 8601 instant with an explicit zone: `Z` or `±HH:MM`, optional fractional seconds of any
// length. A naive instant would be read in the browser's zone, so it is refused, as the reference
// does. The parts are checked and combined here, not by `Date.parse`, whose handling of impossible
// dates, hour 24 and fractions longer than three digits differs between engines.
const INSTANT_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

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
