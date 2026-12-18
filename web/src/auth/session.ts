// Who is signed in, and the Yawmi session itself. Part of the first load (the guard asks who is
// signed in on a cold start); nothing here loads Supabase.
//
// A Yawmi session is the same whichever way it was made, by a pairing code (POST /v1/auth/pair)
// or by an account (POST /v1/auth/session): the access token in memory, the refresh token in an
// HttpOnly cookie, and the device id and name in `kv`. `establishSession` is that one shape. When
// the token names a user, the person's own database is chosen first (`setCurrentUser`), so the
// device record lands in it. Nothing here moves data between databases (W2): the owner is an
// ordinary user, and their earlier data is linked on the server by the operator.

import { askPersistentStorage, authedFetch, sessionTimeouts, setAccessToken, setLastDeviceId, tokenUser, Unauthorized } from '../api/auth';
import type { components } from '../api/schema';
import { kvDeleteFor, kvSetFor, scopeTicket } from '../data/cache';
import { UNSENT_CUT_KEY } from '../sync/outbox';
import { setCurrentUser, startScope, userFromToken } from '../sync/scope';

export type Me = components['schemas']['Me'];

/** Someone else became signed in here (in this tab or another) while an operation was under way:
 *  it stopped before moving or deleting anything. `message` is Arabic. */
export class SessionChanged extends Error {
  constructor() {
    super('تغيّر الحساب المفتوح على هذا المتصفح أثناء الدخول. إعادة المحاولة متاحة.');
    this.name = 'SessionChanged';
  }
}

const DEVICE_ID_KEY = 'device_id';
const DEVICE_NAME_KEY = 'device_name';
const ME_URL = '/v1/me';

/** How this browser is listed among the person's devices: «متصفح الحاسوب» from 900px, else «متصفح الجوال». */
export function browserDeviceName(): string {
  const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 900 : true;
  return isDesktop ? 'متصفح الحاسوب' : 'متصفح الجوال';
}

/** Asks the server who the session belongs to and makes that person the one this browser works for. Throws `Unauthorized`
 *  (no session), a `TypeError` (no connection) or an `Error` with the status. */
export async function identify(): Promise<Me> {
  const res = await authedFetch(ME_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(sessionTimeouts.pairMs) });
  if (!res.ok) throw new Error(`${ME_URL}: HTTP ${res.status}`);
  const me = (await res.json()) as Me;
  if (typeof me?.id !== 'string') throw new Error(`${ME_URL}: unexpected body`);
  setCurrentUser(me.id);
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
}

/**
 * Store a new Yawmi session exactly as pairing always has: the token in memory, the device id for
 * this tab, then the device id and name in kv, in the person's own database when the token names
 * them (`identify` chooses it first). Asks the browser to keep this site's storage (the outbox lives
 * in IndexedDB); `pair` already did for a pairing. Resolves with the person, or null for a token
 * from before accounts.
 */
export async function establishSession(session: NewSession): Promise<Me | null> {
  startScope();
  // The person's scope comes first, in the same tick as the token: there is no moment when the
  // new token is live against the previous person's queue (security review of PR 75).
  const named = userFromToken(session.token ?? null) ?? tokenUser();
  if (named !== null) setCurrentUser(named);
  if (session.token !== undefined) setAccessToken(session.token);
  setLastDeviceId(session.deviceId);
  // `identify()` can end with this tab working for someone else (a refresh that names B); the device
  // record of this new session is written for the scope taken here, never into B's database, and a
  // write after the change is skipped, not thrown (SEC-7).
  const ticket = scopeTicket();
  // The session is in force from here, whatever `identify()` answers (V2-F7): its device id replaces an earlier
  // session's (none: the earlier one goes, as a revoked session's wipe compares it), and a revoked session's cut
  // (`cutUnsent` in sync/outbox.ts) ends, so its writes are its own, during the identity check and after a failed one.
  if (session.deviceId) await kvSetFor(DEVICE_ID_KEY, session.deviceId, ticket);
  else await kvDeleteFor(DEVICE_ID_KEY, ticket);
  await kvDeleteFor(UNSENT_CUT_KEY, ticket);
  let me: Me | null = null;
  if (tokenUser() !== null) {
    me = await identify();
  }
  await kvSetFor(DEVICE_NAME_KEY, session.deviceName, ticket);
  // Not awaited: some browsers prompt, and the sign-in must not wait on that (`pair` already asked).
  if (session.token !== undefined) askPersistentStorage();
  return me;
}
