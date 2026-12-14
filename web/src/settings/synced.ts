// The preferences a person's devices share (V2-P8): the quick rail, the favorites, the home layout and the
// smart nudges. Each store shows this device's copy at once (the `kv` store of the person's own database,
// as the digits are) and never waits for the network. A change the person makes is stamped with its moment,
// kept on the device with that stamp (`<kv key>.at`), and queued for the server as a `prefs_saved` event
// (sync/outbox.ts), so it survives a dropped connection. The server keeps the newest change of each key and
// `GET /v1/settings` returns it with its moment; the settings reading hands it here (`applySynced`), and a
// store takes it only when it is newer than its own copy. A copy kept before the sync has no stamp: any
// value of the server is newer. Only a change of the person stamps and queues: a value read or adopted
// never does, so a device that was away cannot put its old copy over a newer one.

import { useEffect, useState } from 'preact/hooks';

import type { components } from '../api/schema';
import { kvGet, kvSetFor, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { enqueue, scheduleFlush } from '../sync/outbox';
import { onPersonChange } from '../sync/scope';

type SettingsOut = components['schemas']['SettingsOut'];
export type SyncedKey = 'quick_rail' | 'favorites' | 'home_layout' | 'nudges';
/** What the server keeps for `K`, as `prefs_saved` sends it. */
export type ServerValue<K extends SyncedKey> = NonNullable<SettingsOut[K]>['value'];
interface Entry {
  value: unknown;
  updated_at: string;
}

const stampKey = (kv: string): string => `${kv}.at`;

/** The moment of this device's copy; null when there is none or it is from before the sync. */
export async function readStamp(kv: string): Promise<string | null> {
  const at = await kvGet<unknown>(stampKey(kv)).catch(() => undefined);
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
}

/** Whether the server's moment is newer than the copy's. */
export const isNewer = (server: string, mine: string | null): boolean => mine === null || Date.parse(server) > Date.parse(mine);

/** The moment of a change: now, and never at or before the copy it changes (a clock that went back). */
export function stampOf(mine: string | null): string {
  const after = mine === null ? 0 : Date.parse(mine) + 1;
  return new Date(Math.max(Date.now(), after)).toISOString();
}

/** Keeps `local` and its moment on the device of the person the ticket names. */
export function keepCopy(kv: string, local: unknown, at: string, ticket: ScopeTicket): void {
  void kvSetFor(kv, local, ticket).catch(() => undefined);
  void kvSetFor(stampKey(kv), at, ticket).catch(() => undefined);
}

/** A change of the person: kept on the device with its moment, and queued for the server. */
export function keepChange<K extends SyncedKey>(kv: string, key: K, local: unknown, value: ServerValue<K>, at: string, ticket: ScopeTicket): void {
  keepCopy(kv, local, at, ticket);
  // the queue is the signed-in person's: a page that follows another person sends nothing of this one
  if (!ticketHolds(ticket)) return;
  void enqueue('prefs_saved', { key, value } as Record<string, unknown>, new Date(at))
    .then(() => scheduleFlush())
    .catch(() => undefined);
}

const adopters = new Map<SyncedKey, (entry: Entry, ticket: ScopeTicket) => void>();
/** The last answer of the server, for a store whose page loads after it (the home page is lazy). */
let last: { data: SettingsOut; ticket: ScopeTicket } | null = null;
onPersonChange(() => {
  last = null;
});

function offer(key: SyncedKey, data: SettingsOut, ticket: ScopeTicket): void {
  const entry = data[key];
  const adopt = adopters.get(key);
  if (adopt !== undefined && entry !== null && entry !== undefined) adopt(entry, ticket);
}

/** A store's way to weigh the server's value of `key` against its own copy; the last answer is weighed at once. */
export function onServerValue(key: SyncedKey, adopt: (entry: Entry, ticket: ScopeTicket) => void): void {
  adopters.set(key, adopt);
  if (last !== null && ticketHolds(last.ticket)) offer(key, last.data, last.ticket);
}

/** The settings as the server answered them, in the scope they were read in: each store takes the newer. */
export function applySynced(data: SettingsOut, ticket: ScopeTicket): void {
  last = { data, ticket };
  for (const key of adopters.keys()) offer(key, data, ticket);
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
}

/** One person's synced value in memory: the device copy first, then the newer of it and the server's. Back
 *  to the fallback on every change of person, and the next person's copy is read for them. */
export function syncedStore<K extends SyncedKey, T>(spec: SyncedSpec<K, T>): SyncedStore<T> {
  let current = spec.fallback();
  let stamp: string | null = null;
  let loaded = false;
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const publish = (): void => {
    for (const listener of [...listeners]) listener();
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

  onServerValue(spec.key, (entry, ticket) => {
    void restore().then(() => {
      if (!ticketHolds(ticket) || !isNewer(entry.updated_at, stamp)) return;
      current = spec.fromServer(entry.value as ServerValue<K>, current);
      stamp = entry.updated_at;
      keepCopy(spec.kv, current, stamp, ticket);
      publish();
    });
  });

  onPersonChange(() => {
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
    keepChange(spec.kv, spec.key, next, spec.toServer(next), stamp, ticket);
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

  return { get: () => current, restore, update, use };
}
