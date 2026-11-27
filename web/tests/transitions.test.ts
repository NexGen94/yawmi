// @vitest-environment happy-dom
// Security re-review of PR 75: every way of becoming signed in goes through one function
// (`becomeSignedIn`), and session transitions run one at a time, so a late cleanup of an old session
// never erases the new person's scope (M-A, M-B).
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authedFetch, clearAccessToken, hasAccessToken, setAccessToken, tokenUser } from '../src/api/auth';
import { establishSession } from '../src/auth/session';
import { installTabSync } from '../src/auth/tabs';
import { transitionsSettled } from '../src/auth/transition';
import { kvGet, kvSet } from '../src/data/cache';
import { becomeSignedIn, installUnauthorizedWipe, pairDevice, SessionChanged, wipeSettled } from '../src/data/session';
import * as navigateModule from '../src/lib/navigate';
import { closeDb, enqueue, flush, pending } from '../src/sync/outbox';
import { currentUser, loadScope, setCurrentUser } from '../src/sync/scope';
import { tokenFor, USER_A, USER_B } from './helpers/tokens';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let routes: Record<string, () => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;
let reloads: ReturnType<typeof vi.spyOn>;
let stops: (() => void)[] = [];
const calls = (): string[] => fetchMock.mock.calls.map(([input]) => String(input));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  clearAccessToken();
  history.replaceState(null, '', '/goals');
  routes = {
    '/v1/auth/logout': () => new Response(null, { status: 204 }),
    '/v1/events': () => json({ accepted: 1, duplicates: 0 }),
  };
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
  reloads = vi.spyOn(navigateModule, 'reloadPage').mockImplementation(() => undefined);
  vi.spyOn(navigateModule, 'loadFresh').mockImplementation(() => undefined);
  stops = [installUnauthorizedWipe(), installTabSync()];
});

afterEach(async () => {
  await transitionsSettled();
  await wipeSettled();
  for (const stop of stops) stop();
  closeDb();
  clearAccessToken();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

/** A is signed in here, with a live session and reminders on. */
async function signedInAsA(): Promise<{ unsubscribe: ReturnType<typeof vi.fn> }> {
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  await kvSet('device_id', 'dev-a');
  routes['/v1/me'] = () => json({ id: USER_A, email: 'a@example.com', is_owner: false });
  const unsubscribe = vi.fn(async () => true);
  vi.stubGlobal('navigator', {
    onLine: true,
    serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }) },
  });
  return { unsubscribe };
}

describe('pairing by code over a live session (M-A)', () => {
  beforeEach(() => {
    routes['/v1/devices/pair'] = () => json({ access_token: tokenFor(USER_B), device_id: 'dev-b', refresh_token: null });
  });

  it('asks first, showing who is signed in; a no sends no code and changes nothing', async () => {
    await signedInAsA();
    const confirmSwitch = vi.fn(async () => false);
    expect(await pairDevice('CODE1234', { confirmSwitch })).toBe('kept');
    expect(confirmSwitch).toHaveBeenCalledWith({ live: true, user: USER_A, email: 'a@example.com' });
    expect(calls()).not.toContain('/v1/devices/pair');
    expect(currentUser()).toBe(USER_A);
  });

  it('without a way to ask, it does not pair over a live session', async () => {
    await signedInAsA();
    expect(await pairDevice('CODE1234')).toBe('kept');
    expect(calls()).not.toContain('/v1/devices/pair');
  });

  it('on yes: A is logged out on the server and unsubscribed here before B pairs', async () => {
    const { unsubscribe } = await signedInAsA();
    routes['/v1/me'] = () => json({ id: currentUser() === USER_B ? USER_B : USER_A, email: null, is_owner: false });
    let loggedOutAs: string | null = null;
    routes['/v1/auth/logout'] = () => {
      loggedOutAs = currentUser();
      return new Response(null, { status: 204 });
    };
    expect(await pairDevice('CODE1234', { confirmSwitch: async () => true })).toBe('paired');
    const auth = calls().filter((url) => url.startsWith('/v1/auth/') || url.startsWith('/v1/devices/'));
    expect(auth).toEqual(['/v1/auth/logout', '/v1/devices/pair']);
    expect(loggedOutAs).toBe(USER_A);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(currentUser()).toBe(USER_B);
    expect(await kvGet('device_id')).toBe('dev-b');
  });

  it('nobody switches when A cannot be logged out', async () => {
    await signedInAsA();
    routes['/v1/auth/logout'] = () => new Response('x', { status: 500 });
    await expect(pairDevice('CODE1234', { confirmSwitch: async () => true })).rejects.toMatchObject({ name: 'LogoutError' });
    expect(calls()).not.toContain('/v1/devices/pair');
    expect(currentUser()).toBe(USER_A);
  });
});

describe('transitions run one at a time, and a late cleanup is a no-op (M-B)', () => {
  it('a wipe of the expired session that finishes after the new sign-in leaves the new person alone', async () => {
    // A's session expired while the app was closed: the scope is A, the cookie is dead.
    setCurrentUser(USER_A);
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    // B's sign-in starts first and holds the transition until its exchange answers.
    const answer = deferred<void>();
    const signingIn = becomeSignedIn({ live: false, user: USER_A, email: null }, false, async () => {
      await answer.promise;
      await establishSession({ token: tokenFor(USER_B), deviceId: 'dev-b', deviceName: 'متصفح الحاسوب' });
    });
    // Meanwhile a request of A's page finds the session refused: the wipe is decided for A.
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    routes['/v1/me'] = () => json({ id: USER_B, email: 'b@example.com', is_owner: false });
    await authedFetch('/v1/today').catch(() => undefined);
    answer.resolve();
    await signingIn;
    await wipeSettled();

    expect(currentUser()).toBe(USER_B);
    expect(localStorage.getItem('yawmi.user')).toBe(USER_B);
    expect(await kvGet('device_id')).toBe('dev-b');
    expect(tokenUser()).toBe(USER_B);
    const b1 = await enqueue('habit_logged', { habit_code: 'b1', status: 'done' });
    expect((await flush()).sent).toBe(1);
    const sent = fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/events');
    expect(JSON.parse(String((sent.at(-1)?.[1] as RequestInit).body)).events.map((e: { id: string }) => e.id)).toEqual([b1]);
    expect(reloads).not.toHaveBeenCalled();
    // A's unsent event is still A's.
    setCurrentUser(USER_A);
    expect(await pending()).toBe(1);
  });

  it('a wipe asked for before the sign-in runs first, and the sign-in still ends as the new person', async () => {
    setCurrentUser(USER_A);
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    const slowPush = deferred<void>();
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe: () => slowPush.promise }) } }) },
    });
    await authedFetch('/v1/today').catch(() => undefined); // the wipe starts and waits on the push service
    routes['/v1/me'] = () => json({ id: USER_B, email: null, is_owner: false });
    const signingIn = becomeSignedIn({ live: false, user: USER_A, email: null }, false, () =>
      establishSession({ token: tokenFor(USER_B), deviceId: 'dev-b', deviceName: 'متصفح الحاسوب' }),
    );
    slowPush.resolve();
    await signingIn;
    await wipeSettled();
    expect(currentUser()).toBe(USER_B);
    expect(await kvGet('device_id')).toBe('dev-b');
    expect(reloads).not.toHaveBeenCalled();
  });

  it('two transitions overlapping: the second one, decided for a person who is gone, stops', async () => {
    setCurrentUser(USER_A);
    routes['/v1/me'] = () => json({ id: USER_B, email: null, is_owner: false });
    const first = becomeSignedIn({ live: false, user: USER_A, email: null }, false, () =>
      establishSession({ token: tokenFor(USER_B), deviceId: 'dev-b', deviceName: 'متصفح الحاسوب' }),
    );
    const second = becomeSignedIn({ live: false, user: USER_A, email: null }, false, async () => {
      throw new Error('must not run');
    });
    await first;
    await expect(second).rejects.toBeInstanceOf(SessionChanged);
    expect(currentUser()).toBe(USER_B);
    expect(await kvGet('device_id')).toBe('dev-b');
  });

  it('a refresh in flight during a switch does not bring the old person back, nor wipe the new one', async () => {
    setCurrentUser(USER_A);
    const refresh = deferred<Response>();
    routes['/v1/auth/refresh'] = () => refresh.promise;
    routes['/v1/today'] = () => json({});
    routes['/v1/me'] = () => json({ id: USER_B, email: null, is_owner: false });
    const reading = authedFetch('/v1/today').catch((error: unknown) => error);
    await vi.waitFor(() => expect(calls()).toContain('/v1/auth/refresh'));
    await becomeSignedIn({ live: false, user: USER_A, email: null }, false, () =>
      establishSession({ token: tokenFor(USER_B), deviceId: 'dev-b', deviceName: 'متصفح الحاسوب' }),
    );
    refresh.resolve(json({ access_token: tokenFor(USER_A) }));
    await reading;
    expect(tokenUser()).toBe(USER_B);
    expect(currentUser()).toBe(USER_B);
    expect(reloads).not.toHaveBeenCalled();

    // And a refusal of the old cookie that arrives late starts no wipe of B.
    const late = deferred<Response>();
    routes['/v1/auth/refresh'] = () => late.promise;
    clearAccessToken();
    const another = authedFetch('/v1/today').catch(() => undefined);
    await vi.waitFor(() => expect(calls().filter((u) => u === '/v1/auth/refresh')).toHaveLength(2));
    setCurrentUser(null);
    setCurrentUser(USER_B);
    late.resolve(json({ detail: 'x' }, 401));
    await another;
    await wipeSettled();
    expect(currentUser()).toBe(USER_B);
    expect(await kvGet('device_id')).toBe('dev-b');
  });

  it('a refresh naming another person reloads once, and not again: the person is stored', async () => {
    setCurrentUser(USER_A);
    setCurrentUser(null); // signed out, after accounts
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_B) });
    routes['/v1/today'] = () => json({});
    await authedFetch('/v1/today');
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('yawmi.user')).toBe(USER_B);
    // The reload: memory is gone, the stored person is read again, a refresh happens again.
    clearAccessToken();
    loadScope();
    await authedFetch('/v1/today');
    await authedFetch('/v1/today');
    expect(currentUser()).toBe(USER_B);
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(hasAccessToken()).toBe(true);
  });
});
