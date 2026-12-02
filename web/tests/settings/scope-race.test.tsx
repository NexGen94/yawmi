// @vitest-environment happy-dom
// SEC-5, F29: a settings save answered after the person changed. Besides the saved copy there is a second
// sink: the reply feeds `data`, whose effect applies the digits in force and remembers them on the device.
// The real hook, the real `logout()` and real IndexedDB; only `fetch` is stubbed. Each database is read by name.
import 'fake-indexeddb/auto';

import { act, renderHook } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { storageLimits } from '../../src/data/limits';
import { logout } from '../../src/data/session';
import { getDigits, setDigits } from '../../src/lib/format';
import { pushTimeouts } from '../../src/push/subscribe';
import { useSettings } from '../../src/settings/data';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { cachedValue, readNamed } from '../helpers/idb-named';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';

const ORIGINAL_LIMITS = { ...storageLimits };
const ORIGINAL_PUSH = { ...pushTimeouts };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const urlOf = (input: RequestInfo | URL): string => (input instanceof Request ? input.url : String(input));
const isPatch = (input: RequestInfo | URL, init?: RequestInit): boolean =>
  (input instanceof Request ? input.method : (init?.method ?? 'GET')) === 'PATCH';
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 250));

const settingsOf = (mission: string, digits: 'latn' | 'arab') => ({ mission, vision: 'رؤية أ', digits });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  history.replaceState(null, '', '/settings');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  Object.assign(storageLimits, ORIGINAL_LIMITS);
  Object.assign(pushTimeouts, ORIGINAL_PUSH);
  setDigits('latn');
  clearAccessToken();
  localStorage.clear();
  loadScope();
});

/** GET answers A's settings (Latin digits) at once; the PATCH is held until `reply` is called. */
function stubSettings(): { reply: (body: unknown) => void; patched: () => boolean } {
  let release!: (response: Response) => void;
  const patch = new Promise<Response>((resolve) => (release = resolve));
  let patched = false;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (url.includes('/v1/settings')) {
      if (isPatch(input, init)) {
        patched = true;
        return patch;
      }
      return json(settingsOf('قديمة', 'latn'));
    }
    if (url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
    throw new TypeError(`unexpected ${url}`);
  });
  return { reply: (body) => release(json(body)), patched: () => patched };
}

/** The settings hook with its first reading settled and saved. */
async function mounted() {
  const hook = renderHook(() => useSettings());
  await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('قديمة'));
  return hook;
}

/** Starts the save the page makes and waits until its request is out. */
async function startSave(result: { current: ReturnType<typeof useSettings> }, server: ReturnType<typeof stubSettings>) {
  let saved: Promise<boolean> = Promise.resolve(true);
  act(() => {
    saved = result.current.save({ mission: 'رسالة أ', digits: 'arab' });
  });
  await vi.waitFor(() => expect(server.patched()).toBe(true));
  return () => saved;
}

describe('F29: the settings save answered after the person changed', () => {
  it('control: with no change of person the reply is saved and its digits apply', async () => {
    const server = stubSettings();
    const { result } = await mounted();
    const saved = await startSave(result, server);
    server.reply(settingsOf('رسالة أ', 'arab'));
    expect(await saved()).toBe(true);
    await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('رسالة أ'));
    await vi.waitFor(() => expect(getDigits()).toBe('arab'));
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'digits')).toBe('arab'));
  });

  it('a reply after another person was paired in this tab is not saved, and their digits stay as they were', async () => {
    const server = stubSettings();
    const { result } = await mounted();
    const saved = await startSave(result, server);
    setCurrentUser(USER_B);
    server.reply(settingsOf('رسالة أ', 'arab'));
    const reported = await saved();
    await settle();
    expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
    expect(await readNamed(B_DB, 'kv', 'digits')).toBeUndefined();
    expect(getDigits()).toBe('latn');
    expect(reported).toBe(false);
  });

  it('a reply after the sign-out is kept nowhere and changes no digits', async () => {
    const server = stubSettings();
    const { result } = await mounted();
    const saved = await startSave(result, server);
    await logout();
    server.reply(settingsOf('رسالة أ', 'arab'));
    const reported = await saved();
    await settle();
    expect(await cachedValue(SIGNED_OUT, 'settings')).toBeUndefined();
    expect(await cachedValue(A_DB, 'settings')).toBeUndefined();
    expect(await readNamed(SIGNED_OUT, 'kv', 'digits')).toBeUndefined();
    expect(getDigits()).toBe('latn');
    expect(reported).toBe(false);
  });
});
