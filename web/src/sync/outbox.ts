// Offline outbox: every event is written to IndexedDB first and removed only after the server
// has acknowledged it, so a dropped connection or a closed app loses nothing. Resending is safe
// because the server treats an event id it already has as a duplicate (ON CONFLICT (id) DO NOTHING).
//
// The server refuses a whole batch (422) when one event in it is bad, naming the event's index in
// `errors[].loc`. Such an event is moved to a separate `quarantine` store, never dropped, so the
// events around it can still go. `quarantined()` counts them, `listQuarantined()` shows them and
// `requeue(id)` puts one back (a refusal can be the server's, e.g. a type it does not know yet).
//
// A revoked device keeps nothing unsent (`cutUnsent`, V2-F7): the wipe is decided for one database and one
// session (its device id, read when the revoke is decided), and runs under the transition lock. In one transaction
// it does nothing if a later session holds that database (another device id stored), or clears everything unsent
// and leaves a cut naming the revoked session. Every writer of unsent content (`enqueue`, `keepUnsent`) reads the
// cut in the transaction of its own write and refuses while the revoked session (or no session) is stored: a write
// another tab began before the wipe and that lands after it included. A new session (`establishSession`) ends it.

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';

import { authedFetchAs, UserChanged } from '../api/auth';
import type { components } from '../api/schema';
import { getTimeZone } from '../lib/calendar';
import { ifFree, LockTimeout, withLock } from '../lib/locks';
import { isAbortOrTimeout } from '../lib/timeout';
import { canFlush, currentUser, dbName, onPersonChange, onScopeChange, scopeGeneration, scopeHeld, syncScope } from './scope';
import { uuidv7 } from './uuidv7';

type Schemas = components['schemas'];

/** 1: `outbox`. 2: adds `quarantine`. 3: adds `cache` and `kv`. */
const DB_VERSION = 3;
const STORE = 'outbox';
const QUARANTINE = 'quarantine';
const KV = 'kv';
/** The `kv` key of the cut a revoked session's wipe leaves (`cutUnsent`): `{ device }`. */
export const UNSENT_CUT_KEY = 'unsent-cut';
/** The `kv` key under which auth/session.ts keeps the device id the server gave the session in force. */
const DEVICE_KEY = 'device_id';
const EVENTS_URL = '/v1/events';
/** `EventBatch.events` has `maxItems: 100` (D-119); a longer batch is refused as a whole. */
const MAX_BATCH = 100;
/** Cross-tab lock name: one tab at a time reads, sends and deletes queued events. */
const FLUSH_LOCK = 'yawmi-outbox-flush';

/**
 * Bounds on a flush, in milliseconds. Each batch request is bounded because the drain runs under
 * the cross-tab lock (100 events fit in well under that on a live connection). A tab that waits
 * longer than `lockWaitMs` for another tab's flush gives up and reports nothing sent: the holder is
 * sending (or stuck), and the next trigger tries again. Mutable for tests only.
 */
export const flushTimeouts = { requestMs: 30_000, lockWaitMs: 30_000 };

/**
 * How long the upgrade may stay blocked by another tab's open connection before `openDb` gives up
 * and asks for a reload. A live old tab closes on `versionchange` at once (`blocking` below); one
 * that is suspended or frozen does not. Mutable for tests only.
 */
export const dbTimeouts = { blockedGraceMs: 5_000 };

/** The event types the server accepts: the `EventIn.type` enum of the generated schema. */
export type EventType = Schemas['EventIn']['type'];

/** The server requires a JSON object; the fields it expects depend on the type and are its to check. */
export type EventPayload = Schemas['EventIn']['payload'];

/** A queued event is exactly what `POST /v1/events` takes for one event. */
export type OutboxEvent = Schemas['EventIn'];

/** A refused event, kept with the reasons the server gave (`loc` still names its index in that batch). */
export type QuarantinedEvent = OutboxEvent & {
  errors: Schemas['ValidationErrorItem'][];
  quarantined_at: string;
};

// The runtime list `enqueue` checks against. `satisfies` ties it to the generated type: a type the
// server adds or drops fails the typecheck until it is mirrored here, and tests/outbox.test.ts
// compares the list (and its order) with openapi/openapi.json itself.
const EVENT_TYPE_SET = {
  habit_logged: true,
  habit_skipped: true,
  habit_vacation: true,
  day_closed: true,
  focus_started: true,
  focus_ended: true,
  breath_ended: true,
  mood_logged: true,
  confounder_tagged: true,
  app_opened: true,
  journal_saved: true,
  goal_task_set: true,
  task_saved: true,
  meditation_ended: true,
  prefs_saved: true,
} as const satisfies Record<EventType, true>;

/**
 * The closed set of event types the server accepts. The server rejects a whole batch with a 422 if
 * one event has any other type, so an unknown type is refused here, before it can reach the queue.
 */
export const EVENT_TYPES: readonly EventType[] = Object.freeze(Object.keys(EVENT_TYPE_SET) as EventType[]);

/** `flush` result. `offline` is true only when a request was attempted and the network failed or timed out. */
export interface FlushResult {
  sent: number;
  offline: boolean;
  /** Events the server refused by index during this flush and that were moved to quarantine. */
  quarantined: number;
}

/** What a flush had done before it was interrupted (see `flushedBefore`). */
export interface FlushProgress {
  sent: number;
  quarantined: number;
}

/** `enqueue` refused the event: an unknown type or a payload that is not a plain object. Nothing was stored. */
export class InvalidEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEventError';
  }
}

/**
 * `enqueue` refused the event: the page on screen belongs to a person who is no longer in force here
 * (another tab changed the person and this page follows it by a reload, SEC-5 round 6). Its content is
 * theirs, not the next person's. Nothing was stored; callers show the failure they show for any save
 * that did not happen.
 */
export class ScopeHeldError extends Error {
  constructor() {
    super('the page belongs to a person who is no longer in force here');
    this.name = 'ScopeHeldError';
  }
}

/**
 * Keeps the console quiet for a `ScopeHeldError` that nobody caught (SEC-7 R5): callers queue events with no
 * failure text of their own, and the page that threw it is reloaded by `auth/tabs.ts` a moment later. It stops
 * the default report of that error alone; every other rejection is reported as before. Returns the remover.
 */
export function ignoreHeldRejections(): () => void {
  const onRejection = (event: PromiseRejectionEvent): void => {
    if (event.reason instanceof ScopeHeldError) event.preventDefault();
  };
  window.addEventListener('unhandledrejection', onRejection);
  return () => window.removeEventListener('unhandledrejection', onRejection);
}

/**
 * The server refused a batch and nothing in its answer says which event is at fault: any status
 * other than 200 or 422, or a 422 without an index inside the batch. The events stay queued, the
 * flush stops, and the next trigger tries again.
 */
export class BatchRejected extends Error {
  readonly status: number;
  /** The `errors` of a 422 answer, when it had any. */
  readonly errors: Schemas['ValidationErrorItem'][];

  constructor(status: number, errors: Schemas['ValidationErrorItem'][] = []) {
    super(`events rejected: HTTP ${status}`);
    this.name = 'BatchRejected';
    this.status = status;
    this.errors = errors;
  }
}

/**
 * The outbox database cannot be opened by this copy of the app; the shell should ask for a reload.
 * `version`: the stored database is newer than this code (a newer app version already ran here).
 * `blocked`: the upgrade waited more than `dbTimeouts.blockedGraceMs` for another tab to close.
 */
export class DatabaseNeedsReload extends Error {
  readonly reason: 'version' | 'blocked';

  constructor(reason: 'version' | 'blocked', options?: ErrorOptions) {
    super(`outbox database: reload needed (${reason})`, options);
    this.name = 'DatabaseNeedsReload';
    this.reason = reason;
  }
}

export interface CacheEntry<T = unknown> {
  value: T;
  savedAt: string;
}

export interface YawmiDB extends DBSchema {
  outbox: { key: string; value: OutboxEvent };
  quarantine: { key: string; value: QuarantinedEvent };
  cache: { key: string; value: CacheEntry };
  kv: { key: string; value: unknown };
}

/** How a batch is sent. `asUser` is the person whose queue it is, null for the unscoped queue of the
 *  time before accounts; the default send refuses a token of anyone else (`authedFetchAs`). */
export type SendFn = (input: string, init: RequestInit, asUser: string | null) => Promise<Response>;

/** The default send: the token must name the owner of the queue. */
export const sendAs: SendFn = (input, init, asUser) => authedFetchAs(asUser, input, init);

/** The body size under which the browser lets a `keepalive` request go: 64 KiB across the requests
 *  that are in flight, and a request above it is refused outright. A little less, for what else may
 *  be in flight at the same moment. */
export const KEEPALIVE_LIMIT_BYTES = 60 * 1024;

/**
 * The send of a flush made as the page goes away (`pagehide`, or the page turning hidden): the
 * request carries `keepalive`, so the browser finishes it after the page is gone and a log made just
 * before the phone is locked still reaches the server (R-handover M-6). A batch above the limit goes
 * as a plain request, as before: it may be cut off, and then the events stay queued for the next launch.
 */
export const sendLeaving: SendFn = (input, init, asUser) => {
  const size = typeof init.body === 'string' ? new TextEncoder().encode(init.body).length : Number.POSITIVE_INFINITY;
  return authedFetchAs(asUser, input, size <= KEEPALIVE_LIMIT_BYTES ? { ...init, keepalive: true } : init);
};

let dbPromise: Promise<IDBPDatabase<YawmiDB>> | null = null;
/** The name `dbPromise` was opened for: the scope may have moved on since (scope.ts). */
let openName: string | null = null;
let wasBlocked = false;

/** The millisecond timestamp inside a UUIDv7, or NaN if `id` does not look like one. */
const idTime = (id: string): number => Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);

/** The cut of a revoked session's wipe: the device id of that session (null: it had none). */
interface UnsentCut {
  device: string | null;
}

const asDevice = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const asCut = (value: unknown): UnsentCut | null =>
  typeof value === 'object' && value !== null && 'device' in value ? { device: asDevice((value as UnsentCut).device) } : null;

/** The `kv` store, in the transaction of a write. */
interface KvAccess {
  get(key: string): Promise<unknown>;
}

/**
 * Whether the cut in `kv` refuses a write of unsent content, read in the transaction of that write. The device id
 * stored now names the session in force: the revoked one's is refused, and so is none (the wipe removed it and no
 * session has begun since); another one is a later session, which writes. `establishSession` removes the cut.
 */
async function cutRefuses(kv: KvAccess): Promise<boolean> {
  const cut = asCut(await kv.get(UNSENT_CUT_KEY));
  if (cut === null) return false;
  const device = asDevice(await kv.get(DEVICE_KEY));
  return device === null || device === cut.device;
}

// Ids are the queue order, so the next id must never sort before one already issued.
let lastIdTime = 0;

/** Start the id clock from the newest queued id, so a reload (and a clock set back) keeps FIFO. */
async function seedIdClock(db: IDBPDatabase<YawmiDB>): Promise<void> {
  const cursor = await db.transaction(STORE).store.openCursor(null, 'prev');
  const newest = cursor ? idTime(cursor.key) : Number.NaN;
  if (Number.isFinite(newest)) lastIdTime = Math.max(lastIdTime, newest);
}

/** The stores of every version: the same in each person's database and in the unscoped one. */
function upgradeDb(db: IDBPDatabase<YawmiDB>, oldVersion: number): void {
  if (oldVersion < 1) db.createObjectStore(STORE, { keyPath: 'id' });
  if (oldVersion < 2) {
    if (!db.objectStoreNames.contains(QUARANTINE)) db.createObjectStore(QUARANTINE, { keyPath: 'id' });
  }
  if (oldVersion < 3) {
    if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache');
    if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
  }
}

/** Open, upgrade and seed, mapping the two "this copy cannot open it" cases to `DatabaseNeedsReload`. */
function connect(name: string): Promise<IDBPDatabase<YawmiDB>> {
  return new Promise<IDBPDatabase<YawmiDB>>((resolve, reject) => {
    let gaveUp = false;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    const startGraceTimer = () => {
      graceTimer ??= setTimeout(() => {
        gaveUp = true;
        reject(new DatabaseNeedsReload('blocked'));
      }, dbTimeouts.blockedGraceMs);
    };

    if (wasBlocked) {
      startGraceTimer();
    }

    openDB<YawmiDB>(name, DB_VERSION, {
      upgrade(db, oldVersion) {
        upgradeDb(db, oldVersion);
      },
      blocked() {
        // Another tab still has the old version open. It usually closes on `versionchange` in a
        // moment; if not, stop waiting so the caller can ask for a reload.
        wasBlocked = true;
        startGraceTimer();
      },
      blocking() {
        // A newer version of the app wants to upgrade: step aside.
        if (openName === name) closeDb();
      },
      terminated() {
        // The browser dropped the connection (Safari does this); open a new one next time.
        if (openName === name) {
          dbPromise = null;
          openName = null;
        }
      },
    }).then(
      async (db) => {
        clearTimeout(graceTimer);
        // The open completed after this call gave up on it: nobody holds the connection, so close it.
        if (gaveUp) {
          db.close();
          return;
        }
        wasBlocked = false;
        try {
          await seedIdClock(db);
          resolve(db);
        } catch (error) {
          db.close();
          reject(error);
        }
      },
      (error: unknown) => {
        clearTimeout(graceTimer);
        const name = (error as { name?: unknown } | null)?.name;
        reject(name === 'VersionError' ? new DatabaseNeedsReload('version', { cause: error }) : error);
      },
    );
  });
}

/**
 * The shared connection to the database of whoever is signed in now (`scope.ts`), opened on first
 * use. Rejects with `DatabaseNeedsReload` when this copy of the app cannot open it (older than the
 * stored database, or the upgrade is blocked by another tab).
 */
export function openDb(): Promise<IDBPDatabase<YawmiDB>> {
  const name = dbName();
  if (dbPromise !== null && openName !== name) closeDb();
  if (dbPromise === null) {
    openName = name;
    const opening: Promise<IDBPDatabase<YawmiDB>> = connect(name).catch((error: unknown) => {
      if (dbPromise === opening) {
        dbPromise = null;
        openName = null;
      }
      throw error;
    });
    dbPromise = opening;
  }
  return dbPromise;
}

/**
 * Opens the database `name` on a connection of its own, runs `work` on it and closes it. It is for a
 * clear whose target must be fixed when it is called: the shared connection follows the scope, which
 * can move while the work runs. It never touches `dbPromise` and never throws.
 *
 * Another tab holding an older version would block the upgrade for as long as it likes, so the whole
 * call resolves after `boundMs` (callers pass `storageLimits.sweepMs`). A connection that opens after
 * that is closed at once and `work` does not run (the same `gaveUp` as `connect`): a late clear must
 * not empty a fresh database of the same person who signed in again meanwhile, and no connection may
 * stay open. The open connection closes on `versionchange`, as `connect` does.
 */
export function withDbNamed(name: string, boundMs: number, work: (db: IDBPDatabase<YawmiDB>) => Promise<unknown>): Promise<void> {
  return new Promise<void>((resolve) => {
    let gaveUp = false;
    const timer = setTimeout(() => {
      gaveUp = true;
      resolve();
    }, boundMs);
    let opening: Promise<IDBPDatabase<YawmiDB>>;
    try {
      opening = openDB<YawmiDB>(name, DB_VERSION, {
        upgrade(db, oldVersion) {
          upgradeDb(db, oldVersion);
        },
        blocking(_current, _blocked, event) {
          (event.target as IDBDatabase | null)?.close();
        },
      });
    } catch {
      // `indexedDB.open` can throw at once (no IndexedDB, or a SecurityError with storage blocked)
      clearTimeout(timer);
      resolve();
      return;
    }
    opening.then(
      async (db) => {
        if (gaveUp) {
          db.close();
          return;
        }
        try {
          await work(db);
        } catch {
          // the sweep is best effort: what it could not clear stays in that database
        } finally {
          db.close();
          clearTimeout(timer);
          resolve();
        }
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

/** Close the shared connection. The data stays; the next call reopens it. */
export function closeDb(): void {
  const closing = dbPromise;
  dbPromise = null;
  openName = null;
  void closing?.then((db) => db.close()).catch(() => undefined);
}

// Another person signed in, or the person signed out: the next use opens their database. A change
// that leaves the same database in use (the unknown-outcome flag opening or closing the lock) keeps
// the connection, so a batch that is out can still delete what the server acknowledged.
onScopeChange(() => {
  if (openName !== null && openName !== dbName()) closeDb();
});

function isPlainObject(value: unknown): value is EventPayload {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const isEventType = (type: unknown): type is EventType =>
  typeof type === 'string' && Object.hasOwn(EVENT_TYPE_SET, type);

/** `kv` values written in the transaction of the event, so a page that goes away keeps both or neither; `holds`
 *  (the writer's scope ticket) is asked right before the transaction, with no `await` between. */
export interface KeptWith {
  kv: Record<string, unknown>;
  holds(): boolean;
}

/**
 * Queue an event. Resolves with its id once it is safely stored. Rejects with `InvalidEventError`,
 * storing nothing, if `type` is not one of `EVENT_TYPES` or `payload` is not a plain object, and with
 * `ScopeHeldError`, storing nothing, if the page is held by another person (see there) or if a revoked
 * session's wipe cut its queue after this call began (`cutUnsent`): the event belongs to that session.
 * `withKv` (when given) is written in the same transaction, and a ticket that no longer holds stores nothing.
 */
export async function enqueue(type: EventType, payload: EventPayload, occurredAt: Date = new Date(), withKv?: KeptWith): Promise<string> {
  if (!isEventType(type)) throw new InvalidEventError(`unknown event type: ${JSON.stringify(type)}`);
  if (!isPlainObject(payload)) throw new InvalidEventError('event payload must be a plain object');
  // Another tab may have changed the person: the event goes into the queue of whoever is signed in.
  syncScope();
  // ...but not when the page that made it is the previous person's. The page followed another tab to
  // another person (a reload follows): its form content is not the next person's to send. A tab whose own
  // session ended (nobody in force) keeps queueing where it is never sent: owner question 6.
  if (scopeHeld() && currentUser() !== null) throw new ScopeHeldError();
  const occurred_at = occurredAt.toISOString();

  const db = await openDb();
  // Never reuse a millisecond, so that events queued back to back keep the order they were queued in.
  lastIdTime = Math.max(Date.now(), lastIdTime + 1);
  const id = uuidv7(lastIdTime);
  // The cut is read in the transaction of the write: a wipe runs either wholly before it or after it.
  if (withKv !== undefined && !withKv.holds()) throw new ScopeHeldError();
  const tx = db.transaction([STORE, KV], 'readwrite');
  if (await cutRefuses(tx.objectStore(KV))) {
    await tx.done;
    throw new ScopeHeldError();
  }
  const kv = Object.entries(withKv?.kv ?? {}).map(([key, value]) => tx.objectStore(KV).put(value, key));
  await Promise.all([...kv, tx.objectStore(STORE).add({ id, type, payload, occurred_at, tz: getTimeZone() }), tx.done]);
  return id;
}

/**
 * Puts `value` at `key` of `kv`, for unsent content, unless a revoked session's wipe cut it (`cutUnsent`): the cut
 * is read in the transaction of the write. `holds` (the writer's scope ticket) is asked
 * before the database is opened and again right before the transaction, with no `await` between. Resolves
 * whether it was written.
 */
export async function keepUnsent(key: string, value: unknown, holds: () => boolean): Promise<boolean> {
  if (!holds()) return false;
  const db = await openDb();
  if (!holds()) return false;
  const tx = db.transaction(KV, 'readwrite');
  if (await cutRefuses(tx.store)) {
    await tx.done;
    return false;
  }
  await Promise.all([tx.store.put(value, key), tx.done]);
  return true;
}

/** The device id of the session whose data the database `name` holds, read on a connection of its own (bounded
 *  by `boundMs`): what a revoke decided now is about (`cutUnsent`). Null when none is stored; undefined when it
 *  could not be read (not known). */
export async function unsentDevice(name: string, boundMs: number): Promise<string | null | undefined> {
  let device: string | null | undefined;
  await withDbNamed(name, boundMs, async (db) => {
    device = asDevice(await db.get(KV, DEVICE_KEY));
  });
  return device;
}

/**
 * The wipe of a revoked session's unsent content in the database `name`; `device` is that session's device id, read
 * when the revoke was decided (`unsentDevice`; undefined when that read failed: the device id stored now is taken
 * for the revoked session's). Run under the transition lock. In one transaction: if the device id stored now is another (a later session holds the database: the same person signed in again, or this browser
 * signed out), nothing changes and it resolves false; otherwise every event of the outbox and the quarantine and
 * every `kv` value under each of `prefixes` goes, the cut `{ device }` stays for the writers (`cutRefuses`), and it
 * resolves true. `holds` (the scope ticket of the decision) is asked once the database is open, right before the
 * transaction. On a connection of its own (`withDbNamed`, bounded by `boundMs`). Never throws: a failure resolves
 * true, as a wipe that ran.
 */
export async function cutUnsent(
  name: string,
  device: string | null | undefined,
  prefixes: readonly string[],
  boundMs: number,
  holds: () => boolean,
): Promise<boolean> {
  let later = false;
  await withDbNamed(name, boundMs, async (db) => {
    if (!holds()) return;
    const tx = db.transaction([STORE, QUARANTINE, KV], 'readwrite');
    const kv = tx.objectStore(KV);
    const stored = asDevice(await kv.get(DEVICE_KEY));
    if (device !== undefined && stored !== device) {
      later = true;
      await tx.done;
      return;
    }
    const cleared = [tx.objectStore(STORE).clear(), tx.objectStore(QUARANTINE).clear()];
    const notes = prefixes.map((prefix) => kv.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`)));
    await Promise.all([...cleared, ...notes, kv.put({ device: stored } satisfies UnsentCut, UNSENT_CUT_KEY), tx.done]);
  });
  if (!later) changed();
  return !later;
}

/** How many events are waiting to be sent. */
export async function pending(): Promise<number> {
  return (await openDb()).count(STORE);
}

/** The queued events, oldest first. */
export async function listPending(): Promise<OutboxEvent[]> {
  return (await openDb()).getAll(STORE);
}

/**
 * What a take-back did to one event: `taken` out of the outbox before it was sent; `gone`, not in this
 * person's queue (sent, part of a batch that is out, or never queued); `busy`, left in the queue because
 * another tab was sending (it may go any moment: ask again in a moment, it is not known to be sent).
 */
export type TakeBack = 'taken' | 'gone' | 'busy';

// The take-backs of this tab, one after another: two at once would each try the flush lock, and the
// one that found it held by the other would refuse (V3-06 cleanup round).
let takingBack: Promise<unknown> = Promise.resolve();

/**
 * Take events back out of the outbox before they are sent, all under one hold of the flush lock (so
 * a rest day's logs come back together, or none does while another tab sends).
 */
export function takeBackAll(ids: readonly string[]): Promise<Map<string, TakeBack>> {
  const run = takingBack.then(() => takeBackNow(ids));
  takingBack = run.catch(() => undefined);
  return run;
}

/**
 * Discard an event from the outbox before it was sent.
 * Resolves true if it was found and deleted, false if it had already been sent (or does not exist), or
 * if another tab is sending (`takeBackAll` tells the two apart).
 */
export async function discard(id: string): Promise<boolean> {
  return (await takeBackAll([id])).get(id) === 'taken';
}

async function takeBackNow(ids: readonly string[]): Promise<Map<string, TakeBack>> {
  const out = new Map<string, TakeBack>(ids.map((id) => [id, 'gone']));
  // A held page (it followed another tab to another person) takes nothing out of that person's outbox,
  // as it queues nothing into it (`enqueue`): an «تراجع» left on screen is refused (isolation review).
  if (scopeHeld() && currentUser() !== null) return out;
  // Part of a batch that is out: the server may be applying it now, so it cannot be taken back here.
  const open = ids.filter((id) => !sendingIds.has(id));
  if (open.length === 0) return out;
  // This tab holds the flush lock (it sends another batch): no other tab can send meanwhile.
  if (draining) return deleteQueued(open, out);
  // Another tab may be sending (V3-06 review round 2): take the rows out only while holding the flush
  // lock, so no send can read them in between; while any tab holds the lock, they stay («busy»). The
  // person is fixed now: if it changed before the lock was granted, nothing is taken (isolation review).
  const owner = dbName();
  const outcome = await ifFree(FLUSH_LOCK, async () => (dbName() === owner ? deleteQueued(open, out) : out));
  if (outcome.ran === 'busy') for (const id of open) out.set(id, 'busy');
  return out;
}

async function deleteQueued(ids: readonly string[], out: Map<string, TakeBack>): Promise<Map<string, TakeBack>> {
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  for (const id of ids) {
    const existing = await tx.store.get(id);
    // a send of this tab may have read it meanwhile (isolation review): it is out, not taken
    if (existing === undefined || sendingIds.has(id)) continue;
    await tx.store.delete(id);
    out.set(id, 'taken');
  }
  await tx.done;
  return out;
}

/** Clear all queued events from the outbox. */
export async function clearOutbox(): Promise<void> {
  const db = await openDb();
  await db.clear(STORE);
}

/** Clear all quarantined events. */
export async function clearQuarantine(): Promise<void> {
  const db = await openDb();
  await db.clear(QUARANTINE);
  changed();
}

// Who wants to know when the quarantine or the last flush's refusal changed (the shell's notice,
// R-handover M-6: outside /day a refused event was silent).
const listeners = new Set<() => void>();
let refusedBatch: BatchRejected | null = null;

/** Calls `listener` after the quarantine changes and after a flush ends. Returns the unsubscribe. */
export function onOutboxChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function changed(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // a broken listener must not break the outbox
    }
  }
}

/** The refusal of the last flush (a batch answered with neither 200 nor 422), or null once a flush
 *  got through or found nothing to send. The events of that batch are still queued. */
export function lastRefusal(): BatchRejected | null {
  return refusedBatch;
}

// The refusal is about one person's queue: B is not told, until their own first clean flush, that a
// batch of A's was refused (SEC-5 round 4). Every change of person, in every tab, clears it.
onPersonChange(() => {
  if (refusedBatch === null) return;
  refusedBatch = null;
  changed();
});

let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** Schedule a flush after delayMs (default 5000ms), resetting any previously scheduled flush. */
export function scheduleFlush(delayMs = 5000, sendFn: SendFn = sendAs): void {
  if (flushTimer !== null) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush(100, sendFn).catch(() => undefined);
  }, delayMs);
}

/** How many events the server refused and that were set aside. They are kept, never sent again automatically. */
export async function quarantined(): Promise<number> {
  return (await openDb()).count(QUARANTINE);
}

/** The quarantined events, oldest first, each with the reasons the server gave. */
export async function listQuarantined(): Promise<QuarantinedEvent[]> {
  return (await openDb()).getAll(QUARANTINE);
}

/**
 * The events not taken by the server yet: the queued ones, then the quarantined ones, read in one
 * transaction, so an event moved between the two stores meanwhile (`requeue`, a flush) is in exactly one.
 */
export async function listUnsent(): Promise<OutboxEvent[]> {
  const tx = (await openDb()).transaction([STORE, QUARANTINE], 'readonly');
  const [queued, held] = await Promise.all([tx.objectStore(STORE).getAll(), tx.objectStore(QUARANTINE).getAll(), tx.done]);
  return [...queued, ...held];
}

/**
 * Put a quarantined event back in the queue under its own id, without the quarantine fields; the
 * next flush sends it. Reusing the id is safe: the server stored nothing from the refused batch.
 * Resolves false, changing nothing, when no quarantined event has that id.
 */
export async function requeue(id: string): Promise<boolean> {
  const db = await openDb();
  const tx = db.transaction([STORE, QUARANTINE], 'readwrite');
  const held = await tx.objectStore(QUARANTINE).get(id);
  if (held === undefined) {
    await tx.done;
    return false;
  }
  const { errors: _errors, quarantined_at: _at, ...event } = held;
  await tx.objectStore(STORE).put(event);
  await tx.objectStore(QUARANTINE).delete(id);
  await tx.done;
  changed();
  return true;
}

function isErrorItem(value: unknown): value is Schemas['ValidationErrorItem'] {
  const item = value as { loc?: unknown; type?: unknown } | null;
  return (
    typeof item === 'object' &&
    item !== null &&
    Array.isArray(item.loc) &&
    item.loc.every((part) => typeof part === 'string' || typeof part === 'number') &&
    typeof item.type === 'string'
  );
}

/** The `errors` of the server's 422 body (`ValidationErrorBody`), or none when it has another shape. */
async function readErrors(res: Response): Promise<Schemas['ValidationErrorItem'][]> {
  try {
    const body = (await res.json()) as { errors?: unknown } | null;
    return Array.isArray(body?.errors) ? body.errors.filter(isErrorItem) : [];
  } catch {
    return [];
  }
}

/** The batch index an error names (`loc` = `['body', 'events', i, ...]`), or null if it names none. */
function indexOf(error: Schemas['ValidationErrorItem'], size: number): number | null {
  const [where, field, index] = error.loc;
  if (where !== 'body' || field !== 'events' || typeof index !== 'number') return null;
  return Number.isInteger(index) && index >= 0 && index < size ? index : null;
}

type Step =
  | { kind: 'empty' }
  | { kind: 'offline' }
  /** The person signed in now is not the one whose queue this is: nothing more goes. */
  | { kind: 'stopped' }
  | { kind: 'sent'; count: number }
  | { kind: 'quarantined'; count: number };

/** Move the events the server named to quarantine, in one transaction with their removal from the queue. */
async function quarantine(
  db: IDBPDatabase<YawmiDB>,
  events: OutboxEvent[],
  blamed: Map<number, Schemas['ValidationErrorItem'][]>,
): Promise<void> {
  const quarantined_at = new Date().toISOString();
  const tx = db.transaction([STORE, QUARANTINE], 'readwrite');
  for (const [index, errors] of blamed) {
    const event = events[index] as OutboxEvent;
    // Only an event still queued: a revoked session's wipe (`cutUnsent`) or a discard may have removed it while
    // the batch was out, and the copy in memory must not bring it back.
    if ((await tx.objectStore(STORE).getKey(event.id)) === undefined) continue;
    void tx.objectStore(QUARANTINE).put({ ...event, errors, quarantined_at });
    void tx.objectStore(STORE).delete(event.id);
  }
  await tx.done;
  changed();
}

/** POST one batch as `asUser`. Null when the network failed or no answer came in time, `stopped`
 *  when the token in memory belongs to someone else (the events stay queued either way). */
async function post(events: OutboxEvent[], send: SendFn, asUser: string | null): Promise<Response | null | 'stopped'> {
  const body: Schemas['EventBatch'] = { events };
  try {
    return await send(
      EVENTS_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(flushTimeouts.requestMs),
      },
      asUser,
    );
  } catch (error) {
    if (error instanceof UserChanged) return 'stopped';
    // Offline, the connection dropped, or no answer in time: not an error, everything stays queued
    // for the next trigger. (A timeout is a DOMException, not a TypeError.)
    if (error instanceof TypeError || isAbortOrTimeout(error)) return null;
    throw error;
  }
}

/**
 * A 422: quarantine only what the server pinned on an event of this batch. A refusal that names no
 * event (the batch shape, a proxy's own 422) keeps everything and stops: resending the same batch
 * would only be refused again.
 */
async function quarantineRefused(db: IDBPDatabase<YawmiDB>, events: OutboxEvent[], res: Response): Promise<Step> {
  const errors = await readErrors(res);
  const blamed = new Map<number, Schemas['ValidationErrorItem'][]>();
  for (const error of errors) {
    const index = indexOf(error, events.length);
    if (index !== null) blamed.set(index, [...(blamed.get(index) ?? []), error]);
  }
  if (blamed.size === 0) throw new BatchRejected(422, errors);
  await quarantine(db, events, blamed);
  return { kind: 'quarantined', count: blamed.size };
}

/** Whose queue a drain sends: the database it reads and the person it sends as. */
interface Owner {
  name: string;
  user: string | null;
}

/** Send the oldest `size` events once. Every outcome but `empty`, `offline` and `stopped` removes at
 *  least one event. A drain started for one person's queue stops when the scope moves to another. */
// The ids of the batch this tab has read and not yet settled: a `discard` of one of them refuses, since
// the server may apply it while the row still sits in the store (V3-06 review, MAJOR 1).
const sendingIds = new Set<string>();
// This tab holds the flush lock and drains: a `discard` here needs no lock of its own.
let draining = false;

async function sendBatch(size: number, send: SendFn, owner: Owner): Promise<Step> {
  const db = await openDb();
  if (db.name !== owner.name) return { kind: 'stopped' };
  const events = await db.getAll(STORE, null, size);
  if (events.length === 0) return { kind: 'empty' };
  if (dbName() !== owner.name) return { kind: 'stopped' };
  for (const event of events) sendingIds.add(event.id);
  try {
    return await sendRead(db, events, send, owner);
  } finally {
    for (const event of events) sendingIds.delete(event.id);
  }
}

async function sendRead(db: Awaited<ReturnType<typeof openDb>>, events: OutboxEvent[], send: SendFn, owner: Owner): Promise<Step> {

  const res = await post(events, send, owner.user);
  if (res === 'stopped') return { kind: 'stopped' };
  if (res === null) return { kind: 'offline' };
  if (res.status === 422) return quarantineRefused(db, events, res);

  // Server contract (`post_events` in api/yawmi/routes/events.py): success is exactly HTTP 200
  // with `{accepted, duplicates}`. Anything else keeps the events. Deliberately strict: if the
  // route ever answers 201/202, change this together with the server, or the events would be
  // resent forever (harmless, since duplicates are ignored by id, but wasteful).
  if (res.status !== 200) throw new BatchRejected(res.status);
  // Delete only on an acknowledged answer that parses: a captive portal or proxy can answer 200
  // with something that is not the server's reply.
  let reply: unknown;
  try {
    reply = await res.json();
  } catch (error) {
    if (isAbortOrTimeout(error)) return { kind: 'offline' };
    throw error;
  }
  if (typeof reply !== 'object' || reply === null) throw new Error('events: unexpected response body');

  const tx = db.transaction(STORE, 'readwrite');
  for (const event of events) void tx.store.delete(event.id);
  await tx.done;
  return { kind: 'sent', count: events.length };
}

// What each interrupted flush had done, keyed by the error it rejected with.
const progressOf = new WeakMap<object, FlushProgress>();

/**
 * What a flush that rejected with `error` had already done: events sent (and deleted) and events
 * quarantined before the failure. Zeros for any other error.
 */
export function flushedBefore(error: unknown): FlushProgress {
  const known = typeof error === 'object' && error !== null ? progressOf.get(error) : undefined;
  return known ?? { sent: 0, quarantined: 0 };
}

/** One batch of `drain`; a batch that throws carries what the flush had done before it (`flushedBefore`). */
async function sendNoting(size: number, send: SendFn, owner: Owner, before: FlushProgress): Promise<Step> {
  try {
    return await sendBatch(size, send, owner);
  } catch (error) {
    if (typeof error === 'object' && error !== null) progressOf.set(error, before);
    throw error;
  }
}

/** Send batches until the queue is empty, the network is down, or a batch is refused (thrown). */
async function drain(batch: number, send: SendFn): Promise<FlushResult> {
  const size = Math.min(Math.max(Math.trunc(batch) || 1, 1), MAX_BATCH);
  const owner: Owner = { name: dbName(), user: currentUser() };
  let sent = 0;
  let quarantinedNow = 0;
  // Ends: every pass that goes round again removed at least one event from the queue.
  for (;;) {
    // Whose session is in force may have become unknown while a batch was out (another tab set the
    // flag, issue 81): nothing more goes until it is settled. What is left stays queued.
    syncScope();
    if (!canFlush()) return { sent, offline: false, quarantined: quarantinedNow };
    const step = await sendNoting(size, send, owner, { sent, quarantined: quarantinedNow });
    if (step.kind === 'empty' || step.kind === 'stopped') return { sent, offline: false, quarantined: quarantinedNow };
    if (step.kind === 'offline') return { sent, offline: true, quarantined: quarantinedNow };
    if (step.kind === 'sent') sent += step.count;
    else quarantinedNow += step.count;
  }
}

let inFlight: Promise<FlushResult> | null = null;

/**
 * Send every queued event, oldest first, in requests of up to `batch` events (at most 100). `batch`
 * sizes each request, it does not cap the flush: a large backlog goes out as back-to-back requests
 * in one flush, which ends at the first failure. Each batch is deleted once the server answers 200.
 * An event the server names in a 422 goes to quarantine and the rest are sent. Concurrent callers
 * in a tab share one run and its result; across tabs the run holds a Web Lock, so a second tab
 * waits (at most `flushTimeouts.lockWaitMs`, then resolves with nothing sent) and then finds only
 * what is left.
 *
 * Resolves with how many events were sent and quarantined, and `offline: true` when the network was
 * down or a request timed out. All zeros with `offline: false` means there was nothing to send (or
 * another tab kept the lock). Rejects, keeping the events not yet acknowledged, on `Unauthorized`,
 * `RefreshError`, `BatchRejected`, `DatabaseNeedsReload`, or a 200 that does not parse;
 * `flushedBefore(error)` then tells what had gone out before.
 */
export function flush(batch = 100, send: SendFn = sendAs): Promise<FlushResult> {
  // Another tab may have changed the person: follow it before anything is read or sent.
  syncScope();
  // Nobody is signed in (after accounts): the queues stay with their owners until they sign in.
  if (!canFlush())return Promise.resolve({ sent: 0, offline: false, quarantined: 0 });
  const startedIn = scopeGeneration();
  inFlight ??=withLock(
    FLUSH_LOCK,
    async () => {
      draining = true;
      try {
        return await drain(batch, send);
      } finally {
        draining = false;
      }
    },
    { waitMs: flushTimeouts.lockWaitMs },
  )
    .then(
      (result: FlushResult): FlushResult => {
        if (!result.offline && refusedBatch !== null) {
          refusedBatch = null;
          changed();
        }
        return result;
      },
      (error: unknown): FlushResult => {
        if (error instanceof LockTimeout) return { sent: 0, offline: false, quarantined: 0 };
        // Only while the person who sent the batch is still in force: a refusal that lands after a
        // change of person is about a queue that is no longer this one's.
        if (error instanceof BatchRejected && scopeGeneration() === startedIn) {
          refusedBatch = error;
          changed();
        }
        throw error;
      },
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
