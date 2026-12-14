// @vitest-environment happy-dom
// V2-P8: the quick rail, the favorites and the home layout follow the person across devices. Each store
// shows the device copy at once, takes the server's value only when it is newer, writes a change through
// the event queue (`prefs_saved`, stamped with the moment of the change) and starts again on every change
// of person. Real IndexedDB, real scope, the real outbox; no network.
import 'fake-indexeddb/auto';

import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvSet, scopeTicket } from '../../src/data/cache';
import * as fav from '../../src/data/favorites';
import { defaultLayout, hideCard, loadLayout, saveLayout } from '../../src/home/layout';
import { type HomeLayoutState, useHomeLayout } from '../../src/pages/home/useHomeLayout';
import { useSettings } from '../../src/settings/data';
import { applySynced } from '../../src/settings/synced-merge';
import { defaultRail, setShown, useRail, visibleActions, type RailPrefs } from '../../src/shell/quick-actions';
import { closeDb, listPending } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { readNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const OLD = '2026-12-01T08:00:00.000Z';
const NEW = '2026-12-10T08:00:00.000Z';

let rail: { prefs: RailPrefs; update(next: RailPrefs): void } | null = null;
let board: HomeLayoutState | null = null;
function RailProbe() {
  rail = useRail();
  return <output data-testid="rail">{visibleActions(rail.prefs).join(',')}</output>;
}
function FavProbe() {
  const list = fav.useFavorites();
  return <output data-testid="fav">{list.map((f) => `${f.kind}:${f.ref}:${f.title}`).join('|')}</output>;
}

/** What GET /v1/settings returns for the synced keys (the other keys do not matter here). */
const server = (keys: Record<string, { value: unknown; updated_at: string } | null>) =>
  ({ quick_rail: null, favorites: null, home_layout: null, nudges: null, ...keys }) as unknown as Parameters<typeof applySynced>[0];

const pending = async (key: string) =>
  (await listPending()).filter((e) => e.type === 'prefs_saved' && (e.payload as { key: string }).key === key);

beforeEach(() => {
  freshDevice();
  // a pass through another person leaves the modules' memory at its start, as a fresh page has it
  setCurrentUser(USER_B);
  setCurrentUser(USER_A);
  rail = null;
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

describe('the quick rail across devices', () => {
  it('shows the device copy at once and takes a newer server value, kept with its moment', async () => {
    await kvSet('quick-rail', setShown(defaultRail(), 'mood', true));
    await kvSet('quick-rail.at', OLD);
    const view = render(<RailProbe />);
    await waitFor(() => expect(view.getByTestId('rail').textContent).toContain('mood'));

    applySynced(server({ quick_rail: { value: ['breath', 'habit'], updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe('breath,habit'));
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'quick-rail.at')).toBe(NEW));
    const kept = await readNamed<RailPrefs>(A_DB, 'kv', 'quick-rail');
    expect(kept && visibleActions(kept)).toEqual(['breath', 'habit']);
    // taking the server's value is not a change of the person: nothing is queued
    expect(await pending('quick_rail')).toHaveLength(0);
  });

  it('keeps a device copy newer than the server value', async () => {
    const mine = setShown(defaultRail(), 'mood', true);
    await kvSet('quick-rail', mine);
    await kvSet('quick-rail.at', NEW);
    const view = render(<RailProbe />);
    applySynced(server({ quick_rail: { value: ['breath'], updated_at: OLD } }), scopeTicket());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('rail').textContent).toBe(visibleActions(mine).join(','));
    expect(await readNamed(A_DB, 'kv', 'quick-rail.at')).toBe(NEW);
  });

  it('a copy kept before the sync (no moment) gives way to any server value', async () => {
    await kvSet('quick-rail', setShown(defaultRail(), 'mood', true));
    const view = render(<RailProbe />);
    applySynced(server({ quick_rail: { value: ['task'], updated_at: OLD } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe('task'));
  });

  it('an empty rail from the server hides every action', async () => {
    const view = render(<RailProbe />);
    applySynced(server({ quick_rail: { value: [], updated_at: OLD } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe(''));
    expect(rail?.prefs.order).toHaveLength(8);
  });

  it('a change is kept, stamped and queued with the shown actions, offline included', async () => {
    render(<RailProbe />);
    await waitFor(() => expect(rail).not.toBeNull());
    const next = setShown(defaultRail(), 'morning', false);
    rail?.update(next);
    await waitFor(async () => expect(await pending('quick_rail')).toHaveLength(1));
    const [event] = await pending('quick_rail');
    expect(event?.payload).toEqual({ key: 'quick_rail', value: visibleActions(next) });
    expect(await readNamed(A_DB, 'kv', 'quick-rail')).toEqual(next);
    expect(await readNamed(A_DB, 'kv', 'quick-rail.at')).toBe(event?.occurred_at);
  });

  it('a change made while the device copy and the server value are on their way stays', async () => {
    await kvSet('quick-rail', setShown(defaultRail(), 'mood', true));
    await kvSet('quick-rail.at', OLD);
    const view = render(<RailProbe />);
    // the server's value (older than now) is out; the person changes the rail before anything was read
    applySynced(server({ quick_rail: { value: ['breath'], updated_at: NEW } }), scopeTicket());
    const next = setShown(defaultRail(), 'task', false);
    rail?.update(next);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(view.getByTestId('rail').textContent).toBe(visibleActions(next).join(','));
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'quick-rail')).toEqual(next));
  });

  it('a server value read for one person is never taken for the next', async () => {
    const view = render(<RailProbe />);
    await waitFor(() => expect(rail).not.toBeNull());
    const forA = scopeTicket();
    setCurrentUser(USER_B);
    applySynced(server({ quick_rail: { value: ['breath'], updated_at: NEW } }), forA);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('rail').textContent).toBe(visibleActions(defaultRail()).join(','));
    expect(await readNamed(B_DB, 'kv', 'quick-rail')).toBeUndefined();
    expect(await readNamed(A_DB, 'kv', 'quick-rail')).toBeUndefined();
  });

  it('a change of person forgets the adopted rail', async () => {
    const view = render(<RailProbe />);
    applySynced(server({ quick_rail: { value: ['breath'], updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe('breath'));
    setCurrentUser(USER_B);
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe(visibleActions(defaultRail()).join(',')));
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
    fav.toggleFavorite({ kind: 'habit', ref: 'read', title: long });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(1));
    const [event] = await pending('favorites');
    const value = (event?.payload as { value: { kind: string; id: string; title: string }[] }).value;
    expect(value).toEqual([{ kind: 'habit', id: 'read', title: `${'ع'.repeat(119)}😀` }]);
    expect(await readNamed(A_DB, 'kv', 'favorites.at')).toBe(event?.occurred_at);
    // a ref the server would refuse (over 64 characters) stays on this device and is not sent
    fav.toggleFavorite({ kind: 'task', ref: 'x'.repeat(65), title: 'طويل' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(2));
    const last = (await pending('favorites'))[1]?.payload as { value: { id: string }[] };
    expect(last.value.map((f) => f.id)).toEqual(['read']);
  });

  it('a star pressed before the server list arrives is the newer word', async () => {
    const view = render(<FavProbe />);
    await fav.restoreFavorites();
    fav.toggleFavorite({ kind: 'task', ref: 't1', title: 'مهمة ١' });
    applySynced(server({ favorites: { value: [{ kind: 'goal', id: 'G-2', title: 'هدف' }], updated_at: OLD } }), scopeTicket());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('fav').textContent).toBe('task:t1:مهمة ١');
  });

  it('a page that prunes or renames does not queue anything (every device does that itself)', async () => {
    await kvSet('favorites', [{ kind: 'habit', ref: 'gone', title: 'قديمة' }, { kind: 'habit', ref: 'read', title: 'قراءة' }]);
    await fav.restoreFavorites();
    fav.syncFavorites('habit', (ref) => (ref === 'read' ? 'القراءة' : undefined));
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites')).toEqual([{ kind: 'habit', ref: 'read', title: 'القراءة' }]));
    expect(await pending('favorites')).toHaveLength(0);
  });

  // Another device may keep up to 50 (the server's limit); this one shows and edits ten. Its own write keeps
  // the ones past ten it never showed, so what it shows is what it would show after taking its write back.
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'task' as const, id: `t${i + 1}`, title: `مهمة ${i + 1}` }));
  const sent = async () => {
    const all = await pending('favorites');
    return (all[all.length - 1]?.payload as { value: { id: string }[] }).value.map((f) => f.id);
  };

  it('a list of more than ten keeps the ones past ten when this device writes it back', async () => {
    const view = render(<FavProbe />);
    applySynced(server({ favorites: { value: many(14), updated_at: NEW } }), scopeTicket());
    await waitFor(() => expect(view.getByTestId('fav').textContent?.split('|')).toHaveLength(10));
    expect(fav.isFavorite('task', 't11')).toBe(false);
    // a star on top: the tenth shown falls off (as it always did), the four never shown stay
    fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(1));
    expect(await sent()).toEqual(['G-1', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't11', 't12', 't13', 't14']);
    // taking it off brings the first one past ten into view, as taking the write back would
    fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(2));
    expect(await sent()).toEqual(['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't11', 't12', 't13', 't14']);
    expect(fav.getFavorites().map((f) => f.ref)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't11']);
    // starring one past ten moves it to the top, once (the server refuses a double)
    fav.toggleFavorite({ kind: 'task', ref: 't13', title: 'مهمة 13' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(3));
    expect(await sent()).toEqual(['t13', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't12', 't14']);
  });

  it('the ones past ten are kept on the device and are the next person\'s to lose', async () => {
    applySynced(server({ favorites: { value: many(12), updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'favorites-more')).toEqual([
      { kind: 'task', ref: 't11', title: 'مهمة 11' },
      { kind: 'task', ref: 't12', title: 'مهمة 12' },
    ]));
    expect(await readNamed<unknown[]>(A_DB, 'kv', 'favorites')).toHaveLength(10);
    setCurrentUser(USER_B);
    await fav.restoreFavorites();
    fav.toggleFavorite({ kind: 'goal', ref: 'G-1', title: 'هدف' });
    await waitFor(async () => expect(await pending('favorites')).toHaveLength(1));
    expect(await sent()).toEqual(['G-1']);
  });

  it('a favorite with no title is not sent (the server refuses an empty title)', async () => {
    await fav.restoreFavorites();
    fav.toggleFavorite({ kind: 'habit', ref: 'read', title: 'قراءة' });
    fav.toggleFavorite({ kind: 'habit', ref: 'blank', title: '' });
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

describe('the home layout across devices', () => {
  it('takes a newer server layout and keeps the density of this device', async () => {
    await kvSet('home-layout', { ...defaultLayout(), compact: true });
    await kvSet('home-layout.at', OLD);
    const order = ['habits', 'tasks', 'indicators', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
    applySynced(server({ home_layout: { value: { order, hidden: ['late'] }, updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect((await loadLayout()).order).toEqual(order));
    expect(await loadLayout()).toEqual({ order, hidden: ['late'], compact: true });
    expect(await readNamed(A_DB, 'kv', 'home-layout.at')).toBe(NEW);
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
  const ORDER = ['habits', 'tasks', 'indicators', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];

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
    const order = ['habits', 'tasks', 'indicators', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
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
    const order = ['tasks', 'indicators', 'habits', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];
    applySynced(server({ home_layout: { value: { order, hidden: ['late'] }, updated_at: NEW } }), scopeTicket());
    await waitFor(async () => expect((await readNamed<{ order: string[] }>(B_DB, 'kv', 'home-layout'))?.order).toEqual(order));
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
    const body = { mission: '', vision: '', digits: 'latn', quick_rail: { value: ['mood', 'habit'], updated_at: NEW } };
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
        <RailProbe />
      </>,
    );
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe('mood,habit'));
    expect(urls.filter((url) => url.includes('/v1/settings'))).toHaveLength(1);
    expect(urls.every((url) => url.includes('/v1/settings'))).toBe(true);
  });
  // A device whose clock runs 20 hours ahead stamped its own change with that clock; the server kept it at
  // most five minutes past its own clock, so a later change from another device is older than the device's
  // stamp. The server's clock (the Date of the answer) puts the stamp back where the server has it.
  const H = 3_600_000;
  const M = 60_000;
  const readWith = (quickRail: { value: string[]; updated_at: string }, date: string | null) => {
    const body = { mission: '', vision: '', digits: 'latn', quick_rail: quickRail };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (date !== null) headers.Date = date;
        return new Response(JSON.stringify(body), { status: 200, headers });
      }),
    );
  };

  it('a device clock hours ahead does not hide a newer value of another device', async () => {
    const serverNow = Date.now() - 20 * H;
    await kvSet('quick-rail', setShown(defaultRail(), 'mood', true));
    // stamped 30 minutes ago by the fast clock: the server kept it at 25 minutes ago, its time
    await kvSet('quick-rail.at', new Date(Date.now() - 30 * M).toISOString());
    readWith({ value: ['breath'], updated_at: new Date(serverNow - 10 * M).toISOString() }, new Date(serverNow).toUTCString());
    const view = render(
      <>
        <Reader />
        <RailProbe />
      </>,
    );
    await waitFor(() => expect(view.getByTestId('rail').textContent).toBe('breath'));
  });

  it('an answer with no server clock, or a clock within five minutes, weighs the stamps as they are', async () => {
    await kvSet('quick-rail', setShown(defaultRail(), 'mood', true));
    await kvSet('quick-rail.at', new Date(Date.now() - 30 * M).toISOString());
    const older = { value: ['breath'], updated_at: new Date(Date.now() - 40 * M).toISOString() };
    readWith(older, new Date(Date.now() - 4 * M).toUTCString());
    const view = render(
      <>
        <Reader />
        <RailProbe />
      </>,
    );
    await waitFor(() => expect(view.getByTestId('rail').textContent).toContain('mood'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(view.getByTestId('rail').textContent).toContain('mood');
    expect(view.getByTestId('rail').textContent).not.toBe('breath');
  });
});
