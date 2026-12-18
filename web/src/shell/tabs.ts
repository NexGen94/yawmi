// One session at a time across the tabs of one browser. A breath and a meditation live in the memory of their tab, and
// the focus session in `kv` (shared, but read by a poll): none of that tells another tab at the moment it matters.
// So a tab that runs a session writes a marker to `localStorage` and keeps its heartbeat; another tab reads it
// when it is asked to start (the guard is synchronous) and hears the `storage` event when it changes. A marker that
// has no heartbeat for 90 s belongs to a tab that is gone and is not read. The marker is the person's own: another
// person's marker in the same browser is nothing to this one.

import { useEffect, useState } from 'preact/hooks';

import { storedUser } from '../sync/scope';

export const RUN_KEY = 'yawmi.run';
/** Written once each time this tab changes the stored focus session (a pause, a resume, a longer plan, the wrap-up):
 *  the other tabs hear its `storage` event and read the session again (D-175). The tab that writes it hears nothing,
 *  so no tab writes it back. */
export const FOCUS_KEY = 'yawmi.focus';
/** A marker older than this has no tab behind it. */
export const FRESH_MS = 90_000;
/** How often a tab that runs a session says so again. */
export const HEARTBEAT_MS = 15_000;

export type RunKind = 'focus' | 'breath' | 'meditate';

interface Marker {
  tab: string;
  user: string | null;
  kind: RunKind;
  at: number;
}

const TAB = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function read(): Marker | null {
  try {
    const value = JSON.parse(localStorage.getItem(RUN_KEY) ?? 'null') as Partial<Marker> | null;
    if (value === null || typeof value.tab !== 'string' || typeof value.at !== 'number') return null;
    if (value.kind !== 'focus' && value.kind !== 'breath' && value.kind !== 'meditate') return null;
    return { tab: value.tab, user: typeof value.user === 'string' ? value.user : null, kind: value.kind, at: value.at };
  } catch {
    return null;
  }
}

/** Says that this tab runs a session of `kind`. Without `refresh` it writes only when nothing says so yet: a fresh marker of
 *  this kind and this person, from any tab, is already the truth, and a write that repeated it would fire the `storage`
 *  event in the other tabs, which would read and write it back, for as long as the session lasts. The heartbeat is the
 *  one that writes again (`refresh`), every HEARTBEAT_MS. */
export function claimRun(kind: RunKind, refresh = false): void {
  try {
    if (!refresh) {
      const there = read();
      if (there !== null && there.kind === kind && (there.user ?? null) === (storedUser() ?? null) && Date.now() - there.at < HEARTBEAT_MS) return;
    }
    const marker: Marker = { tab: TAB, user: storedUser() ?? null, kind, at: Date.now() };
    localStorage.setItem(RUN_KEY, JSON.stringify(marker));
  } catch {
    // a browser that refuses storage has no other tab to tell
  }
}

/** The session is over: this tab's marker goes (a focus marker goes whoever wrote it: the stored session is its truth). */
export function releaseRun(kind: RunKind): void {
  try {
    const marker = read();
    if (marker !== null && marker.kind === kind && (kind === 'focus' || marker.tab === TAB)) localStorage.removeItem(RUN_KEY);
  } catch {
    // nothing to take away
  }
}

/** The session another tab runs (or the focus session of any tab), when its marker is fresh and is this person's;
 *  null when nothing does. A breath or a meditation of this very tab is not "another tab's". */
export function remoteRun(now: number = Date.now()): { kind: RunKind } | null {
  const marker = read();
  if (marker === null || now - marker.at >= FRESH_MS) return null;
  if ((marker.user ?? null) !== (storedUser() ?? null)) return null;
  if (marker.tab === TAB && marker.kind !== 'focus') return null;
  return { kind: marker.kind };
}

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

/** Tells the other tabs that this one changed the stored focus session: they read it again. */
export function signalFocus(): void {
  try {
    localStorage.setItem(FOCUS_KEY, `${TAB}:${Date.now()}:${Math.random().toString(36).slice(2)}`);
  } catch {
    // a browser that refuses storage has no other tab to tell
  }
}

/** `listener` is called when another tab changed the stored focus session (its `signalFocus`). */
export function onFocusSignal(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const hear = (event: StorageEvent): void => {
    if (event.key === FOCUS_KEY) listener();
  };
  window.addEventListener('storage', hear);
  return () => window.removeEventListener('storage', hear);
}
