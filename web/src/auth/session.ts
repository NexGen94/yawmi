// Who is signed in, and the Yawmi session itself. Part of the first load (the guard asks who is
// signed in on a cold start); nothing here loads Supabase.
//
// A Yawmi session is the same whichever way it was made, by a pairing code (POST /v1/devices/pair)
// or by an account (POST /v1/auth/session): the access token in memory, the refresh token in an
// HttpOnly cookie, and the device id and name in `kv`. `establishSession` is that one shape. When
// the token names a user, the person's own database is chosen first (`adoptUser`), so the device
// record lands in it.

import { authedFetch, sessionTimeouts, setAccessToken, setLastDeviceId, tokenUser, Unauthorized } from '../api/auth';
import type { components } from '../api/schema';
import { kvSet } from '../data/cache';
import { DRAFT_PREFIX, draftKeys } from '../data/drafts';
import { deleteDatabase, moveStores } from '../sync/outbox';
import { LEGACY_DB, setCurrentUser, storedUser, userDbName, userFromToken } from '../sync/scope';

export type Me = components['schemas']['Me'];

/** Someone else became signed in here (in this tab or another) while an operation was under way:
 *  it stopped before moving or deleting anything. `message` is Arabic. */
export class SessionChanged extends Error {
  constructor() {
    super('تغيّر الحساب المفتوح على هذا المتصفح أثناء الدخول. إعادة المحاولة متاحة.');
    this.name = 'SessionChanged';
  }
}

/** The stored person must still be `id` (another tab may have changed it): otherwise stop before
 *  anything is moved or deleted (re-review 2, S-4). Unreadable storage leaves the tab's own view. */
function stillStoredAs(id: string): void {
  const stored = storedUser();
  if (stored !== undefined && stored !== id) throw new SessionChanged();
}

const DEVICE_ID_KEY = 'device_id';
const DEVICE_NAME_KEY = 'device_name';
const ME_URL = '/v1/me';

/** How this browser is listed among the person's devices: «متصفح الحاسوب» from 900px, else «متصفح الجوال». */
export function browserDeviceName(): string {
  const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 900 : true;
  return isDesktop ? 'متصفح الحاسوب' : 'متصفح الجوال';
}

/**
 * Make `me` the person this browser works for. Their own database is used from now on. When they
 * are the owner, whatever the browser kept from before accounts (the unscoped database: unsent
 * events, refused events, saved copies, kv) moves into it; nobody else ever receives it. `carryFrom`
 * also moves the unsent and refused events of another account of the same person (the account that
 * just claimed the owner's data).
 */
export async function adoptUser(me: Pick<Me, 'id' | 'is_owner'>, options: { carryFrom?: string | null } = {}): Promise<void> {
  setCurrentUser(me.id);
  const own = userDbName(me.id);
  if (me.is_owner) {
    stillStoredAs(me.id);
    await moveStores(LEGACY_DB, own, ['outbox', 'quarantine', 'cache', 'kv']);
    stillStoredAs(me.id);
    // The journal drafts of that time go to the owner too, by the same rule (re-review S-B).
    moveDrafts(DRAFT_PREFIX, `${DRAFT_PREFIX}u.${me.id}.`, (rest) => rest.startsWith('day.'));
  }
  const from = options.carryFrom;
  if (from && from !== me.id) {
    stillStoredAs(me.id);
    await moveStores(userDbName(from), own, ['outbox', 'quarantine']);
    stillStoredAs(me.id);
    // That account is gone from this browser (security review of PR 75, S6): its saved copies and
    // device record go with its database; its unsent drafts become the owner's.
    await deleteDatabase(userDbName(from));
    moveDrafts(`${DRAFT_PREFIX}u.${from}.`, `${DRAFT_PREFIX}u.${me.id}.`);
  }
}

/** Move the drafts under `from` to `to` (a key `to` already has wins), keeping what follows the
 *  prefix; `only` picks which of them. Storage that refuses leaves a draft where it was. */
function moveDrafts(from: string, to: string, only: (rest: string) => boolean = () => true): void {
  for (const key of draftKeys(from)) {
    const rest = key.slice(from.length);
    if (!only(rest)) continue;
    try {
      const value = localStorage.getItem(key);
      const target = `${to}${rest}`;
      if (value !== null && localStorage.getItem(target) === null) localStorage.setItem(target, value);
      localStorage.removeItem(key);
    } catch {
      // storage refused: the draft stays where it was
    }
  }
}

/** Asks the server who the session belongs to and adopts that person. Throws `Unauthorized`
 *  (no session), a `TypeError` (no connection) or an `Error` with the status. */
export async function identify(): Promise<Me> {
  const res = await authedFetch(ME_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(sessionTimeouts.pairMs) });
  if (!res.ok) throw new Error(`${ME_URL}: HTTP ${res.status}`);
  const me = (await res.json()) as Me;
  if (typeof me?.id !== 'string') throw new Error(`${ME_URL}: unexpected body`);
  await adoptUser(me);
  return me;
}

/** The signed-in person, or null when there is no session. A failed connection is thrown, not
 *  taken for a missing session: offline, the app keeps working from what it saved. */
export async function getSession(): Promise<Me | null> {
  try {
    return await identify();
  } catch (error) {
    if (error instanceof Unauthorized) return null;
    throw error;
  }
}

export interface NewSession {
  /** The access token of the answer. Absent when it is already in memory (`pair` put it there). */
  token?: string;
  deviceId: string | null;
  deviceName: string;
  /** Another account of the same person whose unsent events go along (the owner claim). */
  carryFrom?: string | null;
}

/**
 * Store a new Yawmi session exactly as pairing always has: the token in memory, the device id for
 * this tab, then the device id and name in kv, in the person's own database when the token names
 * them (`identify` chooses it first). Asks the browser to keep this site's storage (the outbox lives
 * in IndexedDB); `pair` already did for a pairing. Resolves with the person, or null for a token
 * from before accounts.
 */
export async function establishSession(session: NewSession): Promise<Me | null> {
  // The person's scope comes first, in the same tick as the token: there is no moment when the
  // new token is live against the previous person's queue (security review of PR 75).
  const named = userFromToken(session.token ?? null) ?? tokenUser();
  if (named !== null) setCurrentUser(named);
  if (session.token !== undefined) setAccessToken(session.token);
  setLastDeviceId(session.deviceId);
  let me: Me | null = null;
  if (tokenUser() !== null) {
    me = await identify();
    if (session.carryFrom) await adoptUser(me, { carryFrom: session.carryFrom });
  }
  if (session.deviceId) await kvSet(DEVICE_ID_KEY, session.deviceId);
  await kvSet(DEVICE_NAME_KEY, session.deviceName);
  if (session.token !== undefined) {
    // Not awaited: some browsers prompt, and the sign-in must not wait on that. A refusal is fine.
    try {
      void navigator.storage?.persist?.()?.catch(() => undefined);
    } catch {
      // no storage API in this environment
    }
  }
  return me;
}
