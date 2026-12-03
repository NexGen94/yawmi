/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useLocation } from 'preact-iso';
import { useEffect, useId, useMemo, useRef } from 'preact/hooks';

import type { TargetedKeyboardEvent } from 'preact';

import { fmt } from '../../lib/format';
import { useToday } from '../../lib/use-today';
import { useCalendar } from '../../settings/calendar';
import { useDigits } from '../../settings/digits';
import { applyHijri, useHijriState } from '../../settings/hijri';
import { useMedia, WIDE } from '../../shell/useMedia';
import { Badge } from '../../ui/Badge';
import { rowStep } from '../../ui/direction';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import type { Day } from '../../domain/types';
import { Agenda } from './Agenda';
import { type CalendarItem, useCalendarItems, useSavedCopy } from './data';
import { DayPanel } from './DayPanel';
import { Grid } from './Grid';
import {
  AGENDA_DAYS,
  addDays,
  type CalView,
  groupByDay,
  keyTarget,
  monthWeeks,
  parseDay,
  parseView,
  periodDays,
  spanFor,
  stepDay,
  summarize,
  weekDays,
} from './model';
import { Legend, Toolbar } from './Toolbar';
import { BUSY, daySentence, EMPTY_PERIOD, monthName, SAVED_COPY, TITLE, yearOf } from './words';
import './calendar.css';

const NO_ITEMS: readonly CalendarItem[] = [];

/** The Gregorian label of the period on screen, from `fmt` alone: «نوفمبر 2026»,
 *  «8 نوفمبر – 14 نوفمبر 2026», «من 10 نوفمبر إلى 23 نوفمبر 2026». */
function periodLabel(view: CalView, first: Day, last: Day): string {
  if (view === 'month') return `${monthName(first)} ${yearOf(first)}`;
  const sameYear = yearOf(first) === yearOf(last);
  const a = sameYear ? fmt.dayShort(first) : `${fmt.dayShort(first)} ${yearOf(first)}`;
  const b = `${fmt.dayShort(last)} ${yearOf(last)}`;
  return view === 'week' ? `${a} – ${b}` : `من ${a} إلى ${b}`;
}

/** The page in the shape of the one it stands for, while the first answer is on its way. */
function CalendarSkeleton({ view }: { view: CalView }) {
  const rows = view === 'month' ? 5 : view === 'week' ? 1 : 4;
  return (
    <div class="cal-skeleton">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} blockSize={view === 'agenda' ? 'calc(var(--hit) * 2)' : view === 'week' ? 'calc(var(--hit) * 2.5)' : 'calc(var(--hit) * 1.4)'} />
      ))}
      <div class="card">
        <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
        <Skeleton blockSize="var(--hit)" />
        <Skeleton blockSize="var(--hit)" />
      </div>
    </div>
  );
}

/** `/calendar`: what is in front of the person this week, this month or in the next two weeks, in one
 *  place: habits, tasks due, milestones, sessions and journal days, from `GET /v1/calendar`. Gregorian with
 *  the Hijri (Umm al-Qura) date beside it. Read-only. The view and the day are in the address
 *  (`?view=week|month|agenda&day=YYYY-MM-DD`), so a link, a reload and Back keep them. */
export default function CalendarPage() {
  const location = useLocation();
  useDigits();
  const { weekStart } = useCalendar();
  const today = useToday();
  const { on: hijriOn, settled } = useHijriState();
  const wide = useMedia(WIDE);

  const view = parseView(location.query?.view, wide);
  const day = parseDay(location.query?.day) ?? today;
  const span = useMemo(() => spanFor(view, day, weekStart), [view, day, weekStart]);
  const read = useCalendarItems(span);

  // Once an answer has come, a later span's wait leaves the grid where it is (and the focus on its cell).
  const arrived = useRef(false);
  if (read.state !== 'loading') arrived.current = true;
  const frame = read.state === 'loading' && arrived.current ? 'ready' : read.state;
  const saved = useSavedCopy(span, read.state === 'error');

  const ids = useId();
  const periodId = `${ids}-period`;
  const keysId = `${ids}-keys`;
  const panelId = `${ids}-day`;
  const gridRef = useRef<HTMLDivElement>(null);
  /** The day whose cell takes the focus once it is drawn (a key or a click moved the day there). */
  const wantFocus = useRef<Day | null>(null);

  const go = (next: Day, view_: CalView = view, focus = false): void => {
    // nothing moves when the day and the view stay: the focus is where it was, and nothing is left waiting
    wantFocus.current = focus && (next !== day || view_ !== view) ? next : null;
    const query = [`view=${view_}`, next === today ? '' : `day=${next}`].filter(Boolean).join('&');
    location.route(`/calendar?${query}`, true);
  };

  // After a key moved the day, the new cell takes the focus (the cell that had it may be gone). An effect
  // left over from an earlier render sees the old day and does nothing.
  useEffect(() => {
    const target = wantFocus.current;
    if (target === null || target !== day) return;
    const cell = gridRef.current?.querySelector<HTMLElement>(`[data-day="${target}"]`);
    if (!cell) return;
    wantFocus.current = null;
    cell.focus();
  }, [day, view, frame]);

  const onKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || view === 'agenda') return;
    const from = event.target instanceof Element ? event.target.closest('[role="gridcell"]')?.getAttribute('data-day') : null;
    // a move still waiting for its cell to be drawn is where the next key starts (keys can outrun a frame)
    const at = wantFocus.current ?? parseDay(from) ?? day;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      go(at, view, true);
      return;
    }
    const next = keyTarget(event.key, at, view, weekStart, rowStep(event.key, event.currentTarget));
    if (next === undefined) return;
    event.preventDefault();
    go(next, view, true);
  };

  const period = periodDays(view, day, weekStart);
  const hijriPeriod = hijriOn ? fmt.hijriRange(period.first, period.last) : null;
  const rows = view === 'month' ? monthWeeks(day, weekStart) : view === 'week' ? [weekDays(day, weekStart)] : [];
  const agendaDays = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(day, i));

  const body = (items: readonly CalendarItem[], loading: boolean) => {
    const byDay = groupByDay(items);
    const itemsOf = (d: Day): readonly CalendarItem[] => byDay.get(d) ?? NO_ITEMS;
    const summaryOf = (d: Day) => summarize(d, itemsOf(d), today);
    const selected = summaryOf(day);
    return (
      <>
        {loading && (
          <p class="cal-busy" role="status">
            {BUSY}
          </p>
        )}
        {!loading && items.length === 0 && <p class="cal-none">{EMPTY_PERIOD}</p>}
        <div class={view === 'agenda' ? 'cal-main' : 'cal-main cal-main-panel'}>
          {view === 'agenda' ? (
            <Agenda days={agendaDays} today={today} hijriOn={hijriOn} summaryOf={summaryOf} itemsOf={itemsOf} headingPrefix={`${ids}-ag`} />
          ) : (
            <div class="cal-gridwrap">
              <Grid
                view={view}
                rows={rows}
                weekStart={weekStart}
                day={day}
                month={day}
                hijriOn={hijriOn}
                summaryOf={summaryOf}
                itemsOf={itemsOf}
                labelledBy={periodId}
                describedBy={keysId}
                busy={loading}
                gridRef={gridRef}
                onSelect={(d) => go(d, view, true)}
                onKeyDown={onKeyDown}
              />
              <p class="cal-sel" aria-live="polite">
                <b>{fmt.day(day)}</b>
                {hijriOn && <span class="cal-hj-line"> ({fmt.hijri(day)})</span>}: {loading ? '…' : daySentence(selected)}
              </p>
              <p id={keysId} class="cal-keys">
                الأسهم للتنقل بين الأيام، وPageUp وPageDown {view === 'month' ? 'بين الشهور' : 'بين الأسابيع'}، وHome وEnd لأول الأسبوع وآخره.
              </p>
            </div>
          )}
          {view !== 'agenda' && <DayPanel day={day} today={today} hijriOn={hijriOn} items={itemsOf(day)} headingId={panelId} />}
        </div>
      </>
    );
  };

  const loading = read.state === 'loading';

  // The saved choice of the Hijri date is read from the device a moment after the first frame. Until then
  // the page shows its title and its shape, and no date: nothing is drawn with the Hijri date and taken
  // back once the choice is known.
  if (!settled) {
    return (
      <>
        <div class="cal-head">
          <h1>{TITLE}</h1>
        </div>
        <CalendarSkeleton view={view} />
      </>
    );
  }

  return (
    <>
      <div class="cal-head">
        <h1>{TITLE}</h1>
        <p class="cal-meta">
          اليوم: {fmt.day(today)}
          {hijriOn && ` (${fmt.hijri(today)})`}
        </p>
      </div>
      <Toolbar
        view={view}
        period={periodLabel(view, period.first, period.last)}
        hijriPeriod={hijriPeriod}
        periodId={periodId}
        onToday={day === today}
        hijriOn={hijriOn}
        onStep={(direction) => go(stepDay(view, day, direction), view)}
        onGoToday={() => go(today, view)}
        onView={(next) => go(day, next)}
        onHijri={(on) => applyHijri(on)}
      />
      <Legend hijriOn={hijriOn} />
      <StateFrame state={frame} stale={read.stale} onRetry={read.reload} emptyText={EMPTY_PERIOD} skeleton={<CalendarSkeleton view={view} />}>
        {body(read.items, loading)}
      </StateFrame>
      {read.state === 'error' && saved !== undefined && (
        <section class="cal-saved" aria-label={SAVED_COPY}>
          <Badge>{SAVED_COPY}</Badge>
          {body(saved, false)}
        </section>
      )}
    </>
  );
}
