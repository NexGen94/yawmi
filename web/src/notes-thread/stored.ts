// The notes not sent yet of the notes thread (V2-P7, D-158 م4), as this device keeps them, and their sender.
// Part of the first load (the app's sync and the sign-out send them), so it is kept small and stateless: the
// device is the only copy, read again on every run. The thread's own list on screen is `./queue.ts`.
//
// Each note is kept under its own key in the `kv` store of the person's own database (`notes-pending:<id>`),
// written for the scope that was in force when it was added (`kvSetFor`), so two tabs of one person never
// overwrite each other's notes. Each carries the id it is sent with (a UUIDv7), so a send repeated after a lost
// answer adds nothing on the server. A run sends through `scopeFetch()` for the person in force when it
// started, only while the page may act, and stops at a change of person. Its date is the server's, at the
// moment it is taken: a note written offline is dated when it is sent (the client's clock is not trusted).
//
// Not through `sync/outbox.ts`: that queue carries the events of `/v1/events` only. It is sent at the same
// moments as the outbox, by the app's own sync (`sync/triggers.ts`, after the outbox, so a task created
// offline reaches the server before its notes), and while a thread is on screen. A sign-out treats it as it
// treats the outbox (`data/session.ts`): one try first, then a warning; it stays in the person's own database
// for their next sign-in.
//
// What the server answers: 200 or 201 taken. 404 its item is not there: refused as gone at once unless the
// outbox still carries the task, and then it waits 5 counted tries (the app's sync counts; the thread's own
// retry on screen does not) or 7 days at most. 409 and 422 never will be (the reason is kept, from
// `X-Yawmi-Error`). 429 and 5xx stop the run. A note that waits holds back the later notes of its item, so a
// thread keeps its order. A refused note leaves the count and stays on screen until it is removed.

import type { components } from '../api/schema';
import { kvDeleteFor, kvEntries, kvSetFor, mayAct, scopeFetch, scopeTicket, ticketHolds } from '../data/cache';
import { listPending } from '../sync/outbox';

export type ItemKind = 'task' | 'habit';

/** Why the server will never take a note: its item is gone, it waited too long for its item, a text it
 *  refused (`invalid`), or what the server named in `X-Yawmi-Error` (`item_note_limit`, `note_limit`,
 *  `note_id_taken`), kept as it came. */
export type Refusal = string;

/** A note kept on this device and not taken by the server yet. `tries`: the counted 404s it had while its task
 *  was still in the outbox. `refused`: why the server said no. */
export interface PendingNote {
  id: string;
  kind: ItemKind;
  item: string;
  body: string;
  at: string;
  tries?: number;
  refused?: Refusal;
}

/** One `kv` key per note. */
export const NOTE_KEY = 'notes-pending:';
/** A note whose task is still in the outbox waits this many counted 404s, or this long, at most. */
export const WAIT_TRIES = 5;
export const WAIT_MS = 7 * 24 * 3600 * 1000;

type Ticket = ReturnType<typeof scopeTicket>;

/** Only what this code wrote: one string per field (anything else is left alone, never sent). */
function isNote(value: unknown): value is PendingNote {
  const v = (value ?? {}) as Record<string, unknown>;
  return [v.id, v.kind, v.item, v.body, v.at].every((f) => typeof f === 'string');
}

/** Oldest first: `at` (an ISO string of one length), then the id. */
const order = (a: PendingNote, b: PendingNote): number => (a.at + a.id < b.at + b.id ? -1 : 1);

/** The notes this device keeps for the person in force, checked, oldest first. */
export async function storedNotes(): Promise<PendingNote[]> {
  const saved = await kvEntries(NOTE_KEY).catch((): unknown[] => []);
  return saved.filter((v): v is PendingNote => isNote(v)).sort(order);
}

/** How many kept notes of the person in force wait to be sent (a refused one never will); 0 when the person
 *  changed while they were read (nothing of theirs is known then). */
export async function countStoredNotes(): Promise<number> {
  const ticket = scopeTicket();
  const notes = await storedNotes();
  return ticketHolds(ticket) ? notes.filter((n) => !n.refused).length : 0;
}

const changes = new Set<() => void>();

/** Called after every change the sender makes (the thread on screen reads the device again). */
export function onStoredChange(listener: () => void): () => void {
  changes.add(listener);
  return () => changes.delete(listener);
}

function changed(): void {
  for (const listener of [...changes]) listener();
}

/** Writes one note for the scope `ticket` was taken in; a person changed since gets nothing. */
export async function keepNote(note: PendingNote, ticket: Ticket): Promise<void> {
  await kvSetFor(NOTE_KEY + note.id, note, ticket).catch(() => undefined);
  changed();
}

/** Removes one note for the scope `ticket` was taken in. */
export async function dropNote(id: string, ticket: Ticket): Promise<void> {
  await kvDeleteFor(NOTE_KEY + id, ticket).catch(() => undefined);
  changed();
}

/** 'sent', 'missing', 'later', 'stop', or else the refusal. */
type Outcome = string;

function outcomeOf(response: Response): Outcome {
  const { status } = response;
  if (status === 200 || status === 201) return 'sent';
  if (status === 404) return 'missing';
  if (status === 409) return response.headers.get('X-Yawmi-Error') || 'invalid';
  if (status === 422) return 'invalid';
  return status === 429 || status >= 500 ? 'stop' : 'later';
}

async function sendOne(note: PendingNote, fetch: ReturnType<typeof scopeFetch>): Promise<Outcome> {
  const body: components['schemas']['NoteIn'] = { id: note.id, kind: note.kind, item: note.item, body: note.body };
  try {
    // a plain request: the typed client is not part of the first load
    return outcomeOf(await fetch(new Request('/v1/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })));
  } catch {
    return 'stop'; // no answer at all (or another person now): the rest wait for the next run
  }
}

/** What a 404 does to a note: refused as gone unless the outbox still carries its task (a habit is created on
 *  the server only); else one more try when `count`, and refused once it waited 5 tries or 7 days. */
async function missing(note: PendingNote, count: boolean): Promise<PendingNote> {
  const events = note.kind === 'task' ? await listPending().catch(() => []) : [];
  if (!events.some((e) => e.type === 'task_saved' && (e.payload as { task_id?: unknown }).task_id === note.item)) {
    return { ...note, refused: 'gone' };
  }
  const tries = (note.tries ?? 0) + (count ? 1 : 0);
  const waited = tries >= WAIT_TRIES || Date.now() - Date.parse(note.at) >= WAIT_MS;
  return { ...note, tries, refused: waited ? 'waited' : undefined };
}

/** Runs go one after another: a call made while one runs gets its own run after it (a note added meanwhile is
 *  tried); a run started for one person stops at its first step after a change of person. */
let tail: Promise<void> = Promise.resolve();

function start(count: boolean): Promise<void> {
  if (!mayAct()) return Promise.resolve();
  const ticket = scopeTicket();
  const fetch = scopeFetch();
  const run: Promise<void> = (async () => {
    const notes = await storedNotes();
    const held = new Set<string>(); // items whose earlier note waits: their later notes wait behind it
    for (const note of notes) {
      const item = `${note.kind}:${note.item}`;
      if (note.refused || held.has(item)) continue;
      if (!ticketHolds(ticket)) return; // the person changed: nothing of theirs is sent
      const outcome = await sendOne(note, fetch);
      if (!ticketHolds(ticket) || outcome === 'stop') return;
      if (outcome === 'sent') await dropNote(note.id, ticket);
      else if (outcome === 'later') held.add(item);
      else {
        const next = outcome === 'missing' ? await missing(note, count) : { ...note, refused: outcome };
        if (!ticketHolds(ticket)) return;
        await keepNote(next, ticket);
        if (!next.refused) held.add(item);
      }
    }
  })()
    .catch(() => undefined)
    .finally(changed);
  return run;
}

/** Sends the kept notes of the person in force, in order, after any run going now. `count: false` (the
 *  thread's own retry on screen) does not count a 404 as a try. Never rejects. */
export function flushStoredNotes(count = true): Promise<void> {
  tail = tail.then(() => start(count));
  return tail;
}
