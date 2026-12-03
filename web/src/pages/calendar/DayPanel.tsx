import type { ComponentChildren } from 'preact';

import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { Badge } from '../../ui/Badge';
import type { CalendarItem } from './data';
import { Mark } from './Marks';
import { isSession } from './model';
import { detailOf, EMPTY_DAY, hrefOf, markOf } from './words';

export interface DayPanelProps {
  day: Day;
  today: Day;
  hijriOn: boolean;
  /** The items of the day, in the server's order. */
  items: readonly CalendarItem[];
  headingId: string;
}

/** One row: the mark, the title, the status in words (and the minutes of a session). A link when the
 *  item has a page of its own. Read-only: nothing is written from the calendar. */
export function ItemRow({ item, today }: { item: CalendarItem; today: Day }) {
  const href = hrefOf(item);
  const body: ComponentChildren = (
    <>
      <Mark mark={markOf(item, today)} />
      <span class="cal-li-t">{item.title}</span>
      <span class="cal-li-s">{detailOf(item, today)}</span>
    </>
  );
  return <li>{href === null ? <span class="cal-li">{body}</span> : <a class="cal-li" href={href}>{body}</a>}</li>;
}

const GROUPS: readonly { id: string; label: string; has(item: CalendarItem): boolean }[] = [
  { id: 'habits', label: 'العادات', has: (i) => i.kind === 'habit' },
  { id: 'tasks', label: 'المهام المستحقة', has: (i) => i.kind === 'task' },
  { id: 'milestones', label: 'المحطات', has: (i) => i.kind === 'milestone' },
  { id: 'sessions', label: 'الجلسات', has: (i) => isSession(i.kind) },
  { id: 'journal', label: 'اليومية', has: (i) => i.kind === 'journal' },
];

/** The selected day: its date (Gregorian, and the Hijri one when it shows), then its items by kind. Beside
 *  the grid on a wide screen, below it on a narrow one. */
export function DayPanel({ day, today, hijriOn, items, headingId }: DayPanelProps) {
  return (
    <section class="card cal-panel" aria-labelledby={headingId}>
      <div class="cal-ph">
        <h2 id={headingId}>
          {fmt.day(day)}
          {hijriOn && <small class="cal-hj-line">{fmt.hijri(day)}</small>}
        </h2>
        {day === today && <Badge>اليوم</Badge>}
      </div>
      {items.length === 0 ? (
        <p class="cal-quiet">{EMPTY_DAY}</p>
      ) : (
        GROUPS.map((group) => {
          const mine = items.filter(group.has);
          if (mine.length === 0) return null;
          const id = `${headingId}-${group.id}`;
          return (
            <section key={group.id} class="cal-group" role="region" aria-labelledby={id}>
              <h3 id={id} class="cal-sh">
                {group.label} <span class="cal-n">{fmt.num(mine.length)}</span>
              </h3>
              <ul class="cal-list">
                {mine.map((item) => (
                  <ItemRow key={item.id} item={item} today={today} />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </section>
  );
}
