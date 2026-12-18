// The paced breath that runs (D-171 #13). It is held here, not in the page: leaving /breath puts the session
// aside on the session bar instead of ending it, and coming back finds it running. The page shows it
// (`useBreathRun`), the shell carries it (shell/session.ts: the bar, the pause, the end of its time while nobody
// looks). Every number is still computed from `startedMs` and the clock, so a tab that slept reads the right phase.

import { useEffect, useState } from 'preact/hooks';

import { mayAct, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { endBreath } from '../data/events';
import { beginFocus, type StartInput, takeFollowUp } from '../focus/start';
import { endRun, refreshFocus, startRun } from '../shell/session';
import type { PatternCode } from './patterns';
import type { Cue } from './sound';
import { type BreathEndedPayload, breathPayload, cycle, type Feeling, phaseAt } from './timing';

export interface BreathRun {
  /** Where the clock of the run starts: the real start moved on by the pauses that are over (every phase is read from it). */
  startedMs: number;
  /** The real start. It never moves: it is the start the server is told, and the day of the session (D-175). */
  beganMs: number;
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
    startedMs: run.beganMs,
    stoodMs: run.startedMs - run.beganMs,
    elapsedMs,
    plannedSeconds: run.minutes * 60,
    feeling,
  });
}

// The pacing: a tone at every change of phase, kept here so it goes on when the page is not open (a person who
// breathes with the eyes closed, on another page). Every phase is read from the start and the clock, so a late timer
// plays the phase it is in, once. The sound is the person's choice at the start (`cue` is null when it is off).
let paceTimer: ReturnType<typeof setTimeout> | null = null;
let lastPhase = '';

function stopPace(): void {
  if (paceTimer !== null) clearTimeout(paceTimer);
  paceTimer = null;
}

function pace(): void {
  stopPace();
  const run = current;
  if (run === null) return;
  const phases = cycle(run.pattern, run.rate);
  const tick = (): void => {
    paceTimer = null;
    const now = current;
    if (now === null) return;
    const elapsed = Date.now() - now.startedMs;
    // past the plan the end belongs to the page or the shell, and no tone is played for it
    if (elapsed >= now.minutes * 60_000) return;
    const position = phaseAt(phases, elapsed / 1000);
    const key = `${position.breaths}:${position.phase}`;
    if (key !== lastPhase) {
      lastPhase = key;
      now.cue?.play(position.phase);
    }
    paceTimer = setTimeout(tick, Math.max(50, position.secondsLeft * 1000 + 20));
  };
  tick();
}

/** The phase in words and how far into it, for the bar. */
function phaseDetail(now: number): { text: string; progress: number } | null {
  const run = current;
  if (run === null) return null;
  const position = phaseAt(cycle(run.pattern, run.rate), Math.max(0, now - run.startedMs) / 1000);
  return { text: position.phase === 'inhale' ? 'شهيق' : 'زفير', progress: position.progress };
}

/** Begins the run. Null when another session runs (two never run at once). */
export function startBreathRun(input: Omit<BreathRun, 'startedMs' | 'beganMs'>): BreathRun | null {
  const begun = Date.now();
  const run: BreathRun = { ...input, startedMs: begun, beganMs: begun };
  const started = startRun(
    { kind: 'breath', startedAt: new Date(run.startedMs).toISOString(), plannedMinutes: run.minutes },
    {
      finish: () => void finishAway(),
      detail: phaseDetail,
      pause: stopPace,
      drop: () => {
        // another person: the sound is let go of and nothing is recorded
        stopPace();
        current?.cue?.close();
        current = null;
        notify();
      },
      resume: (startedMs) => {
        if (current !== null) current = { ...current, startedMs };
        notify();
        // the tone of the phase it stands at, and on from there
        lastPhase = '';
        pace();
      },
    },
  );
  if (!started) return null;
  current = run;
  notify();
  lastPhase = '';
  pace();
  return run;
}

/** The run is over: the sound is let go of and the bar goes. `keepAside` is for a session that follows at once. */
export function clearBreathRun(options: { keepAside?: boolean } = {}): BreathRun | null {
  const run = current;
  if (run === null) return null;
  stopPace();
  run.cue?.close();
  current = null;
  endRun({ ...options, kind: 'breath' });
  notify();
  return run;
}

/** The focus that waited for this breath begins. It is the end of the breath that starts it, not the answer to the
 *  question after it: a person who follows a link from the question has still breathed, and the focus is on the bar.
 *  `ticket` is the one taken when the breath ended, before any await: the focus starts only for the person the breath
 *  was for. `beginFocus` takes its own ticket when it is called, so the check before it is what makes that ticket the
 *  same person's; the check after it keeps a person who changed in the meantime from being shown a session.
 *  True when a session was started. */
export async function handOverToFocus(after: StartInput, ticket: ScopeTicket): Promise<boolean> {
  if (!ticketHolds(ticket) || !mayAct()) return false;
  const state = await beginFocus(after);
  if (state === null || !ticketHolds(ticket)) return false;
  refreshFocus();
  return true;
}

/** The planned time came while no page held the run: it is recorded as it ran, complete and with no answer, for the
 *  person who started it (decided now, SEC-7), and the focus that was waiting for it begins. */
async function finishAway(): Promise<void> {
  const run = current;
  if (run === null) return;
  // the person this breath is for, decided before the follow-up is read and before any await
  const ticket = scopeTicket();
  const after = takeFollowUp();
  clearBreathRun({ keepAside: after !== null });
  if (!mayAct()) return;
  try {
    await endBreath(endedPayload(run, run.minutes * 60_000, null));
  } catch {
    // a refused enqueue says nothing was saved; there is no page to say it on
  }
  if (after !== null) await handOverToFocus(after, ticket);
}
