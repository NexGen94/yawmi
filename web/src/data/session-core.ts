// The first load's part of the session (data/session.ts): what the shell runs on every page. The wipe when the
// server refuses the session (`installUnauthorizedWipe`), the retry of the locked state while the outcome of a change
// of person is unknown (`resolveSession`), and what leaves the browser with a session (`clearLocalSessionData`). The
// sign-in, pairing and sign-out flows, which only the lazy sign-in, pairing and settings code starts, are in
// data/session.ts, which re-exports this module: one wipe in progress and one set of error classes, whichever
// module a caller names (the first-load budget, tests/chunks.test.ts).

import {
  clearAccessToken,
  REFRESH_LOCK,
  refreshTimeouts,
  sessionTimeouts,
  setAccessToken,
  onUnauthorized,
} from '../api/auth';
import { browserDeviceName, establishSession } from '../auth/session';
import { exclusive, TransitionBusy } from '../auth/transition';
import { isSignedOutPath, loginPath } from '../auth/paths';
import { clearSession } from '../focus/timer';
import { withLock } from '../lib/locks';
import { navigate } from '../lib/navigate';
import { dropPushHere } from '../push/subscribe';
import { NOTE_KEY } from '../notes-thread/stored';
import { cutUnsent, unsentDevice } from '../sync/outbox';
import { currentUser, dbName, type ScopeTicket, scopeGeneration, sessionUnresolved, setSessionUnresolved, ticketHolds } from '../sync/scope';
import { resetCalendar } from '../lib/calendar';
import { clearCache, kvDelete, kvGet } from './cache';
import { clearAllDrafts } from './drafts';
import { storageLimits } from './limits';
import { closeScope } from './scope-end';

const DEVICE_ID_KEY = 'device_id';
const DEVICE_NAME_KEY = 'device_name';

/**
 * Check whether this device has an established session stored in kv.
 */
export async function isPaired(): Promise<boolean> {
  const deviceId = await kvGet<string>(DEVICE_ID_KEY);
  return Boolean(deviceId);
}

/** The switch did not happen: the session in force is still the previous person's, or nobody's. */
export class SwitchNotCompleted extends Error {
  constructor(message = 'لم يكتمل التبديل، وبقي الحساب المفتوح كما هو. إعادة المحاولة متاحة.') {
    super(message);
    this.name = 'SwitchNotCompleted';
  }
}

/** The heading of the locked state while the outcome of a change of person is unknown. */
export const SESSION_UNRESOLVED = 'تعذّر التحقق من الجلسة';

/** Whose session is in force could not be learned (no connection): nothing is sent until it is. */
export class SessionUnresolved extends Error {
  constructor() {
    super(`${SESSION_UNRESOLVED}. لا يُرسَل شيء حتى يتأكد الحساب المفتوح على هذا المتصفح، وإعادة المحاولة متاحة.`);
    this.name = 'SessionUnresolved';
  }
}

type Holder = { kind: 'user'; user: string; token: string; device: string | null } | { kind: 'none' } | { kind: 'unknown' };

function deviceFromToken(token: string): string | null {
  try {
    const part = token.split('.')[1] ?? '';
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='))) as { sub?: unknown };
    return typeof payload.sub === 'string' && payload.sub !== '' ? payload.sub : null;
  } catch {
    return null;
  }
}

/**
 * Whose session the refresh cookie of this browser holds now, asked through the cookie itself:
 * POST /v1/auth/refresh (credentials included), then GET /v1/me with the token it gives. Plain
 * requests, outside `authedFetch`: no wipe is started and no tab follows anyone while this is asked.
 */
async function cookieHolder(): Promise<Holder> {
  let res: Response;
  try {
    // Under the refresh lock the other tabs take (issue 81, case 2): a refresh under way in another
    // tab rotates the cookie, and a request sent meanwhile carries the old one, which the server
    // refuses; that refusal must not be read as «nobody is signed in». A lock that does not come
    // free (`LockTimeout`) is «cannot be learned», never «nobody».
    res = await withLock(
      REFRESH_LOCK,
      () =>
        fetch('/v1/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(sessionTimeouts.pairMs),
        }),
      { waitMs: refreshTimeouts.lockWaitMs },
    );
  } catch {
    return { kind: 'unknown' };
  }
  if (res.status === 401 || res.status === 403) return { kind: 'none' };
  if (!res.ok) return { kind: 'unknown' };
  const token = ((await res.json().catch(() => null)) as { access_token?: unknown } | null)?.access_token;
  if (typeof token !== 'string' || token === '') return { kind: 'unknown' };
  try {
    const me = await fetch('/v1/me', {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(sessionTimeouts.pairMs),
    });
    if (!me.ok) return { kind: 'unknown' };
    const id = ((await me.json()) as { id?: unknown }).id;
    return typeof id === 'string' ? { kind: 'user', user: id.toLowerCase(), token, device: deviceFromToken(token) } : { kind: 'unknown' };
  } catch {
    return { kind: 'unknown' };
  }
}

/**
 * A pairing or a session exchange made over someone's session got no answer: it may have reached
 * the server, which then revoked the previous device. Learn the truth before anything else
 * (`cookieHolder`):
 * - the new person holds the cookie: complete the switch (the previous person's per-person data
 *   goes, the scope becomes the new person's);
 * - the previous person still does: leave everything as it was (`SwitchNotCompleted`);
 * - nobody does: the previous session is over and the new one was not made (`SwitchNotCompleted`
 *   with its own sentence, after the previous person's per-person data went);
 * - it cannot be learned (no connection): lock in «تعذّر التحقق من الجلسة», nothing sent from any
 *   queue, until `resolveSession` settles it (`SessionUnresolved`).
 * Runs inside a transition.
 */
export async function settleUnknownOutcome(previous: string | null): Promise<void> {
  const holder = await cookieHolder();
  if (holder.kind === 'unknown') {
    setSessionUnresolved({ previous });
    throw new SessionUnresolved();
  }
  setSessionUnresolved(null);
  if (holder.kind === 'user' && holder.user === previous) {
    // Nothing changed: the previous session goes on, with a fresh token.
    setAccessToken(holder.token);
    throw new SwitchNotCompleted();
  }
  if (previous !== null && currentUser() === previous) {
    await clearLocalSessionData();
    await closeScope();
  }
  if (holder.kind === 'none') {
    clearAccessToken();
    throw new SwitchNotCompleted('انتهت الجلسة السابقة ولم يكتمل الدخول الجديد. المحاولة من جديد متاحة.');
  }
  // The new person: scope first, then the token, then the device record, as `establishSession`.
  await establishSession({ token: holder.token, deviceId: holder.device, deviceName: browserDeviceName() });
}

/** The «إعادة المحاولة» of the locked state: settle the unknown outcome now (one transition). */
export function resolveSession(): Promise<void> {
  return exclusive(async () => {
    const open = sessionUnresolved();
    if (open === null) return;
    await settleUnknownOutcome(open.previous);
  });
}

/**
 * What leaves this browser with the session: the saved copies of the server's replies, the unsent
 * journal drafts (private text in localStorage), the focus session (a goal, a habit and a plan) and
 * the device id and name, and this browser's push subscription, all of the person signed in now. Each step runs even if another fails. The
 * outbox and the quarantine are not touched: a revoked device clears them too (`clearUnsent`); a
 * logout and a session that died on its own keep them, in that person's own database, so what was
 * logged and not sent yet goes out after that same person signs in again (R-handover M-10, #66).
 */
export async function clearLocalSessionData(still: () => boolean = () => true): Promise<void> {
  // The calendar of the person who left goes first, before any await: it is synchronous, and if the
  // next person arrives mid-clear the steps below stop, while queued events must not keep this zone.
  if (still()) resetCalendar();
  const steps: (() => unknown)[] = [
    () => clearCache(),
    () => clearAllDrafts(),
    () => clearSession(),
    () => kvDelete(DEVICE_ID_KEY),
    () => kvDelete(DEVICE_NAME_KEY),
    // The browser's push subscription: the next person here must not get these reminders.
    () => dropPushHere(),
  ];
  for (const step of steps) {
    // Decided for one person: once the person changed, the rest is not theirs to clear (M-B).
    if (!still()) return;
    try {
      await step();
    } catch {
      // the next step still runs
    }
  }
}

/** Everything logged on this device and not accepted by the server yet, of the session whose revoke was decided:
 *  its database (`ticket`) and its device id (`device`, read at the decision). Run under the transition lock, in
 *  one transaction (`cutUnsent`, V2-F7) that leaves the cut every later write reads in its own: a write another tab
 *  began before it and that lands after it does not stay. Resolves false, having done nothing, once a later session
 *  holds that database (the same person signed in again in another tab, or this browser signed out). Nothing once
 *  the scope of `ticket` is no longer in force. */
function clearUnsent(ticket: ScopeTicket, device: string | null | undefined): Promise<boolean> {
  return cutUnsent(ticket.db, device, [NOTE_KEY], storageLimits.sweepMs, () => ticketHolds(ticket));
}

let wiping: { generation: number; done: Promise<void> } | null = null;

/** Run `work` as a transition; when the wait for the cross-tab lock ends (`TransitionBusy`: a stuck
 *  tab holds it), ask again for as long as `keep()` holds. The work is not user-facing, so it waits
 *  for as long as it takes, one bounded wait at a time: this tab's other transitions are not blocked. */
async function exclusiveWhile(keep: () => boolean, work: () => Promise<void>): Promise<void> {
  for (;;) {
    try {
      return await exclusive(work);
    } catch (error) {
      if (!(error instanceof TransitionBusy)) throw error;
      if (!keep()) return;
    }
  }
}

/** Resolves once a wipe in progress (if any) has ended, its navigation included. */
export function wipeSettled(): Promise<void> {
  return wiping?.done ?? Promise.resolve();
}

/**
 * When the server refuses the session, wipe this browser's copy of the person's data, end the
 * person's scope (nothing is sent until someone signs in) and show the sign-in, which comes back to
 * the page that was open. Every request of the page may report it; they share one wipe. A device the
 * server calls revoked may be a lost one, so its unsent events go too (the owner's decision,
 * 2026-11-23), unless a later session holds that database by the time the wipe runs (`clearUnsent`); a session
 * refused for any other reason keeps them. Returns the unsubscribe.
 */
export function installUnauthorizedWipe(): () => void {
  return onUnauthorized((reason) => {
    const back = location.pathname + location.search;
    // The wipe belongs to the session that was refused: the scope generation of this moment. It
    // runs as a transition (after any already running), and does nothing once the person changed:
    // a late wipe of an old session never touches the new one (security re-review, M-B).
    const generation = scopeGeneration();
    if (wiping !== null && wiping.generation === generation) return;
    const still = (): boolean => scopeGeneration() === generation;
    // A revoked device's unsent content goes with it (V2-F7): decided for this person's database and this session,
    // whose device id is read now, before the wait for the lock. (A sign-in of the same person that ends before
    // this read lands would be taken for the revoked session: a sign-in takes a server round trip, the read does not.)
    const ticket: ScopeTicket = { generation, db: dbName() };
    const decided = reason === 'revoked' ? unsentDevice(ticket.db, storageLimits.sweepMs) : undefined;
    const done = exclusiveWhile(still, async () => {
      if (!still()) return;
      // A later session holds the database: this wipe is of a session that is over, and the new one stays.
      if (decided !== undefined && !(await clearUnsent(ticket, await decided))) return;
      if (!still()) return;
      await clearLocalSessionData(still);
      if (!still()) return;
      await closeScope();
      // Already on a page without a session (the guard sent the person to /login, or /pair was
      // opened meanwhile): stay there.
      if (!isSignedOutPath(location.pathname)) navigate(loginPath(back));
    }).finally(() => {
      if (wiping?.done === done) wiping = null;
    });
    wiping = { generation, done };
  });
}
