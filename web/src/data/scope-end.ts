// The end of a person's scope (SEC-5). Every path that ends a session calls `closeScope` after
// `clearLocalSessionData`, in place of `setCurrentUser(null)`: the scope ends first, so nothing started
// for the person who left counts as current any more, and then what could still have landed for them
// is removed (the drafts, the departed database's saved copies, the saved copies of
// `yawmi-signed-out`, the database from before accounts).
//
// Everything is started synchronously, before the first `await`, and nothing here reads `dbName()` or
// `isScoped()` after it: the scope can move while a sweep runs (a token refresh follows another person
// outside the transition, a pairing over a session sets the new person's cookie before the old end),
// and a sweep that followed it could empty the database of someone who is signed in.

import { deleteDB } from 'idb';

import { resetCalendar } from '../lib/calendar';
import { withDbNamed } from '../sync/outbox';
import { dbName, endScope, isScoped, LEGACY_DB, SIGNED_OUT_DB } from '../sync/scope';
import { clearCacheOf } from './cache';
import { clearAllDrafts } from './drafts';
import { storageLimits } from './limits';

/**
 * The database from before accounts, deleted. Only once accounts are in use here (`isScoped()`): until
 * then it is the live database and a logout keeps its outbox (R-handover M-10). Both conditions are
 * read when this is called, before the first `await`. Raced against `storageLimits.sweepMs`; a delete
 * another tab's open connection blocks stays queued, and the browser finishes it when that connection
 * closes (`connect` closes on `versionchange`). Never throws.
 */
async function deleteLegacyDb(): Promise<void> {
  if (!isScoped() || dbName() === LEGACY_DB) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([deleteDB(LEGACY_DB), new Promise<void>((resolve) => (timer = setTimeout(resolve, storageLimits.sweepMs)))]);
  } catch {
    // nothing more can be done here
  } finally {
    clearTimeout(timer);
  }
}

/** The saved copies of the database nobody owns, by name (never through the shared connection, which
 *  follows the scope). Its outbox and quarantine stay. */
function clearSignedOutCopies(): Promise<void> {
  return withDbNamed(SIGNED_OUT_DB, storageLimits.sweepMs, async (db) => {
    const tx = db.transaction(['cache', 'kv'], 'readwrite');
    await Promise.all([tx.objectStore('cache').clear(), tx.objectStore('kv').clear(), tx.done]);
  });
}

/**
 * The session in force here has ended. Resolves when the sweeps are done, or after
 * `storageLimits.sweepMs` for those another tab blocks. Never throws.
 * 1. The scope ends. From here no ticket of the person who left holds in this tab; in another tab it
 *    fails once that tab sees the stored person change. The calendar goes back to the default again:
 *    the clear reset it first, but a read of the person's settings that landed before this step has
 *    put their zone back in force.
 * 2. The drafts go again: one written during the clear, before step 1, is removed here.
 * 3. The departed database's saved copies go: a reply that landed in it during the clear is removed
 *    here. This tab creates no more writes for that person after step 1, and IndexedDB runs
 *    readwrite transactions that overlap in the order they were created.
 * 4. On a browser that uses accounts: the saved copies of `yawmi-signed-out`, and the database from
 *    before accounts.
 * The three sweeps run together, so this adds at most one `sweepMs` to the end of a session.
 */
export async function closeScope(): Promise<void> {
  const departed = dbName();
  const usesAccounts = isScoped();
  endScope();
  try {
    // The calendar again (it went first in the clear): until this ticket ended, a read of the person's
    // settings could still put their time zone and week start back in force, and nothing else resets them.
    resetCalendar();
  } catch {
    // a listener threw: the calendar is already back to the default
  }
  try {
    clearAllDrafts();
  } catch {
    // storage refused: nothing more can be done here
  }
  const sweeps: Promise<unknown>[] = [clearCacheOf(departed)];
  if (usesAccounts) sweeps.push(clearSignedOutCopies(), deleteLegacyDb());
  await Promise.allSettled(sweeps);
}
