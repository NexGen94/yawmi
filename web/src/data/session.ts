// The session flows of this browser: becoming signed in (the sign-in callback, its retry, a switch of person and
// pairing by code all end in `becomeSignedIn`), and signing out. The part the shell runs on every page (the wipe,
// the locked state's retry, the clearing of a session's data) is data/session-core.ts, re-exported here, so the
// first load does not carry these flows (tests/chunks.test.ts).

import { authedFetch, commitPairing, fetchWithCurrentToken, isOutcomeUnknown, logout as apiLogout, LogoutError, sessionTimeouts, Unauthorized } from '../api/auth';
import { type PairedSession, requestPairing } from '../api/pairing';
import { browserDeviceName, establishSession, SessionChanged } from '../auth/session';
import { exclusive } from '../auth/transition';
import { navigate } from '../lib/navigate';
import { countStoredNotes, flushStoredNotes } from '../notes-thread/stored';
import { flush, pending } from '../sync/outbox';
import { currentUser, isScoped, sessionUnresolved } from '../sync/scope';
import { clearLocalSessionData, isPaired, SessionUnresolved, settleUnknownOutcome } from './session-core';
import { closeScope } from './scope-end';

export * from './session-core';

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
