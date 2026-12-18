import { authedFetchAs } from '../api/auth';
import { openDb, withDbNamed } from '../sync/outbox';
import { currentUser, type ScopeTicket, ticketHolds } from '../sync/scope';
import { storageLimits } from './limits';

// A writer that keeps a reply the server gave to a request takes `scopeTicket()` when it starts and
// hands it to `writeCache`, so a reply of someone who is no longer signed in is never kept (SEC-5).
// Writers import these from here, next to the storage they write through. A ticket guards only what
// is kept, never what is sent: `scopeTicket()` follows the stored person first, so a writer that sends a
// person's own content also asks `mayAct()` (the page may belong to someone who left) and sends through
// `scopeFetch()`, which ties the request to the person in force when the work started.
export { mayAct, scopeTicket, ticketHolds, type ScopeTicket } from '../sync/scope';

/**
 * The `fetch` for a request that carries one person's own content (SEC-5): pass it as openapi-fetch's
 * per-request `fetch`. Call it right after `scopeTicket()`, before the first `await`: it names the person
 * in force then. The first send, and the replay after a refresh, go out only while the token in memory
 * names that person (`authedFetchAs`); a refresh that brings another person's token sends nothing, and the
 * request fails with `UserChanged`. Before accounts the person is null, which matches a token without `uid`.
 */
export function scopeFetch(): (request: Request) => Promise<Response> {
  const asUser = currentUser();
  return (request) => authedFetchAs(asUser, request);
}

const CACHE_STORE = 'cache';
const KV_STORE = 'kv';

export interface CacheRecord<T = unknown> {
  value: T;
  savedAt: string;
}

/**
 * Read the last cached response for `key`.
 * Returns `{ value, savedAt }` or `undefined` if none is stored.
 */
export async function readCache<T>(key: string): Promise<{ value: T; savedAt: string } | undefined> {
  const db = await openDb();
  const entry = (await db.get(CACHE_STORE, key)) as CacheRecord<T> | undefined;
  if (!entry) return undefined;
  return { value: entry.value, savedAt: entry.savedAt };
}

/**
 * Puts `value` at `key` of `store` in the scope `ticket` was taken for. Resolves false, writing nothing,
 * when that scope is not the one in force (the person changed, the session ended, another tab signed
 * out). The ticket is checked again once the database is open, and the put is issued in the same
 * synchronous step: no `await` sits between them.
 */
async function putFor(store: typeof CACHE_STORE | typeof KV_STORE, key: string, value: unknown, ticket: ScopeTicket): Promise<boolean> {
  if (!ticketHolds(ticket)) return false;
  const db = await openDb();
  if (!ticketHolds(ticket)) return false;
  await (value === undefined ? db.delete(store, key) : db.put(store, value, key));
  return true;
}

/**
 * Store a response in IndexedDB `cache` with an ISO timestamp (`savedAt`), in the scope `ticket` was
 * taken for. Resolves false, writing nothing, when that scope is not the one in force.
 */
export function writeCache(key: string, value: unknown, ticket: ScopeTicket): Promise<boolean> {
  return putFor(CACHE_STORE, key, { value, savedAt: new Date().toISOString() }, ticket);
}

/**
 * Clear the `cache` store of the database `name`, whoever is signed in now. The target is fixed when
 * this is called (`withDbNamed`), so a change of person while it runs cannot redirect it. Bounded by
 * `storageLimits.sweepMs`; never rejects.
 */
export function clearCacheOf(name: string): Promise<void> {
  return withDbNamed(name, storageLimits.sweepMs, (db) => db.clear(CACHE_STORE));
}

/**
 * Clear all cached records from the `cache` store.
 */
export async function clearCache(): Promise<void> {
  const db = await openDb();
  await db.clear(CACHE_STORE);
}

/**
 * Read a value by key from the `kv` store.
 */
export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const value = await db.get(KV_STORE, key);
  return value as T | undefined;
}

/**
 * Set a key-value pair in the `kv` store.
 */
export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  await db.put(KV_STORE, value, key);
}

/**
 * Set a key-value pair in the `kv` store of the scope `ticket` was taken for (SEC-7). Resolves false,
 * writing nothing, when that scope is not the one in force. For a person's own local state written
 * after an `await`; `kvSet` stays for a write made in the same step as its own scope check.
 */
export function kvSetFor(key: string, value: unknown, ticket: ScopeTicket): Promise<boolean> {
  return putFor(KV_STORE, key, value, ticket);
}

/** Puts each value of `entries` at its key of `kv`, in one transaction, in the scope `ticket` was taken for:
 *  all of them or none. Resolves false, writing nothing, when that scope is not the one in force. */
export async function kvSetManyFor(entries: Record<string, unknown>, ticket: ScopeTicket): Promise<boolean> {
  if (!ticketHolds(ticket)) return false;
  const db = await openDb();
  if (!ticketHolds(ticket)) return false;
  const tx = db.transaction(KV_STORE, 'readwrite');
  await Promise.all([...Object.entries(entries).map(([key, value]) => tx.store.put(value, key)), tx.done]);
  return true;
}

/**
 * Delete one key from the `kv` store of the scope `ticket` was taken for. Resolves false, deleting
 * nothing, when that scope is not the one in force (the counterpart of `kvSetFor`).
 */
export function kvDeleteFor(key: string, ticket: ScopeTicket): Promise<boolean> {
  return putFor(KV_STORE, key, undefined, ticket);
}

const startsWith = (prefix: string): IDBKeyRange => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/**
 * The values of every `kv` key that starts with `prefix`, in key order, from the database in force.
 * One key per item lets two tabs of one person each write their own without overwriting the other's.
 */
export async function kvEntries(prefix: string): Promise<unknown[]> {
  const db = await openDb();
  return db.getAll(KV_STORE, startsWith(prefix));
}

/** Delete every `kv` key that starts with `prefix`, in the database in force (a revoked device's unsent notes). */
export async function kvDeletePrefix(prefix: string): Promise<void> {
  const db = await openDb();
  await db.delete(KV_STORE, startsWith(prefix));
}

/**
 * Delete keys from the `kv` store, all in one transaction of the database in force when this is
 * called (`openDb()` is read in the same synchronous step). Several keys are one call so a change of
 * person between two deletes cannot send the second one to another person's database.
 */
export async function kvDelete(...keys: string[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(KV_STORE, 'readwrite');
  await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.done]);
}

/**
 * Clear all keys from the `kv` store.
 */
export async function clearKv(): Promise<void> {
  const db = await openDb();
  await db.clear(KV_STORE);
}
