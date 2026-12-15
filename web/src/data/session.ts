import {
  authedFetch,
  clearAccessToken,
  commitPairing,
  fetchWithCurrentToken,
  isOutcomeUnknown,
  setAccessToken,
  logout as apiLogout,
  LogoutError,
  onUnauthorized,
  type PairedSession,
  REFRESH_LOCK,
  refreshTimeouts,
  requestPairing,
  sessionTimeouts,
  Unauthorized,
} from '../api/auth';
import { browserDeviceName, establishSession, SessionChanged } from '../auth/session';
import { exclusive, TransitionBusy } from '../auth/transition';
import { isSignedOutPath, loginPath } from '../auth/paths';
import { clearSession } from '../focus/timer';
import { withLock } from '../lib/locks';
import { navigate } from '../lib/navigate';
import { dropPushHere } from '../push/subscribe';
import { countStoredNotes, flushStoredNotes, NOTE_KEY } from '../notes-thread/stored';
import { cutUnsent, flush, pending, unsentDevice } from '../sync/outbox';
import { currentUser, dbName, isScoped, type ScopeTicket, scopeGeneration, sessionUnresolved, setSessionUnresolved, ticketHolds } from '../sync/scope';
import { resetCalendar } from '../lib/calendar';
import { clearCache, kvDelete, kvGet } from './cache';
import { clearAllDrafts } from './drafts';
import { storageLimits } from './limits';
import { closeScope } from './scope-end';

const DEVICE_ID_KEY = 'device_id';
const DEVICE_NAME_KEY = 'device_name';

/** «في الطابور تسجيل واحد لم يُرسَل. يبقى محفوظاً ...»: the verbs and the adjective agree with the
 *  counted noun. One and two are masculine singular and dual. From three up the referent is a plural
 *  of things, so the feminine singular («لم تُرسَل ... تبقى محفوظة ... وتُرسَل»); the noun is «تسجيلات»
 *  to 10, «تسجيلاً» from 11 to 99, and «تسجيل» from 100. Since accounts (issue #66) signing out keeps
 *  them for the person, and they go after that person's next sign-in. */
function formatUnsentCountMessage(count: number): string {
  if (count === 1) return 'في الطابور تسجيل واحد لم يُرسَل. يبقى محفوظاً لهذا الحساب على هذا الجهاز، ويُرسَل بعد الدخول التالي.';
  if (count === 2) return 'في الطابور تسجيلان لم يُرسَلا. يبقيان محفوظين لهذا الحساب على هذا الجهاز، ويُرسَلان بعد الدخول التالي.';
  let noun = 'تسجيلات';
  if (count >= 100) noun = 'تسجيل';
  else if (count >= 11) noun = 'تسجيلاً';
  return `في الطابور ${count} ${noun} لم تُرسَل. تبقى محفوظة لهذا الحساب على هذا الجهاز، وتُرسَل بعد الدخول التالي.`;
}

/**
 * Check whether this device has an established session stored in kv.
 */
export async function isPaired(): Promise<boolean> {
  const deviceId = await kvGet<string>(DEVICE_ID_KEY);
  return Boolean(deviceId);
}

/** Who is signed in on this browser now (security re-review of PR 75, M-A). */
export interface SignedInHere {
  /** A session the server still accepts. */
  live: boolean;
  /** The person this browser works for (null: nobody, or a device from before accounts). */
  user: string | null;
  /** Their address, when the server told it. */
  email: string | null;
}

/** Asks the server whether the session of this browser is alive, and whose it is. A refused
 *  session is not live; a failed connection counts as live (unknown: the question is asked). */
export async function whoIsSignedInHere(): Promise<SignedInHere> {
  const user = currentUser();
  const known = user !== null || (!isScoped() && (await isPaired().catch(() => false)));
  if (!known) return { live: false, user, email: null };
  try {
    const res = await authedFetch('/v1/me', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(sessionTimeouts.pairMs) });
    if (!res.ok) return { live: res.status !== 401, user, email: null };
    const me = (await res.json()) as { email?: unknown };
    return { live: true, user, email: typeof me.email === 'string' ? me.email : null };
  } catch (error) {
    if (error instanceof Unauthorized) return { live: false, user, email: null };
    return { live: true, user, email: null };
  }
}

export { SessionChanged } from '../auth/session';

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

export interface BecomeOptions<P> {
  /**
   * Make the new session certain before the previous one is touched (pairing: the code is checked
   * first). When it fails, nothing changes for the person signed in now. Its result goes to
   * `establish`. The previous session is then ended without a server logout: its refresh cookie
   * has just been replaced, so nobody can use that device any more, and its push subscription is
   * removed here (re-review 2, S-2).
   */
  prepare?: () => Promise<P>;
}

/**
 * The one way to become signed in on this browser: the sign-in callback, its retry, the switch it
 * asks about, and pairing by code all end here (security re-review of PR 75, M-A). The caller has
 * already asked the person when `asked.live` and the incoming person is not the same (`same`).
 * One transition at a time, in this tab and across tabs (`exclusive`):
 * 1. if someone else became signed in since the question (here or in another tab), stop
 *    (`SessionChanged`);
 * 2. with `prepare`, make the new session certain first (a wrong pairing code ends here);
 * 3. the previous person's session ends: a live one as a sign-out does (`endSessionBeforeSwitch`:
 *    device logged out on the server, push dropped, per-person data cleared, scope ended; a failed
 *    or timed-out logout throws and nobody switches), or, after `prepare`, without the server call
 *    (`endReplacedSession`); a dead one only leaves its per-person data and scope;
 * 4. then `establish` makes the new session.
 */
export function becomeSignedIn<T, P = undefined>(
  asked: SignedInHere,
  same: boolean,
  establish: (prepared: P) => Promise<T>,
  options: BecomeOptions<P> = {},
): Promise<T> {
  return exclusive(async () => {
    if (sessionUnresolved() !== null) throw new SessionUnresolved();
    const now = currentUser();
    if (now !== null && now !== asked.user) throw new SessionChanged();
    // Someone's session is in play: a request whose outcome is unknown is settled, never assumed
    // to have changed nothing. `settleUnknownOutcome` completes the switch or throws.
    const inPlay = now !== null || asked.live;
    let prepared = undefined as P;
    if (options.prepare) {
      try {
        prepared = await options.prepare();
      } catch (error) {
        if (!inPlay || !isOutcomeUnknown(error)) throw error;
        await settleUnknownOutcome(currentUser());
        return undefined as T;
      }
    }
    if (!same && (now !== null || asked.live)) {
      if (options.prepare && asked.live) {
        await endReplacedSession(now);
      } else if (asked.live) {
        await endSessionBeforeSwitch();
      } else {
        await clearLocalSessionData();
        await closeScope();
      }
    }
    try {
      return await establish(prepared);
    } catch (error) {
      if (!inPlay || !isOutcomeUnknown(error)) throw error;
      await settleUnknownOutcome(currentUser());
      return undefined as T;
    }
  });
}

/**
 * The previous person's session after the new session replaced its refresh cookie (pairing over
 * it). Correctness does not rest on this tab: the pairing request carries the old cookie
 * (credentials included), and the server, in the transaction that issues the new session, revokes
 * the device that cookie names when it is another person's or another device, and deletes that
 * device's push subscriptions. Here: an early courtesy unbind (`unbindPushOf`, its failure
 * harmless), the browser's own `PushManager` unsubscribe (local), the per-person data, and the end
 * of the scope. Their unsent events stay in their own database and go after their next sign-in.
 */
async function endReplacedSession(user: string | null): Promise<void> {
  await unbindPushOf(user);
  await clearLocalSessionData();
  await closeScope();
}

/** An early courtesy call only: ask the server to drop this browser's push endpoint from `user`'s
 *  device. Nothing depends on it: the server already removed that device's subscriptions when it
 *  issued the new session, and the browser unsubscribes right after. Its failure is harmless and
 *  swallowed on purpose. */
async function unbindPushOf(user: string | null): Promise<void> {
  try {
    if (typeof navigator === 'undefined' || navigator.serviceWorker === undefined) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const endpoint = (await registration?.pushManager?.getSubscription())?.endpoint;
    if (!endpoint) return;
    await fetchWithCurrentToken(user, '/v1/push/subscribe', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
      signal: AbortSignal.timeout(sessionTimeouts.logoutMs),
    });
  } catch {
    // not this person's token any more, no answer in time, or no push: the unsubscribe follows
  }
}

export interface PairOptions {
  /** Someone is signed in here: show who, and resolve true to end their session and pair. Without
   *  it, a pairing over a live session does not happen. */
  confirmSwitch?(current: SignedInHere): Promise<boolean>;
}

/**
 * Pairs this device using a one-time code, through `becomeSignedIn`: over someone's live session it
 * asks first; the code is checked before that session is touched, so a mistyped code leaves the
 * person signed in (re-review 2, S-2). Stores device_id in `kv` and names the device «متصفح
 * الحاسوب» (width >= 900) or «متصفح الجوال», in the database of the person the session belongs to
 * (`establishSession`, shared with sign-in). Resolves `kept` when the person kept the current
 * session (nothing was sent), `paired` otherwise.
 */
export async function pairDevice(code: string, options: PairOptions = {}): Promise<'paired' | 'kept'> {
  const here = await whoIsSignedInHere();
  if (here.live) {
    const yes = options.confirmSwitch ? await options.confirmSwitch(here) : false;
    if (!yes) return 'kept';
  }
  const deviceName = browserDeviceName();
  await becomeSignedIn(
    here,
    false,
    async (paired: PairedSession) => {
      commitPairing(paired);
      await establishSession({ deviceId: paired.deviceId, deviceName });
    },
    { prepare: () => requestPairing(code, deviceName) },
  );
  return 'paired';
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

/**
 * Another person is about to sign in on this browser over a live session (they confirmed it on
 * the callback page): end the current person's session first, as a sign-out does but without the
 * question. Whatever can still be sent is sent; the server logs the device out (its push
 * subscription goes with it, so the reminders stop here); the browser's push subscription is
 * dropped; the saved copies, drafts, focus session and device record go; the unsent events stay in
 * that person's own database. Throws `LogoutError` when the server cannot be told: then nobody
 * switches (security review of PR 75, M2).
 */
export async function endSessionBeforeSwitch(): Promise<void> {
  try {
    await flush();
  } catch {
    // what is not sent stays in the person's own queue
  }
  await flushStoredNotes(); // the notes not sent yet too (V2-P7); the rest stay theirs
  await apiLogout();
  await clearLocalSessionData();
  await closeScope();
}

export interface LogoutOptions {
  /** Says that the unsent events stay behind for the person's next sign-in, and asks whether to sign
   *  out now (the page's own dialog, R-handover m-7); resolves true for yes. Without a way to ask the
   *  logout stops there: nobody leaves without being told. */
  confirmUnsent?(message: string): Promise<boolean>;
}

/**
 * Logout of this device:
 * 1. Checks connectivity: signing out requires a connection.
 * 2. Flushes any pending events. If any remain, says so through `confirmUnsent`; a no (or no way to
 *    ask) ends here, signed in.
 * 3. Calls POST /v1/auth/logout on the server. On failure, stays signed in and keeps local data.
 * 4. Only after server confirmation: clears everything `clearLocalSessionData` clears and ends the
 *    person's scope. The outbox and the quarantine stay in that person's own database: never sent
 *    while nobody, or somebody else, is signed in; sent after their next sign-in (issue #66).
 * 5. Navigates to /login.
 */
export async function logout(options: LogoutOptions = {}): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new LogoutError('يحتاج اتصالاً');
  }

  // The events of the outbox and the notes not sent yet (V2-P7) are one queue to the person.
  const unsent = async (): Promise<number> => (await pending()) + (await countStoredNotes());
  const initialPending = await unsent();
  if (initialPending > 0) {
    try {
      await flush();
    } catch {
      // ignore flush failure and check remaining
    }
    await flushStoredNotes();

    const remaining = await unsent();
    if (remaining > 0) {
      const message = formatUnsentCountMessage(remaining);
      const confirmed = options.confirmUnsent ? await options.confirmUnsent(message) : false;
      if (!confirmed) {
        return;
      }
    }
  }

  // One transition at a time (M-B). Server logout: throws LogoutError on failure. Local data goes
  // only after the server confirmed, then the person's database is left. An event queued while the
  // logout was out stays in it too: it is that person's.
  await exclusive(async () => {
    await apiLogout();
    await clearLocalSessionData();
    await closeScope();
  });

  if (typeof window !== 'undefined') {
    navigate('/login');
  }
}
