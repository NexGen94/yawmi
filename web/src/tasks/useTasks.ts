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
  state: QueryState;
  /** The tasks shown are a saved copy, not the server's answer. */
  stale: boolean;
  /** The last reading failed, and the tasks shown are the last good copy. */
  failed: boolean;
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

export function useTasks(): UseTasks {
  const query = useQuery<GoalTaskOut[]>(TASKS_KEY, (signal) =>
    readAllPages(
      (cursor) => api.GET('/v1/tasks', { params: { query: { status: 'all', ...(cursor ? { cursor } : {}) } }, signal }).then(unwrap),
      undefined,
      signal,
    ),
  );

  // The last good reading: a failing one (HTTP 500) clears `query.data`, and the page keeps showing this.
  const good = useRef<GoalTaskOut[] | undefined>(undefined);
  if (query.data !== undefined) good.current = query.data;

  const [pending, setPending] = useState<OutboxEvent[]>([]);
  const [sent, setSent] = useState<OutboxEvent[]>([]);
  const pendingRef = useRef<OutboxEvent[]>([]);
  // Events this page took back itself: they left the outbox, but were never sent.
  const taken = useRef(new Set<string>());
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
    const gone = pendingRef.current.filter((e) => !ids.has(e.id) && !taken.current.has(e.id));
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

  const server = query.data ?? good.current;
  const items = useMemo(() => {
    if (server === undefined) return [];
    return applyOverlay(server, [...sent, ...pending], new Set(pending.map((e) => e.id)));
  }, [server, sent, pending]);

  const failed = query.state === 'error' && good.current !== undefined;
  const state: QueryState = failed || (query.state === 'loading' && server !== undefined) ? 'ready' : query.state;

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
        taken.current.add(id);
        if (!(await discard(id))) {
          taken.current.delete(id);
          left.push(id);
        }
      }
      await refreshPending();
      return left;
    },
    [refreshPending],
  );

  return { state, stale: query.stale && !failed, failed, items, add, save, tick, takeBack, reload };
}
