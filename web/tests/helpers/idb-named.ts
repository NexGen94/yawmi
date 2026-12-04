// Reads a per-person database by its name, whoever is signed in now. `readCache()` and the other
// helpers of data/cache follow the current scope, so a test that used them to look for a leaked copy
// would pass without looking at the database that matters. A name that was never created is not
// opened (opening it would create it): it reads as empty.
import { type IDBPDatabase, openDB } from 'idb';

/** The names of the databases that exist now. */
export async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name ?? '');
}

async function withNamed<T>(name: string, work: (db: IDBPDatabase) => Promise<T>, empty: T): Promise<T> {
  if (!(await databaseNames()).includes(name)) return empty;
  const db = await openDB(name);
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

/** One value of a store, or undefined (no such database, store or key). */
export function readNamed<T = unknown>(name: string, store: string, key: IDBValidKey): Promise<T | undefined> {
  return withNamed(
    name,
    async (db) => (db.objectStoreNames.contains(store) ? ((await db.get(store, key)) as T | undefined) : undefined),
    undefined,
  );
}

/** The keys of a store (empty when there is no such database or store). */
export function keysNamed(name: string, store: string): Promise<IDBValidKey[]> {
  return withNamed(name, async (db) => (db.objectStoreNames.contains(store) ? db.getAllKeys(store) : []), []);
}

/** The `value` of a `cache` entry written by `writeCache`, or undefined. */
export async function cachedValue<T = unknown>(name: string, key: string): Promise<T | undefined> {
  return (await readNamed<{ value: T }>(name, 'cache', key))?.value;
}

/** Seeds a store of a database by name, creating it at the app's version 3 when it does not exist. */
export async function seedNamed(
  name: string,
  store: 'cache' | 'kv' | 'outbox',
  key: IDBValidKey | undefined,
  value: unknown,
): Promise<void> {
  const db = await openDB(name, 3, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) d.createObjectStore('outbox', { keyPath: 'id' });
      if (oldVersion < 2) d.createObjectStore('quarantine', { keyPath: 'id' });
      if (oldVersion < 3) {
        d.createObjectStore('cache');
        d.createObjectStore('kv');
      }
    },
  });
  try {
    if (key === undefined) await db.put(store, value);
    else await db.put(store, value, key);
  } finally {
    db.close();
  }
}
