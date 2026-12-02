// @vitest-environment happy-dom
// Issue 81 (from the final review of PR 75), cases 2 to 4 of the browser session after a sign-in or
// a pairing that timed out. Case 1 (the flag across tabs) is in unresolved-tabs.test.ts.
//   2. Settling an unknown outcome takes the refresh lock, so a refresh in another tab cannot make
//      it conclude that nobody is signed in.
//   3. The locked screen always offers «الخروج والبدء من جديد», which needs no server answer.
//   4. The cross-tab transition lock has a wait limit and a clear Arabic message.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authedFetch, clearAccessToken, hasAccessToken, refreshTimeouts, sessionTimeouts, setAccessToken } from '../src/api/auth';
import { exclusive, TRANSITION_BUSY, TRANSITION_LOCK, transitionsSettled, transitionTimeouts } from '../src/auth/transition';
import { kvGet, kvSet } from '../src/data/cache';
import { installUnauthorizedWipe, resolveSession, wipeSettled } from '../src/data/session';
import { startOver } from '../src/data/start-over';
import * as navigateModule from '../src/lib/navigate';
import { closeDb, enqueue, pending } from '../src/sync/outbox';
import { currentUser, loadScope, onScopeChange, sessionUnresolved, setCurrentUser, setSessionUnresolved } from '../src/sync/scope';
import { tokenFor, USER_A } from './helpers/tokens';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The browser's lock manager, shared by every tab: exclusive, granted in the order asked, and a
 *  request still waiting is dropped when its signal aborts (as the real one does). */
function fakeLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, options: { signal?: AbortSignal }, callback: () => Promise<T>): Promise<T> {
      const previous = tails.get(name) ?? Promise.resolve();
      let release!: () => void;
      const mine = new Promise<void>((resolve) => (release = resolve));
      tails.set(name, previous.then(() => mine));
      return new Promise<T>((resolve, reject) => {
        let dropped = false;
        const { signal } = options;
        signal?.addEventListener(
          'abort',
          () => {
            dropped = true;
            reject(signal.reason);
            release();
          },
          { once: true },
        );
        void previous.then(async () => {
          if (dropped) return;
          try {
            resolve(await callback());
          } catch (error) {
            reject(error);
          } finally {
            release();
          }
        });
      });
    },
  };
}

/** Another tab takes the lock `name` and keeps it until the returned function is called. */
function holdLock(name: string): () => void {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  void (globalThis.navigator as unknown as { locks: ReturnType<typeof fakeLocks> }).locks.request(name, {}, () => held);
  return release;
}

let routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;
let loadFresh: ReturnType<typeof vi.spyOn>;
const calls = (): string[] => fetchMock.mock.calls.map(([input]) => String(input));
const savedSession = { ...sessionTimeouts };
const savedRefresh = { ...refreshTimeouts };
const savedTransition = { ...transitionTimeouts };

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  clearAccessToken();
  vi.stubGlobal('navigator', { onLine: true, locks: fakeLocks() });
  history.replaceState(null, '', '/goals');
  // A is signed in, with a device record and a draft; a change of person ended without an answer.
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  await kvSet('device_id', 'dev-a');
  const { writeDraft } = await import('../src/pages/day/draft');
  writeDraft('2026-11-27', 'evening', { note: 'نص الأول' });
  setSessionUnresolved({ previous: USER_A });
  routes = {};
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route(init);
  });
  vi.stubGlobal('fetch', fetchMock);
  loadFresh = vi.spyOn(navigateModule, 'loadFresh').mockImplementation(() => undefined);
});

afterEach(async () => {
  await transitionsSettled();
  Object.assign(sessionTimeouts, savedSession);
  Object.assign(refreshTimeouts, savedRefresh);
  Object.assign(transitionTimeouts, savedTransition);
  closeDb();
  clearAccessToken();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

async function draftKept(): Promise<boolean> {
  const { readDraft } = await import('../src/pages/day/draft');
  return readDraft('2026-11-27', 'evening') !== undefined;
}

describe('case 2: settling an unknown outcome takes the refresh lock', () => {
  it('waits for a refresh in another tab: a cookie that tab is rotating is not read as "nobody signed in"', async () => {
    let otherTabRefreshing = true;
    // A request that goes out while the other tab's rotation is under way carries the old cookie,
    // which the server then refuses.
    routes['/v1/auth/refresh'] = () => (otherTabRefreshing ? json({ detail: 'x' }, 401) : json({ access_token: tokenFor(USER_A) }));
    routes['/v1/me'] = () => json({ id: USER_A, email: 'a@example.com', is_owner: false });
    const release = holdLock('yawmi-auth-refresh');

    const settling = resolveSession();
    settling.catch(() => undefined);
    await sleep(40);
    expect(calls()).not.toContain('/v1/auth/refresh');

    otherTabRefreshing = false;
    release();
    // A still holds the cookie: nothing changed, and nothing of A's was wiped.
    await expect(settling).rejects.toMatchObject({ name: 'SwitchNotCompleted' });
    expect(calls()).toContain('/v1/auth/refresh');
    expect(currentUser()).toBe(USER_A);
    expect(sessionUnresolved()).toBeNull();
    expect(await kvGet('device_id')).toBe('dev-a');
    expect(await draftKept()).toBe(true);
  });

  it('a refresh lock that never comes free is "cannot be learned", never "nobody": still locked, nothing wiped', async () => {
    Object.assign(refreshTimeouts, { lockWaitMs: 30 });
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    const release = holdLock('yawmi-auth-refresh');

    await expect(resolveSession()).rejects.toMatchObject({ name: 'SessionUnresolved' });

    expect(calls()).not.toContain('/v1/auth/refresh');
    expect(sessionUnresolved()).toEqual({ previous: USER_A });
    expect(currentUser()).toBe(USER_A);
    expect(await kvGet('device_id')).toBe('dev-a');
    expect(await draftKept()).toBe(true);
    release();
  });
});

describe('case 4: the cross-tab transition lock has a wait limit', () => {
  it('a tab frozen on the lock ends the wait with a clear Arabic message, and the work never ran', async () => {
    Object.assign(transitionTimeouts, { lockWaitMs: 30 });
    const release = holdLock(TRANSITION_LOCK);
    const work = vi.fn(async () => 'ran');

    const error = await exclusive(work).catch((e: unknown) => e);

    expect(error).toMatchObject({ name: 'TransitionBusy', message: TRANSITION_BUSY });
    expect(TRANSITION_BUSY).toMatch(/[؀-ۿ]/);
    expect(work).not.toHaveBeenCalled();
    release();
    // The queue of this tab goes on: the next transition runs.
    await expect(exclusive(work)).resolves.toBe('ran');
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('a slow but live holder is waited for, within the limit', async () => {
    Object.assign(transitionTimeouts, { lockWaitMs: 500 });
    const release = holdLock(TRANSITION_LOCK);
    const work = vi.fn(async () => 'ran');
    const waiting = exclusive(work);
    await sleep(40);
    expect(work).not.toHaveBeenCalled();
    release();
    await expect(waiting).resolves.toBe('ran');
  });

  it('a wipe that could not take the lock does not end in an unhandled rejection, and is asked again by the next refusal', async () => {
    setSessionUnresolved(null);
    Object.assign(transitionTimeouts, { lockWaitMs: 30 });
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    const stop = installUnauthorizedWipe();
    const release = holdLock(TRANSITION_LOCK);
    clearAccessToken();

    await authedFetch('/v1/today').catch(() => undefined);
    await expect(wipeSettled()).resolves.toBeUndefined();
    expect(currentUser()).toBe(USER_A); // nothing was wiped: the work did not run
    release();

    // The next refusal starts the wipe again, now that the lock is free.
    clearAccessToken();
    await authedFetch('/v1/today').catch(() => undefined);
    await wipeSettled();
    expect(currentUser()).toBeNull();
    stop();
  });
});

describe('case 3: «الخروج والبدء من جديد»', () => {
  it('works when the account is disabled or deleted: the server refuses, and nothing else is asked of it', async () => {
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    routes['/v1/auth/logout'] = () => json({ detail: 'x' }, 403);
    // The flag goes last: whenever it is already clear, the scope has already ended.
    const order: { flag: boolean; user: string | null }[] = [];
    const off = onScopeChange(() => order.push({ flag: sessionUnresolved() !== null, user: currentUser() }));

    await startOver();
    off();

    expect(calls()).toEqual(['/v1/auth/logout']); // no refresh, no /v1/me
    expect(loadFresh).toHaveBeenCalledWith('/login');
    expect(sessionUnresolved()).toBeNull();
    expect(localStorage.getItem('yawmi.unresolved')).toBeNull();
    expect(currentUser()).toBeNull();
    expect(hasAccessToken()).toBe(false);
    expect(order.length).toBeGreaterThan(0);
    for (const step of order) if (!step.flag) expect(step.user).toBeNull();
    // A's saved copies go; A's unsent events stay in A's own database for their next sign-in.
    setCurrentUser(USER_A);
    expect(await kvGet('device_id')).toBeUndefined();
    expect(await draftKept()).toBe(false);
    expect(await pending()).toBe(1);
  });

  it('works with no connection at all: the server is not needed to leave the locked state', async () => {
    routes['/v1/auth/logout'] = () => {
      throw new TypeError('Failed to fetch');
    };
    await startOver();
    expect(sessionUnresolved()).toBeNull();
    expect(currentUser()).toBeNull();
    expect(loadFresh).toHaveBeenCalledWith('/login');
  });

  it('works when the server never answers: the logout is bounded', async () => {
    Object.assign(sessionTimeouts, { logoutMs: 30 });
    routes['/v1/auth/logout'] = (init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    await startOver();
    expect(sessionUnresolved()).toBeNull();
    expect(currentUser()).toBeNull();
  });

  it('works when nobody was signed in before the change', async () => {
    setSessionUnresolved({ previous: null });
    setCurrentUser(null);
    routes['/v1/auth/logout'] = () => new Response(null, { status: 204 });
    await startOver();
    expect(sessionUnresolved()).toBeNull();
    expect(loadFresh).toHaveBeenCalledWith('/login');
  });

  it('the locked screen offers it from the start, and still after a failed retry', async () => {
    const { render, screen, fireEvent, waitFor } = await import('@testing-library/preact');
    const { h } = await import('preact');
    const { SessionLock } = await import('../src/shell/SessionLock');
    render(h(SessionLock, null));
    expect(screen.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' })).toBeTruthy();
    const exit = screen.getByRole('button', { name: 'الخروج والبدء من جديد' });
    expect((exit as HTMLButtonElement).disabled).toBe(false);

    // The retry cannot learn the answer (no connection): the lock stays, and so does the way out.
    routes['/v1/auth/refresh'] = () => {
      throw new TypeError('Failed to fetch');
    };
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect(calls()).toContain('/v1/auth/refresh'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'إعادة المحاولة' }) as HTMLButtonElement).disabled).toBe(false));
    expect(sessionUnresolved()).toEqual({ previous: USER_A });

    routes['/v1/auth/logout'] = () => json({ detail: 'x' }, 401);
    fireEvent.click(screen.getByRole('button', { name: 'الخروج والبدء من جديد' }));
    await waitFor(() => expect(loadFresh).toHaveBeenCalledWith('/login'));
    expect(sessionUnresolved()).toBeNull();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});
