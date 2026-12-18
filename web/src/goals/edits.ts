// Editing the goals from the goals pages (design sections 7.1 and 11): every field written at once, a
// card or a milestone created, and the log of changes (`goal_changes`, each undone by its own route).
// Every edit is a direct request that needs a connection (design 13.1, ruling 22); nothing here is
// queued, and nothing is deleted.

import { useCallback, useEffect, useState } from 'preact/hooks';

import { UserChanged } from '../api/auth';
import { api } from '../api/client';
import { unwrap } from '../api/unwrap';
import { mayAct, scopeFetch, scopeTicket, ticketHolds, writeCache } from '../data/cache';
import { useQuery } from '../data/query';
import { isAbortOrTimeout } from '../lib/timeout';
import type {
  CardFull,
  CardIn,
  CardPatch,
  GoalChangeOut,
  LocalOutcomeOut,
  MilestoneFull,
  MilestoneIn,
  MilestonePatch,
  OutcomeIn,
  OutcomePatch,
} from './types';
import { OFFLINE_NOTE } from '../lib/notes';
import { FIRST_DAY, LAST_DAY } from './span';

/** How long the server has to answer. */
export const EDIT_TIMEOUT_MS = 15_000;
/** What sits beside a control that cannot act without a connection. */
export { OFFLINE_NOTE };
export const TIMEOUT_MESSAGE = 'انتهت المهلة؛ يمكن المحاولة ثانية';
export const FAILED_MESSAGE = 'تعذّر الحفظ؛ يمكن المحاولة ثانية';

/** An edit that did not happen, with the sentence to show beside the field. */
export class EditError extends Error {}

/** A date outside the absolute bound (2000-01-01 to 2099-12-31): said here before the request, and by the server after it. */
export const DUE_OUT_OF_RANGE = `الموعد خارج النطاق المقبول (من ${FIRST_DAY} إلى ${LAST_DAY}).`;

const REFUSALS: Record<string, string> = {
  due_date_out_of_range: DUE_OUT_OF_RANGE,
  status_unknown: 'حالة ليست بين حالات البطاقات في الخطة.',
  field_not_editable: 'هذا الحقل لا يُعدَّل من يومي.',
  relation_unknown: 'مرجع غير موجود في الأهداف.',
};
const NOT_FOUND = 'لم تعد هذه الصفحة في الخطة.';
/** An undo the server refuses (409): a newer change of the field, or one undone already. */
export const NOT_UNDOABLE = 'لا يمكن التراجع عن هذا التغيير الآن؛ للحقل تغيير أحدث.';
/** «تراجع» of a change that is no longer what the page set: it was changed since, so nothing is written over it. */
export const CHANGED_SINCE = 'تغيّر هذا منذ ذلك؛ لم يُتراجع عنه.';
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

/** What a request of `send` is built with: its time limit, and the `fetch` that ties it to one person (`scopeFetch`). */
type Send<T> = (signal: AbortSignal, fetch: ReturnType<typeof scopeFetch>) => Promise<Reply & { data?: T }>;

/** Runs a request with a time limit; a lost network or a timeout becomes an `EditError`. */
async function send<T>(request: Send<T>, conflict = FAILED_MESSAGE, bound?: ReturnType<typeof scopeFetch>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new EditError(OFFLINE_NOTE);
  // The scope this request is for, taken before it goes out (SEC-5): every edit, creation and undo reply
  // passes through here, so a reply that comes back after the person changed, or the session ended,
  // is refused before the page can lay it over a plan. The server did take the change; the page of
  // the person who left shows its failure text until it is replaced.
  const ticket = scopeTicket();
  // The ticket guards what is kept, never what is sent: a stale tab was just moved to the stored
  // person, and this page's input belongs to the previous one, so nothing goes out.
  if (!mayAct()) throw new EditError(FAILED_MESSAGE);
  // The request is tied to the same person: a refresh that brings another person's token sends nothing. A caller
  // whose requests belong together (a read, then the write it decides) passes the one `fetch` it took for them.
  const fetch = bound ?? scopeFetch();
  try {
    const result = await request(AbortSignal.timeout(EDIT_TIMEOUT_MS), fetch);
    if (!ticketHolds(ticket)) throw new EditError(FAILED_MESSAGE);
    if (!result.response.ok || result.data === undefined) throw refusal(result, conflict);
    return result.data;
  } catch (error: unknown) {
    if (error instanceof EditError) throw error;
    // the session now belongs to someone else: nothing was sent
    if (error instanceof UserChanged) throw new EditError(FAILED_MESSAGE);
    if (isAbortOrTimeout(error)) throw new EditError(TIMEOUT_MESSAGE);
    if (error instanceof TypeError) throw new EditError(OFFLINE_NOTE);
    throw error;
  }
}

/** `PATCH /v1/milestones/{page_id}`: the milestone as it is now shown (the new value, written). */
export function editMilestone(pageId: string, patch: MilestonePatch): Promise<MilestoneFull> {
  return send((signal, fetch) => api.PATCH('/v1/milestones/{page_id}', { params: { path: { page_id: pageId } }, body: patch, signal, fetch }));
}

/** `PATCH /v1/cards/{page_id}`: the card as it is now shown, any field of `CardPatch` written. */
export function editCard(pageId: string, patch: CardPatch): Promise<CardFull> {
  return send((signal, fetch) => api.PATCH('/v1/cards/{page_id}', { params: { path: { page_id: pageId } }, body: patch, signal, fetch }));
}

/** `PATCH /v1/outcomes/{code}`: the outcome's own fields; the plan is read again after it. */
export function editOutcome(code: string, patch: OutcomePatch): Promise<LocalOutcomeOut> {
  return send((signal, fetch) => api.PATCH('/v1/outcomes/{code}', { params: { path: { code } }, body: patch, signal, fetch }));
}

/** `POST /v1/cards`: a new card. */
export function createCard(card: CardIn): Promise<CardFull> {
  return send((signal, fetch) => api.POST('/v1/cards', { body: card, signal, fetch }));
}

/** `POST /v1/outcomes`: a new big goal of the person's own (its code is `G-` and 8 hex, made by the server). */
export function createOutcome(outcome: OutcomeIn): Promise<LocalOutcomeOut> {
  return send((signal, fetch) => api.POST('/v1/outcomes', { body: outcome, signal, fetch }));
}

/** Where a habit is tied: a card or a milestone by `goal_ref`, a big goal of the person's own (`G-…`) by `outcome`.
 *  Both fields are always sent, the one not used as `null`: a link is a move, so the habit never stays under two goals
 *  (the server merges the fields it is sent, and `null` clears one). Both `null`: under no goal. */
export interface HabitLink {
  goal_ref: string | null;
  outcome: string | null;
}

/** The link a habit has now. */
export const linkOfHabit = (habit: { goal_ref?: string | null; outcome?: string | null }): HabitLink => ({
  goal_ref: habit.goal_ref ?? null,
  outcome: habit.outcome ?? null,
});

/** `PATCH /v1/habits/{code}` with the link alone: the habit's other fields stay as they are. */
export function linkHabit(code: string, link: HabitLink, bound?: ReturnType<typeof scopeFetch>): Promise<unknown> {
  return send((signal, fetch) => api.PATCH('/v1/habits/{code}', { params: { path: { code } }, body: link, signal, fetch }), FAILED_MESSAGE, bound);
}

/** The link habit `code` has on the server now (`GET /v1/habits`; there is no read of one habit), or undefined when it
 *  is not there. */
export async function currentLink(code: string, bound?: ReturnType<typeof scopeFetch>): Promise<HabitLink | undefined> {
  const habits = await send((signal, fetch) => api.GET('/v1/habits', { signal, fetch }), FAILED_MESSAGE, bound);
  const habit = habits.find((h) => h.code === code);
  return habit === undefined ? undefined : linkOfHabit(habit);
}

/** A new milestone as it is sent: `done` may be left out (the server's default is false; the
 *  generated type makes a field with a default required). */
export type NewMilestone = Omit<MilestoneIn, 'done'> & { done?: boolean };

/** `POST /v1/milestones`: a new milestone. */
export function createMilestone(milestone: NewMilestone): Promise<MilestoneFull> {
  return send((signal, fetch) => api.POST('/v1/milestones', { body: milestone as MilestoneIn, signal, fetch }));
}

/** `POST /v1/goal-changes/{change_id}/undo`: the old value goes back and the change is
 *  marked undone. A newer change of the same field makes it a 409. */
export function undoChange(changeId: string): Promise<GoalChangeOut> {
  return send(
    (signal, fetch) => api.POST('/v1/goal-changes/{change_id}/undo', { params: { path: { change_id: changeId } }, signal, fetch }),
    NOT_UNDOABLE,
  );
}

/** The newest changes of milestone `pageId` in the log (`GET /v1/goal-changes`, the newest first). */
function milestoneChanges(pageId: string): Promise<GoalChangeOut[]> {
  return send((signal, fetch) =>
    api.GET('/v1/goal-changes', { params: { query: { target_kind: 'milestone', target_id: pageId, limit: 10 } }, signal, fetch }),
  ).then((page) => page.items);
}

/** The ids of the changes of milestone `pageId` logged so far: read before an edit, so the change it writes is told
 *  apart from every earlier one. */
export async function changeIds(pageId: string): Promise<ReadonlySet<string>> {
  return new Set((await milestoneChanges(pageId)).map((c) => c.id));
}

/** The change an edit wrote to `field` of milestone `pageId`: one that was not in the log before it (`before`, from
 *  `changeIds`) and wrote `value`. The PATCH answer carries no change id; a field sent with the value it held writes
 *  no change at all, so then there is none, and an earlier edit is never taken for this one. «تراجع» gives it back
 *  through `undoChange`, guarded by the server (a newer change of the field makes it a 409). */
export async function changeAfter(
  pageId: string,
  field: string,
  value: GoalChangeOut['new_value'],
  before: ReadonlySet<string>,
): Promise<GoalChangeOut | undefined> {
  const wrote = JSON.stringify(value);
  return (await milestoneChanges(pageId)).find(
    (c) => !before.has(c.id) && c.field === field && c.undone_at === null && JSON.stringify(c.new_value) === wrote,
  );
}

/** An edit of one field of a milestone, as the due report makes it: the milestone as written, and, when the log could
 *  be read before the edit, the change it wrote (what «تراجع» gives back); `undefined` when it could not. */
export interface LoggedEdit {
  milestone: MilestoneFull;
  change: Promise<GoalChangeOut | undefined> | undefined;
}

/** Reads the log of milestone `pageId`, PATCHes `patch`, then looks up the change the PATCH wrote to `field`. Three
 *  requests, one action: the person it is for is decided once, here, before the first one (SEC-7). `send` takes a new
 *  ticket for each request and `mayAct()` is true again after a change of person in this tab, so without this one a
 *  switch during the first read would let A's PATCH go out under B. */
export async function editLogged(
  pageId: string,
  patch: MilestonePatch,
  field: string,
  value: GoalChangeOut['new_value'],
): Promise<LoggedEdit> {
  const ticket = scopeTicket();
  if (!mayAct()) throw new EditError(FAILED_MESSAGE);
  // the log as it stands before this edit: the change the edit writes is the one that was not there. A log that cannot
  // be read only costs the «تراجع»; a change of person while it is read stops the edit (checked just below).
  const before = await changeIds(pageId).catch(() => undefined);
  if (!ticketHolds(ticket)) throw new EditError(FAILED_MESSAGE);
  const milestone = await editMilestone(pageId, patch);
  if (!ticketHolds(ticket)) throw new EditError(FAILED_MESSAGE);
  const change =
    before === undefined
      ? undefined
      : changeAfter(pageId, field, value, before)
          // a change found after the person changed is not this person's to undo
          .then((found) => (ticketHolds(ticket) ? found : undefined))
          .catch(() => undefined);
  return { milestone, change };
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

export type GoalChanges = GoalLog<GoalChangeOut>;

/** One log, read only while `active` (the page has found its goal). Until then nothing is asked and
 *  nothing is shown. */
function useLog<T>(key: string, read: () => Promise<T[]>, active: boolean): GoalLog<T> {
  const query = useQuery<T[] | undefined>(active ? key : `${key}:idle`, () => (active ? read() : Promise.resolve(undefined)));
  const [fresh, setFresh] = useState<T[] | undefined>(undefined);
  // A newer reading of the query (a reload, coming back online) replaces what a refresh laid over
  // the old one (R-handover M-6).
  useEffect(() => setFresh(undefined), [query.data]);
  const refresh = useCallback(async (): Promise<void> => {
    if (!active) return;
    // The scope this refresh is for (SEC-5): the log read for a person who left is neither shown nor saved.
    const ticket = scopeTicket();
    try {
      const items = await read();
      if (!ticketHolds(ticket)) return;
      setFresh(items);
      if (mayAct()) void writeCache(key, items, ticket).catch(() => undefined);
    } catch {
      // the rows on screen stay; the next load tells the truth
    }
  }, [key, read, active]);
  // the idle reading answers «ready» with nothing: once active, nothing yet is still «loading»
  const state = active && query.data === undefined && query.state === 'ready' ? 'loading' : query.state;
  return { items: active ? (fresh ?? query.data) : undefined, state, stale: query.stale, reload: query.reload, refresh };
}

/** The log rows asked for in one request, and how many requests of one log run together. The server
 *  pages the log (50 by default, 200 at most; R-handover M-14): a page of 200 holds the log of one
 *  goal for a long time, and a reading follows `next_before` for the rest up to `MAX_PAGES`. */
const LOG_PAGE = 200;
const MAX_PAGES = 5;
const PARALLEL = 4;

interface LogPage<T> {
  items: T[];
  next_before?: string | null;
}

/** Every page of one request, the newest first, following the cursor. */
async function readPages<T>(page: (before: string | undefined) => Promise<LogPage<T>>): Promise<T[]> {
  const rows: T[] = [];
  let before: string | undefined;
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const reply = await page(before);
    rows.push(...reply.items);
    if (!reply.next_before) break;
    before = reply.next_before;
  }
  return rows;
}

/** The log of the given targets, or of every target when `ids` is `undefined`: one filtered reading
 *  per id (the server filters on one), a few at a time, joined newest first. */
async function readScoped<T extends { id: string }>(
  ids: readonly string[] | undefined,
  stamp: (row: T) => string,
  pages: (id: string | undefined, before: string | undefined) => Promise<LogPage<T>>,
): Promise<T[]> {
  const scopes: (string | undefined)[] = ids === undefined ? [undefined] : [...new Set(ids)];
  const byId = new Map<string, T>();
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const at = next;
      next += 1;
      if (at >= scopes.length) return;
      for (const row of await readPages((before) => pages(scopes[at], before))) byId.set(row.id, row);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, scopes.length) }, worker));
  return [...byId.values()].sort((a, b) => Date.parse(stamp(b)) - Date.parse(stamp(a)));
}

/** Which targets a goal's page asks the log of, and under which name it keeps the saved copy. */
export interface LogScope {
  /** The goal's reference: the saved copy of its log is kept under it. */
  key: string;
  /** The targets of the goal: its pages, and the outcome's code. */
  ids: readonly string[];
}

const readChanges = (ids: readonly string[] | undefined): Promise<GoalChangeOut[]> =>
  readScoped<GoalChangeOut>(
    ids,
    (c) => c.at,
    (target_id, before) =>
      api.GET('/v1/goal-changes', { params: { query: { limit: LOG_PAGE, ...(target_id !== undefined && { target_id }), ...(before !== undefined && { before }) } } }).then(unwrap),
  );

/** `GET /v1/goal-changes`: the newest first. With a `scope`, only the changes of its targets. */
export function useGoalChanges(active = true, scope?: LogScope): GoalChanges {
  const read = useCallback(() => readChanges(scope?.ids), [scope?.ids]);
  return useLog(scope === undefined ? 'goal-changes' : `goal-changes:${scope.key}`, read, active);
}
