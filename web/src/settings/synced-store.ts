// The store of one synced preference (settings/synced.ts): the device copy in force at once, then the newer of it and
// the server's. Apart from settings/synced.ts, which the first load reads for the favorites and the home layout,
// because only the settings page's nudges build on it (the first-load budget, tests/first-load-split.test.ts).

import { useEffect, useState } from 'preact/hooks';

import { kvGet, scopeTicket, ticketHolds } from '../data/cache';
import { onPersonChange } from '../sync/scope';
import { keepChange, keepCopy, onServerValue, readStamp, type ServerValue, stampOf, type SyncedKey } from './synced';

export interface SyncedSpec<K extends SyncedKey, T> {
  kv: string;
  key: K;
  fallback(): T;
  /** A device value made whole (anything else is the fallback). */
  read(saved: unknown): T;
  fromServer(value: ServerValue<K>, mine: T): T;
  toServer(value: T): ServerValue<K>;
}

export interface SyncedStore<T> {
  get(): T;
  restore(): Promise<void>;
  /** A change of the person: in force at once, kept, and queued. */
  update(next: T): void;
  /** The value in force; the component draws again on every change. */
  use(): T;
  /** Null until the copy of the person in force is read (or changed by them); then a number that is new for each
   *  person. Before it, the value in force is the default, not theirs: nothing may be kept or decided from it. */
  useLoaded(): number | null;
}

/** One person's synced value in memory: the device copy first, then the newer of it and the server's. Back
 *  to the fallback on every change of person, and the next person's copy is read for them. */
export function syncedStore<K extends SyncedKey, T>(spec: SyncedSpec<K, T>): SyncedStore<T> {
  let current = spec.fallback();
  let stamp: string | null = null;
  let loaded = false;
  let loading: Promise<void> | null = null;
  // one more on every change of person: a copy read is the copy of this one
  let person = 0;
  const listeners = new Set<() => void>();
  const publish = (): void => {
    // a copy: a listener that unsubscribes and subscribes again while it is called is not called twice
    for (const listener of Array.from(listeners)) listener();
  };

  const restore = (): Promise<void> => {
    if (loaded) return Promise.resolve();
    if (loading !== null) return loading;
    const ticket = scopeTicket();
    const run: Promise<void> = (async () => {
      const [saved, at] = await Promise.all([kvGet<unknown>(spec.kv).catch(() => undefined), readStamp(spec.kv)]);
      if (!ticketHolds(ticket) || loaded) return;
      current = spec.read(saved);
      stamp = at;
      loaded = true;
      publish();
    })().finally(() => {
      if (loading === run) loading = null;
    });
    loading = run;
    return run;
  };

  onServerValue(spec.key, {
    newest: () => restore().then(() => stamp),
    take(value, at, ticket) {
      current = spec.fromServer(value as ServerValue<K>, current);
      stamp = at;
      void keepCopy(spec.kv, current, at, ticket);
      publish();
    },
  });

  onPersonChange(() => {
    person += 1;
    current = spec.fallback();
    stamp = null;
    loaded = false;
    loading = null;
    publish();
  });

  const update = (next: T): void => {
    const ticket = scopeTicket();
    // a change made before the copy was read is newer than it: the read must not undo it
    loaded = true;
    current = next;
    stamp = stampOf(stamp);
    void keepChange(spec.kv, spec.key, next, spec.toServer(next), stamp, ticket);
    publish();
  };

  const use = (): T => {
    const [value, setValue] = useState<T>(current);
    useEffect(() => {
      const on = (): void => {
        setValue(current);
        if (!loaded && loading === null) void restore();
      };
      listeners.add(on);
      void restore();
      on();
      return () => {
        listeners.delete(on);
      };
    }, []);
    return value;
  };

  const useLoaded = (): number | null => {
    const [read, setRead] = useState<number | null>(loaded ? person : null);
    useEffect(() => {
      const on = (): void => setRead(loaded ? person : null);
      listeners.add(on);
      on();
      return () => {
        listeners.delete(on);
      };
    }, []);
    return read;
  };

  return { get: () => current, restore, update, use, useLoaded };
}
