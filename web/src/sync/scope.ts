// Whose data this browser is working with. Every person who signs in here gets an IndexedDB
// database of their own (`yawmi-user-<id>`): the outbox, the quarantine, the saved copies of the
// server's replies and the small `kv` values all live in it, so one person never reads, and never
// sends, what another left behind (issue #66).
//
// Three states:
// - a user is known: their own database, flushed as them only;
// - nobody has ever signed in on this browser with an account (a device paired before accounts
//   existed): the old unscoped database `yawmi`, used and flushed as before;
// - signed out after accounts: an empty `yawmi-signed-out` database that is never flushed, so the
//   old `yawmi` data stays untouched, and no account ever receives it (W2: nothing adopts it).
//
// The user id and the flag are kept in localStorage (not secret: an id, no token), with a copy in
// memory for a browser that refuses storage.

const USER_KEY = 'yawmi.user';
const SCOPED_KEY = 'yawmi.scoped';

/** The database of the time before accounts. */
export const LEGACY_DB = 'yawmi';
/** The database while nobody is signed in, once accounts are in use here. Never flushed. */
export const SIGNED_OUT_DB = 'yawmi-signed-out';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The database of one person. */
export function userDbName(id: string): string {
  return `yawmi-user-${id}`;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Whether storage took the write. A refusal is not an error here: the copy in memory holds for this visit. */
function write(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function validId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  return UUID.test(id) ? id : null;
}

let current: string | null = null;
/** Bumped on every change of person (security re-review of PR 75, M-B): work decided for one
 *  person checks it before applying anything, so a late cleanup of an old session is a no-op. */
let generation = 0;

/** The number of the current scope; it changes whenever the person does. */
export function scopeGeneration(): number {
  return generation;
}
let scoped = false;

/** The person stored for this browser now (what every tab reads), or undefined when storage
 *  cannot be read. Checked right before data is moved or deleted (re-review 2, S-4). */
export function storedUser(): string | null | undefined {
  try {
    return validId(localStorage.getItem(USER_KEY));
  } catch {
    return undefined;
  }
}

/** Reads the stored state again (at start, and in tests after clearing storage). */
export function loadScope(): void {
  current = validId(read(USER_KEY));
  scoped = current !== null || read(SCOPED_KEY) === '1';
  unresolved = readUnresolved();
  unresolvedInMemoryOnly = false;
}

// The outcome of a change of person is not known (security review of the pairing path): the
// request may have reached the server and the browser cannot tell whose session is in force now.
// Until that is settled, nothing is sent from any queue, in any tab (stored, not only in memory).
const UNRESOLVED_KEY = 'yawmi.unresolved';

/** The person signed in before the change whose outcome is unknown (null: nobody). */
export interface Unresolved {
  previous: string | null;
}

function readUnresolved(): Unresolved | null {
  return parseStoredUnresolved(read(UNRESOLVED_KEY));
}

function parseStoredUnresolved(raw: string | null): Unresolved | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as { previous?: unknown };
    return { previous: value.previous === null ? null : validId(value.previous) };
  } catch {
    return { previous: null };
  }
}

let unresolved: Unresolved | null = null;
/** The flag is held here and nowhere else: storage refused it (a full quota, a private window), or
 *  another tab announced one that storage does not hold. A read of storage that finds nothing must
 *  never clear such a flag (fail closed): only this tab settling it, or the tab that set it saying
 *  it is clear, does. Without this a refused write would open the queue while whose session is in
 *  force is still unknown. */
let unresolvedInMemoryOnly = false;

loadScope();

/** The unsettled change, or null. */
export function sessionUnresolved(): Unresolved | null {
  return unresolved;
}

/** Mark the change of person as unsettled (`previous`), or settled (null). */
export function setSessionUnresolved(value: Unresolved | null): void {
  unresolved = value;
  const stored = write(UNRESOLVED_KEY, value === null ? null : JSON.stringify(value));
  unresolvedInMemoryOnly = value !== null && !stored;
  notify(listeners);
  // The flag belongs to the browser: the other tabs stop sending too (issue 81, case 1).
  try {
    getChannel()?.postMessage({ unresolved: value });
  } catch {
    // a closed channel: the storage event and the next flush still reach the other tabs
  }
}

/** A flag as another tab states it: null, an object, or undefined for anything else (ignored). */
function parseUnresolvedValue(value: unknown): Unresolved | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'object') return undefined;
  const previous = (value as { previous?: unknown }).previous;
  return { previous: previous === null ? null : validId(previous) };
}

/** Another tab set or cleared the flag: follow it here, without writing it or telling the others
 *  again, and tell this tab's page only when it really changed (the locked screen opens or closes).
 *  `stored` says whether storage holds `next`; when it does not, only another explicit clear ends it. */
function applyExternalUnresolved(next: Unresolved | null, stored: boolean): void {
  unresolvedInMemoryOnly = next !== null && !stored;
  if (JSON.stringify(next) === JSON.stringify(unresolved)) return;
  unresolved = next;
  notify(listeners);
}


const listeners = new Set<() => void>();

/** Calls `listener` after the user changes. Returns the unsubscribe. */
export function onScopeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The signed-in person's id, or null. */
export function currentUser(): string | null {
  return current;
}

/** True once any account has signed in on this browser. */
export function isScoped(): boolean {
  return scoped;
}

/** The database the outbox and the cache use now. */
export function dbName(): string {
  if (current !== null) return userDbName(current);
  return scoped ? SIGNED_OUT_DB : LEGACY_DB;
}

/** Whether the queue may be sent now: as a known user, or on a browser from before accounts. */
export function canFlush(): boolean {
  if (unresolved !== null) return false;
  return current !== null || !scoped;
}

function notify<T extends unknown[]>(set: Set<(...args: T) => void>, ...args: T): void {
  for (const listener of [...set]) {
    try {
      listener(...args);
    } catch {
      // a broken listener must not stop the switch
    }
  }
}

// The other tabs of this browser (issue #66): they share the cookie jar and these keys, so a
// sign-in, a sign-out or a change of person in one tab must reach them. BroadcastChannel first;
// the `storage` event (fired in the other tabs by the write of USER_KEY) as the fallback.
const CHANNEL = 'yawmi-user';
let channel: BroadcastChannel | null | undefined;

function getChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    try {
      channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
      // Outside a browser (Node in the tests) an open channel would keep the process alive.
      (channel as { unref?: () => void } | null)?.unref?.();
    } catch {
      channel = null;
    }
  }
  return channel;
}

/** Sets the signed-in person (null: signed out) and tells the other tabs. An id that is not a UUID is refused. */
export function setCurrentUser(id: string | null): void {
  const next = id === null ? null : validId(id);
  if (id !== null && next === null) throw new Error('setCurrentUser: not a user id');
  if (next === current) return;
  current = next;
  generation += 1;
  if (next !== null) {
    scoped = true;
    write(SCOPED_KEY, '1');
  }
  write(USER_KEY, next);
  notify(listeners);
  try {
    getChannel()?.postMessage({ user: next });
  } catch {
    // a closed channel: the storage event still reaches the other tabs
  }
}

const externalListeners = new Set<(user: string | null) => void>();

/** Calls `listener` when another tab changed the person (after this tab's scope already follows). */
export function onExternalUserChange(listener: (user: string | null) => void): () => void {
  externalListeners.add(listener);
  return () => {
    externalListeners.delete(listener);
  };
}

/** Another tab says the person is now `user`: follow it here, without telling the others again. */
function applyExternal(user: unknown): void {
  if (user !== null && validId(user) === null) return;
  const next = user === null ? null : validId(user);
  if (next === current) return;
  current = next;
  generation += 1;
  scoped = scoped || next !== null || read(SCOPED_KEY) === '1';
  notify(listeners);
  notify(externalListeners, next);
}

/**
 * Read the stored person again and follow it when another tab changed it. The flush calls it before
 * every run, so a missed event can never let one person's queue go out under another's scope. A
 * storage that cannot be read changes nothing.
 */
export function syncScope(): void {
  let raw: string | null;
  let flag: string | null;
  try {
    raw = localStorage.getItem(USER_KEY);
    flag = localStorage.getItem(UNRESOLVED_KEY);
  } catch {
    return;
  }
  // The unknown-outcome flag first: whatever is sent or started from here on sees it (issue 81).
  // Storage that reads nothing does not clear a flag it never held (fail closed).
  if (flag !== null || !unresolvedInMemoryOnly) applyExternalUnresolved(parseStoredUnresolved(flag), flag !== null);
  applyExternal(raw === null ? null : raw);
}

/**
 * A refreshed token names `user`. Once accounts are in use here, a token of someone other than the
 * person this tab works for means the browser's session now belongs to them (another tab signed in,
 * the cookie jar is shared): follow it as an external change, so this tab stops showing the
 * previous person's data (security review of PR 75, S2).
 */
export function followTokenUser(user: string | null): void {
  if (!scoped || user === null || user === current) return;
  // Persisted (and told to the other tabs), so the reload that follows starts as that person: a
  // change kept in memory alone would be lost by the reload and found again by the next refresh,
  // reloading for ever (re-review M-B).
  const next = validId(user);
  if (next === null) return;
  setCurrentUser(next);
  notify(externalListeners, next);
}

let watching: (() => void) | null = null;

/** Listen to the other tabs (BroadcastChannel and the `storage` event). Returns the stop. */
export function watchOtherTabs(): () => void {
  if (watching !== null) return watching;
  // The same channel object posts and listens: a channel never receives its own messages, so only
  // the other tabs' changes arrive here.
  const listen = getChannel();
  const onMessage = (event: MessageEvent): void => {
    const data = event.data as { user?: unknown; unresolved?: unknown } | null;
    if (data && 'unresolved' in data) {
      const next = parseUnresolvedValue(data.unresolved);
      if (next !== undefined) applyExternalUnresolved(next, read(UNRESOLVED_KEY) !== null);
    }
    if (data && 'user' in data) applyExternal(data.user);
  };
  const onStorage = (event: StorageEvent): void => {
    if (event.key === USER_KEY) applyExternal(event.newValue);
    // The event states the flag itself: a removal is another tab's explicit clear.
    else if (event.key === UNRESOLVED_KEY) applyExternalUnresolved(parseStoredUnresolved(event.newValue), event.newValue !== null);
    else if (event.key === null) syncScope();
  };
  // A page restored from the back/forward cache missed every event while it was frozen.
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) syncScope();
  };
  listen?.addEventListener('message', onMessage);
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', onPageShow);
  watching = () => {
    listen?.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', onPageShow);
    watching = null;
  };
  return watching;
}

function base64UrlDecode(part: string): string {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** The user a Yawmi access token names (its `uid` claim), or null when it names none. The token is
 *  not verified here (the server does that); this only tells whose queue may go with it. */
export function userFromToken(token: string | null): string | null {
  if (token === null) return null;
  const payload = token.split('.')[1];
  if (payload === undefined || payload === '') return null;
  try {
    return validId((JSON.parse(base64UrlDecode(payload)) as { uid?: unknown } | null)?.uid);
  } catch {
    return null;
  }
}
