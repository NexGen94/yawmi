// The Umm al-Qura month or months a run of Gregorian days spans (W13): a Gregorian month usually
// touches two Hijri ones, so the writing-days indicator names both, taken from the Hijri date of every
// day in the run and never picked at random. Display only: the count of days stays Gregorian
// (L-10, H-13 Q1). It reads the digits setting like the rest of the app (`fmt`).

import type { Day } from '../domain/types';
import { fromOrdinal, toOrdinal } from '../domain/days';
import { getDigits } from './format';

const formats = new Map<string, Intl.DateTimeFormat>();

function monthYear(): Intl.DateTimeFormat {
  const digits = getDigits();
  let format = formats.get(digits);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(`ar-SA-u-ca-islamic-umalqura-nu-${digits}`, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    formats.set(digits, format);
  }
  return format;
}

const dateOf = (day: Day): Date => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date, 12));
};

/** The distinct Hijri months of the days `first` to `last`, in order, each with its year: «ربيع الآخر 1448 هـ». */
export function hijriMonths(first: Day, last: Day): string[] {
  const names: string[] = [];
  for (let n = toOrdinal(first); n <= toOrdinal(last); n += 1) {
    const name = monthYear().format(dateOf(fromOrdinal(n)));
    if (names[names.length - 1] !== name) names.push(name);
  }
  return names;
}

const wholeMonths = new Map<string, readonly string[]>();

/** The Hijri months of a whole Gregorian month `YYYY-MM`. Each is worked out once for a month and a digits
 *  setting (it formats every day of the month, and the cards ask on every keystroke of the search). */
export function hijriMonthsOf(month: string): readonly string[] {
  const key = `${getDigits()}:${month}`;
  const known = wholeMonths.get(key);
  if (known !== undefined) return known;
  const [year, number] = month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const names = Object.freeze(hijriMonths(`${month}-01`, `${month}-${String(days).padStart(2, '0')}`));
  wholeMonths.set(key, names);
  return names;
}

/** The same, as one line: the months joined by a dash. */
export const hijriMonthsLine = (first: Day, last: Day): string => hijriMonths(first, last).join(' – ');
