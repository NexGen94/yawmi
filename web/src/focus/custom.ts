// The custom duration of the focus page (D-157 note 5), kept on this device for the person who typed
// it: the pattern of `settings/digits.ts`. The value lives in the `kv` store of the person's own
// database, so another person never reads it; the scope is taken before the first `await`, and what
// was read is used only while that scope holds (SEC-5). A favourite plan or a preset does not pass
// through here.

import { kvGet, kvSetFor, scopeTicket, ticketHolds } from '../data/cache';
import { clampCustom } from './calc';

export const CUSTOM_KEY = 'focus-custom-minutes';

/** The write in flight, so a read right after it sees it. */
let writing: Promise<unknown> = Promise.resolve();

/** Keeps the minutes (as the clamped step) for this person on this device. */
export function rememberCustom(minutes: number): void {
  const ticket = scopeTicket();
  writing = kvSetFor(CUSTOM_KEY, clampCustom(minutes), ticket).catch(() => undefined);
}

/** The minutes this device remembers for the person in force, or undefined when there are none, what
 *  is stored is not a number, or the person changed while it was read. */
export async function restoreCustom(): Promise<number | undefined> {
  const ticket = scopeTicket();
  await writing;
  const saved = await kvGet<unknown>(CUSTOM_KEY).catch(() => undefined);
  if (typeof saved !== 'number' || !Number.isFinite(saved) || !ticketHolds(ticket)) return undefined;
  return clampCustom(saved);
}
