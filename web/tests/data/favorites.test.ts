// @vitest-environment happy-dom
// V2-P1 (D-158 م6): the favorites of a person, kept on this device the way the digits are (kv, the scope
// ticket taken in the same step as the write, gone on a change of person). The newest is first; the list
// holds ten. Real IndexedDB, real scope; no stub.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;

/** A fresh copy of the modules (a reload of the page) over the same IndexedDB. */
async function boot() {
  vi.resetModules();
  return {
    // the pages' part of the favorites is a module of its own (the first-load budget); one object holds both here
    fav: { ...(await import('../../src/data/favorites')), ...(await import('../../src/data/favorites-sync')) },
    scope: await import('../../src/sync/scope'),
    outbox: await import('../../src/sync/outbox'),
  };
}
type Booted = Awaited<ReturnType<typeof boot>>;

let tab: Booted;

beforeEach(async () => {
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  tab = await boot();
  tab.scope.loadScope();
  tab.scope.setCurrentUser(USER_A);
});

afterEach(() => {
  tab.outbox.closeDb();
  localStorage.clear();
});

const task = (n: number) => ({ kind: 'task' as const, ref: `t${n}`, title: `مهمة ${n}` });

describe('a star pressed before the saved list is read (D-171 #8, V3-02 review)', () => {
  const saved = (n: number) => Array.from({ length: n }, (_, i) => task(i + 1));

  it('with fifty saved and the fifty-first pressed first of all, it is refused and none of the fifty is lost', async () => {
    const { fav } = tab;
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('favorites', saved(50));
    // a fresh page: the list on the device has not been read when the star is pressed
    const fresh = await boot();
    fresh.scope.loadScope();
    fresh.scope.setCurrentUser(USER_A);
    expect(fresh.fav.getFavorites()).toEqual([]);
    const result = await fresh.fav.toggleFavorite({ kind: 'goal', ref: 'G-51', title: 'هدف' });
    expect(result).toBe(false);
    const list = fresh.fav.getFavorites();
    expect(list).toHaveLength(50);
    expect(list.map((f) => f.ref)).toEqual(saved(50).map((f) => f.ref));
    expect(list.at(-1)?.ref).toBe('t50');
    expect(fresh.fav.isFavorite('goal', 'G-51')).toBe(false);
    // and what the device holds is the same fifty
    expect(await readNamed<unknown[]>(A_DB, 'kv', 'favorites')).toHaveLength(50);
    void fav;
  });

  it('with ten saved the same press is taken, on top of them, once the list is read', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('favorites', saved(10));
    const fresh = await boot();
    fresh.scope.loadScope();
    fresh.scope.setCurrentUser(USER_A);
    expect(await fresh.fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' })).toBe(true);
    expect(fresh.fav.getFavorites().map((f) => f.ref)).toEqual(['G-1', ...saved(10).map((f) => f.ref)]);
  });

  it('two presses made before the read are decided one after the other, against the fifty saved', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('favorites', saved(49));
    const fresh = await boot();
    fresh.scope.loadScope();
    fresh.scope.setCurrentUser(USER_A);
    const both = await Promise.all([
      fresh.fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف أ' }),
      fresh.fav.toggleFavorite({ kind: 'goal', ref: 'G-2', title: 'هدف ب' }),
    ]);
    expect(both).toEqual([true, false]);
    expect(fresh.fav.getFavorites()).toHaveLength(50);
    expect(fresh.fav.isFavorite('task', 't49')).toBe(true);
  });
});

describe('favorites', () => {
  it('toggle adds and removes, newest first, up to 50 and none dropped to make room (D-171 #8)', async () => {
    const { fav } = tab;
    await fav.restoreFavorites();
    expect(fav.getFavorites()).toEqual([]);

    for (let n = 1; n <= 12; n += 1) await fav.toggleFavorite(task(n));
    // all twelve: the eleventh and the twelfth push none of the first ten out; the newest is first
    expect(fav.getFavorites().map((f) => f.ref)).toEqual(['t12', 't11', 't10', 't9', 't8', 't7', 't6', 't5', 't4', 't3', 't2', 't1']);
    expect(fav.isFavorite('task', 't12')).toBe(true);
    expect(fav.isFavorite('task', 't1')).toBe(true);

    // the same ref under another kind is another favorite
    expect(fav.isFavorite('goal', 't12')).toBe(false);
    await fav.toggleFavorite({ kind: 'goal', ref: 't12', title: 'هدف' });
    expect(fav.getFavorites()[0]).toEqual({ kind: 'goal', ref: 't12', title: 'هدف' });
    expect(fav.getFavorites()).toHaveLength(13);

    // a second toggle removes it, and the rest keep their order
    await fav.toggleFavorite({ kind: 'goal', ref: 't12', title: 'هدف' });
    expect(fav.isFavorite('goal', 't12')).toBe(false);
    expect(fav.getFavorites().map((f) => f.ref)).toEqual(['t12', 't11', 't10', 't9', 't8', 't7', 't6', 't5', 't4', 't3', 't2', 't1']);

    // it is on this device, in the person's own database, under the key 'favorites'
    await vi.waitFor(async () => {
      expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual(fav.getFavorites());
    });
  });

  it('is restored after a reload, for the person it was saved for', async () => {
    await tab.fav.toggleFavorite({ kind: 'habit', ref: 'H-1', title: 'القراءة' });
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toHaveLength(1));
    tab.outbox.closeDb();

    tab = await boot();
    tab.scope.loadScope();
    expect(tab.fav.getFavorites()).toEqual([]);
    await tab.fav.restoreFavorites();
    expect(tab.fav.getFavorites()).toEqual([{ kind: 'habit', ref: 'H-1', title: 'القراءة' }]);
  });

  it('favorites reset on person change', async () => {
    const { fav, scope } = tab;
    await fav.restoreFavorites();
    await fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف أ' });
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toHaveLength(1));

    scope.setCurrentUser(USER_B);
    // gone from memory at once: B never sees A's list, not for a moment
    expect(fav.getFavorites()).toEqual([]);
    expect(fav.isFavorite('goal', 'G-1')).toBe(false);
    await fav.restoreFavorites();
    expect(fav.getFavorites()).toEqual([]);

    // B's own write goes to B's database and never to A's
    await fav.toggleFavorite({ kind: 'task', ref: 't1', title: 'مهمة ب' });
    await vi.waitFor(async () => expect(await readNamed(B_DB, 'kv', 'favorites')).toHaveLength(1));
    expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual([{ kind: 'goal', ref: 'G-1', title: 'هدف أ' }]);

    // and back to A: A's own list, not B's
    scope.setCurrentUser(USER_A);
    expect(fav.getFavorites()).toEqual([]);
    await fav.restoreFavorites();
    expect(fav.getFavorites()).toEqual([{ kind: 'goal', ref: 'G-1', title: 'هدف أ' }]);
  });

  it("a read that ends after another person was paired puts the first person's favorites in force for no one", async () => {
    await tab.fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف أ' });
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toHaveLength(1));
    tab.outbox.closeDb();

    tab = await boot();
    tab.scope.loadScope();
    tab.scope.setCurrentUser(USER_A);
    const restored = tab.fav.restoreFavorites();
    tab.scope.setCurrentUser(USER_B);
    await restored;
    expect(tab.fav.getFavorites()).toEqual([]);
  });

  it('ignores a damaged saved value: wrong kinds, blanks, doubles and more than fifty', async () => {
    const { openDb } = tab.outbox;
    const db = await openDb();
    const good = Array.from({ length: 60 }, (_, n) => ({ kind: 'task', ref: `t${n}`, title: `مهمة ${n}` }));
    await db.put(
      'kv',
      [{ kind: 'nope', ref: 'x', title: 'x' }, { kind: 'goal', ref: '', title: 'x' }, { kind: 'goal', ref: 'g', title: '' }, 7, null, good[0], good[0], ...good],
      'favorites',
    );
    await tab.fav.restoreFavorites();
    expect(tab.fav.getFavorites().map((f) => f.ref)).toEqual(good.slice(0, 50).map((f) => f.ref));
  });
});

describe('favorites that went stale', () => {
  const seed = async () => {
    await tab.fav.restoreFavorites();
    await tab.fav.toggleFavorite({ kind: 'task', ref: 't-gone', title: 'مهمة حُذفت' });
    await tab.fav.toggleFavorite({ kind: 'task', ref: 't-done', title: 'مهمة أُنجزت' });
    await tab.fav.toggleFavorite({ kind: 'task', ref: 't-live', title: 'عنوان قديم' });
    await tab.fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await tab.fav.toggleFavorite({ kind: 'habit', ref: 'H-1', title: 'عادة' });
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toHaveLength(5));
  };

  it('syncFavorites drops what the loaded data no longer has, renames the rest, and leaves other kinds alone', async () => {
    await seed();
    // the loaded tasks: one live under a new title; the done one and the deleted one are not in the live set
    tab.fav.syncFavorites('task', (ref) => (ref === 't-live' ? 'عنوان جديد' : undefined));
    expect(tab.fav.getFavorites().map((f) => `${f.kind}:${f.ref}:${f.title}`)).toEqual(['habit:H-1:عادة', 'goal:G-1:هدف', 'task:t-live:عنوان جديد']);
    // and it is the saved list too, not only the one in memory
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual(tab.fav.getFavorites()));
  });

  it('syncFavorites writes nothing when nothing changed', async () => {
    await seed();
    const before = tab.fav.getFavorites();
    tab.fav.syncFavorites('goal', () => 'هدف');
    expect(tab.fav.getFavorites()).toBe(before);
  });

  it('syncFavorites keeps the stored title when the loaded one is blank', async () => {
    await seed();
    tab.fav.syncFavorites('habit', () => '');
    expect(tab.fav.getFavorites().find((f) => f.kind === 'habit')?.title).toBe('عادة');
  });

  it('syncFavorites waits for the saved list, so a page that loads first prunes the saved stars too', async () => {
    await seed();
    tab.outbox.closeDb();

    // a reload: nothing is in memory yet, the page's data is already in
    tab = await boot();
    tab.scope.loadScope();
    tab.fav.syncFavorites('task', (ref) => (ref === 't-live' ? 'عنوان جديد' : undefined));
    await vi.waitFor(() => expect(tab.fav.getFavorites().map((f) => f.ref)).toEqual(['H-1', 'G-1', 't-live']));
    expect(tab.fav.getFavorites().find((f) => f.ref === 't-live')?.title).toBe('عنوان جديد');
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual(tab.fav.getFavorites()));
  });

  it("syncFavorites started for one person changes nothing for the next", async () => {
    await seed();
    const restored = tab.fav.restoreFavorites();
    tab.fav.syncFavorites('task', () => undefined);
    tab.scope.setCurrentUser(USER_B);
    await restored;
    // A's database still holds all five: B's session never pruned it
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await readNamed(A_DB, 'kv', 'favorites')).toHaveLength(5);
  });

  it('refreshFavoriteTitle follows a rename, only for a star that is on', async () => {
    await seed();
    tab.fav.refreshFavoriteTitle('goal', 'G-1', 'هدف بعد التعديل');
    expect(tab.fav.getFavorites().find((f) => f.ref === 'G-1')?.title).toBe('هدف بعد التعديل');
    await vi.waitFor(async () => expect((await readNamed(A_DB, 'kv', 'favorites')) as { ref: string; title: string }[]).toContainEqual({ kind: 'goal', ref: 'G-1', title: 'هدف بعد التعديل' }));
    // not a favorite: nothing is added
    tab.fav.refreshFavoriteTitle('goal', 'G-9', 'ليس مفضلاً');
    expect(tab.fav.isFavorite('goal', 'G-9')).toBe(false);
  });
});
