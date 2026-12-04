import type { Ref, TargetedKeyboardEvent } from 'preact';

import { WEEK_START_DAY } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';
import { fmt } from '../../lib/format';
import type { CalendarItem } from './data';
import { CellMarks } from './Marks';
import type { DaySummary } from './model';
import { countWord, dayNumber, hijriDay, SESSION_WORD, WEEKDAYS, WEEKDAYS_SHORT } from './words';

export interface GridProps {
  view: 'week' | 'month';
  /** The rows of the grid: one for the week, four to six for the month. */
  rows: readonly (readonly Day[])[];
  weekStart: WeekStart;
  /** The selected day: the one cell in the tab order. */
  day: Day;
  /** The month whose days are «inside» (the month view; the cells of the weeks around it are muted). */
  month: Day;
  hijriOn: boolean;
  summaryOf(day: Day): DaySummary;
  itemsOf(day: Day): readonly CalendarItem[];
  /** The id of the element that names the grid (the period) and of the one that describes it (the keys). */
  labelledBy: string;
  describedBy: string;
  /** The span's answer is on its way: the cells are drawn without marks. */
  busy: boolean;
  gridRef: Ref<HTMLDivElement>;
  onSelect(day: Day): void;
  onKeyDown(event: TargetedKeyboardEvent<HTMLDivElement>): void;
}

/** The name of a cell for a screen reader: the weekday and date, the Hijri date when it shows, «اليوم»,
 *  then how many items the day holds (left out while the answer is on its way: nothing is known yet). */
function cellName(s: DaySummary, hijriOn: boolean, counted: boolean): string {
  return [fmt.day(s.day), hijriOn ? fmt.hijri(s.day) : null, s.today ? 'اليوم' : null, counted ? countWord(s.count) : null].filter(Boolean).join('، ');
}

/** The week and month views: a WAI-ARIA grid with one cell in the tab order (the selected day) and the
 *  keys of `model.keyTarget` on the grid. The cells are drawn from the person's week and the days alone,
 *  so they stay (and keep the focus) while a span's answer is on its way. */
export function Grid(props: GridProps) {
  const { view, rows, weekStart, day, month, hijriOn, summaryOf, itemsOf, labelledBy, describedBy, busy, gridRef, onSelect, onKeyDown } = props;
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
            const hj = hijriOn ? hijriDay(d) : null;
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
                <span class="visually-hidden cal-name">{cellName(summary, hijriOn, !busy)}</span>
                <span class="cal-d" aria-hidden="true">
                  <b class="cal-num">{dayNumber(d)}</b>
                  {hj && <small class={hj.first ? 'cal-hj first' : 'cal-hj'}>{hj.text}</small>}
                </span>
                <CellMarks marks={summary.marks} counts={view === 'week'} />
                {lines.length > 0 && (
                  <span class="cal-its" aria-hidden="true">
                    {lines.map((i) => (
                      <span key={i.id} class="cal-it">
                        {i.kind === 'focus' || i.kind === 'breath' || i.kind === 'meditation' ? `${SESSION_WORD[i.kind]}${i.minutes === null ? '' : ` ${fmt.count(i.minutes, 'minute')}`}` : i.title}
                      </span>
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
