import { getLastDeviceId, logout as apiLogout, LogoutError, onUnauthorized, pair } from '../api/auth';
import { browserDeviceName, establishSession } from '../auth/session';
import { isSignedOutPath, loginPath } from '../auth/paths';
import { clearSession } from '../focus/timer';
import { navigate } from '../lib/navigate';
import { dropPushHere } from '../push/subscribe';
import { clearOutbox, clearQuarantine, flush, pending } from '../sync/outbox';
import { setCurrentUser } from '../sync/scope';
import { clearCache, kvDelete, kvGet } from './cache';
import { clearAllDrafts } from './drafts';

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

/**
 * Pairs this device using a one-time code.
 * Stores device_id in `kv` and names the device «متصفح الحاسوب» (width >= 900) or «متصفح الجوال»,
 * in the database of the person the session belongs to (`establishSession`, shared with sign-in).
 */
export async function pairDevice(code: string): Promise<void> {
  const deviceName = browserDeviceName();
  await pair(code, deviceName);
  await establishSession({ deviceId: getLastDeviceId(), deviceName });
}

/**
 * What leaves this browser with the session: the saved copies of the server's replies, the unsent
 * journal drafts (private text in localStorage), the focus session (a goal, a habit and a plan) and
 * the device id and name, and this browser's push subscription, all of the person signed in now. Each step runs even if another fails. The
 * outbox and the quarantine are not touched: a revoked device clears them too (`clearUnsent`); a
 * logout and a session that died on its own keep them, in that person's own database, so what was
 * logged and not sent yet goes out after that same person signs in again (R-handover M-10, #66).
 */
export async function clearLocalSessionData(): Promise<void> {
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
    try {
      await step();
    } catch {
      // the next step still runs
    }
  }
}

/** Everything logged on this device and not accepted by the server yet, of the person signed in
 *  now. Each store on its own, so a failure in one leaves the other cleared. */
async function clearUnsent(): Promise<void> {
  await Promise.allSettled([clearOutbox(), clearQuarantine()]);
}

let wiping: Promise<void> | null = null;

/** Resolves once a wipe in progress (if any) has ended, its navigation included. */
export function wipeSettled(): Promise<void> {
  return wiping ?? Promise.resolve();
}

/**
 * When the server refuses the session, wipe this browser's copy of the person's data, end the
 * person's scope (nothing is sent until someone signs in) and show the sign-in, which comes back to
 * the page that was open. Every request of the page may report it; they share one wipe. A device the
 * server calls revoked may be a lost one, so its unsent events go too (the owner's decision,
 * 2026-11-23); a session refused for any other reason keeps them. Returns the unsubscribe.
 */
export function installUnauthorizedWipe(): () => void {
  return onUnauthorized((reason) => {
    const back = location.pathname + location.search;
    const unsent = reason === 'revoked' ? clearUnsent() : Promise.resolve();
    wiping ??= Promise.all([unsent, clearLocalSessionData()]).then(() => undefined).finally(() => {
      wiping = null;
      setCurrentUser(null);
      // Already on a page without a session (the guard sent the person to /login, or /pair was
      // opened meanwhile): stay there.
      if (!isSignedOutPath(location.pathname)) navigate(loginPath(back));
    });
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
  await apiLogout();
  await clearLocalSessionData();
  setCurrentUser(null);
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

  const initialPending = await pending();
  if (initialPending > 0) {
    try {
      await flush();
    } catch {
      // ignore flush failure and check remaining
    }

    const remaining = await pending();
    if (remaining > 0) {
      const message = formatUnsentCountMessage(remaining);
      const confirmed = options.confirmUnsent ? await options.confirmUnsent(message) : false;
      if (!confirmed) {
        return;
      }
    }
  }

  // Server logout: throws LogoutError on failure
  await apiLogout();

  // Wipe local data only after server confirmed, then leave the person's database. An event queued
  // while the logout was out stays in it too: it is that person's.
  await clearLocalSessionData();
  setCurrentUser(null);

  if (typeof window !== 'undefined') {
    navigate('/login');
  }
}
