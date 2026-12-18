// What the meditation page computes: the event of one session and the minutes of a week. Everything is a
// function of timestamps, like the breathing page: a tab that slept reads the same time as one that ticked.

import type { components } from '../api/schema';
import type { BreathSessionOut } from '../breath/calc';
import { clampSeconds } from '../breath/timing';
import { periodBounds } from '../domain/periods';
import type { Day, WeekStart } from '../domain/types';
import { MAX_SECONDS, PRACTICE } from './config';

export type MeditationEndedPayload = components['schemas']['MeditationEndedPayload'];
export type Feeling = NonNullable<MeditationEndedPayload['feeling']>;

export interface SessionInput {
  /** When the minutes began: the end of the settle, or the tap on «بدء الآن». */
  startedMs: number;
  /** Time from the start to the end, as measured by the clock, less the time it stood in pauses. */
  elapsedMs: number;
  /** The time it stood in pauses that are over: the end is that much later, the start stays the real one (D-175). */
  stoodMs?: number;
  plannedSeconds: number;
  feeling: Feeling | null;
}

/** The whole seconds a session counts: from the start to the end, never more than the plan or an hour. */
export function sessionSeconds(elapsedMs: number, plannedSeconds: number): number {
  return clampSeconds(elapsedMs, Math.min(plannedSeconds, MAX_SECONDS));
}

/** The event of one session. It cannot last longer than it was planned (a tab that woke late is not a
 *  longer session), and one that ends before its plan is not completed. The settle is not in it. */
export function meditationPayload(input: SessionInput): MeditationEndedPayload {
  const seconds = sessionSeconds(input.elapsedMs, input.plannedSeconds);
  return {
    practice: PRACTICE,
    started_at: new Date(input.startedMs).toISOString(),
    ended_at: new Date(input.startedMs + Math.max(0, input.stoodMs ?? 0) + seconds * 1000).toISOString(),
    duration_seconds: seconds,
    completed: seconds >= input.plannedSeconds,
    feeling: input.feeling,
  };
}

/** The meditation sessions of the week of `today`: only that kind, whatever else the list holds. */
export function weekSessions(sessions: readonly BreathSessionOut[], today: Day, weekStart: WeekStart): BreathSessionOut[] {
  const { start, end } = periodBounds(today, 'week', weekStart);
  return sessions.filter((s) => s.kind === 'meditation' && s.day >= start && s.day <= end);
}

/** Whole minutes of those sessions: the sum of their seconds over 60, rounded down; a session that ended
 *  early counts the time it lasted. */
export function weekMinutes(sessions: readonly BreathSessionOut[], today: Day, weekStart: WeekStart): number {
  const seconds = weekSessions(sessions, today, weekStart).reduce((sum, s) => sum + (s.duration_seconds ?? 0), 0);
  return Math.floor(seconds / 60);
}

/** The days of the week with at least one session. */
export function weekDays(sessions: readonly BreathSessionOut[], today: Day, weekStart: WeekStart): number {
  return new Set(weekSessions(sessions, today, weekStart).map((s) => s.day)).size;
}
