// «الخروج والبدء من جديد» (issue 81, case 3): the way out of the locked state, offered whatever the
// server says about the account. The lock stays until whose session is in force is learned; an
// account that was disabled or deleted never answers that, and without this the locked screen
// survived reloads and covered the sign-in and the pairing.
//
// What it needs from the server is one answer, and it must be a success (2xx). The logout route is
// idempotent and asks for no bearer: for a live, a revoked, a disabled or a deleted account it answers
// 204 and clears the refresh cookie. So an account the server refuses still gets out, and any answer
// that is not a 2xx cannot have come from that handler: a rate limiter in front of it (429), a filter
// (403, 407), a router with no API behind it (404), a malformed request (422), a gateway (5xx). None of
// those cleared the cookie or ended the session on the server, and the next page opened here would pick
// it up again, on a browser that may be shared. The same goes for no answer at all (no connection, a
// timeout). Leaving then would look like a sign-out and not be one, so the lock stays, nothing is
// wiped, and the person is told that the server could not be reached; trying again works once it can.

import { logout as apiLogout, clearAccessToken } from '../api/auth';
import { exclusive } from '../auth/transition';
import { loadFresh, reloadPage } from '../lib/navigate';
import { setSessionUnresolved, sessionUnresolved } from '../sync/scope';
import { closeScope } from './scope-end';
import { clearLocalSessionData } from './session-core';

/** The sentence shown when the server could not be reached to end the session. */
export const START_OVER_UNREACHED = 'تعذّر إنهاء الجلسة على الخادم، فلم يتغيّر شيء. الخروج يحتاج اتصالاً بالخادم، وإعادة المحاولة متاحة عند عودته.';

/** The server did not confirm the logout with a 2xx (no answer, or an answer that is not the route's): nothing changed, and
 *  `message` is Arabic and safe to show. */
export class StartOverUnreached extends Error {
  constructor() {
    super(START_OVER_UNREACHED);
    this.name = 'StartOverUnreached';
  }
}

/**
 * Leave the person signed in here (if any) and clear the unknown outcome, as one transition:
 * 0. if the outcome was settled meanwhile (another tab did it while this one waited its turn), do
 *    nothing to the session: this click was about a lock that is gone; the page just loads again;
 * 1. the server's logout, once and bounded; without a 2xx, stop here (`StartOverUnreached`);
 * 2. the saved copies of the person (cache, drafts, focus session, device record, push), while the
 *    scope is still theirs, as every sign-out does; their unsent events stay in their own database
 *    for their next sign-in;
 * 3. the token in memory, then the end of the scope (`closeScope`, as every sign-out: SEC-5, so the
 *    drafts, the signed-out copies and the pre-accounts database are swept again too);
 * 4. the flag last, so it is never clear while the scope still names the previous person.
 * Then the sign-in page loads from the start, so nothing of the previous page stays in memory.
 */
export async function startOver(): Promise<void> {
  const left = await exclusive(async (): Promise<boolean> => {
    // The transition read the stored flag when it took the lock: null here means it was settled.
    if (sessionUnresolved() === null) return false;
    try {
      await apiLogout(); // resolves on a 2xx only
    } catch {
      throw new StartOverUnreached();
    }
    await clearLocalSessionData();
    clearAccessToken();
    await closeScope();
    setSessionUnresolved(null);
    return true;
  });
  if (left) loadFresh('/login');
  else reloadPage();
}
