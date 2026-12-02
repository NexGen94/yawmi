// The words of the tasks page. Every date is said in words («اليوم»، «غداً»، «بعد 4 أيام»، «متأخرة يومين»)
// and the word carries the whole date, Gregorian and Umm al-Qura, in its accessible name; an absolute date
// is written with its Hijri date beside it. Neutral: no gendered address, no blame, no countdown.

import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { fmt } from '../lib/format';
import { DONE_WINDOW_DAYS } from './buckets';
import type { Scope } from './types';

export const SCOPES: readonly { value: Scope; label: string }[] = [
  { value: 'today', label: 'اليوم' },
  { value: 'upcoming', label: 'القادمة' },
  { value: 'nodate', label: 'بلا موعد' },
  { value: 'done', label: 'المنجزة' },
];

/** What a scope with nothing in it says (read at draw time: the digits setting may change). */
export function scopeEmpty(scope: Scope): string {
  switch (scope) {
    case 'today':
      return 'يوم بلا مهام. تُضاف من الحقل أعلاه، أو تُنقل من «القادمة».';
    case 'upcoming':
      return 'لا مهام قادمة. ما يُعطى موعداً بعد اليوم يظهر هنا، مرتّباً بالأيام.';
    case 'nodate':
      return 'لا مهام بلا موعد. ما يُضاف دون تاريخ ينتظر هنا حتى يُعطى يوماً.';
    case 'done':
      return `لا مهام منجزة في آخر ${fmt.count(DONE_WINDOW_DAYS, 'day')}. ما يُؤشَّر يظهر هنا بيوم إنجازه.`;
  }
}

export const EMPTY_TITLE = 'لا مهام بعد';
export const EMPTY_TEXT = 'المهمة عمل يُنجَز مرة واحدة، وتُربط بهدف إن كانت خطوة نحوه. وما يتكرر يُضاف عادة.';
export const ERROR_NOTE = 'تعذّر تحديث المهام الآن. هذه آخر نسخة محفوظة، وما يُضاف أو يُؤشَّر يُرسل حين يعود الخادم.';
export const OFFLINE_NOTE = 'الإضافة والتعديل والتأشير تُحفظ على هذا الجهاز بعلامة «بانتظار الإرسال»، وتُرسل عند عودة الاتصال.';
export const SAVE_FAILED = 'تعذّر حفظ المهمة على هذا الجهاز. لم يتغيّر شيء.';

/** «28 نوفمبر (18 جمادى الآخرة 1448 هـ)». */
export const dayWithHijri = (iso: Day): string => `${fmt.dayShort(iso)} (${fmt.hijri(iso)})`;

/** The whole date: «الثلاثاء، 1 ديسمبر 2026 (21 جمادى الآخرة 1448 هـ)». */
export const fullDay = (iso: Day): string => `${fmt.day(iso)} (${fmt.hijri(iso)})`;

/** A number of days after «بعد» or «متأخرة»: «يوماً واحداً»، «يومين»، «4 أيام»، «12 يوماً». */
function daysWord(n: number): string {
  if (n === 1) return 'يوماً واحداً';
  if (n === 2) return fmt.countAfter(2, 'day');
  return fmt.count(n, 'day');
}

export interface DayWord {
  /** What the row shows. */
  text: string;
  /** The whole date, for the accessible name of a word that is not a date; null when `text` is one. */
  full: string | null;
}

/** The due day of an open task in words, from `today`. A day a week or more ahead is its date. */
export function dueWord(due: Day | null, today: Day): DayWord {
  if (due === null) return { text: 'بلا موعد', full: null };
  const d = toOrdinal(due) - toOrdinal(today);
  if (d < 0) return { text: `متأخرة ${daysWord(-d)}`, full: fullDay(due) };
  if (d === 0) return { text: 'اليوم', full: fullDay(due) };
  if (d === 1) return { text: 'غداً', full: fullDay(due) };
  if (d < 7) return { text: `بعد ${daysWord(d)}`, full: fullDay(due) };
  return { text: dayWithHijri(due), full: null };
}

/** When a done task was done: «أُنجزت اليوم»، «أُنجزت أمس»، «أُنجزت 12 نوفمبر (…)». */
export function doneWord(day: Day | null, today: Day): DayWord {
  if (day === null) return { text: 'منجزة', full: null };
  const d = toOrdinal(today) - toOrdinal(day);
  if (d === 0) return { text: 'أُنجزت اليوم', full: fullDay(day) };
  if (d === 1) return { text: 'أُنجزت أمس', full: fullDay(day) };
  return { text: `أُنجزت ${dayWithHijri(day)}`, full: null };
}

/** «5 مهام مفتوحة»، «مهمتان مفتوحتان»، «مهمة واحدة مفتوحة». */
export function openWord(n: number): string {
  if (n === 0) return 'لا مهام مفتوحة';
  if (n === 1) return 'مهمة واحدة مفتوحة';
  if (n === 2) return 'مهمتان مفتوحتان';
  return `${fmt.count(n, 'task')} مفتوحة`;
}

/** «متأخرة واحدة»، «متأخرتان»، «3 متأخرة». */
export function lateWord(n: number): string {
  if (n === 1) return 'متأخرة واحدة';
  if (n === 2) return 'متأخرتان';
  return `${fmt.num(n)} متأخرة`;
}

/** The sentence over «نقل الكل إلى اليوم». */
export function lateCount(n: number): string {
  if (n === 1) return 'مهمة متأخرة عن موعدها';
  if (n === 2) return 'مهمتان متأخرتان عن موعدهما';
  return `${fmt.count(n, 'task')} متأخرة عن مواعيدها`;
}
