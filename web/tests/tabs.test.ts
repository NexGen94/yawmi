// @vitest-environment happy-dom
// The other open tabs (issue #66, lead decision on PR 75): a change of person or a sign-out in one
// tab reaches every other tab through BroadcastChannel, or the `storage` event when that is all
// there is. The other tab drops its token, follows the scope, and goes to /login or loads again.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, hasAccessToken, setAccessToken } from '../src/api/auth';
import { installTabSync } from '../src/auth/tabs';
import * as navigateModule from '../src/lib/navigate';
import { closeDb, enqueue, flush, ScopeHeldError } from '../src/sync/outbox';
import { currentUser, loadScope, setCurrentUser } from '../src/sync/scope';
import { tokenFor, USER_A, USER_B } from './helpers/tokens';

let stop: () => void;
let reload: ReturnType<typeof vi.spyOn>;
/** Stands for another tab: its own channel object on the same name. */
let otherTab: BroadcastChannel;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  history.replaceState(null, '', '/goals');
  reload = vi.spyOn(navigateModule, 'reloadPage').mockImplementation(() => undefined);
  stop = installTabSync();
  otherTab = new BroadcastChannel('yawmi-user');
});

afterEach(() => {
  stop();
  otherTab.close();
  closeDb();
  clearAccessToken();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

describe('BroadcastChannel', () => {
  it('a sign-out in another tab: token dropped, scope ended, this tab goes to /login', async () => {
    otherTab.postMessage({ user: null });
    await vi.waitFor(() => expect(location.pathname).toBe('/login'));
    expect(new URLSearchParams(location.search).get('next')).toBe('/goals');
    expect(hasAccessToken()).toBe(false);
    expect(currentUser()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('another person signed in elsewhere: token dropped, scope moved, this tab loads again as them', async () => {
    otherTab.postMessage({ user: USER_B });
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(hasAccessToken()).toBe(false);
    expect(currentUser()).toBe(USER_B);
  });

  it('tells the other tabs when this tab changes the person', async () => {
    const heard: unknown[] = [];
    otherTab.addEventListener('message', (event) => heard.push(event.data));
    setCurrentUser(USER_B);
    setCurrentUser(null);
    await vi.waitFor(() => expect(heard).toEqual([{ user: USER_B }, { user: null }]));
  });

  it('ignores a message that is not a user id, and the same person again', async () => {
    otherTab.postMessage({ user: '../../etc' });
    otherTab.postMessage({ user: USER_A });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(hasAccessToken()).toBe(true);
    expect(currentUser()).toBe(USER_A);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('the storage event (fallback)', () => {
  it('follows a sign-out written by another tab', () => {
    localStorage.removeItem('yawmi.user');
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: null }));
    expect(location.pathname).toBe('/login');
    expect(hasAccessToken()).toBe(false);
    expect(currentUser()).toBeNull();
  });

  it('follows another person written by another tab', () => {
    localStorage.setItem('yawmi.user', USER_B);
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: USER_B }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(currentUser()).toBe(USER_B);
  });
});

/** A `pageshow` as the browser fires it (happy-dom's PageTransitionEvent drops `persisted`). */
function pageShow(persisted: boolean): Event {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: persisted });
  return event;
}

// Security review of PR 75, S2.
describe('a tab that missed the events', () => {
  it('a page restored from the back/forward cache reads the scope again and follows a sign-out', () => {
    localStorage.removeItem('yawmi.user');
    window.dispatchEvent(pageShow(true));
    expect(currentUser()).toBeNull();
    expect(hasAccessToken()).toBe(false);
    expect(location.pathname).toBe('/login');
  });

  it('a restored page follows another person and loads again as them', () => {
    localStorage.setItem('yawmi.user', USER_B);
    window.dispatchEvent(pageShow(true));
    expect(currentUser()).toBe(USER_B);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a first load (not restored) changes nothing', () => {
    localStorage.setItem('yawmi.user', USER_B);
    window.dispatchEvent(pageShow(false));
    expect(currentUser()).toBe(USER_A);
  });

  it('a refresh that brings another person token makes the tab follow that person', async () => {
    clearAccessToken();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === '/v1/auth/refresh'
          ? new Response(JSON.stringify({ access_token: tokenFor(USER_B) }), { status: 200 })
          : new Response('{}', { status: 200 }),
      ),
    );
    const { authedFetch } = await import('../src/api/auth');
    await authedFetch('/v1/today');
    expect(currentUser()).toBe(USER_B);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('enqueue reads the scope again: an event logged after a missed sign-out lands in no one\'s queue as A', async () => {
    localStorage.setItem('yawmi.user', USER_B);
    // SEC-5 round 6: the page is A's, so its event is refused outright. It used to be queued for B (and sent as
    // B), which kept it out of A's queue but put A's form content under B's account.
    await expect(enqueue('habit_logged', { habit_code: 'x', status: 'done' })).rejects.toBeInstanceOf(ScopeHeldError);
    expect(currentUser()).toBe(USER_B);
    const { pending } = await import('../src/sync/outbox');
    expect(await pending()).toBe(0); // B's queue
    setCurrentUser(USER_A);
    expect(await pending()).toBe(0); // and A's
  });
});

describe('a reading is tied to the person it was made for', () => {
  it('an answer that arrives after the person changed is neither shown nor cached', async () => {
    const { useQuery } = await import('../src/data/query');
    const { readCache } = await import('../src/data/cache');
    const { render, waitFor } = await import('@testing-library/preact');
    const { h } = await import('preact');
    let answer!: (value: unknown) => void;
    const seen: unknown[] = [];
    function Probe() {
      const q = useQuery('probe', () => new Promise((resolve) => (answer = resolve)));
      seen.push(q.data);
      return null;
    }
    render(h(Probe, null));
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    setCurrentUser(USER_B);
    answer({ secret: 'للأول' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen.every((value) => value === undefined)).toBe(true);
    expect(await readCache('probe')).toBeUndefined();
    setCurrentUser(USER_A);
    expect(await readCache('probe')).toBeUndefined();
  });
});

describe('the flush reads the scope again first', () => {
  it('a change no event reported still stops the previous person queue from going out', async () => {
    const fetchMock = vi.fn(async () => new Response('{"accepted":1,"duplicates":0}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    // Another tab signed out, and this tab missed both events.
    localStorage.removeItem('yawmi.user');
    expect((await flush()).sent).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentUser()).toBeNull();
    expect(hasAccessToken()).toBe(false);
  });
});
