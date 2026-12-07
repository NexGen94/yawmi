// What this browser forgets once the account is deleted (W15): the saved copies of the server's
// replies, the drafts, the focus session and the device record (`clearLocalSessionData`), the unsent
// events and the quarantine (their owner is gone, so nothing may ever send them), the person's own
// IndexedDB database, the in-memory tokens and whatever Supabase left in storage. It does not call the
// server: the session died with the account. One transition at a time, like every other end of session.

import { clearAccessToken } from '../api/auth';
import { forgetSupabaseToken } from '../auth/client';
import { exclusive } from '../auth/transition';
import { DRAFT_PREFIX, draftKeys } from '../data/drafts';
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

/** Whose account is being deleted: read before the request goes out, because a late 401 of some other
 *  request can end the scope while it runs, and then `currentUser()` no longer names the person. */
export interface DeletedScope {
  user: string | null;
}

export function captureScope(): DeletedScope {
  return { user: currentUser() };
}

/** Forget the deleted person on this browser. Each step runs even if another fails. The person's own
 *  database is deleted by the id captured before the request, whatever the scope is by now. When
 *  another person has signed in here meanwhile (another tab), their queue, copies, tokens and storage
 *  are left alone: only the deleted person's database and drafts go. */
export async function wipeAfterDeletion(scope: DeletedScope = captureScope()): Promise<void> {
  await exclusive(async () => {
    const other = currentUser();
    const someoneElse = other !== null && other !== scope.user;
    if (!someoneElse) {
      await Promise.allSettled([clearOutbox(), clearQuarantine()]);
      await clearLocalSessionData();
      closeDb();
      setCurrentUser(null);
      clearAccessToken();
      forgetSupabaseToken();
      purgeSupabaseStorage();
    } else if (scope.user !== null) {
      // the other person stays signed in: only the deleted person's own drafts go
      for (const key of draftKeys(`${DRAFT_PREFIX}u.${scope.user}.`)) {
        try {
          localStorage.removeItem(key);
        } catch {
          // storage refused: nothing more can be done here
        }
      }
    }
    if (scope.user !== null) await deleteDatabase(userDbName(scope.user));
  });
}
