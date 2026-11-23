import { getLastDeviceId, logout as apiLogout, LogoutError, onUnauthorized, pair } from '../api/auth';
import { clearSession } from '../focus/timer';
import { navigate } from '../lib/navigate';
import { clearOutbox, clearQuarantine, flush, pending } from '../sync/outbox';
import { clearCache, kvDelete, kvGet, kvSet } from './cache';
import { clearAllDrafts } from './drafts';

const DEVICE_ID_KEY = 'device_id';
const DEVICE_NAME_KEY = 'device_name';

/** «في الطابور تسجيل واحد لم يُرسَل. الخروج يحذفه.»: the verb and the pronoun agree with the counted
 *  noun. One and two are masculine singular and dual. From three up the referent is a plural of
 *  things, so the feminine singular («لم تُرسَل ... يحذفها»); the noun is «تسجيلات» to 10, «تسجيلاً»
 *  from 11 to 99, and «تسجيل» from 100. */
function formatUnsentCountMessage(count: number): string {
  if (count === 1) return 'في الطابور تسجيل واحد لم يُرسَل. الخروج يحذفه.';
  if (count === 2) return 'في الطابور تسجيلان لم يُرسَلا. الخروج يحذفهما.';
  let noun = 'تسجيلات';
  if (count >= 100) noun = 'تسجيل';
  else if (count >= 11) noun = 'تسجيلاً';
  return `في الطابور ${count} ${noun} لم تُرسَل. الخروج يحذفها.`;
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
 * Stores device_id in `kv` and names the device «متصفح الحاسوب» (width >= 900) or «متصفح الجوال».
 */
export async function pairDevice(code: string): Promise<void> {
  const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 900 : true;
  const deviceName = isDesktop ? 'متصفح الحاسوب' : 'متصفح الجوال';

  await pair(code, deviceName);

  const deviceId = getLastDeviceId();
  if (deviceId) {
    await kvSet(DEVICE_ID_KEY, deviceId);
  }
  await kvSet(DEVICE_NAME_KEY, deviceName);
}

/**
 * What leaves this browser with the session: the saved copies of the server's replies, the unsent
 * journal drafts (private text in localStorage), the focus session (a goal, a habit and a plan) and
 * the device id and name. Each step runs even if another fails. The outbox and the quarantine are
 * not touched: `logout` and a revoked device clear them too (`clearUnsent`), and a session that died
 * on its own keeps them, so what the person logged and did not send yet goes out after pairing again
 * (R-handover M-10).
 */
export async function clearLocalSessionData(): Promise<void> {
  const steps: (() => unknown)[] = [
    () => clearCache(),
    () => clearAllDrafts(),
    () => clearSession(),
    () => kvDelete(DEVICE_ID_KEY),
    () => kvDelete(DEVICE_NAME_KEY),
  ];
  for (const step of steps) {
    try {
      await step();
    } catch {
      // the next step still runs
    }
  }
}

/** Everything logged on this device and not accepted by the server yet. Each store on its own, so a
 *  failure in one leaves the other cleared. */
async function clearUnsent(): Promise<void> {
  await Promise.allSettled([clearOutbox(), clearQuarantine()]);
}

let wiping: Promise<void> | null = null;

/**
 * When the server refuses the session, wipe this browser's copy of the person's data and show
 * pairing. Every request of the page may report it; they share one wipe. A device the server calls
 * revoked may be a lost one, so its unsent events go too (the owner's decision, 2026-11-23); a
 * session refused for any other reason keeps them. Returns the unsubscribe.
 */
export function installUnauthorizedWipe(): () => void {
  return onUnauthorized((reason) => {
    const unsent = reason === 'revoked' ? clearUnsent() : Promise.resolve();
    wiping ??= Promise.all([unsent, clearLocalSessionData()]).then(() => undefined).finally(() => {
      wiping = null;
      navigate('/pair');
    });
  });
}

export interface LogoutOptions {
  /** Asks the person whether the unsent events may go (the page's own dialog, R-handover m-7);
   *  resolves true for yes. Without it nothing unsent is ever discarded: the logout stops. */
  confirmDiscard?(message: string): Promise<boolean>;
}

/**
 * Logout of this device:
 * 1. Checks connectivity: signing out requires a connection.
 * 2. Flushes any pending events. If any remain, asks through `confirmDiscard`; a no (or no way to
 *    ask) ends here, signed in.
 * 3. Calls POST /v1/auth/logout on the server. On failure, stays signed in and keeps local data.
 * 4. Only after server confirmation: clears the outbox (also what was queued meanwhile), the
 *    quarantine, and everything `clearLocalSessionData` clears.
 * 5. Navigates to /pair.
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
      const confirmed = options.confirmDiscard ? await options.confirmDiscard(message) : false;
      if (!confirmed) {
        return;
      }
    }
  }

  // Server logout: throws LogoutError on failure
  await apiLogout();

  // Wipe local data only after server confirmed. The outbox is cleared whatever was asked: an event
  // queued while the logout was out belongs to the session that just ended.
  await clearOutbox();
  await clearQuarantine();
  await clearLocalSessionData();

  if (typeof window !== 'undefined') {
    navigate('/pair');
  }
}
