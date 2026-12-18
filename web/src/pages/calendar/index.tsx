/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useLocation } from 'preact-iso';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';


import { fmt } from '../../lib/format';
import { useToday } from '../../lib/use-today';
import { useCalendar } from '../../settings/calendar';
import { useDigits } from '../../settings/digits';
import { useMedia, WIDE } from '../../shell/useMedia';
import { Badge } from '../../ui/Badge';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import type { Day } from '../../domain/types';
import { Agenda } from './Agenda';
import { type CalendarItem, useCalendarItems, useSavedCopy } from './data';
import { DayPanel } from './DayPanel';
import { RestToday } from './RestToday';
import { Grid } from './Grid';
import { isTime } from './alerts';
import { flush } from '../../sync/outbox';
import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds } from '../../data/cache';
import { onPersonChange, scopeHeld } from '../../sync/scope';
import type { components } from '../../api/schema';
import { uuidv7 } from '../../domain/uuidv7';
import { DELETE_WORDS, DeleteAppointment } from './DeleteAppointment';
import { loadAppointment, restoreAppointment } from './edit-appointment';
import { EDIT_WORDS, NewSheet } from './NewSheet';
import {
  AGENDA_DAYS,
  addDays,
  type CalView,
  groupByDay,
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
import { BUSY, daySentence, EMPTY_PERIOD, HINT, HINT_CLOSE, monthName, REST_BUSY, REST_PARTIAL, REST_SENT, REST_UNDONE, SAVED_COPY, TITLE, yearOf } from './words';
import type { TakeBackTally } from '../../habits/useHabitsToday';
import { Icon } from '../../ui/Icon';
import { x } from '../../ui/page-icons';
import './calendar.css';

const NO_ITEMS: readonly CalendarItem[] = [];

type AppointmentOut = components['schemas']['AppointmentOut'];
/** An appointment the page holds: the calendar's row, the stored appointment once it is read, and the
 *  ticket of the person it was opened for (SEC-7): the sheet and the question act for that person only. */
type Held = { item: CalendarItem; stored?: AppointmentOut; ticket: ScopeTicket };
/** A deleted copy «تراجع» puts back, under `id`, for the person who deleted it (`ticket`, SEC-7). */
type Undo = { copy: AppointmentOut; id: string; ticket: ScopeTicket };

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

const HINT_KEY = 'yawmi:calendar-hint-closed';

/** The first-run line of the page (V3-06 review): how a day opens and where «جديد» is. Closed once, it
 *  stays closed on this device; a device that keeps nothing shows it again. */
function FirstHint() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === null;
    } catch {
      return true;
    }
  });
  if (!open) return null;
  const close = (): void => {
    setOpen(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      // a device that keeps nothing shows the line again next time
    }
  };
  return (
    <p class="cal-hint">
      <span>{HINT}</span>
      <button type="button" class="icon-btn cal-hint-close" aria-label={HINT_CLOSE} onClick={close}>
        <Icon icon={x} size={16} />
      </button>
    </p>
  );
}

/** The way back from a rest day: what it took back, found sent, and left while another tab sent. */
type RestUndo = () => Promise<TakeBackTally>;

/** What «تراجع» on a rest day says once no tab was sending: all of it back, none, or a part. */
function restBackWord(tally: TakeBackTally): string {
  if (tally.gone === 0) return REST_UNDONE;
  return tally.taken === 0 ? REST_SENT : REST_PARTIAL;
}

/** `/calendar`: what is in front of the person this week, this month or in the next two weeks, in one
 *  place: habits, tasks due, milestones, sessions and journal days, from `GET /v1/calendar`. Gregorian
 *  dates alone (D-159). The view and the day are in the address
 *  (`?view=week|month|agenda&day=YYYY-MM-DD`), so a link, a reload and Back keep them. «+» and an hour of
 *  the day open «جديد» (an appointment or a task, V2-P10), and so does `?new=event`. */
export default function CalendarPage() {
  const location = useLocation();
  useDigits();
  const { weekStart, timeZone } = useCalendar();
  const [note, setNote] = useState('');
  /** A deleted appointment the toast's «تراجع» puts back, with the id it comes back under (made once, so a
   *  retry after a lost reply finds the first try's row instead of making a second). Kept until it is back. */
  const [undo, setUndo] = useState<Undo | null>(null);
  // a second press while a restore is out does nothing
  const restoring = useRef(false);
  // the toast's live region is there from the first «جديد» on, empty, so its sentence is read when it comes
  // (and the page alone keeps its one live region, the sentence under the grid)
  const [toastOn, setToastOn] = useState(false);
  /** The appointment whose «حذف الموعد» was pressed: the question is open. */
  const [deleting, setDeleting] = useState<Held | null>(null);
  /** The way back from «يوم راحة لهذا اليوم» while its logs are unsent (V3-06), offered as «تراجع». */
  const [restUndo, setRestUndo] = useState<RestUndo | null>(null);
  /** The appointment open in the sheet («تعديل الموعد»). */
  const [editing, setEditing] = useState<Required<Held> | null>(null);
  // A change of person takes the notice and its «تراجع» away, and closes an open sheet or question: they
  // were the last person's (SEC-7). A held page keeps them, as it keeps the rest of the page until it is
  // reloaded; it sends nothing (`mayAct`), and their tickets never hold again.
  useEffect(
    () =>
      onPersonChange(() => {
        setNote('');
        setUndo(null);
        setRestUndo(null);
        // `endScope` marks the page held right after it notifies, in the same step: read it once that step is over
        queueMicrotask(() => {
          if (scopeHeld()) return;
          setDeleting(null);
          setEditing(null);
          // «جديد» is in the address: it closes by leaving it
          if (typeof askedRef.current === 'string') closeNewRef.current();
        });
      }),
    [],
  );
  // the number of the latest appointment read (a press or a deep link): only its reply opens the sheet
  const readSeq = useRef(0);
  const urlNow = useRef(location.url);
  urlNow.current = location.url;
  const today = useToday();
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
  const panelId = `${ids}-day`;
  const gridRef = useRef<HTMLDivElement>(null);
  /** The day whose cell takes the focus once it is drawn (a key or a click moved the day there). */
  const wantFocus = useRef<Day | null>(null);

  const go = (next: Day, view_: CalView = view, focus = false, extra = ''): void => {
    // nothing moves when the day and the view stay: the focus is where it was, and nothing is left waiting
    wantFocus.current = focus && (next !== day || view_ !== view) ? next : null;
    const query = [`view=${view_}`, next === today ? '' : `day=${next}`, extra].filter(Boolean).join('&');
    location.route(`/calendar?${query}`, true);
  };

  // «جديد» is in the address too (`?new=event|task&time=HH:MM`): the quick actions link to `?new=event`.
  const asked = location.query?.new;
  if ((typeof asked === 'string' || deleting !== null || editing !== null) && !toastOn) setToastOn(true);
  const say = (message: string, back: Undo | null = null, restBack: RestUndo | null = null): void => {
    setNote(message);
    setUndo(back);
    setRestUndo(() => restBack);
  };
  const askedTime = location.query?.time;
  const openNew = (time?: string): void => go(day, view, false, ['new=event', time === undefined ? '' : `time=${time}`].filter(Boolean).join('&'));
  const openNewOf = (kind: 'event' | 'task'): void => go(day, view, false, `new=${kind}`);
  const closeNew = (): void => go(day, view);
  // read by the change of person (a listener taken once): the address and the way out as they are now
  const askedRef = useRef(asked);
  askedRef.current = asked;
  const closeNewRef = useRef(closeNew);
  closeNewRef.current = closeNew;
  // A task saved from «جديد» is in the outbox: send it, then ask the calendar again. A send already out
  // reads the queue again after each batch, so it takes the task; the second flush is for a task saved
  // after that send's last (empty) read and before it settled, when flush() still returns its promise.
  const reloadRef = useRef(read.reload);
  reloadRef.current = read.reload;
  const sendThenReload = (): void => {
    const quiet = (): Promise<unknown> => flush().catch(() => undefined);
    void quiet()
      .then(quiet)
      .finally(() => reloadRef.current());
  };

  // A press on an appointment, or a deep link to one, reads it (the calendar's row holds no note, alerts or
  // zone), then opens the sheet. Every read takes a number from one counter and only the latest one's reply
  // may open or replace the sheet; a deep link's (`askedAt`) also needs the address it was asked at. A second
  // press while a read is out starts the newer read (V3-05 r4; was: an in-flight guard that dropped it).
  const openAppointment = (item: CalendarItem, askedAt?: string): void => {
    const seq = (readSeq.current += 1);
    if (!toastOn) setToastOn(true);
    const ticket = scopeTicket();
    // read with the person in force at the press, as the ticket says
    void loadAppointment(item, scopeFetch()).then((stored) => {
      if (readSeq.current !== seq) return;
      if (askedAt !== undefined && urlNow.current !== askedAt) return;
      // read for the last person: their appointment never opens in the next person's page (SEC-7)
      if (!ticketHolds(ticket)) return;
      if (stored) setEditing({ item, stored, ticket });
      else say(stored === null ? EDIT_WORDS.openGone : EDIT_WORDS.openLost);
    });
  };
  // `?appointment=<id>`: a block of the day board («خط اليوم», V3-05) links to its appointment, which opens in
  // the sheet once its day is read: once while the address asks for it, and again when it is asked anew. Its
  // read counts only while the address is the one that asked (not over a «جديد» opened meanwhile).
  const askedAppointment = location.query?.appointment;
  const openedAsked = useRef<string | null>(null);
  useEffect(() => {
    if (typeof askedAppointment !== 'string') {
      openedAsked.current = null;
      return;
    }
    if (openedAsked.current === askedAppointment) return;
    const item = read.items.find((i) => i.kind === 'appointment' && i.source_ref === askedAppointment);
    if (item === undefined) return;
    openedAsked.current = askedAppointment;
    openAppointment(item, location.url);
  });
  // «يوم راحة لهذا اليوم»: the logs wait in the outbox for its scheduled send, so «تراجع» can still take
  // them back (a forced send here would close that window); RestToday says when they left it
  const rested = (message: string, back: RestUndo): void => {
    if (!toastOn) setToastOn(true);
    say(message, null, back);
  };
  const refused = (message: string): void => {
    if (!toastOn) setToastOn(true);
    say(message);
  };
  const restBack = (back: RestUndo): void => {
    void back().then((tally) => {
      // another tab was sending: nothing was taken, nor is it known to be sent, so «تراجع» stays offered
      if (tally.busy > 0) say(REST_BUSY, null, back);
      else say(restBackWord(tally));
      read.reload();
    });
  };
  const putBack = (back: Undo): void => {
    if (restoring.current) return;
    // a held page sends nothing and keeps «تراجع», as it keeps the rest of the page until it is reloaded
    if (!mayAct()) {
      say(EDIT_WORDS.restoreLost, back);
      return;
    }
    // A's copy goes back into A's account only (SEC-7): after a change of person it is never sent, nor offered again
    if (!ticketHolds(back.ticket)) {
      say('');
      return;
    }
    const fetch = scopeFetch();
    restoring.current = true;
    void restoreAppointment(back.copy, timeZone, back.id, fetch).then((done) => {
      restoring.current = false;
      // the person changed while it was out: nothing of the last person's is said or offered back
      if (!ticketHolds(back.ticket)) return;
      if (done === 'back') {
        read.reload();
        say(`${EDIT_WORDS.restored}: ${back.copy.title}`);
      } else say(done === 'refused' ? EDIT_WORDS.restoreRefused : EDIT_WORDS.restoreLost, back);
    });
  };

  // the toast's «تراجع»: a rest day's logs, else an appointment's last change, else none
  let undoAction: { label: string; onAction(): void } | undefined;
  if (restUndo !== null) undoAction = { label: EDIT_WORDS.undo, onAction: () => restBack(restUndo) };
  else if (undo !== null) undoAction = { label: EDIT_WORDS.undo, onAction: () => putBack(undo) };

  // After a press moved the day, the new day's button takes the focus (the one that had it may be redrawn).
  // An effect left over from an earlier render sees the old day and does nothing.
  useEffect(() => {
    const target = wantFocus.current;
    if (target === null || target !== day) return;
    const cell = gridRef.current?.querySelector<HTMLElement>(`button.cal-day[data-day="${target}"]`);
    if (!cell) return;
    wantFocus.current = null;
    cell.focus();
  }, [day, view, frame]);

  const period = periodDays(view, day, weekStart);
  const rows = view === 'month' ? monthWeeks(day, weekStart) : view === 'week' ? [weekDays(day, weekStart)] : [];
  const agendaDays = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(day, i));

  const body = (items: readonly CalendarItem[], loading: boolean, restDays: ReadonlySet<Day> | null) => {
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
            <Agenda days={agendaDays} today={today} summaryOf={summaryOf} itemsOf={itemsOf} headingPrefix={`${ids}-ag`} onOpen={openAppointment} />
          ) : (
            <div class="cal-gridwrap">
              <Grid
                view={view}
                rows={rows}
                weekStart={weekStart}
                day={day}
                month={day}
                summaryOf={summaryOf}
                itemsOf={itemsOf}
                labelledBy={periodId}
                restDays={restDays}
                busy={loading}
                gridRef={gridRef}
                onSelect={(d) => go(d, view, true)}
                onOpen={openAppointment}
              />
              <p class="cal-sel" aria-live="polite">
                <b>{fmt.day(day)}</b>: {loading ? '…' : daySentence(selected)}
              </p>
            </div>
          )}
          {view !== 'agenda' && (
            <DayPanel
              day={day}
              today={today}
              items={itemsOf(day)}
              headingId={panelId}
              rest={restDays?.has(day) ?? false}
              action={day === today ? <RestToday day={today} onRested={rested} onSettled={read.reload} onRefused={refused} /> : undefined}
              onAdd={openNew}
              onNew={openNewOf}
              onOpen={openAppointment}
              onDelete={(item) => setDeleting({ item, ticket: scopeTicket() })}
            />
          )}
        </div>
      </>
    );
  };

  const loading = read.state === 'loading';

  return (
    <>
      <div class="cal-head">
        <h1>{TITLE}</h1>
        <p class="cal-meta">
          اليوم: {fmt.day(today)}
        </p>
      </div>
      <Toolbar
        view={view}
        period={periodLabel(view, period.first, period.last)}
        periodId={periodId}
        onToday={day === today}
        onStep={(direction) => go(stepDay(view, day, direction), view)}
        onGoToday={() => go(today, view)}
        onView={(next) => go(day, next)}
        onNew={() => openNew()}
      />
      <Legend />
      <FirstHint />
      <StateFrame state={frame} stale={read.stale} onRetry={read.reload} emptyText={EMPTY_PERIOD} skeleton={<CalendarSkeleton view={view} />}>
        {body(read.items, loading, read.restDays)}
      </StateFrame>
      {read.state === 'error' && saved !== undefined && (
        <section class="cal-saved" aria-label={SAVED_COPY}>
          <Badge>{SAVED_COPY}</Badge>
          {body(saved.items, false, saved.restDays)}
        </section>
      )}
      {typeof asked === 'string' && (
        <NewSheet
          day={day}
          time={typeof askedTime === 'string' && isTime(askedTime) ? askedTime : null}
          kind={asked === 'task' ? 'task' : 'appointment'}
          tz={timeZone}
          onClose={closeNew}
          onSaved={(kind, said) => {
            closeNew();
            if (kind === 'task') sendThenReload();
            else read.reload();
            say(said);
          }}
        />
      )}
      {editing !== null && (
        <NewSheet
          key={editing.stored.id}
          day={editing.item.day}
          time={null}
          kind="appointment"
          tz={timeZone}
          editing={editing.stored}
          ticket={editing.ticket}
          onDelete={(stored) => {
            setEditing(null);
            setDeleting({ item: editing.item, stored, ticket: editing.ticket });
          }}
          onClose={() => setEditing(null)}
          onSaved={(_kind, said) => {
            setEditing(null);
            read.reload();
            if (said !== '') say(said);
          }}
        />
      )}
      {deleting !== null && (
        <DeleteAppointment
          item={deleting.item}
          stored={deleting.stored}
          ticket={deleting.ticket}
          onClose={() => setDeleting(null)}
          onDeleted={(title, copy, ticket) => {
            setDeleting(null);
            read.reload();
            say(`${DELETE_WORDS.deleted}: ${title}`, copy ? { copy, id: uuidv7(), ticket } : null);
          }}
        />
      )}
      {toastOn && (
        <Toast
          message={note}
          action={undoAction}
          onDismiss={note === '' ? undefined : () => say('')}
        />
      )}
    </>
  );
}
