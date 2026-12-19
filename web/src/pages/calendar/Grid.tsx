import type { Ref } from 'preact';

import { WEEK_START_DAY } from '../../domain/periods';
import type { Day, WeekStart } from '../../domain/types';
import { fmt } from '../../lib/format';
import type { CalendarItem } from './data';
import { CellMarks } from './Marks';
import type { DaySummary } from './model';
import { ALL_DAY, countWord, dayNumber, moreWord, REST_WORD, SESSION_WORD, WEEKDAYS, WEEKDAYS_SHORT } from './words';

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
  /** The id of the element that names the grid (the period). */
  labelledBy: string;
  /** The days that are the weekly rest day in force (the server's, V3-06); null when not known. */
  restDays?: ReadonlySet<Day> | null;
  /** The span's answer is on its way: the cells are drawn without marks. */
  busy: boolean;
  gridRef: Ref<HTMLDivElement>;
  onSelect(day: Day): void;
  /** A press on an appointment's line in a cell opens it. The line is a button of its own, in the Tab order. */
  onOpen?(item: CalendarItem): void;
}

/** The name of a cell for a screen reader: the weekday and date, «اليوم», «يوم راحة» on the weekly rest
 *  day in force, then how many items the day holds (left out while the answer is on its way). */
function cellName(s: DaySummary, counted: boolean, rest: boolean): string {
  return [fmt.day(s.day), s.today ? 'اليوم' : null, rest ? REST_WORD : null, counted ? countWord(s.count) : null].filter(Boolean).join('، ');
}

/** The line of an item in a week cell: a session by its kind and minutes, a timed item after its time. */
function lineOf(i: CalendarItem): string {
  if (i.kind === 'focus' || i.kind === 'breath' || i.kind === 'meditation') return `${SESSION_WORD[i.kind]}${i.minutes === null ? '' : ` ${fmt.count(i.minutes, 'minute')}`}`;
  return i.start === null ? i.title : `${i.start} ${i.title}`;
}

const allDay = (i: CalendarItem): boolean => i.kind === 'appointment' && i.start === null;

/** The line of an item in a week or month cell. An appointment's line is a button that opens it, a
 *  task's a link to it in the tasks page (V3-06 review round 2): each a Tab stop of its own, whose keys
 *  are their own. They sit above the day's button, so a press on them does not select the day (which would
 *  take the focus before the drawer records its opener). An all-day appointment says so, and is apart. */
function LineOf({ item, onOpen }: { item: CalendarItem; onOpen?(item: CalendarItem): void }) {
  const cls = allDay(item) ? 'cal-it cal-it-open cal-it-allday' : 'cal-it cal-it-open';
  const words = (
    <>
      {allDay(item) && <span class="cal-it-tag">{`${ALL_DAY} · `}</span>}
      {lineOf(item)}
    </>
  );
  // a cell is narrow and cuts its line with an ellipsis, as V3-00 does: the whole words are the line's title (V3-13)
  const whole = allDay(item) ? `${ALL_DAY} · ${lineOf(item)}` : lineOf(item);
  if (item.kind === 'task' && item.source_ref !== null) {
    return (
      <a class={cls} href={`/tasks?task=${encodeURIComponent(item.source_ref)}`} title={whole}>
        {words}
      </a>
    );
  }
  if (onOpen === undefined || item.kind !== 'appointment' || item.source_ref === null) {
    return (
      <span class={allDay(item) ? 'cal-it cal-it-allday' : 'cal-it'} aria-hidden="true" title={whole}>
        {words}
      </span>
    );
  }
  return (
    <button
      type="button"
      class={cls}
      title={whole}
      data-appointment={item.source_ref}
      aria-haspopup="dialog"
      onClick={() => onOpen(item)}
    >
      {words}
    </button>
  );
}

/** The week and month views: a table (V3-06 review round 2: a `grid` would promise arrow keys, which
 *  D-171 removed) whose every day is a button and every appointment or task line a button or link, each
 *  a Tab stop pressed with Enter or Space. The cells are drawn from the person's week and the days alone,
 *  so they stay (and keep the focus) while a span's answer is on its way. */
export function Grid(props: GridProps) {
  const { view, rows, weekStart, day, month, summaryOf, itemsOf, labelledBy, restDays, busy, gridRef, onSelect, onOpen } = props;
  const first = WEEK_START_DAY[weekStart];
  return (
    <div
      ref={gridRef}
      class="cal-grid"
      role="table"
      data-view={view}
      aria-labelledby={labelledBy}
      aria-busy={busy ? 'true' : 'false'}
    >
      <div class="cal-row cal-head-row" role="row">
        {Array.from({ length: 7 }, (_, i) => {
          const weekday = (first + i) % 7;
          return (
            // the whole name as text for a screen reader (a header named only by aria-label has no text: axe
            // «empty-table-header»), the short one drawn
            <div key={weekday} class="cal-wd" role="columnheader">
              <span aria-hidden="true">{WEEKDAYS_SHORT[weekday]}</span>
              <span class="visually-hidden">{WEEKDAYS[weekday]}</span>
            </div>
          );
        })}
      </div>
      {rows.map((row) => (
        <div key={row[0]} class="cal-row" role="row">
          {row.map((d) => {
            const summary = summaryOf(d);
            const out = view === 'month' && d.slice(0, 7) !== month.slice(0, 7);
            // the first two appointments, tasks and sessions by their time and title, in the week and (as the
            // prototype does) the month; the month says how many more. A phone's month shows the marks alone.
            // the all-day appointments first, set apart from the timed lines (as the prototype's week)
            const named = itemsOf(d)
              .filter((i) => i.kind !== 'habit')
              .sort((a, b) => Number(allDay(b)) - Number(allDay(a)));
            const lines = named.slice(0, 2);
            const more = view === 'month' ? named.length - lines.length : 0;
            const rest = restDays?.has(d) ?? false;
            return (
              <div
                key={d}
                class={['cal-cell', d === day && 'sel', summary.today && 'today', out && 'out', rest && 'rest'].filter(Boolean).join(' ')}
                role="cell"
                data-day={d}
                data-out={out ? 'true' : undefined}
                data-rest={rest ? 'true' : undefined}
              >
                {/* the day is a button (a Tab stop, Enter and Space its own) that selects it. It stretches
                    over the whole cell (calendar.css), so the cell needs no click of its own; the lines that
                    open something sit above it, and a task's link goes on up to the app's router. The name
                    is the content, not a label: a label that leaves out the visible numbers fails WCAG 2.5.3 */}
                <button
                  type="button"
                  class="cal-day"
                  data-day={d}
                  aria-pressed={d === day ? 'true' : 'false'}
                  aria-current={summary.today ? 'date' : undefined}
                  onClick={() => onSelect(d)}
                >
                  <span class="visually-hidden cal-name">{cellName(summary, !busy, rest)}</span>
                  <span class="cal-d" aria-hidden="true">
                    <b class="cal-num">{dayNumber(d)}</b>
                  </span>
                </button>
                <CellMarks marks={summary.marks} counts={view === 'week'} />
                {lines.length > 0 && (
                  <span class="cal-its">
                    {lines.map((i) => (
                      <LineOf key={i.id} item={i} onOpen={onOpen} />
                    ))}
                    {more > 0 && <span class="cal-it cal-it-more">{moreWord(more)}</span>}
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
