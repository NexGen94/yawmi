// The meditation that runs (D-171 #13). Its plan, its bell and the moment its minutes began are held here, not in
// the page (`local.ts` keeps the plan between the two routes): leaving /meditate/session puts the session aside on
// the bar, coming back finds it where it was, and its end is recorded by the shell when nobody is looking. The
// bell is placed ahead on the audio clock, so it rings on whichever page the person is.

import { mayAct, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { endMeditation } from '../data/events';
import type { BreathSessionOut } from '../breath/calc';
import { userToday } from '../lib/calendar';
import { endRun, startRun } from '../shell/session';
import type { Stroke } from './bell';
import { type Feeling, meditationPayload, type MeditationEndedPayload } from './calc';
import { bellMarks } from './config';
import { clearPlan, noteSaved, peekPlan, rememberSession, type StartPlan } from './local';

/** A finished session waiting for its question: it is queued when the question is answered or passed over, and
 *  with no answer if the page is left first. One event, once. */
export interface Finished {
  /** The real start of the minutes. */
  startedMs: number;
  /** The time it stood in pauses. */
  stoodMs?: number;
  seconds: number;
  completed: boolean;
}

/** The session as the week of this visit holds it until the server does: its day is the person's own. */
function localSession(id: string, payload: MeditationEndedPayload, startedMs: number): BreathSessionOut {
  return {
    id,
    day: userToday(new Date(startedMs)),
    started_at: payload.started_at ?? new Date(startedMs).toISOString(),
    ended_at: payload.ended_at ?? null,
    pattern: payload.practice,
    breaths_per_min: null,
    duration_seconds: payload.duration_seconds,
    completed: payload.completed,
    feeling: payload.feeling ?? null,
    kind: 'meditation',
  };
}

/** The session is queued; once it is, the person is told it was saved and it joins the week of this visit.
 *  `ticket`: the person the session ended for, when it waited for its question; by default the person now. */
export function recordMeditation(plan: StartPlan, finished: Finished, feeling: Feeling | null, ticket: ScopeTicket = scopeTicket()): void {
  // The person this session is recorded for is the one it ended for (SEC-7): a page that no longer belongs to its
  // person (this tab signed out, it followed another tab, or another person signed in over this tab while the
  // question was open) shows, queues and remembers nothing.
  if (!ticketHolds(ticket) || !mayAct()) return;
  const payload = meditationPayload({
    startedMs: finished.startedMs,
    stoodMs: finished.stoodMs,
    elapsedMs: finished.seconds * 1000,
    plannedSeconds: plan.minutes * 60,
    feeling,
  });
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  // The line and the week wait for the queue: a refused enqueue says nothing was saved, and the
  // rejection ends here (a held page is reloaded by auth/tabs.ts).
  void endMeditation(payload)
    .then((id) => {
      if (!ticketHolds(ticket)) return;
      noteSaved({ offline });
      rememberSession(localSession(id, payload, finished.startedMs));
    })
    .catch(() => undefined);
}

/** Places the bell for the minutes that began at `startMs`: the start, the marks, two strokes at the end. */
export function placeBell(plan: StartPlan, startMs: number): void {
  const bell = plan.player;
  if (bell === null || !plan.sound) return;
  const strokes: Stroke[] = [{ atMs: startMs, count: 1 }];
  for (const t of bellMarks(plan.minutes, plan.bell)) strokes.push({ atMs: startMs + t * 1000, count: 1 });
  strokes.push({ atMs: startMs + plan.minutes * 60_000, count: 2 });
  bell.schedule(strokes);
}

/** The last strokes of a session that ran out ring on for a few seconds. */
export function closeBell(plan: StartPlan, natural: boolean): void {
  const bell = plan.player;
  if (bell === null) return;
  if (natural) setTimeout(() => bell.close(), 4000);
  else bell.close();
}

/** Begins the run at `startedMs`. False when another session runs. */
export function beginMeditationRun(plan: StartPlan, startedMs: number): boolean {
  const started = startRun(
    { kind: 'meditate', startedAt: new Date(startedMs).toISOString(), plannedMinutes: plan.minutes },
    {
      // The hooks keep the plan of THIS run: whatever plan the start page holds later is another session's.
      finish: () => {
        // the planned time came while the page was not open: recorded complete, with no answer
        if (plan.beganMs === undefined) {
          endRun({ kind: 'meditate' });
          return;
        }
        const first = plan.firstMs ?? plan.beganMs;
        const finished: Finished = { startedMs: first, stoodMs: plan.beganMs - first, seconds: plan.minutes * 60, completed: true };
        endRun({ kind: 'meditate' });
        recordMeditation(plan, finished, null);
        closeBell(plan, true);
        if (peekPlan() === plan) clearPlan();
      },
      drop: () => {
        closeBell(plan, false);
        if (peekPlan() === plan) clearPlan();
      },
      pause: () => plan.player?.cancel(),
      resume: (movedMs) => {
        plan.beganMs = movedMs;
        placeBell(plan, movedMs);
      },
    },
  );
  if (started) {
    plan.beganMs = startedMs;
    plan.firstMs = startedMs;
  }
  return started;
}
