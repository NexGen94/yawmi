// @vitest-environment happy-dom
// A pairing or a sign-in over someone's session that gets no answer (timeout, dropped connection)
// may have reached the server, which then revoked the previous device. The outcome is learned
// through the cookie (refresh, then /v1/me) before anything else; it is never taken for "nothing
// happened" (lead decision on PR 75, server change pending).
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, sessionTimeouts, setAccessToken, tokenUser } from '../src/api/auth';
import { transitionsSettled } from '../src/auth/transition';
import { kvGet, kvSet } from '../src/data/cache';
import { pairDevice, resolveSession } from '../src/data/session';
import { closeDb, enqueue, flush } from '../src/sync/outbox';
import { currentUser, loadScope, sessionUnresolved, setCurrentUser } from '../src/sync/scope';
import { tokenFor, USER_A, USER_B } from './helpers/tokens';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;
let pairAnswer: ReturnType<typeof deferred<Response>>;
const calls = (): string[] => fetchMock.mock.calls.map(([input]) => String(input));
const saved = { ...sessionTimeouts };

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  clearAccessToken();
  // A is signed in, live, with a draft.
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  await kvSet('device_id', 'dev-a');
  const { writeDraft } = await import('../src/pages/day/draft');
  writeDraft('2026-11-27', 'evening', { note: 'نص الأول' });
  pairAnswer = deferred<Response>();
  routes = {
    '/v1/me': () => json({ id: USER_A, email: 'a@example.com', is_owner: false }),
    // The pairing request goes out, and no answer comes back (the deferred fetch fails).
    '/v1/devices/pair': () => pairAnswer.promise,
  };
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route(init);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  await transitionsSettled();
  Object.assign(sessionTimeouts, saved);
  closeDb();
  clearAccessToken();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

/** Start the pairing over A's session, then let its request fail without an answer. */
async function pairWithoutAnswer(): Promise<{ pairing: Promise<'paired' | 'kept'> }> {
  const pairing = pairDevice('CODE1234', { confirmSwitch: async () => true });
  pairing.catch(() => undefined); // observed below; never an unhandled rejection meanwhile
  await vi.waitFor(() => expect(calls()).toContain('/v1/devices/pair'));
  // Wrapped: an async function returning a promise would wait for it.
  return { pairing };
}

describe('a pairing over a live session whose outcome is unknown', () => {
  it('the request is sent with credentials, so the server sees the old cookie and revokes that device', async () => {
    const { pairing } = await pairWithoutAnswer();
    const [, init] = fetchMock.mock.calls.find(([input]) => String(input) === '/v1/devices/pair') as [string, RequestInit];
    expect(init.credentials).toBe('include');
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_A) });
    pairAnswer.reject(new TypeError('Failed to fetch'));
    await pairing.catch(() => undefined);
  });

  it('the new person holds the cookie: the switch completes', async () => {
    const { pairing } = await pairWithoutAnswer();
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_B) });
    routes['/v1/me'] = (init) =>
      new Headers(init?.headers).get('Authorization') === `Bearer ${tokenFor(USER_B)}`
        ? json({ id: USER_B, email: 'b@example.com', is_owner: false })
        : json({ id: USER_A, email: 'a@example.com', is_owner: false });
    pairAnswer.reject(new TypeError('Failed to fetch'));
    expect(await pairing).toBe('paired');
    expect(currentUser()).toBe(USER_B);
    expect(tokenUser()).toBe(USER_B);
    expect(sessionUnresolved()).toBeNull();
    const { readDraft } = await import('../src/pages/day/draft');
    expect(readDraft('2026-11-27', 'evening')).toBeUndefined();
    setCurrentUser(USER_A);
    expect(await kvGet('device_id')).toBeUndefined(); // A's device record went with the switch
  });

  it('the previous person still holds it: everything stays as it was, with the retry message', async () => {
    const { pairing } = await pairWithoutAnswer();
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_A) });
    pairAnswer.reject(new TypeError('Failed to fetch'));
    await expect(pairing).rejects.toMatchObject({
      name: 'SwitchNotCompleted',
      message: 'لم يكتمل التبديل، وبقي الحساب المفتوح كما هو. إعادة المحاولة متاحة.',
    });
    expect(currentUser()).toBe(USER_A);
    expect(tokenUser()).toBe(USER_A);
    expect(await kvGet('device_id')).toBe('dev-a');
    const { readDraft } = await import('../src/pages/day/draft');
    expect(readDraft('2026-11-27', 'evening')).toEqual({ note: 'نص الأول' });
    expect(sessionUnresolved()).toBeNull();
  });

  it('it cannot be learned (offline): locked, nothing sent from any queue, until a retry settles it', async () => {
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    const { pairing } = await pairWithoutAnswer();
    routes['/v1/auth/refresh'] = () => {
      throw new TypeError('Failed to fetch');
    };
    routes['/v1/events'] = () => json({ accepted: 1, duplicates: 0 });
    pairAnswer.reject(new TypeError('Failed to fetch'));
    await expect(pairing).rejects.toMatchObject({ name: 'SessionUnresolved' });
    expect(sessionUnresolved()).toEqual({ previous: USER_A });
    expect(localStorage.getItem('yawmi.unresolved')).not.toBeNull(); // every tab holds too
    expect(await flush()).toEqual({ sent: 0, offline: false, quarantined: 0 });
    expect(calls()).not.toContain('/v1/events');
    // A new sign-in or pairing waits for the settlement as well.
    await expect(pairDevice('OTHER123', { confirmSwitch: async () => true })).rejects.toMatchObject({ name: 'SessionUnresolved' });

    // The connection is back: the retry learns that B holds the cookie, and completes the switch.
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_B) });
    routes['/v1/me'] = () => json({ id: USER_B, email: 'b@example.com', is_owner: false });
    await resolveSession();
    expect(sessionUnresolved()).toBeNull();
    expect(currentUser()).toBe(USER_B);
    expect(tokenUser()).toBe(USER_B);
  });

  it('a timeout counts as no answer too', async () => {
    Object.assign(sessionTimeouts, { pairMs: 30 });
    routes['/v1/devices/pair'] = (init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_A) });
    await expect(pairDevice('CODE1234', { confirmSwitch: async () => true })).rejects.toMatchObject({ name: 'SwitchNotCompleted' });
    expect(currentUser()).toBe(USER_A);
  });

  it('a refused code is an answer: nothing to settle, A stays', async () => {
    routes['/v1/devices/pair'] = () => json({ detail: 'الكود غير صالح أو منتهٍ' }, 401);
    await expect(pairDevice('WRONG000', { confirmSwitch: async () => true })).rejects.toMatchObject({ name: 'PairError' });
    expect(calls()).not.toContain('/v1/auth/refresh');
    expect(currentUser()).toBe(USER_A);
  });
});

describe('the locked state', () => {
  it('covers the page with «تعذّر التحقق من الجلسة» and a retry that settles and loads again', async () => {
    const { render, screen, fireEvent, waitFor } = await import('@testing-library/preact');
    const { h } = await import('preact');
    const { SessionLock } = await import('../src/shell/SessionLock');
    const navigate = await import('../src/lib/navigate');
    const reload = vi.spyOn(navigate, 'reloadPage').mockImplementation(() => undefined);
    const { setSessionUnresolved } = await import('../src/sync/scope');
    setSessionUnresolved({ previous: USER_A });
    render(h(SessionLock, null));
    expect(screen.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' })).toBeTruthy();
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_A) });
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sessionUnresolved()).toBeNull();
    expect(currentUser()).toBe(USER_A);
    reload.mockRestore();
  });
});
