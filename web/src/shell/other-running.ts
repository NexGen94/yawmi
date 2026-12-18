// What a start page says while another session runs (one never starts over another), and the run of another tab it
// watches. Apart from shell/session.ts and shell/tabs.ts, which the first load runs for the session bar, because only
// the start pages ask (the first-load budget, tests/first-load-split.test.ts).

import { useEffect, useState } from 'preact/hooks';

import { type SessionKind, useActiveSession } from './session';
import { HEARTBEAT_MS, remoteRun, RUN_KEY, type RunKind } from './tabs';

/** The marker as it changes, in this tab and from another: the key's `storage` events, and a slow tick for a marker that
 *  went stale without being removed. Draws again on a change. */
export function useRemoteRun(): { kind: RunKind } | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = (event?: Event): void => {
      if (event instanceof StorageEvent && event.key !== null && event.key !== RUN_KEY) return;
      tick((n) => n + 1);
    };
    window.addEventListener('storage', update);
    const timer = setInterval(update, HEARTBEAT_MS);
    return () => {
      window.removeEventListener('storage', update);
      clearInterval(timer);
    };
  }, []);
  return remoteRun();
}

/** The words under a start button while another session (a breath, a meditation, a focus) runs: two never run at
 *  once, and the one that runs is on the bar under the page. */
export const OTHER_RUNNING = 'جلسة أخرى جارية الآن، وتُستكمل من الشريط أسفل الصفحة';

/** Whether a session of another kind than `kind` runs (the shell's run or the focus on this device): a start page
 *  of `kind` offers no start then. */
export function useOtherRunning(kind: SessionKind, path: string): boolean {
  const { session } = useActiveSession(path);
  const remote = useRemoteRun();
  // a focus session of another tab is the stored one, which the focus page shows itself
  return (session !== null && session.kind !== kind) || (remote !== null && !(kind === 'focus' && remote.kind === 'focus'));
}
