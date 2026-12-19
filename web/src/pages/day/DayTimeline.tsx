import type { ComponentChildren } from 'preact';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { Day } from '../../domain/types';
import { Icon } from '../../ui/Icon';
import { cal, fwd, leaf, timer } from '../../ui/icons';
import { circle, square } from '../../ui/page-icons';
import type { IconShape } from '../../ui/Icon';
import { useCalendarItems } from '../calendar/data';
import { type Block, foldLanes, hhmm, hourRange, lanesFor, layoutDay, liveLine, moreLabel, type MoreLane, newAtHour, type Shape } from './timeline';

const SHAPES: Readonly<Record<Shape, IconShape>> = { circle, square, cal, timer, leaf };

const LEGEND: readonly { shape: Shape; label: string }[] = [
  { shape: 'circle', label: 'عادة' },
  { shape: 'square', label: 'مهمة' },
  { shape: 'cal', label: 'موعد' },
  { shape: 'timer', label: 'جلسة' },
  { shape: 'leaf', label: 'راحة' },
];

const KIND_WORD: Partial<Record<Block['kind'], string>> = {
  habit: 'عادة',
  task: 'مهمة',
  milestone: 'محطة',
  appointment: 'موعد',
  focus: 'جلسة تركيز',
  breath: 'جلسة تنفّس',
  meditation: 'جلسة تأمل',
};

export interface DayTimelineProps {
  day: Day;
  /** The current minute of the day on the person's clock. */
  minute: number;
  /** What is read between «الآن والتالي» and the hours (the board's tasks and habits): the DOM order is the
   *  phone's drawn order. */
  between?: ComponentChildren;
}

/** «خط اليوم»: the legend of shapes, «الآن · التالي», the «طوال اليوم» group, and the hours of the day with the
 *  timed items on them (each a link to itself) and «الآن» drawn in the warm colour. An hour with nothing on it is
 *  a link to «جديد» of the calendar with that hour filled in. Read from `GET /v1/calendar` for today (the
 *  calendar's own saved copy, so the line is there offline too). */
export function DayTimeline({ day, minute, between }: DayTimelineProps) {
  const titleId = useId();
  const span = useMemo(() => ({ from: day, to: day, days: 1 }), [day]);
  const read = useCalendarItems(span);
  const items = read.items;
  const { allDay, blocks } = useMemo(() => layoutDay(items, day), [items, day]);
  const { from, to } = hourRange(blocks);
  const live = liveLine(blocks, minute);
  // The width of the items' area (a ruler with its insets), so a run has no more lanes than hold a whole target
  // each; the items past them fold into «+N» (re-review of ae9b8270). Not known yet (0): no cap.
  const ruler = useRef<HTMLDivElement>(null);
  const [laneWidth, setLaneWidth] = useState(0);
  // Measured before the first paint (no frame with every lane), then kept by the observer where there is one;
  // a whole lane only, so a part of a pixel short of a target is not a lane (round 7).
  useLayoutEffect(() => {
    const el = ruler.current;
    if (el === null) return;
    setLaneWidth(Math.floor(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => setLaneWidth(Math.floor(entries[0]?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { placed, more } = useMemo(() => foldLanes(blocks, lanesFor(laneWidth)), [blocks, laneWidth]);
  // each drawn block, and each «+N», under the hour it starts in (within the hours drawn)
  const byHour = useMemo(() => {
    const out = new Map<number, (Block | MoreLane)[]>();
    const put = (start: number, entry: Block | MoreLane): void => {
      const hour = Math.min(Math.max(Math.floor(start / 60), from), to - 1);
      out.set(hour, [...(out.get(hour) ?? []), entry]);
    };
    for (const b of blocks) if (placed.has(b.id)) put(b.start, b);
    for (const m of more) put(m.start, m);
    return out;
  }, [blocks, placed, more, from, to]);
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  // an hour with something in it (its real span) has no «+»; the drawn height of a short block is for the lanes
  // only, so the next hour keeps its «+» (GPT re-review of 22147f13)
  const taken = (hour: number): boolean => blocks.some((b) => b.start < (hour + 1) * 60 && b.end > hour * 60);
  const nowShown = minute >= from * 60 && minute < to * 60;

  // The hours open an hour before «الآن» (or at 08:00 before the day starts), so the next things are in sight.
  const scroller = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    const box = scroller.current;
    if (box === null || scrolled.current) return;
    scrolled.current = true;
    const at = Math.max(from, Math.min(Math.floor(minute / 60) - 1, to - 1));
    const row = box.querySelector<HTMLElement>(`[data-hour="${at}"]`);
    // a little above the row, so its hour label (drawn across the row's top line) is not cut off
    if (row) box.scrollTop = Math.max(0, row.offsetTop - 16);
  }, [from, to, minute]);

  const nowText =
    live.now !== null ? live.now.title : live.freeUntil !== null ? `وقت متاح حتى ${hhmm(live.freeUntil)}` : 'وقت متاح';

  const [hoursOpen, setHoursOpen] = useState(false);

  return (
    <>
      <section class="card tl-live-card" aria-labelledby={`${titleId}-live`}>
        <h2 id={`${titleId}-live`} class="visually-hidden">
          الآن والتالي
        </h2>
        <div class="tl-live">
          <p class="tl-live-row">
            <span class="tl-pip tl-pip-now" aria-hidden="true" />
            <b>{`الآن ${hhmm(minute)}`}</b>
            <span class="tl-live-t" dir="auto">
              {nowText}
            </span>
          </p>
          {live.next !== null && (
            <p class="tl-live-row">
              <span class="tl-pip tl-pip-next" aria-hidden="true" />
              <b>{`التالي ${hhmm(live.next.start)}`}</b>
              <a class="tl-live-t" dir="auto" href={live.next.href}>
                {live.next.title}
              </a>
            </p>
          )}
        </div>
      </section>
      {between}
      <section class={hoursOpen ? 'card tl-card' : 'card tl-card tl-closed'} aria-labelledby={titleId}>
        <div class="board-card-head">
          <h2 id={titleId} class="card-title">
            خط اليوم
          </h2>
          <a class="board-more" href="/calendar">
            التقويم
            <Icon icon={fwd} size={16} flip />
          </a>
        </div>
        <button type="button" class="btn btn-quiet tl-toggle" aria-expanded={hoursOpen ? 'true' : 'false'} onClick={() => setHoursOpen(!hoursOpen)}>
          {hoursOpen ? 'إخفاء الساعات' : 'عرض الساعات'}
        </button>
        <ul class="tl-legend" aria-label="مفتاح الأشكال">
          {LEGEND.map((l) => (
            <li key={l.shape}>
              <Icon icon={SHAPES[l.shape]} size={16} />
              {l.label}
            </li>
          ))}
        </ul>
        {allDay.length > 0 && (
          <div class="tl-allday" role="group" aria-label="طوال اليوم">
            <Icon icon={cal} size={16} />
            <span class="tl-allday-k">طوال اليوم</span>
            <ul class="tl-allday-list">
              {allDay.map((item) => (
                <li key={item.id} dir="auto">
                  {item.title}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div class="tl-scroll" ref={scroller} tabIndex={0} role="group" aria-label={`ساعات اليوم من ${hhmm(from * 60)} إلى ${hhmm((to % 24) * 60)}`}>
          <div class="tl" style={{ '--tl-hours': to - from } as Record<string, number>}>
            <div class="tl-ruler" ref={ruler} aria-hidden="true" />
            <ol class="tl-hours">
              {hours.map((hour) => (
                <li key={hour} class="tl-hour" data-hour={hour}>
                  <span class="tl-hour-t">{hhmm(hour * 60)}</span>
                  {!taken(hour) && (
                    <a class="tl-slot" href={newAtHour(hour)} aria-label={`موعد جديد عند ${hhmm(hour * 60)}`}>
                      <span class="tl-slot-plus" aria-hidden="true">
                        +
                      </span>
                    </a>
                  )}
                  {/* the items that start in this hour, read after its label (GPT review r1 #4) */}
                  {(byHour.get(hour) ?? []).length > 0 && (
                    <ul class="tl-hour-evs">
                      {(byHour.get(hour) ?? []).map((b) => {
                        if ('items' in b) {
                          return (
                            <li
                              key={b.id}
                              class="tl-ev-slot"
                              style={{ '--s': b.start - hour * 60, '--d': b.end - b.start, '--lane': b.lane, '--lanes': b.of } as Record<string, number>}
                            >
                              <a class="tl-ev tl-more" href={`/calendar?day=${day}`} aria-label={moreLabel(b)}>
                                {`+${b.items.length}`}
                              </a>
                            </li>
                          );
                        }
                        const lane = placed.get(b.id) ?? { lane: 0, of: 1 };
                        const short = b.end - b.start < 40;
                        const cls = ['tl-ev', `tl-ev-${b.shape}`, short ? 'tl-ev-short' : '', b.done ? 'tl-ev-done' : '', live.next === b ? 'tl-ev-next' : '', live.now === b ? 'tl-ev-now' : '']
                          .filter(Boolean)
                          .join(' ');
                        return (
                          <li
                            key={b.id}
                            class="tl-ev-slot"
                            style={{ '--s': b.start - hour * 60, '--d': b.end - b.start, '--lane': lane.lane, '--lanes': lane.of } as Record<string, number>}
                          >
                            <a class={cls} href={b.href} aria-label={`${b.title} · ${KIND_WORD[b.kind] ?? ''} · ${hhmm(b.start)}–${hhmm(b.end)}${b.done ? ' · أُنجز' : ''}`}>
                              <Icon icon={SHAPES[b.shape]} size={16} />
                              <span class="tl-ev-body">
                                <span class="tl-ev-t" dir="auto" title={b.title}>
                                  {b.title}
                                </span>
                                {!short && <span class="tl-ev-m">{`${hhmm(b.start)} – ${hhmm(b.end)}`}</span>}
                              </span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
            {nowShown && (
              <div class="tl-now" style={{ '--s': minute - from * 60 } as Record<string, number>} aria-hidden="true">
                <span class="tl-now-t">{hhmm(minute)}</span>
              </div>
            )}
          </div>
        </div>
        {read.state === 'error' && (
          <div class="state-message">
            <p class="state-text">تعذّرت قراءة مواعيد اليوم الآن.</p>
            <button type="button" class="btn btn-quiet" onClick={read.reload}>
              إعادة المحاولة
            </button>
          </div>
        )}
      </section>
    </>
  );
}
