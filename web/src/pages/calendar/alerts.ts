// The alerts of an appointment or a task, the way Apple's Calendar offers them: a first and a second alert,
// each one of a fixed list of durations before the start (V2-P10). The server takes minutes, at most two,
// distinct, from 0 (at the start) to 40320 (four weeks). A task or an all-day appointment without a time is
// alerted at 09:00 of its day, so «عند الموعد» reads «يوم الموعد» there. Pure: the sheet, the task form
// and their tests read it.

import { offsetMsAt } from '../../lib/calendar';
import type { Day } from '../../domain/types';

export interface AlertOption {
  /** Minutes before the start; `''` is «بلا تنبيه». */
  value: string;
  label: string;
}

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const DURATIONS: readonly number[] = [5, 10, 15, 30, HOUR, 2 * HOUR, DAY, 2 * DAY, WEEK, 2 * WEEK, 4 * WEEK];

/** An Arabic count, as the server's `duration_ar`: «ساعة» · «ساعتين» · «3 ساعات» to 10 · «11 ساعة». */
function count(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return `${n} ${n <= 10 ? few : many}`;
}

/** «قبل …» for minutes before the start, in its largest whole unit (a stored value off the list reads so too). */
export function alertWords(minutes: number): string {
  if (minutes % WEEK === 0) return `قبل ${count(minutes / WEEK, 'أسبوع', 'أسبوعين', 'أسابيع', 'أسبوعاً')}`;
  if (minutes % DAY === 0) return `قبل ${count(minutes / DAY, 'يوم', 'يومين', 'أيام', 'يوماً')}`;
  if (minutes % HOUR === 0) return `قبل ${count(minutes / HOUR, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  return `قبل ${count(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
}

/** The choices of one alert select. `timed`: the item has a time of its own. */
export function alertOptions(timed: boolean): AlertOption[] {
  return [
    { value: '', label: 'بلا تنبيه' },
    { value: '0', label: timed ? 'عند الموعد' : 'يوم الموعد (9:00)' },
    ...DURATIONS.map((minutes) => ({ value: String(minutes), label: alertWords(minutes) })),
  ];
}

/** The two selects as the server takes them: the chosen ones, the same one once. */
export function alertMinutes(first: string, second: string): number[] {
  const out: number[] = [];
  for (const value of [first, second]) {
    if (value === '') continue;
    const minutes = Number(value);
    if (!out.includes(minutes)) out.push(minutes);
  }
  return out;
}

/** The two selects of stored alerts (a value the list does not hold still shows: it is kept as it is). */
export function alertFields(minutes: readonly number[] | undefined): [string, string] {
  return [minutes?.[0] === undefined ? '' : String(minutes[0]), minutes?.[1] === undefined ? '' : String(minutes[1])];
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (text: string): boolean => TIME.test(text);

/** The instant of `HH:MM` on `day` in the zone `tz`, as an ISO string with its offset (`…+03:00`). The
 *  offset is the zone's at that instant, found in two steps so a daylight-saving day lands right. */
export function zonedInstant(day: Day, time: string, tz: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const offset = offsetMsAt(wall - offsetMsAt(wall, tz), tz);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset) / 60_000;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${day}T${pad(hh)}:${pad(mm)}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** The hour after `time` on the clock (`23:30` gives `00:30`: the end is then on the next day). */
export function hourAfter(time: string): string {
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return `${String((hh + 1) % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
