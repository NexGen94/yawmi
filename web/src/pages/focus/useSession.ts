// The session of the focus page: what is running, and the events it makes. The state lives in `kv`
// (`focus_session`), the clock is read from the timestamps (`focus/timer.ts`), and every event goes
// through the outbox: «بدء» queues one `focus_started`, «حفظ الجلسة» one `focus_ended` (and one
// `habit_logged` when a duration habit is linked).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import type { components } from '../../api/schema';
import { mayAct, scopeTicket, ticketHolds } from '../../data/cache';
import { endFocus, logHabit } from '../../data/events';
import { toOrdinal } from '../../domain/days';
import { amount } from '../../habits/amount';
import type { UseHabitsToday } from '../../habits/useHabitsToday';
import { plantStage } from '../../focus/calc';
import { beginFocus, type StartInput } from '../../focus/start';
import { activeStartMs, clearSession, type FocusSessionState, loadEnding, loadSession, onStoredSessionChange, resumeStored, saveEnding, saveSession } from '../../focus/timer';
import { elapsedMinutes, recordedMinutes } from '../../focus/clock';
import { fmt } from '../../lib/format';
import { userToday } from '../../lib/today';
import { signalFocus } from '../../shell/tabs';

type FocusEndedPayload = components['schemas']['FocusEndedPayload'];

/** What «تمديد» adds to the planned time. */
export const EXTEND_MINUTES = 5;
/** The server takes references up to 64 characters on these events. */
const REF_MAX = 64;
export type { StartInput };

/** How long «تجاهل الجلسة» can be taken back (the app's usual window). Mutable for tests only. */
export const discardWindow = { ms: 5000 };
/** From this many minutes past the planned time the wrap-up offers to save the planned minutes. */
export const OVERFLOW_OFFER_MINUTES = 60;
/** The server takes a habit day up to seven days back. */
const HABIT_BACKDATE_DAYS = 7;
const HABIT_NOT_LOGGED = 'لم تُسجَّل الدقائق في العادة المرتبطة';

export interface Wrapup {
  rating: number | null;
  nextStep: string;
}

/** What was saved, for the note after a session. */
export interface SavedNote {
  minutes: number;
  planned: number;
  stage: 0 | 1 | 2 | 3 | 4;
  /** One sentence about the linked habit, when the session had one. */
  habit: string | null;
}

export interface UseFocusSession {
  /** The stored session has been read (before that the page does not know if one is running). */
  ready: boolean;
  session: FocusSessionState | null;
  /** The moment «إنهاء» was pressed while the wrap-up is open; null while running. */
  endedAt: Date | null;
  /** The clock the screen shows, read from the system each second and when the tab wakes. */
  now: Date;
  saved: SavedNote | null;
  /** «تجاهل الجلسة» was pressed and can still be taken back: the session is still on the device. */
  discarding: boolean;
  start(input: StartInput): Promise<void>;
  extend(): Promise<void>;
  /** «استئناف» for a session paused from the session bar (the clock moves on from where it stood). */
  resume(): Promise<void>;
  beginEnding(): Promise<void>;
  /** `atPlanned`: record the planned minutes, ending at the planned time (a session left running). */
  save(wrapup: Wrapup, options?: { atPlanned?: boolean }): Promise<void>;
  discard(): Promise<void>;
  undoDiscard(): void;
}

const fit = (ref: string | null | undefined): string | undefined =>
  ref && ref.length <= REF_MAX ? ref : undefined;

/** The event of a saved session: the real start, the end, the minutes, and what was linked or said, when it was. */
function endedPayload(stored: FocusSessionState, end: Date, minutes: number, wrapup: Wrapup): FocusEndedPayload {
  const step = wrapup.nextStep.trim();
  const goalRef = fit(stored.goalRef);
  const habitCode = fit(stored.habitCode);
  return {
    started_at: stored.startedAt,
    ended_at: end.toISOString(),
    planned_minutes: stored.plannedMinutes,
    actual_minutes: minutes,
    ...(goalRef ? { goal_ref: goalRef } : {}),
    ...(habitCode ? { habit_code: habitCode } : {}),
    ...(wrapup.rating !== null ? { focus_rating: wrapup.rating } : {}),
    ...(step !== '' ? { next_step: step } : {}),
  } as FocusEndedPayload;
}

/** The linked habit: the day's value grows by the minutes (hours when the unit is an hour). A session
 *  that began on an earlier day logs that day, with that day's value. */
async function logHabitMinutes(habits: UseHabitsToday, code: string, minutes: number, startDay: string): Promise<string> {
  const item = habits.allItems.find((i) => i.habit.code === code);
  if (item === undefined) return `${HABIT_NOT_LOGGED} لأن بياناتها لم تُحمَّل`;
  const { kind, unit, title_ar: title } = item.habit;
  if (kind !== 'duration' || (unit !== 'min' && unit !== 'hour')) return '';
  const delta = unit === 'hour' ? Math.round((minutes / 60) * 100) / 100 : minutes;
  const today = userToday();
  const back = toOrdinal(today) - toOrdinal(startDay);
  if (startDay !== today && back > 0 && back <= HABIT_BACKDATE_DAYS) {
    const log = habits.logs.find((l) => l.habit_code === code && l.day === startDay && l.status === 'done');
    const total = Math.round((Number(log?.value ?? 0) + delta) * 100) / 100;
    await logHabit(code, { status: 'done', value: total, day: startDay });
    return `سُجّلت الدقائق في عادة «${title}» ليوم بدء الجلسة: المجموع ${amount(total, unit)}`;
  }
  const total = Math.round(((item.valueToday ?? 0) + delta) * 100) / 100;
  await habits.add(code, delta);
  return `سُجّلت الدقائق في عادة «${title}»: المجموع اليوم ${amount(total, unit)}`;
}

export function useFocusSession(habits: UseHabitsToday, onChanged: () => Promise<void>): UseFocusSession {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<FocusSessionState | null>(null);
  const [endedAt, setEndedAt] = useState<Date | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [saved, setSaved] = useState<SavedNote | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const discardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(new Set<string>());
  const habitsRef = useRef(habits);
  habitsRef.current = habits;
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  useEffect(() => {
    let alive = true;
    void Promise.all([loadSession(), loadEnding()])
      .then(([stored, ending]) => {
        if (!alive) return;
        setSession(stored);
        setEndedAt(stored !== null && ending !== null ? new Date(ending) : null);
      })
      .catch(() => undefined)
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);

  // The session bar pauses and resumes it, and a hand-over from the breath page starts it, from outside this
  // page: the page reads the stored session again.
  useEffect(
    () =>
      onStoredSessionChange(() => {
        void Promise.all([loadSession(), loadEnding()])
          .then(([stored, ending]) => {
            setSession(stored);
            setEndedAt(stored !== null && ending !== null ? new Date(ending) : null);
            setNow(new Date());
          })
          .catch(() => undefined);
      }),
    [],
  );

  // Leaving the page inside the undo window leaves the session on the device, as it was.
  useEffect(
    () => () => {
      if (discardTimer.current !== null) clearTimeout(discardTimer.current);
    },
    [],
  );

  // The clock: each reading is the system time, so a tab that slept or a machine that was offline
  // shows the right time on the next tick, on waking, or on coming back to the tab.
  // A layout effect: the clock starts with the first paint of the running view, not after it.
  const running = session !== null && endedAt === null && session.pausedAt === undefined;
  useLayoutEffect(() => {
    if (!running) return;
    const read = (): void => setNow(new Date());
    read();
    const timer = setInterval(read, 1000);
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
    window.addEventListener('pageshow', read);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('focus', read);
      window.removeEventListener('pageshow', read);
    };
  }, [running]);

  // One of each action at a time: a double tap on «بدء» or «حفظ الجلسة» makes one event.
  const once = useCallback(async (key: string, work: () => void | Promise<void>): Promise<void> => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    try {
      await work();
    } finally {
      busy.current.delete(key);
    }
  }, []);

  const start = useCallback(
    (input: StartInput) =>
      once('start', async () => {
        if (session !== null) return;
        const state = await beginFocus(input);
        if (state === null) return;
        setSession(state);
        setEndedAt(null);
        setNow(new Date());
        setSaved(null);
      }),
    [once, session],
  );

  const extend = useCallback(
    () =>
      once('extend', async () => {
        if (session === null) return;
        const ticket = scopeTicket();
        if (!mayAct()) return;
        // from the stored session, not this page's copy: another tab may have paused it since (D-175)
        const current = await loadSession();
        // the write below is tied to the ticket too; nothing read for A is shown or written once B is in force
        if (!ticketHolds(ticket)) return;
        if (current === null) {
          setSession(null);
          return;
        }
        const next = { ...current, plannedMinutes: current.plannedMinutes + EXTEND_MINUTES };
        if (!(await saveSession(next, ticket))) return;
        setSession(next);
        setNow(new Date());
        signalFocus();
      }),
    [once, session],
  );

  const beginEnding = useCallback(
    () =>
      once('ending', async () => {
        if (session === null || endedAt !== null) return;
        const ticket = scopeTicket();
        if (!mayAct()) return;
        // the stored session as it is now (a pause from another tab is in it), frozen at this moment; gone from the
        // store, another tab saved or discarded it, and no wrap-up opens for it
        const current = await loadSession();
        if (!ticketHolds(ticket)) return;
        if (current === null) {
          setSession(null);
          return;
        }
        const at = new Date();
        if (!(await saveEnding(at.toISOString(), ticket))) return;
        setSession(current);
        setEndedAt(at);
        signalFocus();
      }),
    [once, session, endedAt],
  );

  // «تجاهل الجلسة» can be taken back for the usual window: nothing is removed until it has passed.
  const discard = useCallback(
    () =>
      once('discard', () => {
        const ticket = scopeTicket();
        if (!mayAct()) return;
        if (discardTimer.current !== null) clearTimeout(discardTimer.current);
        setDiscarding(true);
        discardTimer.current = setTimeout(() => {
          discardTimer.current = null;
          if (!ticketHolds(ticket)) return;
          void clearSession()
            .catch(() => undefined)
            .then(() => {
              setSession(null);
              setEndedAt(null);
              setDiscarding(false);
              // the other tabs read the store again: their bars and pages let the session go at once
              signalFocus();
            });
        }, discardWindow.ms);
      }),
    [once],
  );
  const undoDiscard = useCallback((): void => {
    if (discardTimer.current !== null) clearTimeout(discardTimer.current);
    discardTimer.current = null;
    setDiscarding(false);
  }, []);

  const save = useCallback(
    (wrapup: Wrapup, options?: { atPlanned?: boolean }) =>
      once('save', async () => {
        if (session === null) return;
        const ticket = scopeTicket();
        if (!mayAct()) return;
        // What is saved is the stored session, read now: a pause made from another tab's bar is in it even when this
        // page never heard of it, so the time it stood is not counted as active (D-175). Gone from the store: another
        // tab saved or discarded it, and nothing is saved twice.
        const stored = await loadSession();
        // The person of the save is the one at its start (SEC-7): a change of person in this tab does not hold the
        // page, so after it `endFocus` would queue A's session in B's outbox and `clearSession` would delete B's.
        if (!ticketHolds(ticket)) return;
        if (stored === null || stored.startedAt !== session.startedAt) {
          // nothing of this one is left but its frozen end: that goes too (no session, no wrap-up); a session another
          // tab started since is shown instead, untouched
          if (stored === null) await clearSession();
          setSession(stored);
          setEndedAt(null);
          return;
        }
        // The start the server is told is the real one (and the habit day is its day); the end by the plan and the
        // minutes are read from the active start, which is the real one moved on by the pauses.
        const started = Date.parse(stored.startedAt);
        const active = activeStartMs(stored);
        // A clock set back before the start must not make an end before the start.
        const end = options?.atPlanned
          ? new Date(active + stored.plannedMinutes * 60_000)
          : new Date(Math.max((endedAt ?? new Date()).getTime(), active));
        const elapsed = elapsedMinutes(stored, end);
        const minutes = recordedMinutes(elapsed);
        const habitCode = fit(stored.habitCode);
        await endFocus(endedPayload(stored, end, minutes, wrapup));
        if (!ticketHolds(ticket)) return;
        // The session ends with its event: whatever the habit log does, a second save cannot happen.
        // `clearSession` opens the database in this same step, so both deletes go where the check looked.
        await clearSession();
        setSession(null);
        setEndedAt(null);
        // the other tabs read the store again: their bars and pages let the session go at once
        signalFocus();
        let habit: string | null = null;
        if (habitCode && minutes > 0) {
          if (!ticketHolds(ticket)) return;
          try {
            habit = (await logHabitMinutes(habitsRef.current, habitCode, minutes, userToday(new Date(started)))) || null;
          } catch {
            habit = HABIT_NOT_LOGGED;
          }
        }
        setSaved({ minutes, planned: stored.plannedMinutes, stage: plantStage(elapsed, stored.plannedMinutes), habit });
        await changedRef.current();
      }),
    [once, session, endedAt],
  );

  const resume = useCallback(
    () =>
      once('resume', async () => {
        if (await resumeStored()) signalFocus();
      }),
    [once],
  );

  return { ready, session, endedAt, now, saved, discarding, start, extend, resume, beginEnding, save, discard, undoDiscard };
}

/** «31 دقيقة» for a note. */
export const minutesText = (n: number): string => fmt.count(n, 'minute');
