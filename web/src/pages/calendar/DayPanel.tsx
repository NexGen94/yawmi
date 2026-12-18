import type { ComponentChildren, TargetedKeyboardEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import type { CalendarItem } from './data';
import { Mark } from './Marks';
import { isSession } from './model';
import { ALL_DAY, detailOf, EMPTY_DAY, hrefOf, markOf, NEW_EVENT, NEW_TASK, REST_WORD } from './words';

export interface DayPanelProps {
  day: Day;
  today: Day;
  /** The items of the day, in the server's order. */
  items: readonly CalendarItem[];
  headingId: string;
  /** A click on an hour opens «جديد» on this day at that hour (`HH:00`). */
  onAdd?(time: string): void;
  /** A press on an appointment's row opens it («تعديل الموعد»). */
  onOpen?(item: CalendarItem): void;
  /** «حذف الموعد» beside an appointment asks before it deletes it. */
  onDelete?(item: CalendarItem): void;
  /** The day is the weekly rest day in force (the server's, V3-06): said beside its date. */
  rest?: boolean;
  /** What the page puts under the date: «يوم راحة لهذا اليوم» on today (V3-06). */
  action?: ComponentChildren;
  /** An empty day offers «موعد جديد» and «مهمة جديدة» on it (V3-06 review). */
  onNew?(kind: 'event' | 'task'): void;
}

const isStored = (item: CalendarItem): boolean => item.kind === 'appointment' && item.source_ref !== null;

/** One row: the mark, the title, the status in words (and the minutes of a session). A link when the
 *  item has a page of its own; a button that opens an appointment (`onOpen`), which may also carry
 *  «حذف الموعد» (`onDelete`). */
export function ItemRow({ item, today, onOpen, onDelete }: { item: CalendarItem; today: Day; onOpen?(item: CalendarItem): void; onDelete?(item: CalendarItem): void }) {
  const href = hrefOf(item);
  const body: ComponentChildren = (
    <>
      <Mark mark={markOf(item, today)} />
      <span class="cal-li-t">{item.title}</span>
      <span class="cal-li-s">{detailOf(item, today)}</span>
    </>
  );
  const opens = onOpen !== undefined && isStored(item);
  const row = opens ? (
    <button type="button" class="cal-li cal-li-open" aria-haspopup="dialog" onClick={() => onOpen(item)}>
      {body}
    </button>
  ) : href === null ? (
    <span class="cal-li">{body}</span>
  ) : (
    <a class="cal-li" href={href}>
      {body}
    </a>
  );
  if (onDelete === undefined || !isStored(item)) return <li>{row}</li>;
  return (
    <li class="cal-li-with">
      {row}
      <button type="button" class="cal-li-del" aria-label={`حذف الموعد: ${item.title}`} onClick={() => onDelete(item)}>
        حذف
      </button>
    </li>
  );
}

// an all-day appointment has no start: it is a group of its own, never an appointment at 00:00 (V3-06)
const GROUPS: readonly { id: string; label: string; has(item: CalendarItem): boolean }[] = [
  { id: 'allday', label: ALL_DAY, has: (i) => i.kind === 'appointment' && i.start === null },
  { id: 'appointments', label: 'المواعيد', has: (i) => i.kind === 'appointment' && i.start !== null },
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

/** The hour a key moves to from `at`: ArrowDown and ArrowUp by one, Home and End to the ends; `null` for
 *  any other key. */
export function hourStep(key: string, at: number): number | null {
  if (key === 'ArrowDown') return Math.min(at + 1, HOURS.length - 1);
  if (key === 'ArrowUp') return Math.max(at - 1, 0);
  if (key === 'Home') return 0;
  return key === 'End' ? HOURS.length - 1 : null;
}

/** The hours of the day, each a button that adds at that hour, with what starts in it beside it
 *  (appointments and timed tasks). One stop in the tab order (08:00, then the hour last moved to), and the
 *  arrows, Home and End move between the hours (a vertical toolbar), so Tab goes past the 24 at once. */
function Hours({ items, onAdd, headingId }: { items: readonly CalendarItem[]; onAdd(time: string): void; headingId: string }) {
  const id = `${headingId}-hours`;
  const list = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState(FIRST_SHOWN_HOUR);
  // the list opens on the working day (08:00 at the top), as a calendar's day view does
  useEffect(() => {
    const box = list.current;
    const morning = box?.children[FIRST_SHOWN_HOUR] as HTMLElement | undefined;
    if (box && morning) box.scrollTop = morning.offsetTop - box.offsetTop;
  }, []);
  const onKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
    const next = hourStep(event.key, at);
    if (next === null) return;
    event.preventDefault();
    setAt(next);
    list.current?.querySelectorAll<HTMLButtonElement>('.cal-hr-add')[next]?.focus();
  };
  return (
    <section class="cal-group" role="region" aria-labelledby={id}>
      <h3 id={id} class="cal-sh">
        الساعات
      </h3>
      <div role="toolbar" aria-orientation="vertical" aria-labelledby={id} onKeyDown={onKeyDown}>
        <ul ref={list} class="cal-hours">
          {HOURS.map((hour, index) => {
            const here = items.filter((i) => i.start !== null && i.start.slice(0, 2) === hour.slice(0, 2));
            return (
              <li key={hour} class="cal-hr">
                <button type="button" class="cal-hr-add" tabIndex={index === at ? 0 : -1} aria-label={`إضافة في ${hour}`} onFocus={() => setAt(index)} onClick={() => onAdd(hour)}>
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
      </div>
    </section>
  );
}

export function DayPanel({ day, today, items, headingId, onAdd, onOpen, onDelete, rest = false, action, onNew }: DayPanelProps) {
  return (
    <section class="card cal-panel" aria-labelledby={headingId}>
      <div class="cal-ph">
        <h2 id={headingId}>
          {fmt.day(day)}
        </h2>
        {day === today && <Badge>اليوم</Badge>}
        {rest && <Badge>{REST_WORD}</Badge>}
      </div>
      {action}
      {items.length === 0 ? (
        <div class="cal-empty">
          <p class="cal-quiet">{EMPTY_DAY}</p>
          {onNew !== undefined && (
            <div class="cal-empty-acts">
              <Button onClick={() => onNew('event')}>{NEW_EVENT}</Button>
              <Button onClick={() => onNew('task')}>{NEW_TASK}</Button>
            </div>
          )}
        </div>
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
                  <ItemRow key={item.id} item={item} today={today} onOpen={onOpen} onDelete={onDelete} />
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
