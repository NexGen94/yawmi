// The year grid of a habit: 52 columns of 7 days, the last day is today. A column is a rolling block of
// seven days, not a calendar week (the week start is the person's own setting and plays no part here), so
// the cell at index i holds the day `first + i`, its row is `i % 7` and its column `floor(i / 7)`. Pure,
// so the keyboard rules are tested without a page.

import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';

export const YEAR_COLUMNS = 52;
export const YEAR_DAYS = YEAR_COLUMNS * 7;
/** A phone draws the last 26 columns only. */
export const PHONE_COLUMNS = 26;

/** The first day of the 364 that end on `today`. */
export const yearFrom = (today: Day): Day => fromOrdinal(toOrdinal(today) - (YEAR_DAYS - 1));

/** Where the keyboard goes from index `from`, kept inside [min, max] (`min` is the start of a column). In a right-to-left page the right
 *  edge is the oldest week, so ArrowRight is one week back; a left-to-right page reads the other way.
 *  `null` for a key the grid does not use. */
export function nextIndex(key: string, from: number, min: number, max: number, rtl: boolean): number | null {
  let to: number;
  switch (key) {
    case 'ArrowRight':
      to = from + (rtl ? -7 : 7);
      break;
    case 'ArrowLeft':
      to = from + (rtl ? 7 : -7);
      break;
    // A column is seven days, so the row of an index is `i % 7`; up and down stop at the top and bottom of
    // their column instead of wrapping into the next one (the WAI-ARIA grid pattern).
    case 'ArrowUp':
      to = from % 7 === 0 ? from : from - 1;
      break;
    case 'ArrowDown':
      to = from % 7 === 6 ? from : from + 1;
      break;
    case 'PageUp':
      to = from - 28;
      break;
    case 'PageDown':
      to = from + 28;
      break;
    case 'Home':
      to = min;
      break;
    case 'End':
      to = max;
      break;
    default:
      return null;
  }
  return Math.min(max, Math.max(min, to));
}
