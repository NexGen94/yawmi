// The habits due today, with their progress, and the one-tap ways to log them. Used by the home page
// (task 7) and the habits page (task 11).
//
// What the screen shows is the server's data with the outbox laid over it (`applyPendingLogs`), so a
// tap is visible at once, before any answer from the network. Progress is computed in the browser
// from the logs with `periodProgress` (the same rules as the server), never taken from the server's
// `period_progress`, because that one cannot know the events still waiting in the outbox.

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { type QueryState, useQuery } from '../data/query';
import { applyPendingLogs, type HabitLogOut, nextDayValue, toDomainLogs } from '../data/pending';
import { logHabit, type LogHabitInput } from '../data/events';
import { periodProgress } from '../domain/habits';
import type { Day, PeriodProgress } from '../domain/types';
import { habitState, type HabitState } from '../progress/state';
import { eventDay, getWeekStart } from '../lib/calendar';
import { useToday } from '../lib/use-today';
import { listPending, type OutboxEvent, type TakeBack, takeBackAll } from '../sync/outbox';
import { emitHabitsLogged, onHabitsLogged } from './logged';
import { habitSpecOf } from './spec';
import { loadTodayBundle, type TodayBundle, type TodayOut, todayQueryKey } from './todayData';
import type { HabitOut, HabitUnit } from './types';

export type HabitGroup = 'after_wake' | 'free' | 'before_sleep';

export interface HabitTodayItem {
  habit: HabitOut;
  /** Progress of the current period (day, week or month), from the logs with the outbox over them. */
  progress: PeriodProgress;
  /** Today's log status, or null when nothing is logged today. A `missed` log counts as nothing. */
  statusToday: 'done' | 'skip' | 'vacation' | null;
  /** Today's value when today's log is a `done` with a value. */
  valueToday: number | null;
  group: HabitGroup;
  /** Today's log for this habit is still in the outbox: a tap on the done row can take it back. */
  unsent?: boolean;
  /** One of the six states of design section 9.1, from the logs with the outbox over them. */
  state: HabitState;
  /** The server lists the habit among those scheduled today (`habits_due`). */
  dueToday: boolean;
}

/** The last thing the person logged, for the «تراجع» note. */
export interface LoggedEvent {
  eventId: string;
  code: string;
  title: string;
  status: 'done' | 'skip' | 'vacation';
}

/** Mutable for tests only. */
export const pollTimeouts = { pendingMs: 2000 };

export type Polarity = 'build' | 'abstain';

/** `abstain` or `build`. */
export function polarityOf(habit: Pick<HabitOut, 'polarity'>): Polarity {
  return habit.polarity === 'abstain' ? 'abstain' : 'build';
}

/** Whether the habit is counted in the ring and in «n من m»: build habits only (design 4.1 and 9.6). */
export function countsInRing(habit: Pick<HabitOut, 'polarity'>): boolean {
  return polarityOf(habit) === 'build';
}

/**
 * «نظيف اليوم»: an abstain habit with nothing logged today whose day is kept. Never `reached`
 * alone: a skipped, vacation or unscheduled day is not reached either, and is not a slip, so
 * the status tells them apart (a slip is `statusToday === 'done'`).
 */
export function isCleanToday(item: HabitTodayItem): boolean {
  return item.statusToday === null && item.progress.reached;
}

/** Done for today. A daily habit is done when its day target is reached; a weekly or monthly one
 *  also when it was logged done today (its period target is for the whole period). An abstain habit
 *  is kept for the day unless a slip is logged today (the ring does not count it: `countsInRing`). */
export function isDoneToday(item: HabitTodayItem): boolean {
  if (polarityOf(item.habit) === 'abstain') return item.statusToday !== 'done';
  if (item.habit.period === 'day') return item.progress.reached;
  return item.progress.reached || item.statusToday === 'done';
}

const HABIT_EVENTS: ReadonlySet<string> = new Set(['habit_logged', 'habit_skipped', 'habit_vacation']);

/** The events of a habit's log for `day` that are still in the outbox. */
export function unsentFor(code: string, unsent: OutboxEvent[], day: Day): OutboxEvent[] {
  return unsent.filter((event) => {
    if (!HABIT_EVENTS.has(event.type)) return false;
    const payload = event.payload as { habit_code?: string; day?: string | null };
    return payload.habit_code === code && (payload.day ?? eventDay(event)) === day;
  });
}

/** The logs of the bundle with the events of the outbox laid over them. */
export function overlayLogs(bundle: TodayBundle, sent: OutboxEvent[], unsent: OutboxEvent[], day: Day): HabitLogOut[] {
  return applyPendingLogs(bundle.logs, [...sent, ...unsent], day);
}

/** `due`: the habits scheduled today, in the server's order. `all`: every habit the server holds,
 *  archived ones included (the habits page). */
export type ItemScope = 'due' | 'all';

/** Builds the items. `sent` are events the outbox already sent that the loaded data may not hold
 *  yet; `unsent` are the ones still waiting. Both are laid over the logs. */
export function buildItems(
  bundle: TodayBundle,
  sent: OutboxEvent[],
  unsent: OutboxEvent[],
  day: Day,
  scope: ItemScope = 'due',
): HabitTodayItem[] {
  const logs = overlayLogs(bundle, sent, unsent, day);
  const byCode = new Map(bundle.habits.map((h) => [h.code, h]));
  const dueCodes = new Set(bundle.today.habits_due.map((d) => d.code));
  const habits = scope === 'all' ? bundle.habits : bundle.today.habits_due.map((d) => byCode.get(d.code));
  const items: HabitTodayItem[] = [];
  for (const habit of habits) {
    if (habit === undefined) continue;
    let progress: PeriodProgress;
    let state: HabitState;
    try {
      const domainLogs = toDomainLogs(logs, habit.code);
      progress = periodProgress(habitSpecOf(habit, day), domainLogs, day, getWeekStart());
      state = habitState(habit, domainLogs, day, getWeekStart());
    } catch (error) {
      // A habit the rules refuse is left out rather than breaking the page.
      if (error instanceof RangeError) continue;
      throw error;
    }
    const log = logs.find((l) => l.habit_code === habit.code && l.day === day);
    const statusToday = log?.status === 'done' || log?.status === 'skip' || log?.status === 'vacation' ? log.status : null;
    const valueToday = log?.status === 'done' && log.value !== null && log.value !== undefined ? Number(log.value) : null;
    items.push({
      habit,
      progress,
      statusToday,
      valueToday,
      group: habit.anchor,
      unsent: unsentFor(habit.code, unsent, day).length > 0,
      state,
      dueToday: dueCodes.has(habit.code),
    });
  }
  return items;
}

/** A daily need in the habit's own steps: whole minutes, sessions or times, and halves of an hour.
 *  Always rounded up, so a share is never fractional and never short. */
export function roundUpNeed(n: number, unit: HabitUnit): number {
  if (unit === 'hour') return Math.ceil(n * 2 - 1e-9) / 2;
  return Math.ceil(n - 1e-9);
}

/** What a tap on the check mark logs: yes/no habits `done`; counts and durations the day's share
 *  (the rest of the target for a daily one, today's part of the need for a weekly one), in whole
 *  units. `valueToday` overrides the rendered value with the latest one the person logged. */
export function tickInput(item: HabitTodayItem, valueToday: number | null = item.valueToday): LogHabitInput | null {
  if (polarityOf(item.habit) === 'abstain' || item.habit.kind === 'boolean') return { status: 'done' };
  const share = roundUpNeed(item.progress.needPerDay, item.habit.unit);
  if (!(share > 0)) return null;
  return { status: 'done', value: nextDayValue(valueToday, share) };
}

export interface UseHabitsToday {
  state: QueryState;
  stale: boolean;
  items: HabitTodayItem[];
  /** Every habit the server holds with its state, whatever `scope` is: the section of what is late
   *  counts them as the server's daily notice does (not only the habits due today). */
  allItems: HabitTodayItem[];
  /** The bundle of the shown day has been read. False while only another day's copy is held (offline
   *  across midnight): an empty list then means "not known", never "no habits". */
  loaded: boolean;
  /** Habits that count in the ring, and how many of them are done today. */
  done: number;
  due: number;
  /** What the app icon shows: build habits still to do today (abstain habits are not counted). */
  badge: number;
  tick(code: string): Promise<void>;
  /** Logs `value` as the day's total, not an increment. */
  setValue(code: string, value: number): Promise<void>;
  /** Adds `delta` to the latest value the person logged for the habit today, including logs that
   *  are still being queued, so two quick taps add up. */
  add(code: string, delta: number): Promise<void>;
  /** Takes back the newest unsent log of the habit. False: none is unsent (it was already sent). */
  release(code: string): Promise<boolean>;
  skip(code: string): Promise<void>;
  /** The id of the event it queued (undefined: none, the habit is not on the page or the person changed). */
  vacation(code: string, day?: Day): Promise<string | undefined>;
  /** Takes back a log that is still in the outbox. False: it was already sent, or another tab is sending. */
  undo(eventId: string): Promise<boolean>;
  /** Logs a past day of the last week (V3-08, «تسجيل يوم فائت»): the event carries `day`. Returns its outbox id for
   *  «تراجع», or null when the person changed in this tab (SEC-7). Not today's quick log: `last` is left alone.
   *  `ticket`: the person a batch was decided for (a rest of several days); by default the person at the call. */
  logPast(code: string, input: LogHabitInput & { day: Day }, ticket?: ScopeTicket): Promise<string | null>;
  /** Takes back logs still in the outbox, under one hold of the flush lock: how many were taken, gone
   *  (sent) and left because another tab was sending (those stay over the data, not taken as sent). */
  takeBack(eventIds: readonly string[]): Promise<TakeBackTally>;
  /** The day (on the person's calendar) the page shows. */
  day: Day;
  /** The logs of the last 62 days with the outbox over them (the habit page draws its day grid). */
  logs: HabitLogOut[];
  /** `GET /v1/today` as last loaded: the plan and the morning insight. */
  today: TodayOut | undefined;
  /** The last logged event, for the undo note. */
  last: LoggedEvent | null;
  clearLast(): void;
  reload(): void;
}

/** How many events a take-back took out of the outbox, found gone (sent), and left while another tab sent. */
export type TakeBackTally = Record<TakeBack, number>;

/** `scope` 'due' (the default, the home page): the habits scheduled today. 'all': every habit, for
 *  the habits pages. The ring and the badge always count the habits due today. */
export function useHabitsToday(scope: ItemScope = 'due'): UseHabitsToday {
  const day = useToday();

  const query = useQuery(todayQueryKey(day), () => loadTodayBundle(day));
  const [pending, setPendingState] = useState<OutboxEvent[]>([]);
  // Events the outbox sent that the loaded data may not include yet: kept over it until the reload.
  const [sent, setSent] = useState<OutboxEvent[]>([]);
  const [last, setLast] = useState<LoggedEvent | null>(null);

  const pendingRef = useRef<OutboxEvent[]>([]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const commit = useCallback((events: OutboxEvent[]) => {
    pendingRef.current = events;
    if (alive.current) setPendingState(events);
  }, []);
  const refreshPending = useCallback(async () => {
    commit(await listPending());
  }, [commit]);
  useEffect(() => {
    void refreshPending().catch(() => undefined);
  }, [refreshPending]);
  // Another instance on this screen (the quick log over a page, a page beside the desk panel) logged or
  // took back a log: read the outbox again, so this one shows it and adds to it instead of over it.
  const self = useRef({});
  useEffect(
    () =>
      onHabitsLogged((from) => {
        if (from !== self.current) void refreshPending().catch(() => undefined);
      }),
    [refreshPending],
  );

  const reload = query.reload;
  const markSent = useCallback(
    (events: OutboxEvent[]) => {
      if (events.length === 0) return;
      setSent((s) => [...s, ...events]);
      reload();
    },
    [reload],
  );

  // While something waits in the outbox, notice when it is sent: reload what the server holds.
  useEffect(() => {
    if (pending.length === 0) return;
    const timer = setInterval(() => {
      void listPending()
        .then((now) => {
          const ids = new Set(now.map((e) => e.id));
          const gone = pendingRef.current.filter((e) => !ids.has(e.id));
          const waiting = now.filter((e) => !pendingRef.current.some((p) => p.id === e.id));
          commit([...pendingRef.current.filter((e) => ids.has(e.id)), ...waiting]);
          if (alive.current) markSent(gone);
        })
        .catch(() => undefined);
    }, pollTimeouts.pendingMs);
    return () => clearInterval(timer);
  }, [pending.length, commit, markSent]);

  // A fresh load includes what was sent: stop laying it over the data.
  const loaded = useRef(query.data);
  useEffect(() => {
    if (query.data !== loaded.current) {
      loaded.current = query.data;
      setSent([]);
    }
  }, [query.data]);

  const bundle = query.data?.day === day ? query.data : undefined;
  const state: QueryState = query.state === 'loading' && bundle !== undefined ? 'ready' : query.state;

  const items = useMemo(
    () => (bundle === undefined ? [] : buildItems(bundle, sent, pending, day, scope)),
    [bundle, sent, pending, day, scope],
  );
  const allItems = useMemo(() => {
    if (scope === 'all') return items;
    return bundle === undefined ? [] : buildItems(bundle, sent, pending, day, 'all');
  }, [scope, items, bundle, sent, pending, day]);
  const logs = useMemo(
    () => (bundle === undefined ? [] : overlayLogs(bundle, sent, pending, day)),
    [bundle, sent, pending, day],
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const ringItems = items.filter((item) => item.dueToday && countsInRing(item.habit));
  const due = ringItems.length;
  const done = ringItems.filter(isDoneToday).length;
  const badge = ringItems.filter((item) => polarityOf(item.habit) === 'build' && !isDoneToday(item)).length;

  // Logs are queued one after the other, so the events keep the order the person made them in, and
  // the value of a habit that is still being queued is kept here: a second quick tap adds to it
  // instead of to the value the screen had drawn when the first one landed.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const inflight = useRef(new Map<string, { count: number; value: number | null }>());

  const record = useCallback(
    (item: HabitTodayItem, input: LogHabitInput): Promise<string | undefined> => {
      const code = item.habit.code;
      const entry = inflight.current.get(code) ?? { count: 0, value: null };
      entry.count += 1;
      entry.value = input.status === 'done' && input.value !== undefined ? input.value : null;
      inflight.current.set(code, entry);
      // The person this tap is for, decided at the tap: a change of person in this tab while earlier taps
      // are still queued must not put this one in B's outbox (SEC-7).
      const ticket = scopeTicket();
      const run = chain.current
        .then(async () => {
          if (!ticketHolds(ticket)) return undefined;
          const eventId = await logHabit(code, input);
          setLast({ eventId, code, title: item.habit.title_ar, status: input.status });
          await refreshPending();
          emitHabitsLogged(self.current);
          return eventId;
        })
        .finally(() => {
          entry.count -= 1;
          if (entry.count === 0) inflight.current.delete(code);
        });
      chain.current = run.catch(() => undefined);
      return run;
    },
    [refreshPending],
  );
  const itemOf = (code: string): HabitTodayItem | undefined => itemsRef.current.find((i) => i.habit.code === code);
  /** The latest value of the habit today: one still being queued, else the one on screen. */
  const latestValue = (item: HabitTodayItem): number | null => {
    const queued = inflight.current.get(item.habit.code);
    return queued && queued.count > 0 ? queued.value : item.valueToday;
  };

  const tick = useCallback(
    async (code: string) => {
      const item = itemOf(code);
      const input = item && tickInput(item, latestValue(item));
      if (item && input) await record(item, input);
    },
    [record],
  );
  const setValue = useCallback(
    async (code: string, value: number) => {
      const item = itemOf(code);
      if (item) await record(item, { status: 'done', value });
    },
    [record],
  );
  const add = useCallback(
    async (code: string, delta: number) => {
      const item = itemOf(code);
      if (item) await record(item, { status: 'done', value: nextDayValue(latestValue(item), delta) });
    },
    [record],
  );
  const skip = useCallback(
    async (code: string) => {
      const item = itemOf(code);
      if (item) await record(item, { status: 'skip' });
    },
    [record],
  );
  const vacation = useCallback(
    (code: string, day?: Day): Promise<string | undefined> => {
      const item = itemOf(code);
      if (!item) return Promise.resolve(undefined);
      // `day` pins the log to the day the rest was offered for, so a confirm after midnight never lands on
      // the next day (V3-06 review)
      const log: LogHabitInput = day === undefined ? { status: 'vacation' } : { status: 'vacation', day };
      return record(item, log);
    },
    [record],
  );

  const takeBack = useCallback(
    async (eventIds: readonly string[]): Promise<TakeBackTally> => {
      const asked = new Set(eventIds);
      const events = pendingRef.current.filter((e) => asked.has(e.id));
      // Out of the overlay first, so the poll cannot mistake the discard for a send.
      commit(pendingRef.current.filter((e) => !asked.has(e.id)));
      const result = await takeBackAll(eventIds);
      const tally: TakeBackTally = { taken: 0, gone: 0, busy: 0 };
      const left: OutboxEvent[] = [];
      const gone: OutboxEvent[] = [];
      for (const id of eventIds) {
        const outcome = result.get(id) ?? 'gone';
        tally[outcome]++;
        const event = events.find((e) => e.id === id);
        if (outcome === 'taken') setLast((l) => (l?.eventId === id ? null : l));
        else if (event !== undefined) (outcome === 'busy' ? left : gone).push(event);
      }
      // still queued (another tab was sending): back over the data, unless the poll put it back already
      const back = left.filter((e) => !pendingRef.current.some((p) => p.id === e.id));
      if (back.length > 0) commit([...pendingRef.current, ...back]);
      markSent(gone);
      emitHabitsLogged(self.current);
      return tally;
    },
    [commit, markSent],
  );
  const undo = useCallback(async (eventId: string): Promise<boolean> => (await takeBack([eventId])).taken === 1, [takeBack]);

  const release = useCallback(
    async (code: string): Promise<boolean> => {
      const waiting = unsentFor(code, pendingRef.current, day);
      const newest = waiting[waiting.length - 1];
      return newest === undefined ? false : undo(newest.id);
    },
    [day, undo],
  );

  const logPast = useCallback(
    async (code: string, input: LogHabitInput & { day: Day }, ticket: ScopeTicket = scopeTicket()): Promise<string | null> => {
      if (!ticketHolds(ticket)) return null;
      const eventId = await logHabit(code, input);
      await refreshPending();
      emitHabitsLogged(self.current);
      return eventId;
    },
    [refreshPending],
  );

  return {
    logPast,
    state,
    stale: query.stale,
    items,
    allItems,
    loaded: bundle !== undefined,
    done,
    due,
    badge,
    tick,
    setValue,
    add,
    release,
    skip,
    vacation,
    undo,
    takeBack,
    day,
    logs,
    today: bundle?.today,
    last,
    clearLast: useCallback(() => setLast(null), []),
    reload,
  };
}
