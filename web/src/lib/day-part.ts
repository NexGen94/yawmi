// The part of the day, by the hour in Riyadh (UTC+3, no daylight saving), never the browser's own zone.
// `pages/day/part.ts` re-exports `defaultPart` (the day page); the home page and the shell import it from
// here, because a page may not import from another page (scripts/check-budget.mjs, NON_HOME_PAGE).
// W4 will route this module through the person's own zone.

export type DayPart = 'morning' | 'evening';

/** From this hour in Riyadh `/day` opens the evening (design section 3: before 15:00 the morning). */
export const EVENING_FROM_HOUR = 15;
const RIYADH_OFFSET_MS = 180 * 60_000;

/** The hour (0 to 23) in Riyadh at `now`. The one hour function of the day part and the current group. */
export function riyadhHour(now: Date = new Date()): number {
  return new Date(now.getTime() + RIYADH_OFFSET_MS).getUTCHours();
}

/** Which side `/day` opens at `now`. */
export function defaultPart(now: Date = new Date()): DayPart {
  return riyadhHour(now) >= EVENING_FROM_HOUR ? 'evening' : 'morning';
}
