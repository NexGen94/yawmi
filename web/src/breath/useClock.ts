// Hooks that read time. They return what the clock says; nothing counts ticks, so a tab whose timers
// stopped for a while (a sleeping tab) reads the right time at the next tick or when it is shown.

import { useEffect, useState } from 'preact/hooks';

import { motionReduced, onMotionChange } from '../settings/motion-choice';

/** How often the display looks at the clock. The phase and the remaining time are computed from the
 *  timestamps each time, so this only decides how soon a change is shown. */
export const TICK_MS = 200;

/** `Date.now()`, renewed every `TICK_MS` while `active`, and at once when the page is shown again. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = (): void => setNow(Date.now());
    tick();
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active]);
  return now;
}

const REDUCED = '(prefers-reduced-motion: reduce)';

/** Whether there should be less motion: the system asks for it, or «تقليل الحركة» is on for this device (and when
 *  either changes). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => motionReduced());
  useEffect(() => {
    const change = (): void => setReduced(motionReduced());
    change();
    const query = window.matchMedia?.(REDUCED);
    query?.addEventListener?.('change', change);
    const stop = onMotionChange(change);
    return () => {
      query?.removeEventListener?.('change', change);
      stop();
    };
  }, []);
  return reduced;
}
