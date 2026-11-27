// The route guard (issue #66): a page that needs a session, opened without one, goes to /login,
// which comes back to it afterwards. Part of the first load; it asks GET /v1/me once per load.
//
// The token lives in memory only, so on every cold start there is none and the guard asks the
// server who is signed in (the refresh cookie answers for it). That also tells this browser whose
// database to use (`identify`). No session: /login. No connection: the page stays, with what was
// saved for the person, as before.

import { useEffect } from 'preact/hooks';

import { hasAccessToken, Unauthorized } from '../api/auth';
import { navigate } from '../lib/navigate';
import { isSignedOutPath, loginPath } from './paths';
import { identify } from './session';
import { exclusive } from './transition';

let checking: Promise<void> | null = null;

/** Make sure a page that needs a session has one; send it to the sign-in otherwise. */
export function checkSession(path: string): Promise<void> {
  if (isSignedOutPath(path.split('?')[0] ?? path) || hasAccessToken()) return Promise.resolve();
  // The cold-start identity check sets the person too: one transition like the others (re-review 2, S-4).
  checking ??= exclusive(() => identify())
    .then(() => undefined)
    .catch((error: unknown) => {
      // The wipe (data/session.ts) navigates too; the same address twice is one navigation.
      if (error instanceof Unauthorized) navigate(loginPath(location.pathname + location.search));
      // Offline, a passing failure: stay, with the saved copies.
    })
    .finally(() => {
      checking = null;
    });
  return checking;
}

/** Runs `checkSession` on every route change. */
export function useSessionGuard(path: string): void {
  useEffect(() => {
    void checkSession(path);
  }, [path]);
}
