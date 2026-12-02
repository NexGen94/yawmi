/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useState } from 'preact/hooks';

import { floorMod, fromOrdinal, toOrdinal, weekdayOf } from '../domain/days';
import { WEEK_START_DAY } from '../domain/periods';
import type { Day, WeekStart } from '../domain/types';
import { getWeekStart } from '../lib/calendar';
import { fmt } from '../lib/format';
import { Disclosure } from '../ui/Disclosure';
import { x } from './rtl';
import './year-grid.css';

export interface YearGridProps {
  year: number;
  /** The days that have a mood, one score (1 to 5) a day. */
  days: readonly { day: Day; score: number }[];
  /** What the grid says to a screen reader: the year, the days with a mood and their average. */
  label: string;
  /** The first day of the week, which is on top of each column: the user's own (W4). Without it,
   *  the one in force in `lib/calendar`. */
  weekStart?: WeekStart;
}

const SCORES = [1, 2, 3, 4, 5] as const;
const CELL = 12;
const GAP = 3;
const ROWS = 7;

/** The five grades are five steps of the palette's own blues, from the palest to the ink (the
 *  classes `year-grade-1` to `-5` in year-grid.css): mixed tints were off the palette, and the first
 *  step could not be told from an empty cell. Never red. The word and the number of the grade are in
 *  the key and in each day's title. */

/** The words beside a grade in the key: the two ends say what they are. */
function keyWord(score: number): string {
  if (score === 1) return `${fmt.num(score)} الأدنى`;
  if (score === 5) return `${fmt.num(score)} الأعلى`;
  return fmt.num(score);
}

const grade = (score: number): number => Math.min(5, Math.max(1, Math.round(score)));

/** The mood of a year as a calendar of weeks (a column a week, the first day of the user's week on
 *  top, the first week at the right edge), with a text key under it. Only the days with a mood are
 *  shaded; the others stay empty outlines. */
export function YearGrid({ year, days, label, weekStart = getWeekStart() }: YearGridProps) {
  const first = toOrdinal(`${String(year).padStart(4, '0')}-01-01`);
  const length = toOrdinal(`${String(year + 1).padStart(4, '0')}-01-01`) - first;
  // the empty cells above 1 January: the days since the week began
  const lead = floorMod(weekdayOf(first) - WEEK_START_DAY[weekStart], ROWS);
  const columns = Math.floor((lead + length - 1) / ROWS) + 1;
  const slot = CELL + GAP;
  const width = columns * slot - GAP;
  const height = ROWS * slot - GAP;
  const scores = new Map(days.map((d) => [d.day, d.score]));
  // The value of a day was only in the title of its cell (a hover). A tap or a click on a day says
  // it in a line under the grid; the list below the key says every recorded day to a keyboard.
  const [picked, setPicked] = useState<Day | null>(null);
  const pick = (event: MouseEvent): void => {
    const day = ((event.target as Element).closest('[data-day]') as HTMLElement | SVGElement | null)?.dataset.day;
    if (day) setPicked(day);
  };
  const pickedScore = picked === null ? undefined : scores.get(picked);
  let readout = '';
  if (picked !== null) readout = `${fmt.dayShort(picked)}: ${pickedScore === undefined ? 'بلا تسجيل للمزاج' : fmt.num(pickedScore)}`;
  const recorded = [...days].sort((a, b) => b.day.localeCompare(a.day));

  const cells = [];
  for (let k = 0; k < length; k += 1) {
    const day = fromOrdinal(first + k);
    const column = Math.floor((lead + k) / ROWS);
    const row = (lead + k) % ROWS;
    const cx = x(column, columns, width + GAP) - GAP / 2;
    const left = cx - CELL / 2;
    const top = row * slot;
    const score = scores.get(day);
    cells.push(
      score === undefined ? (
        <rect key={day} class="year-empty" data-day={day} x={left} y={top} width={CELL} height={CELL} rx="3" />
      ) : (
        <rect
          key={day}
          class={`year-cell year-grade-${grade(score)}`}
          data-day={day}
          data-score={score}
          x={left}
          y={top}
          width={CELL}
          height={CELL}
          rx="3"
        >
          <title>{`${fmt.dayShort(day)}: ${fmt.num(score)}`}</title>
        </rect>
      ),
    );
  }

  return (
    <div class="year-grid">
      <svg
        class="chart year-svg"
        role="img"
        aria-label={label}
        viewBox={`0 0 ${width} ${height}`}
        focusable="false"
        onClick={pick}
      >
        {cells}
      </svg>
      <ul class="year-key" aria-label="مفتاح درجات المزاج">
        {SCORES.map((score) => (
          <li key={score}>
            <svg class="year-key-swatch" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <rect class={`year-cell year-grade-${score}`} x="1" y="1" width="14" height="14" rx="3" />
            </svg>
            {keyWord(score)}
          </li>
        ))}
      </ul>
      <p class="year-note">الخانة الفارغة يوم بلا تسجيل للمزاج</p>
      <p class="year-readout" role="status">
        {readout}
      </p>
      {recorded.length > 0 ? (
        <Disclosure summary="أيام المزاج المسجّلة">
          <ul class="year-days" aria-label="أيام المزاج المسجّلة">
            {recorded.map((d) => (
              <li key={d.day}>{`${fmt.dayShort(d.day)}: ${fmt.num(d.score)}`}</li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}
