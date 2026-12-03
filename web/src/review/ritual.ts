// The weekly ritual's answers (W13, B.3): three optional free texts per week. No server holds them:
// they live on this device, in localStorage, under the per-person drafts prefix, so a sign-out clears
// them with the day drafts (`clearAllDrafts`). The key names the person and the first day of the week:
// `yawmi.draft.u.<user>.ritual.<YYYY-MM-DD>`. The day drafts' sweep (`pruneOldDrafts`) reads only
// `...u.<user>.day.`, so it never touches these. With nobody signed in nothing is read or written.
// Every storage call is guarded: a private window or full storage must not break the page.

import { DRAFT_PREFIX } from '../data/drafts';
import type { Day } from '../domain/types';
import { currentUser, mayAct } from '../sync/scope';

/** The longest answer, in characters. */
export const RITUAL_MAX = 400;

export const RITUAL_FIELDS = ['worked', 'stumbled', 'next'] as const;
export type RitualField = (typeof RITUAL_FIELDS)[number];
export type RitualAnswers = Record<RitualField, string>;

export const EMPTY_RITUAL: RitualAnswers = { worked: '', stumbled: '', next: '' };

/** The key of the person signed in now for the week starting `weekStart`; null when nobody is. */
export function ritualKey(weekStart: Day): string | null {
  const user = currentUser();
  return user === null ? null : `${DRAFT_PREFIX}u.${user}.ritual.${weekStart}`;
}

/** At least one answer has a word in it. */
export const hasAnswer = (a: RitualAnswers): boolean => RITUAL_FIELDS.some((f) => a[f].trim() !== '');

/** What was kept for this week on this device, or undefined. */
export function readRitual(weekStart: Day): RitualAnswers | undefined {
  const key = ritualKey(weekStart);
  if (key === null) return undefined;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return undefined;
    const value = JSON.parse(raw) as Partial<Record<RitualField, unknown>> | null;
    if (typeof value !== 'object' || value === null) return undefined;
    const out = { ...EMPTY_RITUAL };
    for (const f of RITUAL_FIELDS) {
      const v = value[f];
      if (typeof v === 'string') out[f] = v.slice(0, RITUAL_MAX);
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Keeps the answers on this device. False when nobody is signed in, the page is held (it still shows
 *  the previous person's words after another tab changed the person, SEC-5), or the device refused. */
export function writeRitual(weekStart: Day, answers: RitualAnswers): boolean {
  if (!mayAct()) return false;
  const key = ritualKey(weekStart);
  if (key === null) return false;
  try {
    localStorage.setItem(key, JSON.stringify(answers));
    return true;
  } catch {
    return false;
  }
}
