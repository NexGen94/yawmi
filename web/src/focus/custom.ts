// The custom duration of the focus page (D-157 note 5), kept on this device for the person who typed
// it: the pattern of `settings/digits.ts`. The value lives in the `kv` store of the person's own
// database, so another person never reads it; the scope is taken before the first `await`, and what
// was read is used only while that scope holds (SEC-5). The kind of the last pick (a preset or the
// person's own) is kept beside it in `focus-choice`; a favourite plan does not pass through here.

import { kvGet, kvSetFor, scopeTicket, ticketHolds } from '../data/cache';
import { clampCustom, PRESET_MINUTES } from './calc';

export const CUSTOM_KEY = 'focus-custom-minutes';

/** The kind of the last duration picked, with its minutes: a preset, or the person's own (typed, stepped, or «مخصص»
 *  pressed). Kept on every pick, so a preset picked after a custom value comes back as the preset. */
export const CHOICE_KEY = 'focus-choice';

export interface FocusChoice {
  kind: 'preset' | 'custom';
  minutes: number;
}

/** The writes in flight, so a read right after them sees them. */
let writing: Promise<unknown> = Promise.resolve();
const track = (write: Promise<unknown>): void => {
  writing = Promise.all([writing, write.catch(() => undefined)]);
};

/** Keeps the minutes (as the clamped step) for this person on this device. */
export function rememberCustom(minutes: number): void {
  const ticket = scopeTicket();
  track(kvSetFor(CUSTOM_KEY, clampCustom(minutes), ticket));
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

/** Keeps the kind of the pick and its minutes (a custom value as the clamped step) for this person on this device. */
export function rememberChoice(choice: FocusChoice): void {
  const ticket = scopeTicket();
  const minutes = choice.kind === 'custom' ? clampCustom(choice.minutes) : choice.minutes;
  track(kvSetFor(CHOICE_KEY, { kind: choice.kind, minutes }, ticket));
}

/** A kept choice as it should be: a preset that is one of the three, or a custom number (clamped). */
function validChoice(saved: unknown): FocusChoice | undefined {
  if (typeof saved !== 'object' || saved === null) return undefined;
  const { kind, minutes } = saved as { kind?: unknown; minutes?: unknown };
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return undefined;
  if (kind === 'preset') return (PRESET_MINUTES as readonly number[]).includes(minutes) ? { kind, minutes } : undefined;
  if (kind === 'custom') return { kind, minutes: clampCustom(minutes) };
  return undefined;
}

/** The last pick this device remembers for the person in force. A device that kept only the custom minutes (before
 *  the kind was kept) gives them as a custom pick. Undefined when there is nothing, or the person changed while it
 *  was read. */
export async function restoreChoice(): Promise<FocusChoice | undefined> {
  const ticket = scopeTicket();
  await writing;
  const kept = validChoice(await kvGet<unknown>(CHOICE_KEY).catch(() => undefined));
  if (!ticketHolds(ticket)) return undefined;
  if (kept !== undefined) return kept;
  const custom = await restoreCustom();
  return custom === undefined || !ticketHolds(ticket) ? undefined : { kind: 'custom', minutes: custom };
}
