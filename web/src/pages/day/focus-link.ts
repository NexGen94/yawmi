// Where «بدء تركيز» of the morning leads (V3-05, plan 3.2): the focus page with the minutes the morning planned,
// so the session starts as long as was decided. The start goes through V3-02's `beginFocus`, which keeps one
// session at a time: a session that already runs (here or in another tab) is never replaced.

import { beginFocus } from '../../focus/start';

/** `/focus?minutes=N` with the planned minutes, or `/focus` as it is without a figure. */
export function focusHref(minutes: number | null): string {
  return minutes === null ? '/focus' : `/focus?minutes=${minutes}`;
}

/** Starts the planned focus and opens the focus page on it. When `beginFocus` starts nothing (a session runs, or
 *  the account may not act), the page opens with the minutes chosen, so the person sees what runs or starts it there. */
export async function startPlannedFocus(minutes: number, go: (href: string) => void): Promise<void> {
  const started = await beginFocus({ minutes });
  go(started === null ? focusHref(minutes) : '/focus');
}
