// @vitest-environment happy-dom
// Asking the browser to keep this site's storage (the outbox lives in IndexedDB) after a pairing or
// a sign-in: never awaited, and neither a synchronous throw of the API nor a refused promise may
// break the session (SonarCloud S4822 on PR 75: the two failure paths are now separate and tested).
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { askPersistentStorage, clearAccessToken, commitPairing, tokenUser } from '../src/api/auth';
import { establishSession } from '../src/auth/session';
import { kvGet } from '../src/data/cache';
import { closeDb } from '../src/sync/outbox';
import { loadScope } from '../src/sync/scope';
import { tokenFor, USER_A } from './helpers/tokens';

const unhandled: unknown[] = [];
const onUnhandled = (event: PromiseRejectionEvent | { reason: unknown }): void => {
  unhandled.push(event.reason);
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  clearAccessToken();
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ id: USER_A, email: null, is_owner: false }), { status: 200 })),
  );
});

afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  closeDb();
  clearAccessToken();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe('askPersistentStorage', () => {
  it('asks once when the API exists', () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', { storage: { persist } });
    askPersistentStorage();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('a synchronous throw of the API is caught where it happens', () => {
    vi.stubGlobal('navigator', {
      storage: {
        persist: () => {
          throw new DOMException('blocked', 'SecurityError');
        },
      },
    });
    expect(() => askPersistentStorage()).not.toThrow();
  });

  it('a refused promise is handled by its own catch: no unhandled rejection', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => Promise.reject(new Error('denied')) } });
    expect(() => askPersistentStorage()).not.toThrow();
    await flushMicrotasks();
    expect(unhandled).toEqual([]);
  });

  it('no storage API at all is fine', () => {
    vi.stubGlobal('navigator', {});
    expect(() => askPersistentStorage()).not.toThrow();
  });
});

describe('the session survives either failure', () => {
  it.each([
    ['throws', () => {
      throw new DOMException('blocked', 'SecurityError');
    }],
    ['rejects', () => Promise.reject(new Error('denied'))],
  ])('a pairing when persist() %s', async (_name, persist) => {
    vi.stubGlobal('navigator', { onLine: true, storage: { persist } });
    expect(() => commitPairing({ token: tokenFor(USER_A), deviceId: 'dev-a' })).not.toThrow();
    expect(tokenUser()).toBe(USER_A);
    await flushMicrotasks();
    expect(unhandled).toEqual([]);
  });

  it.each([
    ['throws', () => {
      throw new DOMException('blocked', 'SecurityError');
    }],
    ['rejects', () => Promise.reject(new Error('denied'))],
  ])('a sign-in when persist() %s', async (_name, persist) => {
    vi.stubGlobal('navigator', { onLine: true, storage: { persist } });
    await establishSession({ token: tokenFor(USER_A), deviceId: 'dev-a', deviceName: 'متصفح الحاسوب' });
    expect(await kvGet('device_id')).toBe('dev-a');
    await flushMicrotasks();
    expect(unhandled).toEqual([]);
  });
});
