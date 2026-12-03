// The AI lines the person hid, remembered on this device (localStorage, never the server): keyed by
// day and kicker (and the line's place), so tomorrow's lines are new. Storage may be blocked or full: every
// read and write is guarded, and the page keeps the choice in memory for the visit. The choice is the
// signed-in person's (SEC-5 round 4): the key carries their id, so the next person on this device never
// finds lines hidden that they did not hide. A browser from before accounts keeps the plain key; one that
// uses accounts, with nobody signed in, reads and keeps nothing.

import { currentUser, isScoped } from '../../sync/scope';

const KEY = 'yawmi.ai-hidden';
/** Only the latest keys are kept: a key is useful for one day. */
const KEEP = 60;

/** The key of the person in force now, or null when nobody may keep a choice here. It reads the person
 *  this tab holds and never syncs from storage: it runs while rendering and inside a state updater,
 *  where a sync that notifies listeners must not run. */
function keyNow(): string | null {
  const user = currentUser();
  if (user !== null) return `${KEY}.${user}`;
  return isScoped() ? null : KEY;
}

export function readHidden(): Set<string> {
  try {
    const key = keyNow();
    if (key === null) return new Set();
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeHidden(keys: ReadonlySet<string>): void {
  try {
    const key = keyNow();
    if (key === null) return;
    localStorage.setItem(key, JSON.stringify([...keys].slice(-KEEP)));
  } catch {
    /* storage blocked: for this visit only */
  }
}

/** The key of one line: `2026-11-10|رؤية الصباح|0`. */
export const lineKey = (day: string, kicker: string, index: number): string => `${day}|${kicker}|${index}`;
