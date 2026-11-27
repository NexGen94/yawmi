// Session transitions run one at a time (security re-review of PR 75, M-B), in this tab and across
// the tabs of this origin (re-review 2, S-3). A sign-in, a pairing, a sign-out, the owner claim,
// the cold-start identity check and the wipe of a refused session each change who this browser
// works for; run together, a late cleanup of an old session could erase the scope of the new one.
//
// Each runs inside `exclusive`: first in this tab's queue, then under the Web Lock
// `yawmi-session-transition` shared by every tab (where Web Locks are missing, the tab's queue is
// the whole protection). Inside the lock the stored person is read again (`syncScope`), so a change
// another tab made while this one waited is seen before anything applies; work decided for one
// person then checks `scopeGeneration()` (sync/scope.ts) and does nothing if the person changed.
//
// The queue is always released: the work runs in try/finally, and every network call inside a
// transition has a time limit (`sessionTimeouts`, `pushTimeouts`, `flushTimeouts`), so a hung
// request ends in an error the page can show, never in an endless spinner.

import { withLock } from '../lib/locks';
import { syncScope } from '../sync/scope';

/** The cross-tab lock of the session transitions. */
export const TRANSITION_LOCK = 'yawmi-session-transition';

let tail: Promise<unknown> = Promise.resolve();
let running = 0;

async function underLock<T>(work: () => Promise<T>): Promise<T> {
  running += 1;
  try {
    return await withLock(TRANSITION_LOCK, async () => {
      // What another tab changed while this one waited applies before anything else.
      syncScope();
      return work();
    });
  } finally {
    running -= 1;
  }
}

/** Run `work` after every transition asked for before it (in this tab and, through the lock, in
 *  the others), and before any asked for after it. */
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(
    () => underLock(work),
    () => underLock(work),
  );
  tail = run.catch(() => undefined);
  return run;
}

/** Resolves once every transition asked for so far in this tab has ended. */
export function transitionsSettled(): Promise<void> {
  return tail.then(() => undefined);
}

/** Whether a transition is running now (for tests and diagnostics). */
export function inTransition(): boolean {
  return running > 0;
}
