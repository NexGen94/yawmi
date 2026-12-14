import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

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
  /** The items of the day, in the server's order. */
  items: readonly CalendarItem[];
  headingId: string;
  /** A click on an hour opens «جديد» on this day at that hour (`HH:00`). */
  onAdd?(time: string): void;
  /** «حذف الموعد» beside an appointment asks before it deletes it. */
  onDelete?(item: CalendarItem): void;
}

/** One row: the mark, the title, the status in words (and the minutes of a session). A link when the
 *  item has a page of its own. An appointment may carry «حذف الموعد» (`onDelete`). */
export function ItemRow({ item, today, onDelete }: { item: CalendarItem; today: Day; onDelete?(item: CalendarItem): void }) {
  const href = hrefOf(item);
  const body: ComponentChildren = (
    <>
      <Mark mark={markOf(item, today)} />
      <span class="cal-li-t">{item.title}</span>
      <span class="cal-li-s">{detailOf(item, today)}</span>
    </>
  );
  const row = href === null ? <span class="cal-li">{body}</span> : <a class="cal-li" href={href}>{body}</a>;
  if (onDelete === undefined || item.kind !== 'appointment' || item.source_ref === null) return <li>{row}</li>;
  return (
    <li class="cal-li-with">
      {row}
      <button type="button" class="cal-li-del" aria-label={`حذف الموعد: ${item.title}`} onClick={() => onDelete(item)}>
        حذف
      </button>
    </li>
  );
}

const GROUPS: readonly { id: string; label: string; has(item: CalendarItem): boolean }[] = [
  { id: 'appointments', label: 'المواعيد', has: (i) => i.kind === 'appointment' },
  { id: 'habits', label: 'العادات', has: (i) => i.kind === 'habit' },
  { id: 'tasks', label: 'المهام المستحقة', has: (i) => i.kind === 'task' },
  { id: 'milestones', label: 'المحطات', has: (i) => i.kind === 'milestone' },
  { id: 'sessions', label: 'الجلسات', has: (i) => isSession(i.kind) },
  { id: 'journal', label: 'اليومية', has: (i) => i.kind === 'journal' },
];

/** The selected day: its Gregorian date, then its items by kind. Beside
 *  the grid on a wide screen, below it on a narrow one. */
const FIRST_SHOWN_HOUR = 8;
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

/** The hours of the day, each a button that adds at that hour, with what starts in it beside it
 *  (appointments and timed tasks). A list to scroll, not a grid: one button per hour. */
function Hours({ items, onAdd, headingId }: { items: readonly CalendarItem[]; onAdd(time: string): void; headingId: string }) {
  const id = `${headingId}-hours`;
  const list = useRef<HTMLUListElement>(null);
  // the list opens on the working day (08:00 at the top), as a calendar's day view does
  useEffect(() => {
    const box = list.current;
    const morning = box?.children[FIRST_SHOWN_HOUR] as HTMLElement | undefined;
    if (box && morning) box.scrollTop = morning.offsetTop - box.offsetTop;
  }, []);
  return (
    <section class="cal-group" role="region" aria-labelledby={id}>
      <h3 id={id} class="cal-sh">
        الساعات
      </h3>
      <ul ref={list} class="cal-hours">
        {HOURS.map((hour) => {
          const here = items.filter((i) => i.start !== null && i.start.slice(0, 2) === hour.slice(0, 2));
          return (
            <li key={hour} class="cal-hr">
              <button type="button" class="cal-hr-add" aria-label={`إضافة في ${hour}`} onClick={() => onAdd(hour)}>
                {hour}
              </button>
              {here.length > 0 && (
                <span class="cal-hr-its">
                  {here.map((i) => (
                    <span key={i.id} class="cal-hr-it">
                      {i.start} {i.title}
                    </span>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function DayPanel({ day, today, items, headingId, onAdd, onDelete }: DayPanelProps) {
  return (
    <section class="card cal-panel" aria-labelledby={headingId}>
      <div class="cal-ph">
        <h2 id={headingId}>
          {fmt.day(day)}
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
                  <ItemRow key={item.id} item={item} today={today} onDelete={onDelete} />
                ))}
              </ul>
            </section>
          );
        })
      )}
      {onAdd !== undefined && <Hours items={items} onAdd={onAdd} headingId={headingId} />}
    </section>
  );
}
