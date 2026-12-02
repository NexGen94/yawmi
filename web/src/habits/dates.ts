// A date with its Umm al-Qura date beside it (m15): one place, so no page prints a Gregorian date alone.

import { fmt } from '../lib/format';

/** «الثلاثاء، 10 نوفمبر 2026 (24 جمادى الأولى 1448 هـ)». */
export const dayWithHijri = (iso: string): string => `${fmt.day(iso)} (${fmt.hijri(iso)})`;

/** «10 نوفمبر (24 جمادى الأولى 1448 هـ)»: the short form, for a range or a cell. */
export const shortWithHijri = (iso: string): string => `${fmt.dayShort(iso)} (${fmt.hijri(iso)})`;
