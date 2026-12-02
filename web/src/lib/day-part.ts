// The part of the day, by the hour on the person's own clock (their time zone setting), never the browser's own zone.
// `pages/day/part.ts` re-exports `defaultPart` (the day page); the home page and the shell import it from
// here, because a page may not import from another page (scripts/check-budget.mjs, NON_HOME_PAGE).

import { hourAtMs } from './calendar';

export type DayPart = 'morning' | 'evening';

/** From this hour on the person's clock `/day` opens the evening (design section 3: before 15:00 the morning). */
export const EVENING_FROM_HOUR = 15;

/** The hour (0 to 23) on the person's clock at `now`. The one hour function of the day part and the current group. */
export function userHour(now: Date = new Date()): number {
  return hourAtMs(now.getTime());
}

/** Which side `/day` opens at `now`. */
export function defaultPart(now: Date = new Date()): DayPart {
  return userHour(now) >= EVENING_FROM_HOUR ? 'evening' : 'morning';
}
