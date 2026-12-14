// The notes thread of a task or a habit (V2-P7, D-158 م4): dated notes the person writes on the item,
// kept on the server (`/v1/notes`). Reading keeps a saved copy like every page.
//
// A new note is written on this device first, so it is never lost without a connection: the `kv` store of
// the person's own database keeps the notes not sent yet under 'notes-pending', written for the scope that
// was in force when the note was added (`kvSetFor`, as `settings/digits.ts` and `data/favorites.ts` do),
// and gone from memory on every change of person (SEC-5). Each note carries the id it is sent with (a
// UUIDv7), so a send that is repeated after a lost answer adds nothing on the server. A note is sent
// through `scopeFetch()` for the person in force when the send started, and only while the page may act.
//
// Not through `sync/outbox.ts`: that queue carries the events of `/v1/events` only, and a note is not one
// of them (an open item of V2-P7: whether it becomes an outbox event later). It is sent at the same
// moments as the outbox, by the app's own sync (`sync/triggers.ts`, after the outbox, so a task created
// offline reaches the server before its notes), and while a thread is on screen. A sign-out treats it as
// it treats the outbox (`data/session.ts`): one try first, then a warning; it stays in the person's own
// database for their next sign-in. An edit or a delete needs the network and is never queued.

import { useEffect, useState } from 'preact/hooks';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { unwrap } from '../api/unwrap';
import { kvGet, kvSetFor, mayAct, scopeFetch, scopeTicket, ticketHolds } from '../data/cache';
import { fmt } from '../lib/format';
import { onPersonChange } from '../sync/scope';
import { uuidv7 } from '../sync/uuidv7';

export type Note = components['schemas']['NoteOut'];
export type NoteList = components['schemas']['NoteList'];
export type ItemKind = 'task' | 'habit';

/** A note added on this device and not taken by the server yet. `refused`: the server said no (it stays on
 *  screen with its text until the person removes it). */
export interface PendingNote {
  id: string;
  kind: ItemKind;
  item: string;
  body: string;
  at: string;
  refused?: boolean;
}

/** The longest note the server takes (`limits.MAX_NOTE_CHARS`). */
export const NOTE_MAX = 2000;
const KEY = 'notes-pending';

let pending: PendingNote[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
let flushing: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of [...listeners]) listener();
}

function clean(value: unknown): PendingNote[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter((p): p is PendingNote => {
    if (typeof p !== 'object' || p === null) return false;
    const { id, kind, item, body, at } = p as Record<string, unknown>;
    return typeof id === 'string' && (kind === 'task' || kind === 'habit') && typeof item === 'string' && typeof body === 'string' && typeof at === 'string';
  });
}

// The notes in memory are one person's: gone on every change of person, in every tab. Registered once.
onPersonChange(() => {
  pending = [];
  loaded = false;
  loading = null;
  flushing = null;
  publish();
});

/** Keeps the list in force for the scope `ticket` was taken in; a person changed since gets nothing. */
function persist(ticket: ReturnType<typeof scopeTicket>): void {
  void kvSetFor(KEY, pending, ticket).catch(() => undefined);
}

/** Reads what this device keeps for the person in force, once per person; a note added meanwhile stays. */
export function restorePending(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loading !== null) return loading;
  const ticket = scopeTicket();
  const run: Promise<void> = (async () => {
    const saved = await kvGet<unknown>(KEY).catch(() => undefined);
    if (!ticketHolds(ticket)) return;
    const added = pending;
    pending = [...clean(saved).filter((s) => !added.some((a) => a.id === s.id)), ...added];
    loaded = true;
    publish();
  })().finally(() => {
    if (loading === run) loading = null;
  });
  loading = run;
  return run;
}

/** The notes of one item not taken by the server yet, oldest first. */
export function pendingFor(kind: ItemKind, item: string): PendingNote[] {
  return pending.filter((p) => p.kind === kind && p.item === item);
}

function drop(id: string, ticket: ReturnType<typeof scopeTicket>): void {
  if (!ticketHolds(ticket)) return;
  pending = pending.filter((p) => p.id !== id);
  persist(ticket);
  publish();
}

/** Adds a note on this device and sends it when it can. `body` was checked by the caller (`checkNote`). */
export function addNote(kind: ItemKind, item: string, body: string): PendingNote {
  const ticket = scopeTicket();
  const note: PendingNote = { id: uuidv7(), kind, item, body, at: new Date().toISOString() };
  pending = [...pending, note];
  publish();
  const write = (): void => {
    persist(ticket);
    void flushNotes();
  };
  if (loaded) write();
  else void restorePending().then(() => ticketHolds(ticket) && write());
  return note;
}

/** Removes a refused note from this device (it was never taken by the server). */
export function forgetNote(id: string): void {
  drop(id, scopeTicket());
}

type Outcome = 'sent' | 'refused' | 'later' | 'offline';

/** 200 and 201: taken (201 new, 200 already there). 409 and 422: never will be. 404 waits: the item itself may
 *  not have reached the server yet. Any other answer waits for the next try; no answer at all is `offline`. */
function outcomeOf(status: number): Outcome {
  if (status === 200 || status === 201) return 'sent';
  if (status === 409 || status === 422) return 'refused';
  return 'later';
}

async function sendOne(note: PendingNote, fetch: ReturnType<typeof scopeFetch>): Promise<Outcome> {
  try {
    const { response } = await api.POST('/v1/notes', {
      body: { id: note.id, kind: note.kind, item: note.item, body: note.body },
      fetch,
    });
    return outcomeOf(response.status);
  } catch {
    return 'offline';
  }
}

/** Sends the notes not sent yet, in order, for the person in force. A note that has to wait (its item is not on
 *  the server yet) does not hold back the others; with no connection at all the rest wait for the next try. */
export function flushNotes(): Promise<void> {
  if (flushing !== null) return flushing;
  if (!mayAct()) return Promise.resolve();
  const ticket = scopeTicket();
  const fetch = scopeFetch();
  const run: Promise<void> = (async () => {
    await restorePending();
    // the person may have changed while the queue was read: then this run has nothing of theirs to send
    if (!ticketHolds(ticket)) return;
    const queue = pending.filter((p) => !p.refused);
    for (const note of queue) {
      if (!ticketHolds(ticket)) return;
      const outcome = await sendOne(note, fetch);
      if (!ticketHolds(ticket) || outcome === 'offline') return;
      if (outcome === 'later') continue;
      if (outcome === 'sent') drop(note.id, ticket);
      else {
        pending = pending.map((p) => (p.id === note.id ? { ...p, refused: true } : p));
        persist(ticket);
        publish();
      }
    }
  })().finally(() => {
    if (flushing === run) flushing = null;
    publish();
  });
  flushing = run;
  return run;
}

/** How many notes of the person in force wait to be sent (a refused one never will, so it is not counted). */
export async function unsentNotes(): Promise<number> {
  const ticket = scopeTicket();
  await restorePending();
  if (!ticketHolds(ticket)) return 0; // the person changed while the queue was read: nothing of theirs is known
  return pending.filter((p) => !p.refused).length;
}

/** The pending notes of one item; the component draws again when they change. */
export function usePending(kind: ItemKind, item: string): PendingNote[] {
  const [list, setList] = useState<PendingNote[]>(() => pendingFor(kind, item));
  useEffect(() => {
    const listener = (): void => setList(pendingFor(kind, item));
    listeners.add(listener);
    listener();
    void restorePending();
    return () => {
      listeners.delete(listener);
    };
  }, [kind, item]);
  return list;
}

/** Every live note of one item, oldest first (a thread holds 500 at most, one page of 2,000). */
export async function fetchThread(kind: ItemKind, item: string, signal?: AbortSignal): Promise<Note[]> {
  const notes: Note[] = [];
  let cursor: string | undefined;
  do {
    const page: NoteList = unwrap(await api.GET('/v1/notes', { params: { query: { kind, item, cursor } }, signal }));
    notes.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined);
  return notes;
}

/** Why an edit or a delete did not happen, or null when it did. */
export type ChangeResult = { ok: true; note?: Note } | { ok: false; reason: 'offline' | 'closed' | 'gone' | 'failed' };

function changeFailure(status: number): ChangeResult {
  if (status === 409) return { ok: false, reason: 'closed' };
  if (status === 404) return { ok: false, reason: 'gone' };
  return { ok: false, reason: 'failed' };
}

/** A new text for a note, within its edit window. Needs the network. */
export async function editNote(id: string, body: string): Promise<ChangeResult> {
  if (!mayAct()) return { ok: false, reason: 'failed' };
  try {
    const result = await api.PATCH('/v1/notes/{note_id}', { params: { path: { note_id: id } }, body: { body }, fetch: scopeFetch() });
    if (result.data !== undefined) return { ok: true, note: result.data };
    return changeFailure(result.response.status);
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

/** Deletes a note for good (the server keeps no text of it). Needs the network. */
export async function deleteNote(id: string): Promise<ChangeResult> {
  if (!mayAct()) return { ok: false, reason: 'failed' };
  try {
    const { response } = await api.DELETE('/v1/notes/{note_id}', { params: { path: { note_id: id } }, fetch: scopeFetch() });
    return response.ok ? { ok: true } : changeFailure(response.status);
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

/** The text of a note as it is sent, or the reason it cannot be: empty, or longer than the server takes. */
export function checkNote(text: string): { body: string } | { error: string } {
  if (text.trim() === '') return { error: 'الملاحظة فارغة.' };
  if ([...text].length > NOTE_MAX) return { error: `الملاحظة أطول من ${fmt.num(NOTE_MAX)} حرف.` };
  return { body: text };
}
