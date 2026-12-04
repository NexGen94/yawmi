// Whether the Umm al-Qura date shows beside the Gregorian one on the calendar (W12, م15). A choice of
// this device, like the digits (settings/digits.ts): remembered in the kv store, on by default, and the
// pages that show it draw again when it changes. No server preference. The hook reads the saved value
// itself the first time a page asks, so the setting does not depend on the start-up restore. The kv
// store is the signed-in person's own, and signing out does not reload the page, so a change of person
// forgets what was read and reads again: the next person never inherits the choice of the last one.

import { useEffect, useState } from 'preact/hooks';

import { kvGet, kvSet, mayAct } from '../data/cache';
import { onScopeChange, scopeGeneration } from '../sync/scope';

const KEY = 'hijri';
const listeners = new Set<() => void>();

let current = true;
let loaded = false;
/** The saved choice has been read (or there was none): until then the page holds back what depends on it,
 *  so a device that turned the Hijri date off never sees it drawn for a moment. */
let settled = false;
/** The person chose on this visit: a saved value read later must not undo it. */
let chosen = false;

/** Whether the Hijri date shows (on until the person turns it off). */
export function getHijri(): boolean {
  return current;
}

/** Puts the choice in force, remembers it on this device, and redraws what listens. */
export function applyHijri(next: boolean, remember = true): void {
  if (remember) {
    // a held page (its person left) writes nothing, and keeps nothing in memory: it is about to go away
    if (!mayAct()) return;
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
  const scope = scopeGeneration();
  const saved = await kvGet<unknown>(KEY).catch(() => undefined);
  // another person signed in while the read was out: it is theirs no more
  if (scope !== scopeGeneration()) return;
  if (!chosen && typeof saved === 'boolean') applyHijri(saved, false);
  if (!settled) {
    settled = true;
    for (const listener of [...listeners]) listener();
  }
}

/** Forgets what was read, so the next hook reads the device again (tests, and a new sign-in). */
export function resetHijriMemory(): void {
  current = true;
  loaded = false;
  settled = false;
  chosen = false;
}

// A change of person: back to the default (shown), the pages that listen draw again, and the new
// person's own saved choice is read. The outbox closed the old database first (it subscribed before
// this module could be imported), so the read is theirs.
onScopeChange(() => {
  const was = [current, settled];
  resetHijriMemory();
  if (was[0] !== current || was[1] !== settled) for (const listener of [...listeners]) listener();
  if (listeners.size > 0) void restoreHijri();
});

/** The choice in force and whether it has been read yet; the component draws again when either changes. */
export function useHijriState(): { readonly on: boolean; readonly settled: boolean } {
  const [state, setState] = useState(() => ({ on: getHijri(), settled }));
  useEffect(() => {
    const listener = (): void => setState((was) => (was.on === current && was.settled === settled ? was : { on: current, settled }));
    listeners.add(listener);
    if (!loaded) void restoreHijri();
    // a change between the first render and this effect
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return state;
}

/** The choice in force; the component draws again when it changes. */
export function useHijri(): boolean {
  return useHijriState().on;
}
