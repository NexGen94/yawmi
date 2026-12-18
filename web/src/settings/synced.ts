// The preferences a person's devices share (V2-P8): the favorites, the home layout and the
// smart nudges (the quick rail left in D-171; the server still has its field, and nothing reads or writes it). Each store shows this device's copy at once (the `kv` store of the person's own database,
// as the digits are) and never waits for the network. A change the person makes is stamped with its moment,
// kept on the device with that stamp (`<kv key>.at`), and queued for the server as a `prefs_saved` event
// (sync/outbox.ts), so it survives a dropped connection. The server keeps the newest change of each key and
// `GET /v1/settings` returns it with its moment; the settings reading hands it to `synced-merge.ts`, and a
// store takes it only when it is newer than its own copy. A copy kept before the sync has no stamp: any
// value of the server is newer. Only a change of the person stamps and queues: a value read or adopted
// never does, so a device that was away cannot put its old copy over a newer one.

import { useEffect, useState } from 'preact/hooks';

import type { components } from '../api/schema';
import { kvGet, kvSetManyFor, mayAct, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { enqueue, scheduleFlush, ScopeHeldError } from '../sync/outbox';
import { onPersonChange } from '../sync/scope';

export type SettingsOut = components['schemas']['SettingsOut'];
export type SyncedKey = 'favorites' | 'home_layout' | 'nudges';
/** What the server keeps for `K`, as `prefs_saved` sends it. */
export type ServerValue<K extends SyncedKey> = NonNullable<SettingsOut[K]>['value'];
const stampKey = (kv: string): string => `${kv}.at`;

/** The moment of this device's copy; null when there is none or it is from before the sync. */
export async function readStamp(kv: string): Promise<string | null> {
  const at = await kvGet<unknown>(stampKey(kv)).catch(() => undefined);
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
}

/** The moment of a change: now, and never at or before the copy it changes (a clock that went back). */
export function stampOf(mine: string | null): string {
  const after = mine === null ? 0 : Date.parse(mine) + 1;
  return new Date(Math.max(Date.now(), after)).toISOString();
}

/** Keeps `local` and its moment on the device of the person the ticket names, in one write: a page that goes away
 *  keeps both or neither (a value without its moment would take any older value of the server). Settles once
 *  written (or failed). Never rejects. */
export function keepCopy(kv: string, local: unknown, at: string, ticket: ScopeTicket): Promise<void> {
  return kvSetManyFor({ [kv]: local, [stampKey(kv)]: at }, ticket).then(
    () => undefined,
    () => undefined,
  );
}

/** A change of the person: kept on the device with its moment and queued for the server, in one write, so a page
 *  that goes away mid-way leaves all of it or none (the e2e of «رسالتي ورؤيتي», 2026-12-18). A page that may not
 *  act (held for the person another tab signed in) keeps nothing: the ticket is that person's, and a copy of this
 *  page's change with a fresh moment would beat their own value. A queue that refuses it (the page is held, or a
 *  revoked session's cut) keeps nothing either; any other failure still keeps the copy. Settles once written (or
 *  failed); never rejects. */
export function keepChange<K extends SyncedKey>(kv: string, key: K, local: unknown, value: ServerValue<K>, at: string, ticket: ScopeTicket): Promise<void> {
  // the queue is the signed-in person's: a page that follows another person sends nothing of this one
  if (!ticketHolds(ticket) || !mayAct()) return Promise.resolve();
  const withKv = { kv: { [kv]: local, [stampKey(kv)]: at }, holds: () => ticketHolds(ticket) };
  return enqueue('prefs_saved', { key, value } as Record<string, unknown>, new Date(at), withKv).then(
    () => scheduleFlush(),
    (error: unknown) => (error instanceof ScopeHeldError ? undefined : keepCopy(kv, local, at, ticket)),
  );
}

/** What a store gives the merge of the server's values (synced-merge.ts): the moment of its own copy, once it
 *  is known, and a way to take a newer value. */
export interface SyncTarget {
  newest(): Promise<string | null>;
  take(value: unknown, at: string, ticket: ScopeTicket): void;
}

/** The stores, by key; the merge reads them when it loads. */
export const syncTargets = new Map<SyncedKey, SyncTarget>();
let replay: ((key: SyncedKey) => void) | null = null;
/** The merge's way to weigh its last answer for a store that registers after it (the home page is lazy). */
export function onSyncTarget(weigh: (key: SyncedKey) => void): void {
  replay = weigh;
}

/** A store's way to have the server's value of `key` weighed against its own copy. */
export function onServerValue(key: SyncedKey, target: SyncTarget): void {
  syncTargets.set(key, target);
  replay?.(key);
}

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
