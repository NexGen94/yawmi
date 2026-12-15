// The running session. Its state is a start time and a planned length, kept in `kv` under
// `focus_session`; what the screen shows is computed from the clock each time it is drawn, never
// counted by ticks. A reload, a sleeping tab or hours offline therefore change nothing: the next
// reading is exact. (Design 9.5: the counter keeps going up after the planned time.)

import { kvDelete, kvGet, kvSetFor, mayAct, scopeTicket, type ScopeTicket } from '../data/cache';
import { fmt } from '../lib/format';

export interface FocusSessionState {
  /** ISO instant the session began. */
  startedAt: string;
  plannedMinutes: number;
  goalRef?: string;
  habitCode?: string;
  planId?: string;
  /** The ISO instant the person paused it from the session bar; absent while it runs. The clock stands at this
   *  moment until «استئناف» moves the start forward by the time that passed. */
  pausedAt?: string;
}

const SESSION_KEY = 'focus_session';
/** While the wrap-up (rating and next step) is open the session is frozen at the moment «إنهاء» was
 *  pressed; the moment lives here so a reload does not let the time run on. */
const ENDING_KEY = 'focus_ending';

const MS_PER_MINUTE = 60_000;

const startMs = (s: FocusSessionState): number => Date.parse(s.startedAt);

/** The moment the clock reads: the clock itself, or the pause while the session is paused. */
const clockMs = (s: FocusSessionState, now: Date): number => {
  const paused = s.pausedAt === undefined ? Number.NaN : Date.parse(s.pausedAt);
  return Number.isFinite(paused) ? Math.min(now.getTime(), paused) : now.getTime();
};

/** Seconds since the start, never negative (a clock set back reads as 0). */
export function elapsedSeconds(s: FocusSessionState, now: Date): number {
  const ms = clockMs(s, now) - startMs(s);
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
}

/** Minutes since the start, with the seconds as a fraction, never negative. */
export function elapsedMinutes(s: FocusSessionState, now: Date): number {
  const ms = clockMs(s, now) - startMs(s);
  return Number.isFinite(ms) ? Math.max(0, ms / MS_PER_MINUTE) : 0;
}

/** `running` until the planned time, `overflow` from it on. */
export function phase(s: FocusSessionState, now: Date): 'running' | 'overflow' {
  return elapsedMinutes(s, now) >= s.plannedMinutes ? 'overflow' : 'running';
}

/** What is recorded for a session: whole minutes, to the nearest. */
export function recordedMinutes(elapsed: number): number {
  return Math.max(0, Math.round(elapsed));
}

/** «25:00»: minutes and seconds, two digits each, in the digits of the setting. */
export function clockText(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const two = { minimumIntegerDigits: 2 };
  return `${fmt.num(Math.floor(total / 60), two)}:${fmt.num(total % 60, two)}`;
}

function isState(value: unknown): value is FocusSessionState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const optional = (key: string): boolean => v[key] === undefined || typeof v[key] === 'string';
  return (
    typeof v.startedAt === 'string' &&
    Number.isFinite(Date.parse(v.startedAt)) &&
    typeof v.plannedMinutes === 'number' &&
    v.plannedMinutes > 0 &&
    optional('goalRef') &&
    optional('habitCode') &&
    optional('planId') &&
    optional('pausedAt')
  );
}

/** The session in progress, or null (also for a stored value that is not a session). */
export async function loadSession(): Promise<FocusSessionState | null> {
  const value = await kvGet<unknown>(SESSION_KEY);
  return isState(value) ? value : null;
}

/** Saves the running session in the scope `ticket` was taken for; false (nothing written) when it no longer holds. */
export function saveSession(s: FocusSessionState, ticket: ScopeTicket): Promise<boolean> {
  return kvSetFor(SESSION_KEY, s, ticket);
}

/** Ends the stored session together with its frozen end moment. */
export function clearSession(): Promise<void> {
  return kvDelete(SESSION_KEY, ENDING_KEY);
}

/** The ISO moment «إنهاء» was pressed, while the wrap-up is open. */
export async function loadEnding(): Promise<string | null> {
  const value = await kvGet<unknown>(ENDING_KEY);
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

export function saveEnding(endedAt: string, ticket: ScopeTicket): Promise<boolean> {
  return kvSetFor(ENDING_KEY, endedAt, ticket);
}

// The stored session changes from outside the focus page too (the session bar pauses and resumes it, a
// hand-over from the breath page starts it): whoever shows it listens, and reads it again.
const changeListeners = new Set<() => void>();

/** `listener` is called after the stored session was written or cleared from outside the focus page. */
export function onStoredSessionChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function notifyStoredSessionChange(): void {
  for (const listener of [...changeListeners]) listener();
}

/** Pauses the running session at `now`: its clock stands. False (nothing written) when none runs, it is already
 *  paused, its wrap-up is open or the person no longer holds this page. */
export async function pauseStored(now: Date = new Date()): Promise<boolean> {
  const ticket = scopeTicket();
  if (!mayAct()) return false;
  const [stored, ending] = await Promise.all([loadSession(), loadEnding()]);
  if (stored === null || ending !== null || stored.pausedAt !== undefined) return false;
  const done = await saveSession({ ...stored, pausedAt: now.toISOString() }, ticket);
  if (done) notifyStoredSessionChange();
  return done;
}

/** Resumes it: the start moves forward by the time it stood, so every reading is as if it had not stopped. */
export async function resumeStored(now: Date = new Date()): Promise<boolean> {
  const ticket = scopeTicket();
  if (!mayAct()) return false;
  const stored = await loadSession();
  if (stored === null || stored.pausedAt === undefined) return false;
  const stood = Math.max(0, now.getTime() - Date.parse(stored.pausedAt));
  const { pausedAt: _gone, ...rest } = stored;
  const done = await saveSession({ ...rest, startedAt: new Date(Date.parse(stored.startedAt) + stood).toISOString() }, ticket);
  if (done) notifyStoredSessionChange();
  return done;
}
