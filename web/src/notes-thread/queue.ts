// The notes not sent yet as the thread shows them (V2-P7): a mirror of what this device keeps
// (`./stored.ts`, the only copy, also sent by the app's sync), read again after every change, plus the notes
// added in this tab whose write has not finished. Memory is one person's and is gone on every change of
// person (SEC-5). Loaded with the thread, not with the first load.

import { useEffect, useState } from 'preact/hooks';

import { scopeTicket, ticketHolds } from '../data/cache';
import { onPersonChange } from '../sync/scope';
import { uuidv7 } from '../sync/uuidv7';
import { dropNote, flushStoredNotes, keepNote, onStoredChange, type ItemKind, type PendingNote, storedNotes } from './stored';

export * from './stored';

/** A note of this tab not on the device: its write is going, or it failed (`unsaved`, kept here and said). */
export type ShownNote = PendingNote & { unsaved?: true };

let kept: PendingNote[] = [];
/** Added in this tab, write not finished yet or failed. */
let unwritten: ShownNote[] = [];
/** The latest `at` of this tab: a note's `at` is always later than the one before it, so two notes added in
 *  one millisecond keep their order (a UUIDv7 does not order within a millisecond). */
let lastAt = 0;
const listeners = new Set<() => void>();

function all(): ShownNote[] {
  return [...kept, ...unwritten.filter((u) => !kept.some((k) => k.id === u.id))];
}

function publish(): void {
  for (const listener of [...listeners]) listener();
}

onPersonChange(() => {
  kept = [];
  unwritten = [];
  publish();
});

/** Reads what this device keeps for the person in force (nothing, when the person changed meanwhile). */
export async function restorePending(): Promise<void> {
  const ticket = scopeTicket();
  const saved = await storedNotes();
  if (!ticketHolds(ticket)) return;
  kept = saved;
  publish();
}

onStoredChange(() => void restorePending());

/** The notes of one item not taken by the server yet, oldest first. */
export function pendingFor(kind: ItemKind, item: string): ShownNote[] {
  return all().filter((p) => p.kind === kind && p.item === item);
}

/** Sends the kept notes now. A 404 here counts no try (`count` is for the app's sync, `flushAll`). */
export function flushNotes(count = false): Promise<void> {
  return flushStoredNotes(count);
}

/** Adds a note on this device and sends it when it can; `body` was checked by the caller (`checkNote`). Resolves
 *  whether the device kept it: when its write fails it stays here, marked `unsaved`, and adding the same text
 *  again tries the same note again (not a second one). */
export async function addNote(kind: ItemKind, item: string, body: string): Promise<boolean> {
  const ticket = scopeTicket();
  const again = unwritten.find((u) => u.unsaved && u.kind === kind && u.item === item && u.body === body);
  let note: PendingNote;
  if (again) {
    note = { id: again.id, kind, item, body, at: again.at };
    unwritten = unwritten.map((u) => (u.id === note.id ? note : u));
  } else {
    lastAt = Math.max(Date.now(), lastAt + 1, ...all().map((p) => Date.parse(p.at) + 1).filter(Number.isFinite));
    note = { id: uuidv7(), kind, item, body, at: new Date(lastAt).toISOString() };
    unwritten = [...unwritten, note];
  }
  publish();
  const written = await keepNote(note, ticket);
  if (!ticketHolds(ticket)) return false;
  if (!written) {
    unwritten = unwritten.map((u): ShownNote => (u.id === note.id ? { ...note, unsaved: true } : u));
    publish();
    return false;
  }
  await restorePending();
  unwritten = unwritten.filter((u) => u.id !== note.id);
  publish();
  void flushNotes();
  return true;
}

/** Removes a refused note from this device, or a note of this tab the device could not keep (neither was ever
 *  taken by the server). */
export function forgetNote(id: string): void {
  if (unwritten.some((u) => u.id === id && u.unsaved)) {
    unwritten = unwritten.filter((u) => u.id !== id);
    publish();
  }
  void dropNote(id, scopeTicket());
}

/** How many notes of the person in force wait to be sent (a refused one never will, so it is not counted). */
export async function unsentNotes(): Promise<number> {
  const ticket = scopeTicket();
  await restorePending();
  if (!ticketHolds(ticket)) return 0; // the person changed while the device was read: nothing of theirs is known
  return all().filter((p) => !p.refused).length;
}

/** The pending notes of one item; the component draws again when they change. */
export function usePending(kind: ItemKind, item: string): ShownNote[] {
  const [list, setList] = useState<ShownNote[]>(() => pendingFor(kind, item));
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
