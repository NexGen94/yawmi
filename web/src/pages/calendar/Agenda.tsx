import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { Badge } from '../../ui/Badge';
import type { CalendarItem } from './data';
import { Mark } from './Marks';
import { addDays, type DaySummary } from './model';
import { ItemRow } from './DayPanel';
import { dayNumber, EMPTY_AGENDA_DAY, habitsSentence, monthName, weekdayName } from './words';

export interface AgendaProps {
  days: readonly Day[];
  today: Day;
  summaryOf(day: Day): DaySummary;
  itemsOf(day: Day): readonly CalendarItem[];
  headingPrefix: string;
  /** A press on an appointment's row opens it («تعديل الموعد»). */
  onOpen?(item: CalendarItem): void;
}

/** The agenda: the next 14 days from the selected one, a section each (weekday and Gregorian date,
 *  then its items as a list). Not a grid: nothing to move through by arrow keys, just a list to read.
 *  The habits of a day are one line (they can be many); every other item has its own row. */
export function Agenda({ days, today, summaryOf, itemsOf, headingPrefix, onOpen }: AgendaProps) {
  return (
    <div class="cal-agenda">
      {days.map((d) => {
        const summary = summaryOf(d);
        const others = itemsOf(d).filter((i) => i.kind !== 'habit');
        const id = `${headingPrefix}-${d}`;
        const tag = d === today ? 'اليوم' : d === addDays(today, 1) ? 'غداً' : null;
        const habitCount = summary.habits.done + summary.habits.rest + summary.habits.unlogged + summary.habits.scheduled;
        return (
          <section key={d} class={['cal-ag', d === today && 'today', summary.count === 0 && 'none'].filter(Boolean).join(' ')} aria-labelledby={id}>
            <h2 id={id} class="cal-agh">
              <span class="cal-agd" aria-hidden="true">
                <b class="cal-num">{dayNumber(d)}</b>
                <small>{monthName(d)}</small>
              </span>
              <span class="cal-agw">
                <span class="visually-hidden">{fmt.dayShort(d)}، </span>
                {weekdayName(d)}
              </span>
              {tag !== null && <Badge>{tag}</Badge>}
            </h2>
            {summary.count === 0 ? (
              <p class="cal-agn">{EMPTY_AGENDA_DAY}</p>
            ) : (
              <ul class="cal-list">
                {habitCount > 0 && (
                  <li>
                    <a class="cal-li" href="/habits">
                      <Mark mark={summary.habits.done > 0 ? 'done' : summary.habits.scheduled > 0 ? 'scheduled' : summary.habits.unlogged > 0 ? 'unlogged' : 'rest'} />
                      <span class="cal-li-t">{habitsSentence(summary)}</span>
                    </a>
                  </li>
                )}
                {others.map((item) => (
                  <ItemRow key={item.id} item={item} today={today} onOpen={onOpen} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
