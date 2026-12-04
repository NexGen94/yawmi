// What the SEC-5 scope tests share: a device with nothing on it, and the held push unsubscribe.
import { IDBFactory } from 'fake-indexeddb';

import { setAccessToken } from '../../src/api/auth';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { tokenFor, USER_B } from './tokens';

/** A device with nothing on it: no open database, a new IndexedDB, empty localStorage, the scope read again. */
export function freshDevice(): void {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
}

/** Holds the push unsubscribe, which the end of a session waits for: the window between the clear and the end. */
export function holdPush(): { reached: () => boolean; release: () => void } {
  let reached = false;
  let release!: () => void;
  const gate = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: () => {
        reached = true;
        return gate;
      },
    },
  });
  return { reached: () => reached, release };
}

/** B signs in over this tab, as a pairing or a confirmed switch does: the person and the token, in one step. */
export function becomeB(): void {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
}
