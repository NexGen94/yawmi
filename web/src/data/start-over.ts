// «الخروج والبدء من جديد» (issue 81, case 3): the way out of the locked state, offered whatever the
// server says. The lock stays until whose session is in force is learned; an account that was
// disabled or deleted never answers that, and without this the locked screen survived reloads and
// covered the sign-in and the pairing.
//
// Nothing here needs a server answer. The server's logout is idempotent and asks for no bearer, so
// it ends the device and clears the refresh cookie even for a dead account; it is tried once, bounded,
// and its failure is swallowed. When it could not be reached the cookie survives: the next load asks
// its holder (`identify`), and a sign-in or pairing replaces it.

import { logout as apiLogout, clearAccessToken } from '../api/auth';
import { exclusive } from '../auth/transition';
import { loadFresh } from '../lib/navigate';
import { setCurrentUser, setSessionUnresolved } from '../sync/scope';
import { clearLocalSessionData } from './session';

/**
 * Leave the person signed in here (if any) and clear the unknown outcome, as one transition:
 * 1. the server's logout, once and bounded; any failure is ignored;
 * 2. the saved copies of the person (cache, drafts, focus session, device record, push), while the
 *    scope is still theirs, as every sign-out does; their unsent events stay in their own database
 *    for their next sign-in;
 * 3. the token in memory, then the end of the scope;
 * 4. the flag last, so it is never clear while the scope still names the previous person.
 * Then the sign-in page loads from the start, so nothing of the previous page stays in memory.
 */
export async function startOver(): Promise<void> {
  await exclusive(async () => {
    try {
      await apiLogout();
    } catch {
      // nobody to tell: a dead account, or no answer
    }
    await clearLocalSessionData();
    clearAccessToken();
    setCurrentUser(null);
    setSessionUnresolved(null);
  });
  loadFresh('/login');
}
