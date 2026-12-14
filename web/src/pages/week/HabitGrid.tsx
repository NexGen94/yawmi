import type { Day } from '../../domain/types';
import type { CellState, HabitRow } from '../../week/model';
import { CELL_WORD, dayTitle, HABIT_COLUMN, HABITS_TABLE, TODAY } from '../../week/words';
import { toOrdinal, weekdayOf } from '../../domain/days';
import { dayNumber, WEEKDAYS_SHORT } from '../calendar/words';

export interface HabitGridProps {
  days: readonly Day[];
  rows: readonly HabitRow[];
  today: Day;
}

/** One ring per cell, its shape telling the state (WCAG 1.4.1): a full ring done, a hollow ring due,
 *  a thin muted ring not logged, a ring with a bar a rest day, a dot not scheduled. The word is there
 *  for a screen reader; nothing here is a control. */
function Cell({ state }: { state: CellState }) {
  return (
    <svg class="week-cell" data-state={state} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {state === 'off' ? (
        <circle class="week-cell-dot" cx="12" cy="12" r="2" />
      ) : (
        <circle class="week-cell-ring" cx="12" cy="12" r="8.5" />
      )}
      {state === 'done' && <path class="week-cell-mark" d="M8 12.25l2.75 2.75L16 9.5" />}
      {state === 'rest' && <path class="week-cell-mark" d="M8 12h8" />}
    </svg>
  );
}

/** The habits of the week, habit by day, as a table: a header for each day and for each habit, so a
 *  screen reader says «كوب ماء، الاثنين: منجزة». */
export function HabitGrid({ days, rows, today }: HabitGridProps) {
  return (
    <table class="week-habits">
      <caption class="visually-hidden">{HABITS_TABLE}</caption>
      <thead>
        <tr>
          <th scope="col" class="week-habit-col">
            <span class="visually-hidden">{HABIT_COLUMN}</span>
          </th>
          {days.map((day) => (
            <th key={day} scope="col" data-today={day === today ? 'true' : undefined} abbr={dayTitle(day)}>
              <span class="week-col-name" aria-hidden="true">
                {WEEKDAYS_SHORT[weekdayOf(toOrdinal(day))]}
              </span>
              <span class="week-col-num" aria-hidden="true">
                {dayNumber(day)}
              </span>
              <span class="visually-hidden">
                {dayTitle(day)}
                {day === today ? `، ${TODAY}` : ''}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.code ?? `title:${row.title}`}>
            <th scope="row" class="week-habit-name">
              <a href={row.code === null ? '/habits' : `/habits/${encodeURIComponent(row.code)}`}>
                <bdi>{row.title}</bdi>
              </a>
            </th>
            {row.cells.map((cell) => (
              <td key={cell.day} data-today={cell.day === today ? 'true' : undefined}>
                <Cell state={cell.state} />
                <span class="visually-hidden">{CELL_WORD[cell.state]}</span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
