// Starting a focus session, apart from the focus page: the page starts one with «بدء», and the breath page
// starts one when a breath that was begun «before the focus» ends (the hand-over, D-171 #13). The state goes to
// `kv` first (a running session is never lost to a failed send), then one `focus_started` is queued.

import { useEffect, useState } from 'preact/hooks';

import type { components } from '../api/schema';
import { mayAct, scopeTicket, ticketHolds } from '../data/cache';
import { startFocus } from '../data/events';
import { hasRun } from '../shell/session';
import { claimRun, remoteRun } from '../shell/tabs';
import { onPersonChange } from '../sync/scope';
import { type FocusSessionState, loadSession, saveSession } from './timer';

type FocusStartedPayload = components['schemas']['FocusStartedPayload'];

export interface StartInput {
  minutes: number;
  goalRef?: string | null;
  habitCode?: string | null;
  planId?: string | null;
}

/** The server takes references up to 64 characters on these events. */
const REF_MAX = 64;
const fit = (ref: string | null | undefined): string | undefined => (ref && ref.length <= REF_MAX ? ref : undefined);

/** Starts the session for the person in force. The state it saved, or null when nothing was started (the person
 *  changed, or the device refused the write). */
export async function beginFocus(input: StartInput): Promise<FocusSessionState | null> {
  const ticket = scopeTicket();
  if (!mayAct()) return null;
  // one session at a time: the one on the device is never replaced, and a breath or a meditation that runs is not
  // started over
  // (the stored session is read again here, at the moment of the start, not taken from what the page showed; and a breath
  // or a meditation that another tab runs is marked in `localStorage`)
  const remote = remoteRun();
  if (hasRun() || (remote !== null && remote.kind !== 'focus') || (await loadSession()) !== null) return null;
  const goalRef = fit(input.goalRef);
  const habitCode = fit(input.habitCode);
  const state: FocusSessionState = {
    startedAt: new Date().toISOString(),
    plannedMinutes: input.minutes,
    ...(goalRef ? { goalRef } : {}),
    ...(habitCode ? { habitCode } : {}),
    ...(input.planId ? { planId: input.planId } : {}),
  };
  // The local state first: the running session is never lost to a failed send.
  if (!(await saveSession(state, ticket))) return null;
  claimRun('focus');
  // The generated type lists the fields with a server default as required (nulls); the server
  // takes them absent, and an absent one is simply not said.
  const payload = {
    planned_minutes: state.plannedMinutes,
    ...(goalRef ? { goal_ref: goalRef } : {}),
    ...(habitCode ? { habit_code: habitCode } : {}),
    ...(input.planId ? { plan_id: input.planId } : {}),
  };
  if (ticketHolds(ticket)) await startFocus(payload as FocusStartedPayload);
  return state;
}

// «تنفّس أولاً»: the focus the person chose, waiting for the breath that comes before it. In memory only, like
// the meditation plan: a reload empties it, and an old choice must never start a session by itself.
let followUp: StartInput | null = null;
const followListeners = new Set<() => void>();
const notifyFollow = (): void => {
  for (const listener of [...followListeners]) listener();
};

export function setFollowUp(input: StartInput): void {
  followUp = input;
  notifyFollow();
}
export const peekFollowUp = (): StartInput | null => followUp;
/** The choice, once: taking it empties it. */
export function takeFollowUp(): StartInput | null {
  const taken = followUp;
  followUp = null;
  if (taken !== null) notifyFollow();
  return taken;
}
export function clearFollowUp(): void {
  takeFollowUp();
}
export function onFollowUpChange(listener: () => void): () => void {
  followListeners.add(listener);
  return () => {
    followListeners.delete(listener);
  };
}

onPersonChange(clearFollowUp);

/** The focus waiting for a breath, drawn again when it changes. */
export function useFollowUp(): StartInput | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = (): void => tick((n) => n + 1);
    return onFollowUpChange(update);
  }, []);
  return followUp;
}
