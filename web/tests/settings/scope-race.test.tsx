// @vitest-environment happy-dom
// SEC-5, F29: a settings save answered after the person changed. Besides the saved copy there is a second
// sink: the reply feeds `data`, whose effect applies the digits in force and remembers them on the device.
// The real hook, the real `logout()` and real IndexedDB; only `fetch` is stubbed. Each database is read by name.
import 'fake-indexeddb/auto';

import { act, renderHook } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { installTabSync } from '../../src/auth/tabs';
import { storageLimits } from '../../src/data/limits';
import { logout } from '../../src/data/session';
import { getDigits, setDigits } from '../../src/lib/format';
import * as navigateModule from '../../src/lib/navigate';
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

describe('the digits of a reply accepted just before the person changes', () => {
  it('are applied neither in memory nor into the database of the new person', async () => {
    // The reply is accepted while its ticket holds; the effect that applies the digits runs after paint,
    // so the person can change in between. The effect applies them only while that ticket still holds.
    const server = stubSettings();
    const { result } = await mounted();
    const saved = await startSave(result, server);
    server.reply(settingsOf('رسالة أ', 'arab'));
    // outside act(): the reply is accepted, and the effect that applies its digits has not run yet
    expect(await saved()).toBe(true);
    setCurrentUser(USER_B);
    await settle();
    expect(getDigits()).toBe('latn');
    expect(await readNamed(B_DB, 'kv', 'digits')).toBeUndefined();
    expect(await readNamed(SIGNED_OUT, 'kv', 'digits')).toBeUndefined();
  });
});

describe('a save pressed in a stale tab (the stored person is B, this page holds A, no event arrived)', () => {
  it('sends nothing, reports false, and leaves B with no settings entry', async () => {
    let patches = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      // the shared cookie is B's: a refresh after the tab followed B would hand this page B's token
      if (url.endsWith('/v1/auth/refresh')) return json({ access_token: tokenFor(USER_B) });
      if (url.includes('/v1/settings')) {
        if (isPatch(input, init)) {
          patches += 1;
          return json(settingsOf('رسالة أ', 'arab'));
        }
        return json(settingsOf('قديمة', 'latn'));
      }
      throw new TypeError(`unexpected ${url}`);
    });
    // the page's own tab sync, as in the shell: it clears the token and reloads when the stored person is noticed
    const reload = vi.spyOn(navigateModule, 'reloadPage').mockImplementation(() => undefined);
    const stopTabs = installTabSync();
    try {
      const { result } = await mounted();
      localStorage.setItem('yawmi.user', USER_B);
      let reported: boolean | undefined;
      await act(async () => {
        reported = await result.current.save({ mission: 'رسالة أ', digits: 'arab' });
      });
      await settle();
      expect(reload).toHaveBeenCalled();
      expect(patches).toBe(0);
      expect(reported).toBe(false);
      expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
      expect(await readNamed(B_DB, 'kv', 'digits')).toBeUndefined();
    } finally {
      stopTabs();
      reload.mockRestore();
    }
  });
});

// A person's own content is sent only under that person's token (SEC-5, fix round 2). The guard at press
// time cannot see a change that happens inside the request: the first send answers 401, the client
// refreshes, the shared cookie is now B's, and the replay would carry A's text under B's token.
describe('a save whose first send is refused (401) while the shared cookie has become B’s', () => {
  const bearer = (uid: string): string => `Bearer ${tokenFor(uid)}`;
  const authOf = (input: RequestInfo | URL, init?: RequestInit): string | null =>
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('Authorization');

  /** The PATCH answers 401 to A's token and 200 to any other; a refresh brings B's token. Returns the PATCHes' tokens. */
  function stubReplay(): (string | null)[] {
    const patched: (string | null)[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/auth/refresh')) return json({ access_token: tokenFor(USER_B) });
      if (url.includes('/v1/settings')) {
        if (!isPatch(input, init)) return json(settingsOf('قديمة', 'latn'));
        const auth = authOf(input, init);
        patched.push(auth);
        return auth === bearer(USER_A) ? json({}, 401) : json(settingsOf('رسالة أ', 'arab'));
      }
      throw new TypeError(`unexpected ${url}`);
    });
    return patched;
  }

  let reload: ReturnType<typeof vi.spyOn>;
  let stopTabs: () => void;
  beforeEach(() => {
    reload = vi.spyOn(navigateModule, 'reloadPage').mockImplementation(() => undefined);
    stopTabs = installTabSync();
  });
  afterEach(() => {
    stopTabs();
    reload.mockRestore();
  });

  it('sends the text once, under A’s token, and never replays it under B’s', async () => {
    const patched = stubReplay();
    const { result } = await mounted();
    let reported: boolean | undefined;
    await act(async () => {
      reported = await result.current.save({ mission: 'رسالة أ', digits: 'arab' });
    });
    await settle();
    expect(patched).toEqual([bearer(USER_A)]);
    expect(reported).toBe(false);
    expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
    expect(await readNamed(B_DB, 'kv', 'digits')).toBeUndefined();
  });

  it('sends nothing when there is no token yet and the first refresh brings B’s', async () => {
    const patched = stubReplay();
    const { result } = await mounted();
    clearAccessToken();
    let reported: boolean | undefined;
    await act(async () => {
      reported = await result.current.save({ mission: 'رسالة أ', digits: 'arab' });
    });
    await settle();
    expect(patched).toEqual([]);
    expect(reported).toBe(false);
    expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
  });
});

describe('a save pressed in a stale tab whose stored person is nobody (signed out in another tab, no event yet)', () => {
  it('sends nothing and does not even ask for a session', async () => {
    const requests: string[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/auth/refresh')) {
        requests.push('refresh');
        // the shared cookie was set by another process: B's
        return json({ access_token: tokenFor(USER_B) });
      }
      if (url.includes('/v1/settings')) {
        if (!isPatch(input, init)) return json(settingsOf('قديمة', 'latn'));
        requests.push('patch');
        return json(settingsOf('رسالة أ', 'arab'));
      }
      throw new TypeError(`unexpected ${url}`);
    });
    const navigate = vi.spyOn(navigateModule, 'navigate').mockImplementation(() => undefined);
    const stopTabs = installTabSync();
    try {
      const { result } = await mounted();
      localStorage.removeItem('yawmi.user');
      let reported: boolean | undefined;
      await act(async () => {
        reported = await result.current.save({ mission: 'رسالة أ', digits: 'arab' });
      });
      await settle();
      expect(requests).toEqual([]);
      expect(reported).toBe(false);
    } finally {
      stopTabs();
      navigate.mockRestore();
    }
  });
});

describe('the reading the shell offers to the page that follows', () => {
  const gets = (): number =>
    fetchMock.mock.calls.filter(([input, init]) => urlOf(input).includes('/v1/settings') && !isPatch(input, init)).length;

  it('control: the same person, unchanged, makes one request for the shell and the page', async () => {
    stubSettings();
    const shell = renderHook(() => useSettings({ offer: true }));
    await vi.waitFor(() => expect(shell.result.current.data?.mission).toBe('قديمة'));
    const page = renderHook(() => useSettings());
    await vi.waitFor(() => expect(page.result.current.data?.mission).toBe('قديمة'));
    expect(gets()).toBe(1);
  });

  it('is not given to the page after the scope moved to B and back to A (the same database name is not the same scope)', async () => {
    stubSettings();
    const shell = renderHook(() => useSettings({ offer: true }));
    await vi.waitFor(() => expect(shell.result.current.data?.mission).toBe('قديمة'));
    shell.unmount();
    setCurrentUser(USER_B);
    setCurrentUser(USER_A);
    const page = renderHook(() => useSettings());
    await vi.waitFor(() => expect(page.result.current.data?.mission).toBe('قديمة'));
    expect(gets()).toBe(2);
  });
});
