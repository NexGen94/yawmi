// Editing the goals from the goals pages (design sections 7.1 and 11), in the flow `goals_source`
// names. The mirror: a milestone's done, due date and evidence, a card's status, and the log of what
// waits for Notion (`goal_edits`, cancelled or made again). The local tables: every field written at
// once, a card or a milestone created, and the log of changes (`goal_changes`, each undone by its own
// route). Every edit is a direct request that needs a connection (design 13.1, ruling 22); nothing
// here is queued, and nothing is deleted.

import { useCallback, useEffect, useState } from 'preact/hooks';

import { api } from '../api/client';
import { unwrap } from '../api/unwrap';
import { writeCache } from '../data/cache';
import { useQuery } from '../data/query';
import { isAbortOrTimeout } from '../lib/timeout';
import type {
  CardEdit,
  CardFull,
  CardIn,
  GoalChangeOut,
  GoalEditOut,
  LocalOutcomeOut,
  MilestoneEdit,
  MilestoneFull,
  MilestoneIn,
  OutcomePatch,
} from './types';
import { OFFLINE_NOTE } from '../lib/notes';

/** How long the server has to answer. */
export const EDIT_TIMEOUT_MS = 15_000;
/** What sits beside a control that cannot act without a connection. */
export { OFFLINE_NOTE };
export const TIMEOUT_MESSAGE = 'انتهت المهلة؛ يمكن المحاولة ثانية';
export const FAILED_MESSAGE = 'تعذّر الحفظ؛ يمكن المحاولة ثانية';

/** An edit that did not happen, with the sentence to show beside the field. */
export class EditError extends Error {}

/** A due date outside the plan (2026-10-31 to 2031-12-31): said here before the request, and by the server after it. */
export const DUE_OUT_OF_RANGE = 'الموعد خارج مدى الخطة (من 2026-10-31 إلى 2031-12-31).';

const REFUSALS: Record<string, string> = {
  due_date_out_of_range: DUE_OUT_OF_RANGE,
  status_unknown: 'حالة ليست بين حالات البطاقات في الخطة.',
  field_not_editable: 'هذا الحقل لا يُعدَّل من يومي.',
  relation_unknown: 'مرجع غير موجود في الأهداف.',
};
const NOT_FOUND = 'لم تعد هذه الصفحة في الخطة.';
const NOT_CANCELLABLE = 'لا يمكن إلغاء هذا التعديل الآن.';
/** An undo the server refuses (409): a newer change of the field, or one undone already. */
export const NOT_UNDOABLE = 'لا يمكن التراجع عن هذا التغيير الآن؛ للحقل تغيير أحدث.';
/** A creation or a local write the server refuses (409): the goals are not local now. */
const NOT_LOCAL = 'الإنشاء والتعديل المباشر غير متاحين الآن.';
const VALUE_REFUSED = 'القيمة غير مقبولة.';

interface Reply {
  response: Response;
  error?: unknown;
}

/** The sentence for a reply that is not a success; `conflict` is what a 409 means for this route. */
function refusal({ response, error }: Reply, conflict: string): EditError {
  if (response.status === 404) return new EditError(NOT_FOUND);
  if (response.status === 409) return new EditError(conflict);
  if (response.status === 422) {
    const items = (error as { errors?: { type?: unknown }[] } | undefined)?.errors ?? [];
    for (const item of items) {
      const known = typeof item.type === 'string' ? REFUSALS[item.type] : undefined;
      if (known) return new EditError(known);
    }
    return new EditError(VALUE_REFUSED);
  }
  return new EditError(FAILED_MESSAGE);
}

/** Runs a request with a time limit; a lost network or a timeout becomes an `EditError`. */
async function send<T>(request: (signal: AbortSignal) => Promise<Reply & { data?: T }>, conflict = NOT_CANCELLABLE): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new EditError(OFFLINE_NOTE);
  try {
    const result = await request(AbortSignal.timeout(EDIT_TIMEOUT_MS));
    if (!result.response.ok || result.data === undefined) throw refusal(result, conflict);
    return result.data;
  } catch (error: unknown) {
    if (error instanceof EditError) throw error;
    if (isAbortOrTimeout(error)) throw new EditError(TIMEOUT_MESSAGE);
    if (error instanceof TypeError) throw new EditError(OFFLINE_NOTE);
    throw error;
  }
}

/** `PATCH /v1/milestones/{page_id}`: the milestone as it is now shown (the new value; on the mirror
 *  its field pending, on the local tables written). */
export function editMilestone(pageId: string, patch: MilestoneEdit): Promise<MilestoneFull> {
  return send((signal) => api.PATCH('/v1/milestones/{page_id}', { params: { path: { page_id: pageId } }, body: patch, signal }));
}

/** `PATCH /v1/cards/{page_id}`: on the mirror only `status`; on the local tables any field of `CardEdit`. */
export function editCard(pageId: string, patch: CardEdit): Promise<CardFull> {
  return send((signal) => api.PATCH('/v1/cards/{page_id}', { params: { path: { page_id: pageId } }, body: patch, signal }));
}

/** `PATCH /v1/outcomes/{code}` (local only): the outcome's own fields; the plan is read again after it. */
export function editOutcome(code: string, patch: OutcomePatch): Promise<LocalOutcomeOut> {
  return send((signal) => api.PATCH('/v1/outcomes/{code}', { params: { path: { code } }, body: patch, signal }), NOT_LOCAL);
}

/** `POST /v1/cards` (local only): a new card. */
export function createCard(card: CardIn): Promise<CardFull> {
  return send((signal) => api.POST('/v1/cards', { body: card, signal }), NOT_LOCAL);
}

/** A new milestone as it is sent: `done` may be left out (the server's default is false; the
 *  generated type makes a field with a default required). */
export type NewMilestone = Omit<MilestoneIn, 'done'> & { done?: boolean };

/** `POST /v1/milestones` (local only): a new milestone. */
export function createMilestone(milestone: NewMilestone): Promise<MilestoneFull> {
  return send((signal) => api.POST('/v1/milestones', { body: milestone as MilestoneIn, signal }), NOT_LOCAL);
}

/** `POST /v1/goal-changes/{change_id}/undo` (local only): the old value goes back and the change is
 *  marked undone. A newer change of the same field makes it a 409. */
export function undoChange(changeId: string): Promise<GoalChangeOut> {
  return send(
    (signal) => api.POST('/v1/goal-changes/{change_id}/undo', { params: { path: { change_id: changeId } }, signal }),
    NOT_UNDOABLE,
  );
}

/** `POST /v1/goal-edits/{edit_id}/cancel`: a pending or conflicting edit becomes `cancelled`. */
export function cancelEdit(id: string): Promise<GoalEditOut> {
  return send((signal) => api.POST('/v1/goal-edits/{edit_id}/cancel', { params: { path: { edit_id: id } }, signal }));
}

/** The request that makes an edit again (a conflict is re-made, design 11): one `PATCH` of the same
 *  field with the same value. The server reads the base value anew. */
export function redoEdit(edit: GoalEditOut): Promise<MilestoneFull | CardFull> {
  if (edit.target_kind === 'card') return editCard(edit.page_id, { status: String(edit.new_value ?? '') });
  const patch: MilestoneEdit =
    edit.field === 'done' ? { done: edit.new_value === true } : { [edit.field]: edit.new_value ?? '' };
  return editMilestone(edit.page_id, patch);
}

const LIVE = new Set(['pending', 'applied', 'conflict']);

/** Whether a newer edit of the same field has taken the place of `edit` (then its own buttons are done). */
export function isReplaced(edit: GoalEditOut, all: readonly GoalEditOut[]): boolean {
  return all.some(
    (other) =>
      other.id !== edit.id &&
      other.page_id === edit.page_id &&
      other.field === edit.field &&
      LIVE.has(other.status) &&
      Date.parse(other.created_at) > Date.parse(edit.created_at),
  );
}

/** A log read from the server: the newest first. */
export interface GoalLog<T> {
  items: T[] | undefined;
  state: 'loading' | 'ready' | 'error' | 'offline';
  stale: boolean;
  reload(): void;
  /** Reads the log again without going back to «loading»: the rows stay while it comes. */
  refresh(): Promise<void>;
}

export type GoalEdits = GoalLog<GoalEditOut>;
export type GoalChanges = GoalLog<GoalChangeOut>;

/** One log, read only while `active`: a page reads the log of its own source and never the other
 *  (the local routes answer 409 on the mirror). Until then nothing is asked and nothing is shown. */
function useLog<T>(key: string, read: () => Promise<T[]>, active: boolean): GoalLog<T> {
  const query = useQuery<T[] | undefined>(active ? key : `${key}:idle`, () => (active ? read() : Promise.resolve(undefined)));
  const [fresh, setFresh] = useState<T[] | undefined>(undefined);
  // A newer reading of the query (a reload, coming back online) replaces what a refresh laid over
  // the old one (R-handover M-6).
  useEffect(() => setFresh(undefined), [query.data]);
  const refresh = useCallback(async (): Promise<void> => {
    if (!active) return;
    try {
      const items = await read();
      setFresh(items);
      void writeCache(key, items).catch(() => undefined);
    } catch {
      // the rows on screen stay; the next load tells the truth
    }
  }, [key, read, active]);
  // the idle reading answers «ready» with nothing: once active, nothing yet is still «loading»
  const state = active && query.data === undefined && query.state === 'ready' ? 'loading' : query.state;
  return { items: active ? (fresh ?? query.data) : undefined, state, stale: query.stale, reload: query.reload, refresh };
}

const readEdits = (): Promise<GoalEditOut[]> => api.GET('/v1/goal-edits').then(unwrap).then((r) => r.items);
const readChanges = (): Promise<GoalChangeOut[]> => api.GET('/v1/goal-changes').then(unwrap).then((r) => r.items);

/** `GET /v1/goal-edits` (the mirror): the newest first. */
export function useGoalEdits(active = true): GoalEdits {
  return useLog('goal-edits', readEdits, active);
}

/** `GET /v1/goal-changes` (the local tables): the newest first. */
export function useGoalChanges(active = true): GoalChanges {
  return useLog('goal-changes', readChanges, active);
}
