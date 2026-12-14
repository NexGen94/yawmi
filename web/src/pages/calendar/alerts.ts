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

const DURATIONS: readonly [number, string][] = [
  [5, 'قبل 5 دقائق'],
  [10, 'قبل 10 دقائق'],
  [15, 'قبل 15 دقيقة'],
  [30, 'قبل 30 دقيقة'],
  [60, 'قبل ساعة'],
  [120, 'قبل ساعتين'],
  [1440, 'قبل يوم'],
  [2880, 'قبل يومين'],
  [10080, 'قبل أسبوع'],
];

/** The choices of one alert select. `timed`: the item has a time of its own. */
export function alertOptions(timed: boolean): AlertOption[] {
  return [
    { value: '', label: 'بلا تنبيه' },
    { value: '0', label: timed ? 'عند الموعد' : 'يوم الموعد (9:00)' },
    ...DURATIONS.map(([minutes, label]) => ({ value: String(minutes), label })),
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
