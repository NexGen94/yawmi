// The paced breath that runs (D-171 #13). It is held here, not in the page: leaving /breath puts the session
// aside on the session bar instead of ending it, and coming back finds it running. The page shows it
// (`useBreathRun`), the shell carries it (shell/session.ts: the bar, the pause, the end of its time while nobody
// looks). Every number is still computed from `startedMs` and the clock, so a tab that slept reads the right phase.

import { useEffect, useState } from 'preact/hooks';

import { mayAct, scopeTicket, ticketHolds } from '../data/cache';
import { endBreath } from '../data/events';
import { beginFocus, takeFollowUp } from '../focus/start';
import { endRun, refreshFocus, startRun } from '../shell/session';
import type { PatternCode } from './patterns';
import type { Cue } from './sound';
import { type BreathEndedPayload, breathPayload, type Feeling } from './timing';

export interface BreathRun {
  startedMs: number;
  pattern: PatternCode;
  rate: number;
  minutes: number;
  /** Plays a tone at each change of phase; null while the sound is off. */
  cue: Cue | null;
}

let current: BreathRun | null = null;
const listeners = new Set<() => void>();
const notify = (): void => {
  for (const listener of [...listeners]) listener();
};

export const peekBreathRun = (): BreathRun | null => current;

/** The run, drawn again when it changes (its start moves on a resume). */
export function useBreathRun(): BreathRun | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = (): void => tick((n) => n + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return current;
}

/** What a session that ran `elapsedMs` of a plan of `minutes` is, as the event wants it. */
export function endedPayload(run: BreathRun, elapsedMs: number, feeling: Feeling | null): BreathEndedPayload {
  return breathPayload({
    pattern: run.pattern,
    rate: run.rate,
    startedMs: run.startedMs,
    elapsedMs,
    plannedSeconds: run.minutes * 60,
    feeling,
  });
}

/** Begins the run. Null when another session runs (two never run at once). */
export function startBreathRun(input: Omit<BreathRun, 'startedMs'>): BreathRun | null {
  const run: BreathRun = { ...input, startedMs: Date.now() };
  const started = startRun(
    { kind: 'breath', startedAt: new Date(run.startedMs).toISOString(), plannedMinutes: run.minutes },
    {
      finish: () => void finishAway(),
      drop: () => {
        // another person: the sound is let go of and nothing is recorded
        current?.cue?.close();
        current = null;
        notify();
      },
      resume: (startedMs) => {
        if (current !== null) current = { ...current, startedMs };
        notify();
      },
    },
  );
  if (!started) return null;
  current = run;
  notify();
  return run;
}

/** The run is over: the sound is let go of and the bar goes. `keepAside` is for a session that follows at once. */
export function clearBreathRun(options: { keepAside?: boolean } = {}): BreathRun | null {
  const run = current;
  if (run === null) return null;
  run.cue?.close();
  current = null;
  endRun({ ...options, kind: 'breath' });
  notify();
  return run;
}

/** The planned time came while no page held the run: it is recorded as it ran, complete and with no answer, for the
 *  person who started it (decided now, SEC-7), and the focus that was waiting for it begins. */
async function finishAway(): Promise<void> {
  const run = current;
  if (run === null) return;
  const ticket = scopeTicket();
  const after = takeFollowUp();
  clearBreathRun({ keepAside: after !== null });
  if (!mayAct()) return;
  try {
    await endBreath(endedPayload(run, run.minutes * 60_000, null));
  } catch {
    // a refused enqueue says nothing was saved; there is no page to say it on
  }
  if (after !== null && ticketHolds(ticket)) {
    await beginFocus(after);
    refreshFocus();
  }
}
