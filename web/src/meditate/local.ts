// What the meditation pages keep between the two routes (/meditate and /meditate/session) in memory, not on
// disk: the choice of the person, the plan handed to the session, the sessions finished in this visit that
// the server does not hold yet, and the line that says the last one was saved. A reload empties all of it,
// on purpose: a session opened cold has no plan and goes back to the idle page.

import { useEffect, useState } from 'preact/hooks';

import type { BreathSessionOut } from '../breath/calc';
import { onPersonChange, type ScopeTicket } from '../sync/scope';
import type { Bell } from './bell';
import { type BellChoice, DEFAULT_MINUTES } from './config';

export interface Choice {
  minutes: number;
  bell: BellChoice;
  /** Off until the person turns it on: the browser plays nothing by itself. */
  sound: boolean;
}

/** What «بدء التأمل» hands to the session: the choice, when it was asked for and the sound player, made inside
 *  that click (the browser allows a sound only after a gesture); `null` while the sound is off. */
export interface StartPlan extends Choice {
  createdMs: number;
  player: Bell | null;
  /** The person in force at «بدء التأمل» (SEC-7): the run begins, ends and is recorded for that person or for nobody. */
  ticket: ScopeTicket;
  /** When the minutes began (the end of the settle, or «بدء الآن»; moved on by a pause that was resumed), once they
   *  have: a session page opened again after the session was put aside finds its place by it. */
  beganMs?: number;
  /** The real start of the minutes. It never moves (a resume moves `beganMs`): it is the start the server is told,
   *  and the day of the session (D-175). */
  firstMs?: number;
}

export interface SavedNote {
  /** Whether the person was offline when it was saved: it then waits on the device. */
  offline: boolean;
}

const DEFAULT_CHOICE: Choice = { minutes: DEFAULT_MINUTES, bell: 'none', sound: false };

let choice: Choice = DEFAULT_CHOICE;
let plan: StartPlan | null = null;
let sessions: BreathSessionOut[] = [];
let saved: SavedNote | null = null;
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of [...listeners]) listener();
};

export const getChoice = (): Choice => choice;
export function setChoice(next: Choice): void {
  choice = next;
}

/** The plan for the session about to open. It stays until that session's page is left (`clearPlan`), so a
 *  remount of the page finds it; after that a forward button or a reload finds none and goes back to the
 *  idle page: an old plan must never start a session by itself. */
export function handOver(next: StartPlan): void {
  plan = next;
  saved = null;
  notify();
}
export const peekPlan = (): StartPlan | null => plan;
export function clearPlan(): void {
  plan = null;
}

/** A session finished in this visit: shown with the week until the server holds it. */
export function rememberSession(session: BreathSessionOut): void {
  sessions = [...sessions, session];
  notify();
}
export function noteSaved(note: SavedNote): void {
  saved = note;
  notify();
}

export function resetMeditateStore(): void {
  choice = DEFAULT_CHOICE;
  plan = null;
  sessions = [];
  saved = null;
  notify();
}

// Nothing of one person's stays for the next: a pairing or a switch in this tab does not reload the page, and
// the idle page merges `sessions` into the week. `onPersonChange`, not `onScopeChange`, which would also wipe a
// plan that is running.
onPersonChange(resetMeditateStore);

/** The sessions of this visit and the saved line, drawn again when either changes. */
export function useMeditateStore(): { sessions: readonly BreathSessionOut[]; saved: SavedNote | null } {
  const [, tick] = useState(0);
  useEffect(() => {
    const listener = (): void => tick((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return { sessions, saved };
}
