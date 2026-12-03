// Whether the Umm al-Qura date shows beside the Gregorian one on the calendar (W12, م15). A choice of
// this device, like the digits (settings/digits.ts): remembered in the kv store, on by default, and the
// pages that show it draw again when it changes. No server preference. The hook reads the saved value
// itself the first time a page asks, so the setting does not depend on the start-up restore.

import { useEffect, useState } from 'preact/hooks';

import { kvGet, kvSet } from '../data/cache';

const KEY = 'hijri';
const listeners = new Set<() => void>();

let current = true;
let loaded = false;
/** The person chose on this visit: a saved value read later must not undo it. */
let chosen = false;

/** Whether the Hijri date shows (on until the person turns it off). */
export function getHijri(): boolean {
  return current;
}

/** Puts the choice in force, remembers it on this device, and redraws what listens. */
export function applyHijri(next: boolean, remember = true): void {
  if (remember) {
    chosen = true;
    void kvSet(KEY, next).catch(() => undefined);
  }
  if (next === current) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

/** The choice this device remembers; nothing saved leaves it on. */
export async function restoreHijri(): Promise<void> {
  loaded = true;
  const saved = await kvGet<unknown>(KEY).catch(() => undefined);
  if (!chosen && typeof saved === 'boolean') applyHijri(saved, false);
}

/** Forgets what was read, so the next hook reads the device again (tests, and a new sign-in). */
export function resetHijriMemory(): void {
  current = true;
  loaded = false;
  chosen = false;
}

/** The choice in force; the component draws again when it changes. */
export function useHijri(): boolean {
  const [on, setOn] = useState<boolean>(getHijri);
  useEffect(() => {
    const listener = (): void => setOn(getHijri());
    listeners.add(listener);
    if (!loaded) void restoreHijri();
    // a change between the first render and this effect
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return on;
}
