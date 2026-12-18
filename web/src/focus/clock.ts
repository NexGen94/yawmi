// What the focus page reads from a running session's clock: the time since the start, the phase, and the minutes
// recorded. Apart from focus/timer.ts, which the first load reads for the session bar, because only the focus page
// reads them (the first-load budget, tests/first-load-split.test.ts).

import { activeStartMs, type FocusSessionState } from './timer';

const MS_PER_MINUTE = 60_000;

/** The moment the clock reads: the clock itself, or the pause while the session is paused. */
const clockMs = (s: FocusSessionState, now: Date): number => {
  const paused = s.pausedAt === undefined ? Number.NaN : Date.parse(s.pausedAt);
  return Number.isFinite(paused) ? Math.min(now.getTime(), paused) : now.getTime();
};

/** Seconds since the start, never negative (a clock set back reads as 0). */
export function elapsedSeconds(s: FocusSessionState, now: Date): number {
  const ms = clockMs(s, now) - activeStartMs(s);
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
}

/** Minutes since the start, with the seconds as a fraction, never negative. */
export function elapsedMinutes(s: FocusSessionState, now: Date): number {
  const ms = clockMs(s, now) - activeStartMs(s);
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
