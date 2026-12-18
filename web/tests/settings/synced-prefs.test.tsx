// @vitest-environment happy-dom
// V2-P8: the favorites and the home layout (and, until D-171, the quick rail) follow the person across devices. Each store
// shows the device copy at once, takes the server's value only when it is newer, writes a change through
// the event queue (`prefs_saved`, stamped with the moment of the change) and starts again on every change
// of person. Real IndexedDB, real scope, the real outbox; no network.
import 'fake-indexeddb/auto';

import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvSet, scopeTicket } from '../../src/data/cache';
import * as fav from '../../src/data/favorites';
import * as favSync from '../../src/data/favorites-sync';
import { defaultLayout, layoutSaved, loadLayout, saveLayout } from '../../src/home/layout';
import { hideCard } from '../../src/home/layout-edit';
import { type HomeLayoutState, useHomeLayout } from '../../src/pages/home/useHomeLayout';
import { useSettings } from '../../src/settings/data';
import { applySynced } from '../../src/settings/synced-merge';
import { clearOutbox, closeDb, enqueue, listPending } from '../../src/sync/outbox';
import { loadScope, setCurrentUser, syncScope } from '../../src/sync/scope';
import { keysNamed, readNamed, seedNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const OLD = '2026-12-01T08:00:00.000Z';
const NEW = '2026-12-10T08:00:00.000Z';

let board: HomeLayoutState | null = null;
function FavProbe() {
  const list = fav.useFavorites();
  return <output data-testid="fav">{list.map((f) => `${f.kind}:${f.ref}:${f.title}`).join('|')}</output>;
}

/** What GET /v1/settings returns for the synced keys (the other keys do not matter here). */
const server = (keys: Record<string, { value: unknown; updated_at: string } | null>) =>
  ({ favorites: null, home_layout: null, nudges: null, ...keys }) as unknown as Parameters<typeof applySynced>[0];

const pending = async (key: string) =>
  (await listPending()).filter((e) => e.type === 'prefs_saved' && (e.payload as { key: string }).key === key);

beforeEach(() => {
  freshDevice();
  // a pass through another person leaves the modules' memory at its start, as a fresh page has it
  setCurrentUser(USER_B);
  setCurrentUser(USER_A);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  // Preact defers the cleanup of an effect on unmount: inside act(), so no listener of this test is alive
  // when the next one changes the person
  await act(async () => {
    cleanup();
  });
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('the quick rail is gone (D-171)', () => {
  it('a quick_rail value the server still holds is taken by no store and queues nothing', async () => {
    await fav.restoreFavorites();
    applySynced({ ...server({}), quick_rail: { value: ['breath', 'habit'], updated_at: NEW } } as unknown as Parameters<typeof applySynced>[0], scopeTicket());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await readNamed(A_DB, 'kv', 'quick-rail')).toBeUndefined();
    expect(await pending('quick_rail')).toHaveLength(0);
    expect(await listPending()).toHaveLength(0);
  });
});

describe('the favorites across devices', () => {
  it('take a newer server list (its ids are the refs) and keep it on the device', async () => {
    await kvSet('favorites', [{ kind: 'goal', ref: 'G-1', title: 'قديم' }]);
    await kvSet('favorites.at', OLD);
    const view = render(<FavProbe />);
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe('goal:G-1:قديم'));
    const list = [
      { kind: 'habit', id: 'read', title: 'القراءة' },
      { kind: 'task', id: 't9', title: 'مهمة' },
    ];
    applySynced(server({ favorites: { value: list, updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe('habit:read:القراءة|task:t9:مهمة'));
    await waitFor(async () =>
      expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual([
        { kind: 'habit', ref: 'read', title: 'القراءة' },
        { kind: 'task', ref: 't9', title: 'مهمة' },
      ]),
    );
    expect(await pending('favorites')).toHaveLength(0);
  });

  it('keep the device list when it is newer', async () => {
    await kvSet('favorites', [{ kind: 'goal', ref: 'G-1', title: 'أحدث' }]);
    await kvSet('favorites.at', NEW);
    const view = render(<FavProbe />);
    applySynced(server({ favorites: { value: [], updated_at: OLD } }), scopeTicket());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('fav').textContent).toBe('goal:G-1:أحدث');
  });

  it('a star is queued with ids and titles the server takes (120 characters at most)', async () => {
    await fav.restoreFavorites();
    const long = `${'ع'.repeat(119)}😀😀`;
    await fav.toggleFavorite({ kind: 'habit', ref: 'read', title: long });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(1));
    const [event] = await pending('favorites');
    const value = (event?.payload as { value: { kind: string; id: string; title: string }[] }).value;
    expect(value).toEqual([{ kind: 'habit', id: 'read', title: `${'ع'.repeat(119)}😀` }]);
    expect(await readNamed(A_DB, 'kv', 'favorites.at')).toBe(event?.occurred_at);
    // a ref the server would refuse (over 64 characters) stays on this device and is not sent
    await fav.toggleFavorite({ kind: 'task', ref: 'x'.repeat(65), title: 'طويل' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(2));
    const last = (await pending('favorites'))[1]?.payload as { value: { id: string }[] };
    expect(last.value.map((f) => f.id)).toEqual(['read']);
  });

  it('a star pressed before the server list arrives is the newer word', async () => {
    const view = render(<FavProbe />);
    await fav.restoreFavorites();
    await fav.toggleFavorite({ kind: 'task', ref: 't1', title: 'مهمة ١' });
    applySynced(server({ favorites: { value: [{ kind: 'goal', id: 'G-2', title: 'هدف' }], updated_at: OLD } }), scopeTicket());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('fav').textContent).toBe('task:t1:مهمة ١');
  });

  it('a page that prunes or renames does not queue anything (every device does that itself)', async () => {
    await kvSet('favorites', [{ kind: 'habit', ref: 'gone', title: 'قديمة' }, { kind: 'habit', ref: 'read', title: 'قراءة' }]);
    await fav.restoreFavorites();
    favSync.syncFavorites('habit', (ref) => (ref === 'read' ? 'القراءة' : undefined));
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual([{ kind: 'habit', ref: 'read', title: 'القراءة' }]));
    expect(await pending('favorites')).toHaveLength(0);
  });

  // D-171 #8: a person keeps up to 50 (the server's limit) and none is dropped to make room: the side panel
  // lists ten and «عرض الكل» the rest, so the device and the server hold the same list.
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'task' as const, id: `t${i + 1}`, title: `مهمة ${i + 1}` }));
  const sent = async () => {
    const all = await pending('favorites');
    return (all[all.length - 1]?.payload as { value: { id: string }[] }).value.map((f) => f.id);
  };

  it('a list of more than ten is kept whole, and a new star on top drops none of it', async () => {
    const view = render(<FavProbe />);
    applySynced(server({ favorites: { value: many(14), updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('fav').textContent?.split('|')).toHaveLength(14));
    expect(fav.isFavorite('task', 't11')).toBe(true);
    await fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(1));
    expect(await sent()).toEqual(['G-1', ...many(14).map((m) => m.id)]);
    // taking it off puts the list back as it was
    await fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(2));
    expect(await sent()).toEqual(many(14).map((m) => m.id));
    // unstarring one in the middle sends exactly the rest, in the order they had (never a double, never a drop)
    await fav.toggleFavorite({ kind: 'task', ref: 't13', title: 'مهمة 13' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(3));
    expect(fav.getFavorites().filter((f) => f.ref === 't13')).toHaveLength(0);
    expect(await sent()).toEqual(many(14).map((m) => m.id).filter((id) => id !== 't13'));
    // and starring it again puts it on top, once
    await fav.toggleFavorite({ kind: 'task', ref: 't13', title: 'مهمة 13' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(4));
    expect(await sent()).toEqual(['t13', ...many(14).map((m) => m.id).filter((id) => id !== 't13')]);
  });

  it('keeps fifty and refuses the fifty-first without dropping any', async () => {
    const view = render(<FavProbe />);
    applySynced(server({ favorites: { value: many(50), updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('fav').textContent?.split('|')).toHaveLength(50));
    expect(fav.favoritesFull()).toBe(true);
    expect(await fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' })).toBe(false);
    expect(fav.getFavorites()).toHaveLength(50);
    expect(fav.isFavorite('task', 't50')).toBe(true);
    expect(fav.isFavorite('goal', 'G-1')).toBe(false);
    expect(await pending('favorites')).toHaveLength(0);
    // taking one off makes room
    expect(await fav.toggleFavorite({ kind: 'task', ref: 't50', title: 'مهمة 50' })).toBe(true);
    expect(await fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' })).toBe(true);
    expect(fav.getFavorites()).toHaveLength(50);
  });

  it('a list kept on two keys before D-171 (ten and the rest) is read as one', async () => {
    await kvSet('favorites', many(10).map((m) => ({ kind: m.kind, ref: m.id, title: m.title })));
    await kvSet('favorites-more', many(12).slice(10).map((m) => ({ kind: m.kind, ref: m.id, title: m.title })));
    await fav.restoreFavorites();
    expect(fav.getFavorites().map((f) => f.ref)).toEqual(many(12).map((m) => m.id));
    await waitFor(async () => expect(await readNamed<unknown[]>(A_DB, 'kv', 'favorites-more')).toEqual([]));
    expect(await readNamed<unknown[]>(A_DB, 'kv', 'favorites')).toHaveLength(12);
  });

  it('the next person does not inherit the list', async () => {
    applySynced(server({ favorites: { value: many(12), updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect(await readNamed<unknown[]>(A_DB, 'kv', 'favorites')).toHaveLength(12));
    setCurrentUser(USER_B);
    await fav.restoreFavorites();
    await fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(1));
    expect(await sent()).toEqual(['G-1']);
  });

  it('a favorite with no title is not sent (the server refuses an empty title)', async () => {
    await fav.restoreFavorites();
    await fav.toggleFavorite({ kind: 'habit', ref: 'read', title: 'قراءة' });
    await fav.toggleFavorite({ kind: 'habit', ref: 'blank', title: '' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(2));
    expect(await sent()).toEqual(['read']);
  });

  it('a change of person forgets the adopted list', async () => {
    const view = render(<FavProbe />);
    applySynced(server({ favorites: { value: [{ kind: 'goal', id: 'G-1', title: 'هدف أ' }], updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe('goal:G-1:هدف أ'));
    setCurrentUser(USER_B);
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe(''));
    expect(await readNamed(B_DB, 'kv', 'favorites')).toBeUndefined();
  });
});

// V3-04: a layout is whole in v3 terms (the core cards first, the v3 cards named), so the copies below use a v3 order
// with a change of the person in it (the goals above the plan).
describe('the home layout across devices', () => {
  it('takes a newer server layout and keeps the density of this device', async () => {
    await kvSet('home-layout', { ...defaultLayout(), compact: true });
    await kvSet('home-layout.at', OLD);
    const order = ['indicators', 'tasks', 'habits', 'review', 'closed', 'goals', 'plan', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
    applySynced(server({ home_layout: { value: { order, hidden: ['late'] }, updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect((await loadLayout()).order).toEqual(order));
    expect(await loadLayout()).toEqual({ order, hidden: ['late'], compact: true });
    expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(NEW);
    expect(await pending('home_layout')).toHaveLength(0);
  });

  // V3-04: what every account holds on the server today is a layout of nine cards from before v3, sometimes with the
  // core cards moved. It is taken whole and read in v3 terms: the core cards first, the four v3 cards in their place,
  // the late list off (its milestones are in the tasks card), and nothing queued back.
  it('takes a pre-v3 server layout of nine cards and reads it in v3 terms, queuing nothing', async () => {
    await kvSet('home-layout', { ...defaultLayout(), compact: true });
    await kvSet('home-layout.at', OLD);
    const old = ['habits', 'tasks', 'indicators', 'mission', 'late', 'quick', 'entries', 'summary', 'domains'];
    applySynced(server({ home_layout: { value: { order: old, hidden: ['summary'] }, updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(NEW));
    const taken = await loadLayout();
    expect(taken.order.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    for (const card of ['review', 'closed', 'plan', 'goals']) expect(taken.order).toContain(card);
    expect(taken.order.indexOf('mission')).toBeLessThan(taken.order.indexOf('late'));
    expect(taken.hidden).toEqual(expect.arrayContaining(['summary', 'late']));
    expect(taken.hidden).not.toContain('plan');
    expect(taken.compact).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await pending('home_layout')).toHaveLength(0);
  });

  it('keeps a device layout newer than the server one', async () => {
    const mine = { ...defaultLayout(), hidden: [] };
    await kvSet('home-layout', mine);
    await kvSet('home-layout.at', NEW);
    applySynced(server({ home_layout: { value: { order: [], hidden: ['late'] }, updated_at: OLD } }), scopeTicket());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await loadLayout()).toEqual(mine);
  });

  it('a saved layout is queued without the density, a core card never hidden', async () => {
    saveLayout({ ...defaultLayout(), hidden: ['late', 'tasks'], compact: true });
    await waitFor(async () => expect(await pending('home_layout')).toHaveLength(1));
    const [event] = await pending('home_layout');
    expect(event?.payload).toEqual({ key: 'home_layout', value: { order: defaultLayout().order, hidden: ['late'] } });
    expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(event?.occurred_at);
  });
});

describe('the home layout after a layout taken from the server', () => {
  const ORDER = ['indicators', 'tasks', 'habits', 'review', 'closed', 'goals', 'plan', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];

  it('a change made after it is stamped after it, even when its moment is ahead of this clock', async () => {
    await kvSet('home-layout', defaultLayout());
    await loadLayout();
    const ahead = new Date(Date.now() + 3_600_000).toISOString();
    applySynced(server({ home_layout: { value: { order: ORDER, hidden: [] }, updated_at: ahead } }), scopeTicket());
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(ahead));
    saveLayout({ ...defaultLayout(), order: ORDER as ReturnType<typeof defaultLayout>['order'], hidden: ['late'] });
    await waitFor(async () => expect(await pending('home_layout')).toHaveLength(1));
    const [event] = await pending('home_layout');
    expect(Date.parse(event?.occurred_at ?? '')).toBeGreaterThan(Date.parse(ahead));
  });

  it('a stamp ahead of this clock kept before the page opened is weighed the same way', async () => {
    const ahead = new Date(Date.now() + 3_600_000).toISOString();
    await kvSet('home-layout', defaultLayout());
    await kvSet('home-layout.at', ahead);
    await loadLayout();
    saveLayout({ ...defaultLayout(), hidden: [] });
    await waitFor(async () => expect(await pending('home_layout')).toHaveLength(1));
    const [event] = await pending('home_layout');
    expect(Date.parse(event?.occurred_at ?? '')).toBeGreaterThan(Date.parse(ahead));
  });

  function Board() {
    const home = useHomeLayout();
    board = home;
    return <output data-testid="board">{home.ready ? home.layout.order.join(',') : ''}</output>;
  }

  it('the open page draws it, and a card edit then builds on it', async () => {
    await kvSet('home-layout', defaultLayout());
    await kvSet('home-layout.at', OLD);
    const view = render(<Board />);
    await waitFor(() => expect(view.getByTestId('board').textContent).toBe(defaultLayout().order.join(',')));
    applySynced(server({ home_layout: { value: { order: ORDER, hidden: [] }, updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('board').textContent).toBe(ORDER.join(',')));
    await act(async () => {
      board?.set(hideCard(board.current(), 'late', true));
    });
    await waitFor(async () => expect(await pending('home_layout')).toHaveLength(1));
    const [event] = await pending('home_layout');
    expect(event?.payload).toEqual({ key: 'home_layout', value: { order: ORDER, hidden: ['late'] } });
  });

  it('a page that opens just as it is taken reads it, not the copy it replaces', async () => {
    await kvSet('home-layout', defaultLayout());
    await kvSet('home-layout.at', OLD);
    applySynced(server({ home_layout: { value: { order: ORDER, hidden: [] }, updated_at: NEW } }), scopeTicket());
    expect((await loadLayout()).order).toEqual(ORDER);
  });
});

describe('the home layout density', () => {
  it('a density toggle on a page that shows an older layout keeps the newer one taken from another device', async () => {
    const older = { ...defaultLayout(), hidden: ['late'] as ReturnType<typeof defaultLayout>['hidden'] };
    await kvSet('home-layout', older);
    await kvSet('home-layout.at', OLD);
    const shown = await loadLayout(); // the page draws this
    const order = ['indicators', 'tasks', 'habits', 'review', 'closed', 'goals', 'plan', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
    applySynced(server({ home_layout: { value: { order, hidden: [] }, updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect((await readNamed<{ order: string[] }>(A_DB, 'kv', 'home-layout'))?.order).toEqual(order));

    saveLayout({ ...shown, compact: true });
    await waitFor(async () => expect((await readNamed<{ compact: boolean }>(A_DB, 'kv', 'home-layout'))?.compact).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await readNamed(A_DB, 'kv', 'home-layout')).toEqual({ order, hidden: [], compact: true });
    expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(NEW);
    expect(await pending('home_layout')).toHaveLength(0);
  });

  it('a layout saved just before a change of person leaves nothing for the next one', async () => {
    await kvSet('home-layout', defaultLayout());
    // the page has drawn nothing yet: the save reads what the device keeps first, and the person changes meanwhile
    saveLayout({ ...defaultLayout(), hidden: [] });
    setCurrentUser(USER_B);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await pending('home_layout')).toHaveLength(0);
    expect(await readNamed(B_DB, 'kv', 'home-layout')).toBeUndefined();
    // B's own layout from the server is taken: nothing of A's save counts as B's newer change
    const order = ['indicators', 'tasks', 'habits', 'review', 'closed', 'goals', 'plan', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
    applySynced(server({ home_layout: { value: { order, hidden: ['late'] }, updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect((await readNamed<{ order: string[] }>(B_DB, 'kv', 'home-layout'))?.order).toEqual(order));
  });

  // Isolation review of PR 212 (SHOULD 2): the test above changes the person while the save reads the device; here
  // the page has drawn and the save goes straight to the queue, and B signs in while the queue opens its database
  // (outbox `enqueue`: the ticket is asked again right before the transaction).
  it('a layout saved on a drawn page just before a change of person leaves nothing in either queue or kv', async () => {
    const before = { ...defaultLayout(), hidden: ['late'] as ReturnType<typeof defaultLayout>['hidden'] };
    await kvSet('home-layout', before);
    await kvSet('home-layout.at', OLD);
    const shown = await loadLayout(); // the page draws this: the save needs no read first
    saveLayout(hideCard(shown, 'goals', true)); // the cards change: the save goes to the queue
    setCurrentUser(USER_B);
    await layoutSaved();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await readNamed(A_DB, 'kv', 'home-layout')).toEqual(before);
    expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(OLD);
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
    expect(await readNamed(B_DB, 'kv', 'home-layout')).toBeUndefined();
    expect(await readNamed(B_DB, 'kv', 'home-layout.at')).toBeUndefined();
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });

  it('a change of density alone is kept on this device and not sent', async () => {
    const mine = { ...defaultLayout(), hidden: ['late'] as ReturnType<typeof defaultLayout>['hidden'] };
    await kvSet('home-layout', mine);
    saveLayout({ ...mine, compact: true });
    await waitFor(async () => expect((await loadLayout()).compact).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await pending('home_layout')).toHaveLength(0);
  });
});

describe('the settings reading', () => {
  function Reader() {
    useSettings();
    return null;
  }

  it('hands the synced keys of GET /v1/settings to the stores, with no other request', async () => {
    const urls: string[] = [];
    const body = { mission: '', vision: '', digits: 'latn', favorites: { value: [{ kind: 'habit', id: 'read', title: 'القراءة' }], updated_at: NEW } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(input instanceof Request ? input.url : String(input));
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const view = render(
      <>
        <Reader />
        <FavProbe />
      </>,
    );
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe('habit:read:القراءة'));
    expect(urls.filter((url) => url.includes('/v1/settings'))).toHaveLength(1);
    expect(urls.every((url) => url.includes('/v1/settings'))).toBe(true);
  });
  // A device whose clock runs 20 hours ahead stamped its own change with that clock; the server kept it at
  // most five minutes past its own clock, so a later change from another device is older than the device's
  // stamp. The server's clock (the Date of the answer) puts the stamp back where the server has it.
  const H = 3_600_000;
  const M = 60_000;
  const readWith = (favorites: { value: { kind: string; id: string; title: string }[]; updated_at: string }, date: string | null) => {
    const body = { mission: '', vision: '', digits: 'latn', favorites };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (date !== null) headers.Date = date;
        return new Response(JSON.stringify(body), { status: 200, headers });
      }),
    );
  };

  const ONE = (id: string) => [{ kind: 'habit', id, title: id }];

  it('a device clock hours ahead does not hide a newer value of another device', async () => {
    const serverNow = Date.now() - 20 * H;
    await kvSet('favorites', [{ kind: 'habit', ref: 'mine', title: 'mine' }]);
    // stamped 30 minutes ago by the fast clock: the server kept it at 25 minutes ago, its time
    await kvSet('favorites.at', new Date(Date.now() - 30 * M).toISOString());
    readWith({ value: ONE('theirs'), updated_at: new Date(serverNow - 10 * M).toISOString() }, new Date(serverNow).toUTCString());
    const view = render(
      <>
        <Reader />
        <FavProbe />
      </>,
    );
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe('habit:theirs:theirs'));
  });

  it('an answer with no server clock, or a clock within five minutes, weighs the stamps as they are', async () => {
    await kvSet('favorites', [{ kind: 'habit', ref: 'mine', title: 'mine' }]);
    await kvSet('favorites.at', new Date(Date.now() - 30 * M).toISOString());
    const older = { value: ONE('theirs'), updated_at: new Date(Date.now() - 40 * M).toISOString() };
    readWith(older, new Date(Date.now() - 4 * M).toUTCString());
    const view = render(
      <>
        <Reader />
        <FavProbe />
      </>,
    );
    await waitFor(() => expect(view.getByTestId('fav').textContent).toBe('habit:mine:mine'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('fav').textContent).toBe('habit:mine:mine');
  });
});

// The e2e of V3-04 acceptance 3 (CI, 2026-12-18 08:30 and 09:24 UTC): the page clock is fixed at 10:00Z, hours ahead of
// the server, so the server kept each layout at its own clock plus five minutes. After the second reload the newer
// layout (C2) was still in the outbox and the server answered the older one (C1), sent ~400 ms before; the Date of the
// answer lags by up to a second or two (whole seconds, cached), so pushing C2's stamp back by the gap of the clocks put
// it before C1, and the older layout was taken over the newer change. A change the server has not received is weighed
// as the server will weigh it when it arrives: by its own stamp, with no shift.
describe('a change of this device still in the outbox', () => {
  const H = 3_600_000;
  const M = 60_000;
  const C1 = ['indicators', 'tasks', 'habits', 'review', 'closed', 'goals', 'plan', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
  const C2 = ['indicators', 'tasks', 'habits', 'review', 'closed', 'plan', 'goals', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];

  /** What a reload finds: the device copy of C2 with its stamp, and C2 queued, not sent yet. */
  async function c2Unsent(at: string): Promise<void> {
    await kvSet('home-layout', { order: C2, hidden: ['late'], compact: false });
    await kvSet('home-layout.at', at);
    await enqueue('prefs_saved', { key: 'home_layout', value: { order: C2, hidden: ['late'] } }, new Date(at));
  }

  it('is not undone by an older layout of the server read with a server clock hours behind this one', async () => {
    const serverNow = Date.now() - 3 * H;
    await c2Unsent(new Date().toISOString());
    // C1 reached the server 300 ms into the second the Date of the answer names
    applySynced(server({ home_layout: { value: { order: C1, hidden: ['late'] }, updated_at: new Date(serverNow + 5 * M + 300).toISOString() } }), scopeTicket(), serverNow);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect((await loadLayout()).order).toEqual(C2);
    expect(await pending('home_layout')).toHaveLength(1);
  });

  it('is not undone when it reaches the server while the reading that answers the older layout is out', async () => {
    const serverNow = Date.now() - 3 * H;
    await c2Unsent(new Date().toISOString());
    const body = { mission: '', vision: '', digits: 'latn', home_layout: { value: { order: C1, hidden: ['late'] }, updated_at: new Date(serverNow + 5 * M + 300).toISOString() } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        // the launch flush sends C2 and the server takes it after this reading read its rows
        await new Promise((resolve) => setTimeout(resolve, 0));
        await clearOutbox();
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', Date: new Date(serverNow).toUTCString() } });
      }),
    );
    function Reader() {
      useSettings();
      return null;
    }
    render(<Reader />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await loadLayout()).order).toEqual(C2);
  });

  it('gives way to a server layout stamped after it, as the server will', async () => {
    await c2Unsent(new Date(Date.now() - 10 * M).toISOString());
    applySynced(server({ home_layout: { value: { order: C1, hidden: ['late'] }, updated_at: new Date(Date.now() - M).toISOString() } }), scopeTicket(), Date.now());
    await waitFor(async () => expect((await loadLayout()).order).toEqual(C1));
  });
});

// The e2e of «رسالتي ورؤيتي» (CI, 2026-12-18 10:08 UTC): the card was turned on and the test went to the settings at once.
// No prefs_saved reached the server, and the card was off when the home page came back: the change, its moment and its
// event were three writes, and leaving the page cut the chain between them. They are one write now, and the sheet
// closes once it is done.
describe('a layout change is kept whole before the sheet says it is done', () => {
  it('the layout, its moment and its event are written in one transaction', async () => {
    const writes: { store: string; key: unknown; tx: unknown }[] = [];
    const put = IDBObjectStore.prototype.put;
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      writes.push({ store: this.name, key, tx: this.transaction });
      return put.call(this, value, key);
    });
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      writes.push({ store: this.name, key: (value as { type?: string }).type, tx: this.transaction });
      return add.call(this, value, key);
    });
    saveLayout(hideCard(defaultLayout(), 'mission', false));
    await waitFor(async () => expect(await pending('home_layout')).toHaveLength(1));
    const value = writes.find((w) => w.store === 'kv' && w.key === 'home-layout');
    const stamp = writes.find((w) => w.store === 'kv' && w.key === 'home-layout.at');
    const event = writes.find((w) => w.store === 'outbox' && w.key === 'prefs_saved');
    expect(value && stamp && event, 'all three are written').toBeTruthy();
    expect(stamp?.tx).toBe(value?.tx);
    expect(event?.tx).toBe(value?.tx);
  });

  it('layoutSaved settles once the change is on the device with its moment and its event', async () => {
    saveLayout(hideCard(defaultLayout(), 'mission', false));
    await layoutSaved();
    expect((await readNamed<{ hidden: string[] }>(A_DB, 'kv', 'home-layout'))?.hidden).not.toContain('mission');
    expect(typeof (await readNamed(A_DB, 'kv', 'home-layout.at'))).toBe('string');
    expect(await pending('home_layout')).toHaveLength(1);
  });

  it('a save that does not settle holds layoutSaved a moment only', async () => {
    let hold!: () => void;
    const gate = new Promise<void>((resolve) => (hold = resolve));
    // the device takes no write until the gate opens: the save stays out
    const outbox = await import('../../src/sync/outbox');
    const real = outbox.openDb;
    vi.spyOn(outbox, 'openDb').mockImplementation(async () => {
      await gate;
      return real();
    });
    saveLayout(hideCard(defaultLayout(), 'mission', false));
    const started = Date.now();
    await layoutSaved(50);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await Promise.race([layoutSaved(10_000).then(() => 'settled'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 50))])).toBe('waiting');
    hold();
    await layoutSaved(10_000);
    expect(await pending('home_layout')).toHaveLength(1);
  });
});

// Isolation review of PR 212 (SHOULD 1): on a page held for B (another tab signed B in), the ticket is B's and the
// queue refuses A's change; nothing of A's layout or favorites may then land in B's kv (with a fresh stamp it would
// beat B's own value from the server), and nothing goes to either queue.
describe("a page held for another person keeps none of this one's preferences", () => {
  it("a layout save and a favorite pressed on A's page after another tab signed B in write nothing to B or to a queue", async () => {
    await kvSet('home-layout', defaultLayout());
    await fav.restoreFavorites();
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    saveLayout(hideCard(defaultLayout(), 'mission', false));
    await fav.toggleFavorite({ kind: 'habit', ref: 'mine', title: 'mine' });
    await layoutSaved();
    await new Promise((resolve) => setTimeout(resolve, 60));

    for (const key of ['home-layout', 'home-layout.at', 'favorites', 'favorites.at']) {
      expect(await readNamed(B_DB, 'kv', key), key).toBeUndefined();
    }
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });

  // Re-review of PR 212: a page held for B that tells which of its items are live (A's habits) would drop B's
  // favorites, or rename them, in B's kv with no stamp, so the server never repairs it.
  it("a page held for B that syncs or renames its favorites leaves B's list as it is", async () => {
    const theirs = [{ kind: 'habit', ref: 'theirs', title: 'theirs' }];
    await seedNamed(B_DB, 'kv', 'favorites', theirs);
    await fav.restoreFavorites();
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    // A's page knows none of B's habits, and names one of its own
    favSync.syncFavorites('habit', () => undefined);
    favSync.refreshFavoriteTitle('habit', 'theirs', 'renamed by A');
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(await readNamed(B_DB, 'kv', 'favorites')).toEqual(theirs);
  });
});
