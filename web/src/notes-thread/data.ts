// The notes thread of a task or a habit (V2-P7, D-158 م4): dated notes the person writes on the item, kept
// on the server (`/v1/notes`). Reading keeps a saved copy like every page. A new note goes through the queue
// of `./queue.ts` (kept on the device first); an edit or a delete needs the network and is never queued.

import { api } from '../api/client';
import type { components } from '../api/schema';
import { unwrap } from '../api/unwrap';
import { mayAct, scopeFetch } from '../data/cache';
import { fmt } from '../lib/format';
import type { ItemKind } from './queue';

export * from './queue';
export type Note = components['schemas']['NoteOut'];
export type NoteList = components['schemas']['NoteList'];

/** The longest note the server takes (`limits.MAX_NOTE_CHARS`). */
export const NOTE_MAX = 2000;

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
