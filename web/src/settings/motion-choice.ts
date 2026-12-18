// The control side of «تقليل الحركة» (settings/motion.ts): whether motion is reduced now, saving a choice, and
// telling who listens. Apart from settings/motion.ts, whose reading and applying the first load runs (main.tsx),
// because only lazy pages read or change it (the first-load budget, tests/first-load-split.test.ts).

import { applyMotion, type Motion, MOTION_KEY } from './motion';

const QUERY = '(prefers-reduced-motion: reduce)';

const listeners = new Set<() => void>();

/** Whether the system asks for less motion. */
export function systemReducesMotion(): boolean {
  return (typeof window !== 'undefined' && window.matchMedia?.(QUERY).matches) || false;
}

/** Less motion now: asked here, or by the system. */
export function motionReduced(): boolean {
  return (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce') || systemReducesMotion();
}

/** Saves, applies and announces the choice. */
export function setMotion(motion: Motion): void {
  try {
    if (motion === 'reduce') localStorage.setItem(MOTION_KEY, 'reduce');
    else localStorage.removeItem(MOTION_KEY);
  } catch {
    /* storage blocked: the choice holds for this visit only */
  }
  applyMotion(motion);
  for (const listener of listeners) listener();
}

/** Called when the choice made here changes; returns the way to stop. */
export function onMotionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
