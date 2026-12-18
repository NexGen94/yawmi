// «تقليل الحركة» on this device (V3-09). By default the device decides (prefers-reduced-motion); switched on here, the
// motion is reduced on this device even when the system does not ask. Kept in localStorage under one key, like the
// theme (a per-device choice, never sent to the server), and applied as data-motion="reduce" on <html>:
// components.css stills every animation and transition under it, and useReducedMotion reads it. public/theme-init.js
// applies a saved choice before the first paint; this module keeps it in step afterwards.

export type Motion = 'system' | 'reduce';

export const MOTION_KEY = 'yawmi.motion';
const QUERY = '(prefers-reduced-motion: reduce)';

const listeners = new Set<() => void>();

/** The saved choice; «system» when nothing (or something unknown) is saved, or storage is blocked. */
export function readMotion(): Motion {
  try {
    return localStorage.getItem(MOTION_KEY) === 'reduce' ? 'reduce' : 'system';
  } catch {
    return 'system';
  }
}

/** Whether the system asks for less motion. */
export function systemReducesMotion(): boolean {
  return (typeof window !== 'undefined' && window.matchMedia?.(QUERY).matches) || false;
}

/** Less motion now: asked here, or by the system. */
export function motionReduced(): boolean {
  return (typeof document !== 'undefined' && document.documentElement.getAttribute('data-motion') === 'reduce') || systemReducesMotion();
}

/** Puts the choice on <html> (no attribute for «system»), without saving it. */
export function applyMotion(motion: Motion): void {
  const root = document.documentElement;
  if (motion === 'reduce') root.setAttribute('data-motion', 'reduce');
  else root.removeAttribute('data-motion');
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
