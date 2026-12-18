// Saving a habit from the editor: a direct request (settings are never queued; only logs are), and
// the one place that turns a reply into what the page shows. A habit is created with `POST
// /v1/habits` and changed with `PATCH /v1/habits/{code}` carrying only what changed (`toHabitPatch`).
// An «average» habit also puts its indicator, `avg_7d` over its own logs, after the habit is saved.

import { UserChanged } from '../api/auth';
import { api } from '../api/client';
import { mayAct, scopeFetch, scopeTicket, ticketHolds } from '../data/cache';
import { userToday } from '../lib/today';
import { isAbortOrTimeout } from '../lib/timeout';
import { type FormErrors, type HabitForm, toHabitIn, toHabitPatch, validate } from './form';
import { DRAFT_FAILED, requestDraft } from './draft';
import type { HabitOut, HabitPatch } from './types';

/** How long the server has to answer, the reading of a refusal included. */
export const SAVE_TIMEOUT_MS = 15_000;

/** What the page says when the answer did not arrive in time (the habit may or may not be saved). */
export const TIMEOUT_MESSAGE = 'انتهت المهلة؛ يمكن المحاولة ثانية';
/** What the page says beside a save button that cannot act. */
export const OFFLINE_MESSAGE = 'يحتاج اتصالاً';
export const FAILED_MESSAGE = 'تعذّر الحفظ؛ يمكن المحاولة ثانية';

export type SaveResult =
  | { ok: true; habit: HabitOut; /** The habit is saved but its average indicator was not. */ indicator?: 'failed' }
  | {
      ok: false;
      /** `failed`: the server answered with an error that no field explains (5xx, a vanished habit). */
      kind: 'validation' | 'offline' | 'timeout' | 'locked' | 'failed';
      errors?: FormErrors;
    };

export interface SaveOptions {
  /** The habit already has an average indicator of ours: it is put again, or removed if the habit is no longer an average. */
  hadAverage?: boolean;
}

const FIELD_ERROR = 'القيمة غير مقبولة.';
const POLARITY_LOCKED = 'polarity_locked';

interface RefusalBody {
  detail?: unknown;
  errors?: { loc?: unknown[]; type?: unknown }[];
}

const isFormField = (name: unknown, f: HabitForm): name is keyof HabitForm => typeof name === 'string' && name in f;

/** A 4xx reply of the habits routes as a result. */
function refusal(status: number, body: unknown, f: HabitForm): SaveResult {
  const { detail, errors } = (typeof body === 'object' && body !== null ? body : {}) as RefusalBody;
  const message = typeof detail === 'string' && detail !== '' ? detail : FIELD_ERROR;
  if (status === 409) return { ok: false, kind: 'locked', errors: { system: message } };
  if (status === 422) {
    const items = Array.isArray(errors) ? errors : [];
    if (items.some((e) => e.type === POLARITY_LOCKED)) {
      return { ok: false, kind: 'locked', errors: { polarity: message } };
    }
    const fields: FormErrors = {};
    for (const item of items) {
      const name = item.loc?.[1];
      if (isFormField(name, f)) fields[name] = FIELD_ERROR;
    }
    return { ok: false, kind: 'validation', errors: fields };
  }
  return { ok: false, kind: 'failed' };
}

type ScopeFetch = ReturnType<typeof scopeFetch>;

/** `put` the average indicator of a habit: its 7-day average of its own logs against its target. */
async function putAverage(code: string, target: number, signal: AbortSignal, fetch: ScopeFetch): Promise<boolean> {
  const result = await api.PUT('/v1/indicators/{subject_kind}/{subject_ref}', {
    params: { path: { subject_kind: 'habit', subject_ref: code } },
    body: {
      subject_kind: 'habit',
      subject_ref: code,
      source: 'habit_logs',
      measure: 'avg_7d',
      target,
      period: 'day',
      display: 'number',
    },
    signal,
    fetch,
  });
  return result.response.ok;
}

async function removeAverage(code: string, signal: AbortSignal, fetch: ScopeFetch): Promise<void> {
  await api.DELETE('/v1/indicators/{subject_kind}/{subject_ref}', {
    params: { path: { subject_kind: 'habit', subject_ref: code } },
    signal,
    fetch,
  });
}

/** Saves the form: creates the habit, or (with `original`) patches it. Never throws. */
export async function saveHabit(f: HabitForm, original?: HabitOut, options: SaveOptions = {}): Promise<SaveResult> {
  const errors = validate(f, userToday());
  if (original !== undefined && f.start_day === null) errors.start_day = 'تاريخ البداية مطلوب.';
  if (Object.keys(errors).length > 0) return { ok: false, kind: 'validation', errors };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, kind: 'offline' };

  // Two requests are one action: the person it is for is decided once, here (SEC-7). A change of person
  // in this tab does not set `held`, so the second request would go out under B with A's habit.
  const ticket = scopeTicket();
  if (!mayAct()) return { ok: false, kind: 'failed' };
  const fetch = scopeFetch();
  const signal = AbortSignal.timeout(SAVE_TIMEOUT_MS);
  try {
    let habit: HabitOut;
    if (original === undefined) {
      const created = await api.POST('/v1/habits', { body: toHabitIn(f), signal, fetch });
      if (!ticketHolds(ticket)) return { ok: false, kind: 'failed' };
      if (!created.response.ok || created.data === undefined) return refusal(created.response.status, created.error, f);
      habit = created.data;
    } else {
      const patch = toHabitPatch(original, f);
      if (Object.keys(patch).length === 0) {
        habit = original;
      } else {
        const changed = await api.PATCH('/v1/habits/{code}', {
          params: { path: { code: original.code } },
          body: patch,
          signal,
          fetch,
        });
        if (!ticketHolds(ticket)) return { ok: false, kind: 'failed' };
        if (!changed.response.ok || changed.data === undefined) return refusal(changed.response.status, changed.error, f);
        habit = changed.data;
      }
    }
    if (f.measure === 'average') {
      if (!ticketHolds(ticket)) return { ok: false, kind: 'failed' };
      const put = await putAverage(habit.code, f.target_per_period, signal, fetch).catch(() => false);
      if (!ticketHolds(ticket)) return { ok: false, kind: 'failed' };
      return put ? { ok: true, habit } : { ok: true, habit, indicator: 'failed' };
    }
    if (options.hadAverage) {
      if (!ticketHolds(ticket)) return { ok: false, kind: 'failed' };
      await removeAverage(habit.code, signal, fetch).catch(() => undefined);
      if (!ticketHolds(ticket)) return { ok: false, kind: 'failed' };
    }
    return { ok: true, habit };
  } catch (error: unknown) {
    // the session now belongs to someone else: nothing more was sent
    if (error instanceof UserChanged) return { ok: false, kind: 'failed' };
    // A refusal whose body could not be read in time says nothing about the fields: not a 422 of theirs.
    if (isAbortOrTimeout(error)) return { ok: false, kind: 'timeout' };
    if (error instanceof TypeError) return { ok: false, kind: 'offline' };
    throw error;
  }
}

/** The goal fields of a link, as the editor's draft sets them (`fromDraft`); an unlink clears them. Null: no draft. */
async function goalFields(goalRef: string | null, fetch: ScopeFetch): Promise<Pick<HabitPatch, 'goal_ref' | 'outcome' | 'ac_ref'> | null> {
  if (goalRef === null) return { goal_ref: null, outcome: null, ac_ref: null };
  const result = await requestDraft(goalRef, { fetch });
  if (!result.ok) return null;
  const { goal_ref, outcome, ac_ref } = result.draft;
  return { goal_ref, outcome, ac_ref };
}

/** Link a habit to a goal (a milestone, a card or an outcome), or unlink it with `null` (V3-08, from the habit's own
 *  page): one PATCH of `goal_ref`, `outcome` and `ac_ref`, as `setHabitActive`. A link takes the outcome and the
 *  criterion from the goal's draft (`requestDraft`, the editor's own `to-habit` path), so the habit stays under its
 *  outcome on the server's lists; an unlink clears all three. Returns '' when saved, else the message to show. */
export async function setHabitGoal(code: string, goalRef: string | null): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return OFFLINE_MESSAGE;
  // The draft and the PATCH are one action: the person it is for is decided once, here (SEC-7), as in `saveHabit`.
  const ticket = scopeTicket();
  if (!mayAct()) return FAILED_MESSAGE;
  const fetch = scopeFetch();
  try {
    const link = await goalFields(goalRef, fetch);
    if (!ticketHolds(ticket)) return FAILED_MESSAGE;
    if (link === null) return DRAFT_FAILED;
    const result = await api.PATCH('/v1/habits/{code}', {
      params: { path: { code } },
      body: link,
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
      fetch,
    });
    if (!ticketHolds(ticket)) return FAILED_MESSAGE;
    return result.response.ok ? '' : FAILED_MESSAGE;
  } catch (error: unknown) {
    // the session now belongs to someone else: nothing more was sent
    if (error instanceof UserChanged) return FAILED_MESSAGE;
    if (isAbortOrTimeout(error)) return TIMEOUT_MESSAGE;
    if (error instanceof TypeError) return OFFLINE_MESSAGE;
    throw error;
  }
}

/** Archives (`false`) or brings back (`true`) a habit: `PATCH /v1/habits/{code}` with `active` alone
 *  (R-handover B-1). The reply is what the page says: '' when it is done, else the reason. */
export async function setHabitActive(code: string, active: boolean): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return OFFLINE_MESSAGE;
  try {
    const result = await api.PATCH('/v1/habits/{code}', {
      params: { path: { code } },
      body: { active },
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    return result.response.ok ? '' : FAILED_MESSAGE;
  } catch (error: unknown) {
    if (isAbortOrTimeout(error)) return TIMEOUT_MESSAGE;
    if (error instanceof TypeError) return OFFLINE_MESSAGE;
    throw error;
  }
}
