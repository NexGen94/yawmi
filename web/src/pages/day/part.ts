import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';

// The day part moved to lib/day-part.ts (the home page needs it, and a page may not import another page);
// it is re-exported here so the day page keeps its import.
export { type DayPart, defaultPart } from '../../lib/day-part';

/** The ISO day `n` days from `day` (negative for the past). */
export function addDays(day: Day, n: number): Day {
  return fromOrdinal(toOrdinal(day) + n);
}
