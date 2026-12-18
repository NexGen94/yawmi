import type { Day } from '../../domain/types';
import type { CellState, HabitRow } from '../../week/model';
import { CELL_WORD, dayTitle, FIGURE_COLUMN, HABIT_COLUMN, HABITS_TABLE, TODAY } from '../../week/words';
import { toOrdinal, weekdayOf } from '../../domain/days';
import { dayNumber, WEEKDAYS_SHORT } from '../calendar/words';

export interface HabitGridProps {
  days: readonly Day[];
  rows: readonly HabitRow[];
  today: Day;
  /** Each habit's figure for the week («90 من 150 دقيقة · بقي 60 دقيقة»), by its code; a habit with none
   *  (not known yet, or not countable) shows an empty cell. */
  figures?: ReadonlyMap<string, string>;
}

/** One ring per cell, its shape telling the state (WCAG 1.4.1): a full ring done, a hollow ring due,
 *  a thin muted ring not logged, a ring with a bar a rest day, a dot not scheduled. The word is there
 *  for a screen reader; nothing here is a control. */
function Cell({ state }: { state: CellState }) {
  return (
    <svg class="wk-cell" data-state={state} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {state === 'off' ? (
        <circle class="wk-cell-dot" cx="12" cy="12" r="2" />
      ) : (
        <circle class="wk-cell-ring" cx="12" cy="12" r="8.5" />
      )}
      {state === 'done' && <path class="wk-cell-mark" d="M8 12.25l2.75 2.75L16 9.5" />}
      {state === 'rest' && <path class="wk-cell-mark" d="M8 12h8" />}
    </svg>
  );
}

/** The habits of the week, habit by day, as a table: a header for each day and for each habit, so a
 *  screen reader says «كوب ماء، الاثنين: منجزة». */
export function HabitGrid({ days, rows, today, figures }: HabitGridProps) {
  const figureOf = (row: HabitRow): string => (row.code === null ? '' : (figures?.get(row.code) ?? ''));
  return (
    <table class="wk-table">
      <caption class="visually-hidden">{HABITS_TABLE}</caption>
      <thead>
        <tr>
          <th scope="col" class="wk-habit-col">
            <span class="visually-hidden">{HABIT_COLUMN}</span>
          </th>
          {days.map((day) => (
            <th key={day} scope="col" data-today={day === today ? 'true' : undefined} abbr={dayTitle(day)}>
              <span class="wk-col-name" aria-hidden="true">
                {WEEKDAYS_SHORT[weekdayOf(toOrdinal(day))]}
              </span>
              <span class="wk-col-num" aria-hidden="true">
                {dayNumber(day)}
              </span>
              <span class="visually-hidden">
                {dayTitle(day)}
                {day === today ? `، ${TODAY}` : ''}
              </span>
            </th>
          ))}
          <th scope="col" class="wk-sum-col">
            {FIGURE_COLUMN}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.code ?? `title:${row.title}`}>
            <th scope="row" class="wk-habit-name">
              <a href={row.code === null ? '/habits' : `/habits/${encodeURIComponent(row.code)}`}>
                <bdi>{row.title}</bdi>
              </a>
              {/* a narrow card has no room for the figure's column: it is drawn here, under the name, and
                  read from its own cell (hidden then from the eye only) */}
              <span class="wk-habit-fig" aria-hidden="true">
                {figureOf(row)}
              </span>
            </th>
            {row.cells.map((cell) => (
              <td key={cell.day} data-today={cell.day === today ? 'true' : undefined}>
                <Cell state={cell.state} />
                <span class="visually-hidden">{CELL_WORD[cell.state]}</span>
              </td>
            ))}
            <td class="wk-sum">{figureOf(row)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
