// What this browser forgets once the account is deleted (W15): the saved copies of the server's
// replies, the drafts, the focus session and the device record (`clearLocalSessionData`), the unsent
// events and the quarantine (their owner is gone, so nothing may ever send them), the person's own
// IndexedDB database, the in-memory tokens and whatever Supabase left in storage. It does not call the
// server: the session died with the account. One transition at a time, like every other end of session.

import { clearAccessToken } from '../api/auth';
import { forgetSupabaseToken } from '../auth/client';
import { exclusive } from '../auth/transition';
import { clearLocalSessionData } from '../data/session';
import { clearOutbox, clearQuarantine, closeDb } from '../sync/outbox';
import { currentUser, setCurrentUser, userDbName } from '../sync/scope';

/** The key prefix of the Supabase client (`storageKey` in auth/client.ts). */
const SUPABASE_PREFIX = 'yawmi-sb';

function purgeSupabaseStorage(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key !== null && key.startsWith(SUPABASE_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // storage refused: there is nothing to purge
  }
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve(); // another tab holds it: it is dropped when that tab lets go
    } catch {
      resolve();
    }
  });
}

/** Forget the deleted person on this browser. Each step runs even if another fails. */
export async function wipeAfterDeletion(): Promise<void> {
  const user = currentUser();
  await exclusive(async () => {
    await Promise.allSettled([clearOutbox(), clearQuarantine()]);
    await clearLocalSessionData();
    closeDb();
    setCurrentUser(null);
    clearAccessToken();
    forgetSupabaseToken();
    purgeSupabaseStorage();
    if (user !== null) await deleteDatabase(userDbName(user));
  });
}
