// What the SEC-5 scope tests share: a device with nothing on it, and the held push unsubscribe.
import { IDBFactory } from 'fake-indexeddb';

import { closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';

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
