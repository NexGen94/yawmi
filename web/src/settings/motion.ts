// «تقليل الحركة» on this device (V3-09). By default the device decides (prefers-reduced-motion); switched on here, the
// motion is reduced on this device even when the system does not ask. Kept in localStorage under one key, like the
// theme (a per-device choice, never sent to the server), and applied as data-motion="reduce" on <html>:
// components.css stills every animation and transition under it, and useReducedMotion reads it. public/theme-init.js
// applies a saved choice before the first paint; this module keeps it in step afterwards.

export type Motion = 'system' | 'reduce';

export const MOTION_KEY = 'yawmi.motion';

/** The saved choice; «system» when nothing (or something unknown) is saved, or storage is blocked. */
export function readMotion(): Motion {
  try {
    return localStorage.getItem(MOTION_KEY) === 'reduce' ? 'reduce' : 'system';
  } catch {
    return 'system';
  }
}

/** Puts the choice on <html> (no attribute for «system»), without saving it. */
export function applyMotion(motion: Motion): void {
  const root = document.documentElement;
  if (motion === 'reduce') root.dataset.motion = 'reduce';
  else delete root.dataset.motion;
}
