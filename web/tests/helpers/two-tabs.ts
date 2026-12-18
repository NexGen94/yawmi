// Two tabs of one browser for the unsent-wipe tests (V2-F7): two instances of the modules (vi.resetModules)
// over the same localStorage, IndexedDB and lock manager, as two tabs share them. Without a BroadcastChannel
// (`noChannel`) a tab learns of another tab's change only when it reads the stored person again: the moment a
// browser delivers the message between two processes is its own, so a test cannot rely on it.
import { vi } from 'vitest';

/** One lock manager for the whole browser: exclusive locks, granted in the order asked. */
export function fakeLocks() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, _options: unknown, callback: () => Promise<T>): Promise<T> {
      const previous = queues.get(name) ?? Promise.resolve();
      const run = previous.then(() => callback());
      queues.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** A tab: its own copy of every module the wipe and the writers use. */
export async function openTab() {
  vi.resetModules();
  return {
    scope: await import('../../src/sync/scope'),
    cache: await import('../../src/data/cache'),
    transition: await import('../../src/auth/transition'),
    session: await import('../../src/data/session'),
    auth: await import('../../src/api/auth'),
    authSession: await import('../../src/auth/session'),
    outbox: await import('../../src/sync/outbox'),
    stored: await import('../../src/notes-thread/stored'),
    notes: await import('../../src/notes-thread/data'),
  };
}

export type Tab = Awaited<ReturnType<typeof openTab>>;

/** Resolves once the clock has moved past `after`: what is written then is written later than it. */
export async function pastMs(after: number): Promise<void> {
  while (Date.now() <= after) await new Promise((resolve) => setTimeout(resolve, 1));
}
