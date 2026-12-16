// The tasks of the person: ONE reading, `GET /v1/tasks?status=all` (open and done; archived are not
// listed), with the outbox laid over it (`applyOverlay`). Every write goes to the outbox, so the screen
// shows it at once and a lost connection loses nothing. The server's copy is stale until the outbox has
// sent what is in it, so events the outbox sent stay laid over the data until the next reading arrives
// (the pattern of `useHabitsToday`).

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { readAllPages } from '../api/pages';
import { unwrap } from '../api/unwrap';
import { type QueryState, useQuery } from '../data/query';
import { discard, listPending, onOutboxChange, type OutboxEvent } from '../sync/outbox';
import { applyOverlay } from './overlay';
import { saveTask, setTaskDone } from './save-task';
import type { NewTask, TaskItem, TaskState } from './types';

type GoalTaskOut = components['schemas']['GoalTaskOut'];

export const TASKS_KEY = 'tasks:all';

/** How often, while something waits in the outbox, the page looks whether it was sent. Mutable for tests only. */
export const pollTimeouts = { pendingMs: 2000 };

export interface UseTasks {
  /** `error` while the last reading failed, with or without a copy to show (`failed` says which). */
  state: QueryState;
  /** The tasks shown are a copy, not the server's latest answer: a saved copy offline, or the last good one after a
   *  failed reading. */
  stale: boolean;
  /** The last reading failed and the tasks shown are the last good copy (or the one saved on this device). It stays
   *  true while the retry runs, so the page keeps its banner and its «إعادة المحاولة» until an answer comes. */
  failed: boolean;
  /** A reading is out (the first one, or a retry or refresh) while tasks are shown. */
  refreshing: boolean;
  /** The tasks shown come from a reading that succeeded: not a saved copy, not a failed one. */
  fresh: boolean;
  /** When the tasks shown were read (the last good reading, or when the saved copy was saved): kept through a
   *  failed refresh, so the page can say how old the copy is. */
  cachedAt: string | undefined;
  items: TaskItem[];
  /** Queues a new task; resolves with its id and the id of its event. */
  add(task: NewTask): Promise<{ id: string; eventId: string }>;
  /** Queues the whole state of a task. */
  save(task: TaskState): Promise<{ id: string; eventId: string }>;
  /** Ticks or unticks a task. */
  tick(task: TaskItem, done: boolean): Promise<string>;
  /** Takes back events that are still in the outbox; resolves with the ids it could not take back. */
  takeBack(eventIds: readonly string[]): Promise<string[]>;
  reload(): void;
}

// Events taken back on this page, by any reader of the tasks: they left the outbox, but were never sent. Shared, so a
// reader drawn while an event waited (the evening's form is drawn anew when it folds) does not take another reader's
// take-back for a send and lay it over the tasks (V2-P5, S1). Event ids are unique, so one set serves every person.
const takenBack = new Set<string>();

export function useTasks(): UseTasks {
  // A failing reading (HTTP 500) keeps the last good tasks, or the copy saved on this device on a fresh visit.
  const query = useQuery<GoalTaskOut[]>(
    TASKS_KEY,
    (signal) =>
      readAllPages(
        (cursor) => api.GET('/v1/tasks', { params: { query: { status: 'all', ...(cursor ? { cursor } : {}) } }, signal }).then(unwrap),
        undefined,
        signal,
      ),
    { keepOnError: true },
  );

  // How the last reading that ended went: a retry in flight does not change what the tasks shown came from.
  const settled = useRef<QueryState>('loading');
  if (query.state !== 'loading') settled.current = query.state;

  const [pending, setPending] = useState<OutboxEvent[]>([]);
  const [sent, setSent] = useState<OutboxEvent[]>([]);
  const pendingRef = useRef<OutboxEvent[]>([]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = query.reload;

  const refreshPending = useCallback(async (): Promise<void> => {
    const now = await listPending();
    if (!alive.current) return;
    const ids = new Set(now.map((e) => e.id));
    const gone = pendingRef.current.filter((e) => !ids.has(e.id) && !takenBack.has(e.id));
    pendingRef.current = now;
    setPending(now);
    if (gone.length > 0) {
      setSent((s) => [...s, ...gone]);
      reload();
    }
  }, [reload]);

  useEffect(() => {
    void refreshPending().catch(() => undefined);
    return onOutboxChange(() => void refreshPending().catch(() => undefined));
  }, [refreshPending]);

  // While something waits in the outbox, notice when it is sent.
  useEffect(() => {
    if (pending.length === 0) return;
    const timer = setInterval(() => void refreshPending().catch(() => undefined), pollTimeouts.pendingMs);
    return () => clearInterval(timer);
  }, [pending.length, refreshPending]);

  // A fresh reading includes what was sent: stop laying it over the data.
  const loaded = useRef(query.data);
  useEffect(() => {
    if (query.data !== undefined && query.data !== loaded.current) {
      loaded.current = query.data;
      setSent([]);
    }
  }, [query.data]);

  const server = query.data;
  const items = useMemo(() => {
    if (server === undefined) return [];
    return applyOverlay(server, [...sent, ...pending], new Set(pending.map((e) => e.id)));
  }, [server, sent, pending]);

  const refreshing = query.state === 'loading' && server !== undefined;
  const failed = server !== undefined && (query.state === 'error' || (refreshing && settled.current === 'error'));
  const fresh = settled.current === 'ready';
  const state: QueryState = failed ? 'error' : refreshing ? 'ready' : query.state;

  const add = useCallback(
    async (task: NewTask) => {
      const result = await saveTask(task);
      await refreshPending();
      return result;
    },
    [refreshPending],
  );
  const save = useCallback(
    async (task: TaskState) => {
      const result = await saveTask(task);
      await refreshPending();
      return result;
    },
    [refreshPending],
  );
  const tick = useCallback(
    async (task: TaskItem, done: boolean) => {
      const id = await setTaskDone(task, done);
      await refreshPending();
      return id;
    },
    [refreshPending],
  );
  const takeBack = useCallback(
    async (eventIds: readonly string[]) => {
      const left: string[] = [];
      for (const id of eventIds) {
        takenBack.add(id);
        if (!(await discard(id))) {
          takenBack.delete(id);
          left.push(id);
        }
      }
      await refreshPending();
      return left;
    },
    [refreshPending],
  );

  return { state, stale: query.stale || failed, failed, refreshing, fresh, cachedAt: query.cachedAt, items, add, save, tick, takeBack, reload };
}
