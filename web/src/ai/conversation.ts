// The conversation of «مساعد يومي» (V3-10A): one store that the side panel and the /ask page both draw, so a
// conversation moves from the panel to the page and back without losing a turn, and a reply that lands while it
// moves is still shown.
//
// Phase A is read only and keeps nothing on the server: the store lives in this tab's memory and nowhere else (no
// localStorage, no IndexedDB). Saving conversations with their own rows is phase B (V3-10B, D-118). It is one
// person's text, so every change of person empties it (SEC-5), and a reply that arrives after that is dropped.

import { useEffect, useState } from 'preact/hooks';

import { api } from '../api/client';
import { onAskEnd } from '../ask/controller';
import { mayAct, scopeFetch, scopeTicket, ticketHolds } from '../data/cache';
import { OFFLINE_NOTE } from '../lib/notes';
import { onPersonChange } from '../sync/scope';
import type { GroundedInsight } from './guard';
import type { Provider } from './providers';
import { callAi, unwrapAi } from './useAi';

export type AskRange = '7d' | '30d' | 'cycle';

/** The server's codes of a 503 that say the assistant is not open, as against a passing failure. */
export const NOT_OPEN = new Set(['ai_not_configured', 'ai_disabled']);

export type TurnPhase =
  | { kind: 'loading' }
  | { kind: 'ok'; insight: GroundedInsight }
  | { kind: 'consent' }
  | { kind: 'offline' }
  | { kind: 'limited'; message: string }
  /** `code`: a 503 of the server (`ai_not_configured`, `ai_disabled`), so the screen can tell «not open yet». */
  | { kind: 'error'; message: string; code?: string };

export type NoteStatus = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; message: string };

export interface Turn {
  id: number;
  question: string;
  range: AskRange;
  phase: TurnPhase;
  note: NoteStatus;
}

export interface Conversation {
  id: number;
  turns: Turn[];
}

export interface AskState {
  current: Conversation;
  /** The earlier conversations of this session, the newest first. */
  past: Conversation[];
  /** What is typed in the field, kept when the conversation moves between the panel and the page. */
  draft: string;
  range: AskRange;
  /** The page the panel was expanded from, where «تصغير إلى لوحة جانبية» goes back to. */
  returnPath: string | null;
  /** The page takes the focus once it is drawn after an expand. */
  focusPage: boolean;
  /** From `GET /v1/me`: null while it is not known. */
  owner: boolean | null;
  /** From `GET /v1/ai/consent`: the provider the question goes to. Null while it is not known. */
  provider: Provider | null;
}

let ids = 0;
const nextId = (): number => (ids += 1);
const empty = (): Conversation => ({ id: nextId(), turns: [] });
const fresh = (): AskState => ({
  current: empty(),
  past: [],
  draft: '',
  range: '7d',
  returnPath: null,
  focusPage: false,
  owner: null,
  provider: null,
});

let state: AskState = fresh();
/** Bumped by every reset: a request that started before it writes nothing after it. */
let epoch = 0;
/** The reads of the account (owner, provider) already asked for in this epoch. */
let accountRead = false;
const listeners = new Set<() => void>();

function set(next: AskState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

export function askState(): AskState {
  return state;
}

/** The store, drawn by a component: it renders again on every change. */
export function useAskState(): AskState {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = (): void => setTick((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return state;
}

/** Empties everything: the conversations, the field, and what is known of the account. */
export function resetConversation(): void {
  epoch += 1;
  accountRead = false;
  set(fresh());
}

// One person's text: a change of person empties it (this tab's sign-out, another tab's, a pairing over a session).
onPersonChange(resetConversation);
// The shell going away (the tests mount and unmount it; a real tab only unloads) empties it too.
onAskEnd(resetConversation);

export const setDraft = (draft: string): void => set({ ...state, draft });
export const setRange = (range: AskRange): void => set({ ...state, range });

/** The panel is expanded to the page: where to come back to, and the page focuses its field once drawn. */
export const expandFrom = (path: string): void => set({ ...state, returnPath: path, focusPage: true });
/** The page took the focus it was asked to. */
export const pageFocused = (): void => set({ ...state, focusPage: false });

/** A turn is out and not answered yet: nothing else is sent meanwhile. */
export const isBusy = (s: AskState): boolean => s.current.turns.some((t) => t.phase.kind === 'loading');

/** «محادثة جديدة»: the current one goes to the history of this session (when it has a turn), an empty one starts. */
export function newConversation(): void {
  if (state.current.turns.length === 0) return;
  set({ ...state, current: empty(), past: [state.current, ...state.past] });
}

/** Opens an earlier conversation of this session; the current one (when it has a turn) takes its place in the list. */
export function openPast(id: number): void {
  const chosen = state.past.find((c) => c.id === id);
  if (!chosen) return;
  const rest = state.past.filter((c) => c.id !== id);
  set({ ...state, current: chosen, past: state.current.turns.length > 0 ? [state.current, ...rest] : rest });
}

function updateTurn(id: number, change: (turn: Turn) => Turn): void {
  const mapConv = (c: Conversation): Conversation =>
    c.turns.some((t) => t.id === id) ? { ...c, turns: c.turns.map((t) => (t.id === id ? change(t) : t)) } : c;
  set({ ...state, current: mapConv(state.current), past: state.past.map(mapConv) });
}

/** Writes `result` into the turn if the person and the store are still the ones the request started under. */
function land(id: number, ticket: ReturnType<typeof scopeTicket>, mine: number, change: (turn: Turn) => Turn): void {
  if (mine !== epoch || !ticketHolds(ticket)) return;
  updateTurn(id, change);
}

/** Sends one question as a new turn. `call` sends it and says how it ended; it is called at once, so it takes the
 *  request's fetch before any await. A held page (its person is gone from this tab) sends nothing and adds no turn:
 *  its token is cleared, and a refresh would bring the next person's (SEC-5 round 5). */
export function startTurn(question: string, range: AskRange, call: () => Promise<TurnPhase>): void {
  const ticket = scopeTicket();
  if (!mayAct()) return;
  const mine = epoch;
  const turn: Turn = { id: nextId(), question, range, phase: { kind: 'loading' }, note: { kind: 'idle' } };
  set({ ...state, draft: '', current: { ...state.current, turns: [...state.current.turns, turn] } });
  void call().then((phase) => land(turn.id, ticket, mine, (t) => ({ ...t, phase })));
}

/** Sends the question of a turn again in its place: «إعادة المحاولة», «إعادة التوليد», a consent given late. */
export function retryTurn(id: number, call: () => Promise<TurnPhase>): void {
  const ticket = scopeTicket();
  if (!mayAct()) return;
  const mine = epoch;
  updateTurn(id, (t) => ({ ...t, phase: { kind: 'loading' }, note: { kind: 'idle' } }));
  void call().then((phase) => land(id, ticket, mine, (t) => ({ ...t, phase })));
}

/** What a saved note holds (`MemoryIn.text`). */
const NOTE_MAX = 300;

/** The lines of the answer as one note of at most 300 characters: whole lines only. */
export function noteText(insight: GroundedInsight): string {
  let text = '';
  for (const line of insight.lines) {
    const next = text === '' ? line : `${text} ${line}`;
    if (next.length > NOTE_MAX) break;
    text = next;
  }
  return text;
}

/** «حفظ في الذاكرة»: the answer of a turn as one note. Same rule as the question: a held page saves nothing. */
export async function saveNote(id: number, insight: GroundedInsight): Promise<void> {
  const text = noteText(insight);
  if (text === '') return;
  const ticket = scopeTicket();
  if (!mayAct()) return;
  const mine = epoch;
  const fetch = scopeFetch();
  updateTurn(id, (t) => ({ ...t, note: { kind: 'saving' } }));
  const result = await callAi(() => api.POST('/v1/ai/memory', { body: { kind: 'note', text }, fetch }).then(unwrapAi));
  let note: NoteStatus;
  if (result.kind === 'ok') note = { kind: 'saved' };
  else if (result.kind === 'offline') note = { kind: 'failed', message: OFFLINE_NOTE };
  else note = { kind: 'failed', message: 'message' in result ? result.message : 'تعذّر الحفظ؛ يمكن المحاولة ثانية' };
  land(id, ticket, mine, (t) => ({ ...t, note }));
}

/** Reads, once in each epoch, whether the account is the owner's (the quota line, the calm «not open» state) and the
 *  provider the questions go to (the privacy line). Either may fail: the screen then says less, never more. */
export function readAccount(): void {
  if (accountRead) return;
  const ticket = scopeTicket();
  if (!mayAct()) return;
  accountRead = true;
  const mine = epoch;
  const fetch = scopeFetch();
  const keep = (change: Partial<AskState>): void => {
    if (mine === epoch && ticketHolds(ticket)) set({ ...state, ...change });
  };
  api.GET('/v1/me', { fetch }).then(
    (read) => read.data !== undefined && keep({ owner: read.data.is_owner }),
    () => undefined,
  );
  api.GET('/v1/ai/consent', { fetch }).then(
    (read) => read.data !== undefined && keep({ provider: read.data.provider }),
    () => undefined,
  );
}
