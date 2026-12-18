// The server's synced values weighed against each store's copy (V2-P8, synced.ts), in one place for every
// store. A store takes a value only when it is newer than its own copy, in the scope the answer was read in.
// It is imported statically by the settings reading: scripts/check-budget.mjs counts a chunk the first load
// may import as first-load too, and a separate chunk measured some 500 bytes more than this.

import { type ScopeTicket, ticketHolds } from '../data/cache';
import { listPending } from '../sync/outbox';
import { onPersonChange } from '../sync/scope';
import { onSyncTarget, type SettingsOut, type SyncedKey, syncTargets } from './synced';

/** The server keeps a moment at most this far past its own clock (api/yawmi/events/project.py). */
const AHEAD_MS = 5 * 60_000;

/** Whether the server's moment is newer than the copy's. `serverNow` is the server's clock when the answer
 *  was made (null: not known). A device clock more than five minutes ahead stamped its changes ahead too,
 *  and the server kept them at most five minutes past its own clock: the stamp is moved back by the part of
 *  the gap the server did not allow, so a newer change of another device is not hidden by it. */
export function isNewer(server: string, mine: string | null, serverNow: number | null = null): boolean {
  if (mine === null) return true;
  const ahead = serverNow === null ? 0 : Math.max(0, Date.now() - serverNow - AHEAD_MS);
  return Date.parse(server) > Date.parse(mine) - ahead;
}

/** The keys with a change of this device still in the queue (not yet acknowledged by the server). */
export async function unsentKeys(): Promise<ReadonlySet<string>> {
  const events = await listPending().catch(() => []);
  const keys = events.filter((e) => e.type === 'prefs_saved').map((e) => (e.payload as { key?: unknown }).key);
  return new Set(keys.filter((key): key is string => typeof key === 'string'));
}

const NONE: Promise<ReadonlySet<string>> = Promise.resolve(new Set());

/** The last answer of the server, for a store whose page loads after it. */
let last: { data: SettingsOut; ticket: ScopeTicket; serverNow: number | null; unsent: Promise<ReadonlySet<string>> } | null = null;
onPersonChange(() => {
  last = null;
});

// A change still in the queue when the reading was asked, or now, has not reached the server: the server will keep
// it at min(its stamp, its clock + 5 min) on arrival, after the answer's value, so it is weighed by its own stamp
// with no shift, as the server will weigh it (the shift is for a stamp the server already cut). Shifting it by the
// gap of the clocks put a newer change of a fast clock behind the older one it replaced (V3-04 acceptance 3).
function offer(
  key: SyncedKey,
  data: SettingsOut,
  ticket: ScopeTicket,
  serverNow: number | null,
  unsent: Promise<ReadonlySet<string>>,
  queued: Promise<ReadonlySet<string>>,
): void {
  const entry = data[key];
  const target = syncTargets.get(key);
  if (target === undefined || entry === null || entry === undefined) return;
  void Promise.all([target.newest(), unsent, queued])
    .then(([mine, before, now]) => {
      const clock = before.has(key) || now.has(key) ? null : serverNow;
      if (ticketHolds(ticket) && isNewer(entry.updated_at, mine, clock)) target.take(entry.value, entry.updated_at, ticket);
    })
    .catch(() => undefined);
}

onSyncTarget((key) => {
  if (last !== null && ticketHolds(last.ticket)) offer(key, last.data, last.ticket, last.serverNow, last.unsent, unsentKeys());
});

/** The settings as the server answered them, in the scope they were read in: each store takes the newer.
 *  `unsent` is what the queue held when the reading was asked (`unsentKeys`), when it is known. */
export function applySynced(data: SettingsOut, ticket: ScopeTicket, serverNow: number | null = null, unsent: Promise<ReadonlySet<string>> = NONE): void {
  last = { data, ticket, serverNow, unsent };
  const queued = unsentKeys();
  for (const key of syncTargets.keys()) offer(key, data, ticket, serverNow, unsent, queued);
}
