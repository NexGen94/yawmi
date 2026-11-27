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
//   old `yawmi` data stays untouched until its owner signs in (`adoptUser` in auth/session.ts).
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

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage refused: the copy in memory holds for this visit
  }
}

function validId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  return UUID.test(id) ? id : null;
}

let current: string | null = null;
let scoped = false;

/** Reads the stored state again (at start, and in tests after clearing storage). */
export function loadScope(): void {
  current = validId(read(USER_KEY));
  scoped = current !== null || read(SCOPED_KEY) === '1';
}

loadScope();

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
  return current !== null || !scoped;
}

/** Sets the signed-in person (null: signed out). An id that is not a UUID is refused. */
export function setCurrentUser(id: string | null): void {
  const next = id === null ? null : validId(id);
  if (id !== null && next === null) throw new Error('setCurrentUser: not a user id');
  if (next === current) return;
  current = next;
  if (next !== null) {
    scoped = true;
    write(SCOPED_KEY, '1');
  }
  write(USER_KEY, next);
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // a broken listener must not stop the switch
    }
  }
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
