// «الخروج والبدء من جديد» (issue 81, case 3): the way out of the locked state, offered whatever the
// server says about the account. The lock stays until whose session is in force is learned; an
// account that was disabled or deleted never answers that, and without this the locked screen
// survived reloads and covered the sign-in and the pairing.
//
// What it needs from the server is one answer, not a good one. The logout route is idempotent and
// asks for no bearer: for a live, a revoked, a disabled or a deleted account it answers and clears
// the refresh cookie. So any answer from the app (2xx, 401, 403, 422) lets the person leave. A
// request that got no answer (no connection, a timeout) or a 5xx (a gateway, or an app that failed
// before it cleared anything) does not: the refresh cookie and the session on the server may be
// alive, and the next page opened here would pick them up again. Leaving without that answer would
// look like a sign-out and not be one, on a browser that may be shared. So the lock stays, nothing
// is wiped, and the person is told that a connection is needed; trying again works once it is back.

import { logout as apiLogout, LogoutError, clearAccessToken } from '../api/auth';
import { exclusive } from '../auth/transition';
import { loadFresh, reloadPage } from '../lib/navigate';
import { setCurrentUser, setSessionUnresolved, sessionUnresolved } from '../sync/scope';
import { clearLocalSessionData } from './session';

/** The sentence shown when the server could not be reached to end the session. */
export const START_OVER_UNREACHED = 'تعذّر إنهاء الجلسة على الخادم، فلم يتغيّر شيء. الخروج يحتاج اتصالاً بالخادم، وإعادة المحاولة متاحة عند عودته.';

/** The server did not answer the logout (or failed before it could): nothing changed, and
 *  `message` is Arabic and safe to show. */
export class StartOverUnreached extends Error {
  constructor() {
    super(START_OVER_UNREACHED);
    this.name = 'StartOverUnreached';
  }
}

/** Whether the app answered the logout: any answer below 500. */
function answered(error: unknown): boolean {
  return error instanceof LogoutError && error.status !== undefined && error.status < 500;
}

/**
 * Leave the person signed in here (if any) and clear the unknown outcome, as one transition:
 * 0. if the outcome was settled meanwhile (another tab did it while this one waited its turn), do
 *    nothing to the session: this click was about a lock that is gone; the page just loads again;
 * 1. the server's logout, once and bounded; without an answer, stop here (`StartOverUnreached`);
 * 2. the saved copies of the person (cache, drafts, focus session, device record, push), while the
 *    scope is still theirs, as every sign-out does; their unsent events stay in their own database
 *    for their next sign-in;
 * 3. the token in memory, then the end of the scope;
 * 4. the flag last, so it is never clear while the scope still names the previous person.
 * Then the sign-in page loads from the start, so nothing of the previous page stays in memory.
 */
export async function startOver(): Promise<void> {
  const left = await exclusive(async (): Promise<boolean> => {
    // The transition read the stored flag when it took the lock: null here means it was settled.
    if (sessionUnresolved() === null) return false;
    try {
      await apiLogout();
    } catch (error) {
      if (!answered(error)) throw new StartOverUnreached();
    }
    await clearLocalSessionData();
    clearAccessToken();
    setCurrentUser(null);
    setSessionUnresolved(null);
    return true;
  });
  if (left) loadFresh('/login');
  else reloadPage();
}
