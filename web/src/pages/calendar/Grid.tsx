import type { Ref, TargetedKeyboardEvent } from 'preact';

import { WEEK_START_DAY } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';
import { fmt } from '../../lib/format';
import type { CalendarItem } from './data';
import { CellMarks } from './Marks';
import type { DaySummary } from './model';
import { countWord, dayNumber, SESSION_WORD, WEEKDAYS, WEEKDAYS_SHORT } from './words';

export interface GridProps {
  view: 'week' | 'month';
  /** The rows of the grid: one for the week, four to six for the month. */
  rows: readonly (readonly Day[])[];
  weekStart: WeekStart;
  /** The selected day: the one cell in the tab order. */
  day: Day;
  /** The month whose days are «inside» (the month view; the cells of the weeks around it are muted). */
  month: Day;
  summaryOf(day: Day): DaySummary;
  itemsOf(day: Day): readonly CalendarItem[];
  /** The id of the element that names the grid (the period) and of the one that describes it (the keys). */
  labelledBy: string;
  describedBy: string;
  /** The span's answer is on its way: the cells are drawn without marks. */
  busy: boolean;
  gridRef: Ref<HTMLDivElement>;
  onSelect(day: Day): void;
  /** A click on an appointment's line in a week cell opens it. The line stays out of the accessibility
   *  tree (the cell names the day); a keyboard opens the same appointment from its row in the day panel. */
  onOpen?(item: CalendarItem): void;
  onKeyDown(event: TargetedKeyboardEvent<HTMLDivElement>): void;
}

/** The name of a cell for a screen reader: the weekday and date, «اليوم»,
 *  then how many items the day holds (left out while the answer is on its way: nothing is known yet). */
function cellName(s: DaySummary, counted: boolean): string {
  return [fmt.day(s.day), s.today ? 'اليوم' : null, counted ? countWord(s.count) : null].filter(Boolean).join('، ');
}

/** The line of an item in a week cell: a session by its kind and minutes, a timed item after its time. */
function lineOf(i: CalendarItem): string {
  if (i.kind === 'focus' || i.kind === 'breath' || i.kind === 'meditation') return `${SESSION_WORD[i.kind]}${i.minutes === null ? '' : ` ${fmt.count(i.minutes, 'minute')}`}`;
  return i.start === null ? i.title : `${i.start} ${i.title}`;
}

/** The line of an item in a week cell; an appointment's line opens it on a click (the cell is selected too). */
function LineOf({ item, onOpen }: { item: CalendarItem; onOpen?(item: CalendarItem): void }) {
  if (onOpen === undefined || item.kind !== 'appointment' || item.source_ref === null) return <span class="cal-it">{lineOf(item)}</span>;
  return (
    <span class="cal-it cal-it-open" data-appointment={item.source_ref} onClick={() => onOpen(item)}>
      {lineOf(item)}
    </span>
  );
}

/** The week and month views: a WAI-ARIA grid with one cell in the tab order (the selected day) and the
 *  keys of `model.keyTarget` on the grid. The cells are drawn from the person's week and the days alone,
 *  so they stay (and keep the focus) while a span's answer is on its way. */
export function Grid(props: GridProps) {
  const { view, rows, weekStart, day, month, summaryOf, itemsOf, labelledBy, describedBy, busy, gridRef, onSelect, onOpen, onKeyDown } = props;
  const first = WEEK_START_DAY[weekStart];
  return (
    <div
      ref={gridRef}
      class="cal-grid"
      role="grid"
      data-view={view}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-busy={busy ? 'true' : 'false'}
      onKeyDown={onKeyDown}
    >
      <div class="cal-row cal-head-row" role="row">
        {Array.from({ length: 7 }, (_, i) => {
          const weekday = (first + i) % 7;
          return (
            <div key={weekday} class="cal-wd" role="columnheader" aria-label={WEEKDAYS[weekday]}>
              <span aria-hidden="true">{WEEKDAYS_SHORT[weekday]}</span>
            </div>
          );
        })}
      </div>
      {rows.map((row) => (
        <div key={row[0]} class="cal-row" role="row">
          {row.map((d) => {
            const summary = summaryOf(d);
            const out = view === 'month' && d.slice(0, 7) !== month.slice(0, 7);
            const lines = view === 'week' ? itemsOf(d).filter((i) => i.kind !== 'habit').slice(0, 2) : [];
            return (
              <div
                key={d}
                class={['cal-cell', d === day && 'sel', summary.today && 'today', out && 'out'].filter(Boolean).join(' ')}
                role="gridcell"
                data-day={d}
                data-out={out ? 'true' : undefined}
                tabIndex={d === day ? 0 : -1}
                aria-selected={d === day ? 'true' : 'false'}
                aria-current={summary.today ? 'date' : undefined}
                onClick={() => onSelect(d)}
              >
                {/* the name is the content, not a label: a label that leaves out the visible numbers fails WCAG 2.5.3 */}
                <span class="visually-hidden cal-name">{cellName(summary, !busy)}</span>
                <span class="cal-d" aria-hidden="true">
                  <b class="cal-num">{dayNumber(d)}</b>
                </span>
                <CellMarks marks={summary.marks} counts={view === 'week'} />
                {lines.length > 0 && (
                  <span class="cal-its" aria-hidden="true">
                    {lines.map((i) => (
                      <LineOf key={i.id} item={i} onOpen={onOpen} />
                    ))}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
