// The preferences a person's devices share (V2-P8): the favorites, the home layout and the
// smart nudges (the quick rail left in D-171; the server still has its field, and nothing reads or writes it). Each store shows this device's copy at once (the `kv` store of the person's own database,
// as the digits are) and never waits for the network. A change the person makes is stamped with its moment,
// kept on the device with that stamp (`<kv key>.at`), and queued for the server as a `prefs_saved` event
// (sync/outbox.ts), so it survives a dropped connection. The server keeps the newest change of each key and
// `GET /v1/settings` returns it with its moment; the settings reading hands it to `synced-merge.ts`, and a
// store takes it only when it is newer than its own copy. A copy kept before the sync has no stamp: any
// value of the server is newer. Only a change of the person stamps and queues: a value read or adopted
// never does, so a device that was away cannot put its old copy over a newer one.

import type { components } from '../api/schema';
import { kvGet, kvSetManyFor, mayAct, type ScopeTicket, ticketHolds } from '../data/cache';
import { enqueue, scheduleFlush, ScopeHeldError } from '../sync/outbox';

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
