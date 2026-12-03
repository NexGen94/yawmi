// Session transitions run one at a time (security re-review of PR 75, M-B), in this tab and across
// the tabs of this origin (re-review 2, S-3). A sign-in, a pairing, a sign-out,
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

import { LockTimeout, withLock } from '../lib/locks';
import { syncScope } from '../sync/scope';

/** The cross-tab lock of the session transitions. */
export const TRANSITION_LOCK = 'yawmi-session-transition';

/**
 * How long a transition waits for the cross-tab lock before giving up (issue 81, case 4). A tab
 * frozen or suspended while it holds the lock would otherwise block every sign-in and sign-out in
 * the others for ever. A usual holder is a sign-in over a live session: the pending flush, the
 * logout (`sessionTimeouts.logoutMs`, 8s), the code or token exchange (`pairMs`, 15s) and the
 * identity check (15s); or a settling of an unknown outcome (the refresh lock, 20s, then 15s + 15s).
 * With a small backlog that is under the limit, but it is a limit of judgement, not a proof: the flush at the start of
 * a sign-in over a live session can alone wait 30s for its own lock, a refresh (20s + 15s) and 30s per
 * batch of a large backlog, so a holder that is slow and alive can pass it. The tab that waited then
 * gets `TransitionBusy`: nothing ran and nothing changed, so asking again is safe. Mutable for tests only.
 */
export const transitionTimeouts = { lockWaitMs: 90_000 };

/** The sentence shown when the wait for the cross-tab lock ended. */
export const TRANSITION_BUSY = 'عملية دخول أو خروج أخرى ما زالت جارية في تبويب آخر من هذا المتصفح. إعادة المحاولة بعد قليل متاحة. وإن طال ذلك، فإغلاق ذلك التبويب يحلّ الأمر.';

/** The wait for the cross-tab lock ended: another tab has held it too long. The work did not run,
 *  so nothing changed; `message` is Arabic and safe to show. */
export class TransitionBusy extends Error {
  constructor() {
    super(TRANSITION_BUSY);
    this.name = 'TransitionBusy';
  }
}

let tail: Promise<unknown> = Promise.resolve();
let running = 0;

async function underLock<T>(work: () => Promise<T>): Promise<T> {
  running += 1;
  let started = false;
  try {
    return await withLock(
      TRANSITION_LOCK,
      async () => {
        started = true;
        // What another tab changed while this one waited applies before anything else.
        syncScope();
        return work();
      },
      { waitMs: transitionTimeouts.lockWaitMs },
    );
  } catch (error) {
    // The wait ended before the lock was granted: the work never started, nothing changed, and the
    // queue of this tab goes on. A LockTimeout from inside the work is its own error, not this one.
    if (error instanceof LockTimeout && !started) throw new TransitionBusy();
    throw error;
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
