import { useLocation } from 'preact-iso';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { useSyncFavorites } from '../../data/favorites-sync';
import { useQuery } from '../../data/query';
import { useGoals } from '../../goals/data';
import { resolveGoal, titleOf } from '../../goals/target';
import { REST_REASON_WORD, type RestChoice, restCandidates, restPlan } from '../../habits/rest-day';
import { EmptyStart } from '../../habits/EmptyStart';
import { type TakeBackTally, useHabitsToday } from '../../habits/useHabitsToday';
import { REST_BUSY, REST_PARTIAL } from '../../habits/rest-words';
import { fmt } from '../../lib/format';
import { onPersonChange, type ScopeTicket, scopeTicket, ticketHolds } from '../../sync/scope';
import { escapeOnNotice } from '../../lib/notice-key';
import { type StatusFilterValue } from '../../progress/state';
import { countByFilter, matchesFilter } from '../../progress/filter';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/Segmented';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import { useLogNote } from '../home/useLogNote';
import { achievementsKey, loadAchievements } from './achievements/data';
import { useGraceNotice } from './achievements/grace-notice';
import { HabitGroups } from './HabitGroups';
import { HabitsOverview } from './HabitsOverview';
import { WeekNoteCard } from './WeekNoteCard';
import { RestDayDialog } from './RestDayDialog';
import { inScope, parseScope, parseStatus, type Scope } from './scope';
import { StatusFilter } from './StatusFilter';
import { TemplateLibrary } from './TemplateLibrary';
import { useStrengths } from './useStrengths';
import { WeekStrip } from './WeekStrip';
import './habits.css';

const SCOPE_OPTIONS: readonly { value: Scope; label: string }[] = [
  { value: 'today', label: 'اليوم' },
  { value: 'week', label: 'الأسبوع' },
  { value: 'cycle', label: 'الدورة' },
];

/** What each choice of the scope switch shows, said under it. A habit that is not in force (upcoming,
 *  ended, archived) is never hidden by it: only the status filter hides it. */
const SCOPE_NOTE: Record<Scope, string> = {
  today: 'العادات المجدولة اليوم.',
  week: 'العادات الأسبوعية السارية.',
  cycle: 'كل عادة سارية، مجدولة اليوم أو لا.',
};
const SCOPE_NOTE_TAIL = 'القادمة والمنتهية والمؤرشفة تتبع الحالة وحدها.';

/** What a filter with nothing in it says. */
const NOTHING: Record<StatusFilterValue, string> = {
  active: 'لا عادة فعّالة في هذا العرض.',
  done: 'لا عادة منجزة في هذا العرض.',
  late: 'لا عادة قيد الاستحقاق في هذا العرض.',
  all: 'لا عادة في هذا العرض.',
};

function AddLink({ variant }: { variant: 'primary' | 'quiet' }) {
  return (
    <a class={`btn btn-${variant}`} href="/habits/new">
      عادة جديدة
    </a>
  );
}

const REST_SENT = 'أُرسل التسجيل؛ تسجيل العادة لاحقاً اليوم يستبدل يوم الراحة.';
/** «تراجع» of a rest over past days took some back and found the others sent (today's says REST_PARTIAL). */
const REST_PARTIAL_DAYS = 'أُلغيت الراحة في بعض الأيام، وربما أُرسلت في غيرها فبقيت. وتسجيل العادة في يوم منها يستبدل راحته.';

/** What «تراجع» on a rest says once no tab was sending: nothing (all back), sent, or a part (V3-06's words). */
function restBackWord(tally: TakeBackTally, today: boolean): string | null {
  if (tally.gone === 0) return null;
  if (tally.taken === 0) return REST_SENT;
  return today ? REST_PARTIAL : REST_PARTIAL_DAYS;
}

/** The note after a rest day: what was done, with «تراجع» while the logs are still in the outbox. */
interface RestNote {
  codes: string[];
  message: string;
  undoable: boolean;
  /** The outbox ids the rest queued: «تراجع» takes back exactly these (SEC-7), never a newer log of the same habit. */
  ids: string[];
  /** The person the rest was made for: «تراجع» does nothing once another person holds the tab (SEC-7). */
  ticket: ScopeTicket;
  /** A rest of today alone (its partial undo says «اليوم»), not one over past days. */
  today: boolean;
  /** When it was set, in the page's order of notes: a log note from before it does not replace it. */
  at: number;
}

/** What the page is for, said to an account with no habit yet. */
const HABITS_PURPOSE = 'العادات أفعال صغيرة تتكرر، يُسجَّل إنجازها كل يوم لتتضح الصورة مع الوقت.';

const habitsWord = (n: number): string => (n === 1 ? 'عادة واحدة' : fmt.count(n, 'habit'));

function ListSkeleton() {
  return (
    <div class="habits-skeleton">
      <Skeleton blockSize="var(--hit)" inlineSize="260px" />
      <Skeleton blockSize="var(--hit)" inlineSize="min(100%, 360px)" />
      <div class="card">
        <Skeleton blockSize="var(--fs-section)" inlineSize="30%" />
        <Skeleton blockSize="var(--hit)" />
        <Skeleton blockSize="var(--hit)" />
        <Skeleton blockSize="var(--hit)" />
        <Skeleton blockSize="var(--hit)" />
      </div>
    </div>
  );
}

/** The board, or the template library when the address says `?library=1`. The board's hooks (the day's
 *  habits, the plan, the strengths) live under it, so the library asks the server for none of it. */
export default function HabitsPage() {
  const location = useLocation();
  return location.query?.library === '1' ? <TemplateLibrary /> : <HabitsBoard />;
}

function HabitsBoard() {
  const habits = useHabitsToday('all');
  const location = useLocation();
  const status = parseStatus(location.query?.status);
  const scope = parseScope(location.query?.scope);
  const note = useLogNote(habits);
  // V3-08: a grace day used in the last two days is said once, here or on «إنجازاتي», whichever opens first
  const grace = useGraceNotice(useQuery(achievementsKey, loadAchievements));
  const goals = useGoals();
  // The habits starred in the side panel follow the habits this page holds: one that is gone or archived
  // leaves them, a renamed one is renamed there. Only on a fresh, whole reading of the day.
  const liveHabits = useMemo(() => {
    if (habits.state !== 'ready' || habits.stale || !habits.loaded) return null;
    const titles = new Map(habits.items.filter((i) => i.state !== 'archived').map((i) => [i.habit.code, i.habit.title_ar]));
    return (ref: string): string | undefined => titles.get(ref);
  }, [habits.state, habits.stale, habits.loaded, habits.items]);
  useSyncFavorites('habit', liveHabits);
  const [restOpen, setRestOpen] = useState(false);
  const [restNote, setRestNote] = useState<RestNote | null>(null);
  // said once: a log or rest note that takes the toast puts the grace note away, so it does not come back after
  const toastTaken = note.message !== '' || restNote !== null;
  useEffect(() => {
    if (toastTaken) grace.dismiss();
    // the note taking the toast decides it; `dismiss` is a new function each render and only clears the line
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toastTaken]);
  // The order in which notes appeared on this page (log notes and rest notes).
  const order = useRef(0);
  // After a rest day every habit that qualified is resting, so the button that opened the dialog is gone and
  // the dialog has nothing to give the focus back to: it goes to the heading, a stable place (WCAG 2.4.3).
  const heading = useRef<HTMLHeadingElement>(null);
  const [restDone, setRestDone] = useState(0);
  useEffect(() => {
    if (restDone > 0) heading.current?.focus();
  }, [restDone]);

  // A habit logged on this page stays in the list until the filter or the scope changes, so a row
  // never vanishes under the finger (and keyboard focus is not lost); the chips count it at once.
  const key = `${status}|${scope}`;
  const [kept, setKept] = useState<{ key: string; codes: ReadonlySet<string> }>({ key, codes: new Set() });
  const keep = (code: string): void =>
    setKept((k) => ({ key, codes: new Set([...(k.key === key ? k.codes : []), code]) }));
  const pinned = kept.key === key ? kept.codes : new Set<string>();

  const choose = (next: { status?: StatusFilterValue; scope?: Scope }): void => {
    setKept({ key: '', codes: new Set() });
    const query = new URLSearchParams({ status: next.status ?? status, scope: next.scope ?? scope });
    location.route(`/habits?${query.toString()}`, true);
  };

  const scoped = habits.items.filter((item) => inScope(item, scope));
  const counts = countByFilter(scoped.map((item) => item.state));
  const shown = scoped.filter((item) => matchesFilter(item.state, status) || pinned.has(item.habit.code));
  const none = habits.items.length === 0;

  // Strength from the server for each habit in force on screen, asked for together.
  const strengths = useStrengths(
    shown.filter((item) => item.state !== 'archived' && item.state !== 'ended' && item.state !== 'upcoming').map((item) => item.habit.code),
    habits.day,
  );
  const goalTitle = (ref: string | null): string | null => {
    if (ref === null || goals.data === undefined) return null;
    const target = resolveGoal(goals.data, ref);
    return target === undefined ? null : titleOf(target);
  };

  // A rest day: today only, for the habits that hold nothing today.
  const candidates = restCandidates(habits.items);
  const confirmRest = async (choice?: RestChoice): Promise<void> => {
    // The person this rest is for, decided once, before the first await (SEC-7): every log of the rest is written
    // under this ticket and the batch stops as soon as it no longer holds, so nothing goes to the next person.
    const ticket = scopeTicket();
    // V3-08: today only, or a rest from a past day, several days long, with its reason kept as the note of each log
    const plan = choice === undefined ? candidates.map((item) => ({ code: item.habit.code, day: habits.day })) : restPlan(habits.items, habits.logs, choice, habits.day);
    const note = choice === undefined || choice.reason === null ? {} : { note: `يوم راحة: ${REST_REASON_WORD[choice.reason]}` };
    setRestOpen(false);
    const ids: string[] = [];
    for (const { code, day } of plan) {
      if (!ticketHolds(ticket)) break;
      keep(code);
      const id = await habits.logPast(code, { status: 'vacation', day, ...note }, ticket);
      if (id === null) break;
      ids.push(id);
    }
    habits.clearLast();
    // the person changed while the rest was queued: no note, and no «تراجع» for the next person
    if (!ticketHolds(ticket)) return;
    const codes = [...new Set(plan.map((p) => p.code))];
    const message = choice === undefined ? `يوم راحة اليوم: ${habitsWord(codes.length)}` : `أيام راحة: ${fmt.num(ids.length)} في ${habitsWord(codes.length)}`;
    setRestNote({ codes, ids, ticket, today: choice === undefined, at: ++order.current, message, undoable: true });
    setRestDone((n) => n + 1);
  };
  const undoRest = async (): Promise<void> => {
    const rest = restNote;
    // exactly the logs this rest queued, only while the person it was made for still holds the tab (SEC-7)
    if (rest === null || !ticketHolds(rest.ticket)) return setRestNote(null);
    // one lock for all of them, with a tally (V3-06's takeBack)
    const tally = await habits.takeBack(rest.ids);
    // the person may have changed during the take-back: their page says nothing of this rest
    if (!ticketHolds(rest.ticket)) return setRestNote(null);
    // another tab was sending: nothing was taken, nor is it known to be sent, so «تراجع» stays offered
    if (tally.busy > 0) return setRestNote({ ...rest, message: REST_BUSY });
    const word = restBackWord(tally, rest.today);
    setRestNote(word === null ? null : { ...rest, message: word, undoable: false });
  };
  // A change of person drops the rest note and its «تراجع» (the next person's logs are not this rest's).
  // The log note of the hook goes too: its «تراجع» was the previous person's.
  const clearLast = useRef(habits.clearLast);
  clearLast.current = habits.clearLast;
  useEffect(
    () =>
      onPersonChange(() => {
        setRestNote(null);
        clearLast.current();
      }),
    [],
  );
  // Another log replaces the rest note (as it replaces any note); Escape on it closes it. Only a note newer than the
  // rest note does: effects run after paint, so the one queued by the render of the rest's own last log («سُجّلت
  // إجازة اليوم», cleared before the rest note is set) can run after the rest note, and must not close it.
  const noteSeen = useRef({ message: note.message, at: 0 });
  if (note.message !== noteSeen.current.message) noteSeen.current = { message: note.message, at: ++order.current };
  useEffect(() => {
    if (!note.message) return;
    setRestNote((rest) => (rest !== null && noteSeen.current.message && noteSeen.current.at > rest.at ? null : rest));
  }, [note.message]);
  // As in useLogNote, the Escape listener lives as long as the page and reads through a ref whether a rest note is
  // showing: one attached by an effect keyed on the note came after paint, so an Escape pressed the moment the note
  // appeared was lost.
  const restShowing = useRef(false);
  restShowing.current = restNote !== null;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (restShowing.current && escapeOnNotice(event)) setRestNote(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // the toast speaks for the rest note first, then the log note, then the grace note
  const restAction = restNote?.undoable ? { label: 'تراجع', onAction: () => void undoRest() } : undefined;
  const toastAction = restNote ? restAction : note.action;
  let toastDismiss: (() => void) | undefined;
  if (restNote) toastDismiss = () => setRestNote(null);
  else if (note.message) toastDismiss = note.dismiss;
  else if (grace.message) toastDismiss = grace.dismiss;
  return (
    <>
      <div class="habits-head">
        <h1 ref={heading} tabIndex={-1}>
          العادات
        </h1>
        {!none && habits.loaded && (
          <p class="habits-count">{`${fmt.num(habits.items.filter((i) => i.state !== 'archived').length)} سارية · ${fmt.num(habits.items.filter((i) => i.state === 'archived').length)} مؤرشفة`}</p>
        )}
        {!none && (
          <div class="habits-head-actions">
            {/* always shown (A5-03): a rest can start on a past day even when today holds nothing to rest */}
            <Button onClick={() => setRestOpen(true)}>يوم راحة</Button>
            <a class="btn btn-quiet" href="/habits?library=1">
              مكتبة القوالب
            </a>
            <a class="btn btn-quiet" href="/habits/achievements">
              إنجازاتي
            </a>
            <AddLink variant="primary" />
          </div>
        )}
      </div>
      <StateFrame
        state={habits.state}
        stale={habits.stale}
        empty={none && habits.loaded}
        emptyText="لا عادات بعد."
        emptyCard
        emptyAction={<EmptyStart purpose={HABITS_PURPOSE} />}
        onRetry={habits.reload}
        skeleton={<ListSkeleton />}
      >
        <div class="habits-board-frame">
          <div class="habits-board has-side">
            <div class="habits-main">
              <div class="habits-controls">
                <Segmented label="العرض" options={SCOPE_OPTIONS} value={scope} onChange={(value) => choose({ scope: value })} />
                <StatusFilter value={status} counts={counts} onChange={(value) => choose({ status: value })} />
              </div>
              <p class="habits-scope-note">{`${SCOPE_NOTE[scope]} ${SCOPE_NOTE_TAIL}`}</p>
              {shown.length === 0 ? (
                <p class="habits-none">{NOTHING[status]}</p>
              ) : (
                <div class="card habits-card">
                  <HabitGroups
                    items={shown}
                    counted={scoped}
                    onTick={(code) => {
                      keep(code);
                      void habits.tick(code);
                    }}
                    onAdd={(code, step) => {
                      keep(code);
                      void habits.add(code, step);
                    }}
                    onUntick={(code) => {
                      keep(code);
                      note.untick(code);
                    }}
                    onSkip={(code) => {
                      keep(code);
                      void habits.skip(code);
                    }}
                    extras={(item) => {
                      const inForce = item.state !== 'archived' && item.state !== 'ended' && item.state !== 'upcoming';
                      return {
                        strength: strengths.get(item.habit.code) ?? null,
                        why: goalTitle(item.habit.goal_ref),
                        footer: inForce ? (
                          <div class="habit-footer">
                            <WeekStrip habit={item.habit} logs={habits.logs} today={habits.day} />
                          </div>
                        ) : undefined,
                      };
                    }}
                  />
                </div>
              )}
            </div>
            <div class="habits-side">
              <HabitsOverview habits={habits.items.map((item) => item.habit)} logs={habits.logs} today={habits.day} />
              <WeekNoteCard habits={habits.items.map((item) => item.habit)} logs={habits.logs} today={habits.day} />
            </div>
          </div>
        </div>
      </StateFrame>
      <RestDayDialog
        open={restOpen}
        count={candidates.length}
        onConfirm={(choice) => void confirmRest(choice)}
        onClose={() => setRestOpen(false)}
        range={{ today: habits.day, preview: (choice) => restPlan(habits.items, habits.logs, choice, habits.day).length }}
      />
      <Toast
        message={restNote?.message ?? (note.message || (grace.message ?? ''))}
        action={toastAction}
        onDismiss={toastDismiss}
      />
    </>
  );
}
