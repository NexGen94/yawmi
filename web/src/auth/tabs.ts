// The other open tabs (issue #66). When the person changes or signs out in one tab, every other tab
// stops showing the previous person's data at once: its scope already follows (sync/scope.ts), and
// here it drops the token in memory, then goes to /login (signed out) or loads again as the new
// person, so no page keeps the previous person's replies on screen or in memory.

import { clearAccessToken } from '../api/auth';
import { navigate, reloadPage } from '../lib/navigate';
import { onExternalUserChange, watchOtherTabs } from '../sync/scope';
import { isSignedOutPath, loginPath } from './paths';

/** Start following the other tabs. Returns the stop. */
export function installTabSync(): () => void {
  const stopWatching = watchOtherTabs();
  const stopListening = onExternalUserChange((user) => {
    clearAccessToken();
    if (user === null) {
      if (!isSignedOutPath(location.pathname)) navigate(loginPath(location.pathname + location.search));
      return;
    }
    reloadPage();
  });
  return () => {
    stopListening();
    stopWatching();
  };
}
