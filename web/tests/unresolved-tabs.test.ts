// @vitest-environment happy-dom
// Issue 81, case 1: the «outcome unknown» flag (`yawmi.unresolved`) belongs to the browser, not to
// the tab that set it. Another open tab used to read it once, at start, and kept sending its queue.
// Two tabs are two instances of the modules (vi.resetModules) over the same localStorage, IndexedDB
// and BroadcastChannel name, as two tabs share them.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tokenFor, USER_A } from './helpers/tokens';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

type Tab = {
  scope: typeof import('../src/sync/scope');
  outbox: typeof import('../src/sync/outbox');
  auth: typeof import('../src/api/auth');
  transition: typeof import('../src/auth/transition');
};

async function openTab(): Promise<Tab> {
  vi.resetModules();
  return {
    scope: await import('../src/sync/scope'),
    outbox: await import('../src/sync/outbox'),
    auth: await import('../src/api/auth'),
    transition: await import('../src/auth/transition'),
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
const calls = (): string[] => fetchMock.mock.calls.map(([input]) => String(input));
let tabs: Tab[] = [];
let raw: BroadcastChannel;

beforeEach(() => {
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/v1/events') return json({ accepted: 1, duplicates: 0 });
    throw new TypeError(`unexpected ${String(input)}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  raw = new BroadcastChannel('yawmi-user');
  tabs = [];
});

afterEach(() => {
  for (const tab of tabs) tab.outbox.closeDb();
  raw.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function twoTabsSignedInAsA(): Promise<{ one: Tab; two: Tab }> {
  const one = await openTab();
  one.scope.setCurrentUser(USER_A);
  const two = await openTab();
  tabs.push(one, two);
  expect(two.scope.currentUser()).toBe(USER_A);
  two.auth.setAccessToken(tokenFor(USER_A));
  return { one, two };
}

describe('the unknown-outcome flag across tabs', () => {
  it('another tab stops flushing at once, even when no event ever reaches it', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    await two.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });

    one.scope.setSessionUnresolved({ previous: USER_A });

    // Tab two never listened (no watchOtherTabs) and saw no message: the flush itself reads the flag.
    expect(await two.outbox.flush()).toEqual({ sent: 0, offline: false, quarantined: 0 });
    expect(calls()).not.toContain('/v1/events');
    expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A });
    expect(two.scope.canFlush()).toBe(false);
    expect(await two.outbox.pending()).toBe(1);
  });

  it('sends again once the other tab settles it', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    await two.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    one.scope.setSessionUnresolved({ previous: USER_A });
    expect(await two.outbox.flush()).toMatchObject({ sent: 0 });

    one.scope.setSessionUnresolved(null);

    expect(await two.outbox.flush()).toMatchObject({ sent: 1 });
    expect(calls()).toContain('/v1/events');
  });

  it('a listening tab hears the flag set and cleared, and tells its page (the lock opens and closes)', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    const stop = two.scope.watchOtherTabs();
    const seen: (unknown)[] = [];
    two.scope.onScopeChange(() => seen.push(two.scope.sessionUnresolved()));

    one.scope.setSessionUnresolved({ previous: USER_A });
    await vi.waitFor(() => expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A }));
    one.scope.setSessionUnresolved(null);
    await vi.waitFor(() => expect(two.scope.sessionUnresolved()).toBeNull());

    expect(seen).toEqual([{ previous: USER_A }, null]);
    stop();
  });

  it('the storage event is enough where BroadcastChannel is missing', async () => {
    const { two } = await twoTabsSignedInAsA();
    const stop = two.scope.watchOtherTabs();
    const value = JSON.stringify({ previous: USER_A });
    localStorage.setItem('yawmi.unresolved', value);
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.unresolved', newValue: value }));
    expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A });
    localStorage.removeItem('yawmi.unresolved');
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.unresolved', newValue: null }));
    expect(two.scope.sessionUnresolved()).toBeNull();
    stop();
  });

  it('the receiving tab only follows: it neither writes the flag nor tells the others again', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    const stop = two.scope.watchOtherTabs();
    const heard: unknown[] = [];
    raw.addEventListener('message', (event) => heard.push(event.data));
    const writes = vi.spyOn(localStorage, 'setItem');

    one.scope.setSessionUnresolved({ previous: USER_A });
    await vi.waitFor(() => expect(two.scope.sessionUnresolved()).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(heard.filter((data) => data !== null && typeof data === 'object' && 'unresolved' in data)).toEqual([{ unresolved: { previous: USER_A } }]);
    expect(writes.mock.calls.filter(([key]) => key === 'yawmi.unresolved')).toHaveLength(1); // tab one's own write
    writes.mockRestore();
    stop();
  });

  it('a message that is not a flag is ignored, and the same flag again changes nothing', async () => {
    const { two } = await twoTabsSignedInAsA();
    const stop = two.scope.watchOtherTabs();
    const changed = vi.fn();
    two.scope.onScopeChange(changed);
    raw.postMessage({ unresolved: 'x' });
    raw.postMessage({ unresolved: null }); // already null
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(two.scope.sessionUnresolved()).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    stop();
  });
});

const zero = { sent: 0, offline: false, quarantined: 0 };

/** Storage that takes every key but the flag (a full quota, or a private window of a browser that
 *  throws on write): `setItem` throws for `yawmi.unresolved` only, so the person stays stored. */
function storageRefusesTheFlag(): () => void {
  const real = localStorage.setItem.bind(localStorage);
  const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
    if (key === 'yawmi.unresolved') throw new DOMException('full', 'QuotaExceededError');
    real(key, value);
  });
  return () => spy.mockRestore();
}

describe('a flag that storage could not hold stays closed (fail closed)', () => {
  it('the flush and a transition never clear it because storage reads nothing', async () => {
    const { two } = await twoTabsSignedInAsA();
    await two.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    const restore = storageRefusesTheFlag();
    try {
      two.scope.setSessionUnresolved({ previous: USER_A });
      expect(localStorage.getItem('yawmi.unresolved')).toBeNull(); // the write really failed

      expect(await two.outbox.flush()).toEqual(zero);
      expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A });
      let seen: unknown = 'not run';
      await two.transition.exclusive(async () => {
        seen = two.scope.sessionUnresolved();
      });
      expect(seen).toEqual({ previous: USER_A });
      expect(two.scope.canFlush()).toBe(false);
      expect(two.scope.currentUser()).toBe(USER_A);
      expect(calls()).not.toContain('/v1/events');
      expect(await two.outbox.pending()).toBe(1);
    } finally {
      restore();
    }
  });

  it('only this tab settling it ends it', async () => {
    const { two } = await twoTabsSignedInAsA();
    const restore = storageRefusesTheFlag();
    try {
      two.scope.setSessionUnresolved({ previous: USER_A });
      two.scope.syncScope();
      expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A });

      two.scope.setSessionUnresolved(null);

      expect(two.scope.sessionUnresolved()).toBeNull();
      two.scope.syncScope();
      expect(two.scope.sessionUnresolved()).toBeNull();
      expect(two.scope.canFlush()).toBe(true);
    } finally {
      restore();
    }
  });

  it('a flag heard from another tab that storage does not hold is kept too, until that tab says it is clear', async () => {
    const { two } = await twoTabsSignedInAsA();
    const stop = two.scope.watchOtherTabs();
    raw.postMessage({ unresolved: { previous: USER_A } }); // the other tab's own write failed: nothing in storage
    await vi.waitFor(() => expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A }));
    expect(localStorage.getItem('yawmi.unresolved')).toBeNull();

    expect(await two.outbox.flush()).toEqual(zero);
    expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A });

    raw.postMessage({ unresolved: null });
    await vi.waitFor(() => expect(two.scope.sessionUnresolved()).toBeNull());
    stop();
  });

  it('a flag storage does hold is still cleared by a flush once the other tab removed it', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    one.scope.setSessionUnresolved({ previous: USER_A });
    two.scope.syncScope();
    expect(two.scope.sessionUnresolved()).toEqual({ previous: USER_A });
    localStorage.removeItem('yawmi.unresolved'); // the other tab settled; this tab saw no message
    two.scope.syncScope();
    expect(two.scope.sessionUnresolved()).toBeNull();
  });
});

describe('a drain that is already running when the flag is set', () => {
  async function threeEvents(tab: Tab): Promise<void> {
    for (const code of ['a1', 'a2', 'a3']) await tab.outbox.enqueue('habit_logged', { habit_code: code, status: 'done' });
  }
  const ok = (): Response => json({ accepted: 1, duplicates: 0 });

  it('stops before its next batch, and keeps what is left queued', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    await threeEvents(two);
    let batches = 0;
    const send = async (): Promise<Response> => {
      batches += 1;
      if (batches === 1) one.scope.setSessionUnresolved({ previous: USER_A }); // while this batch is out
      return ok();
    };

    const result = await two.outbox.flush(1, send);

    expect(batches).toBe(1);
    expect(result).toEqual({ sent: 1, offline: false, quarantined: 0 });
    expect(await two.outbox.pending()).toBe(2);
  });

  it('a flag change alone does not close the database under the batch that is out', async () => {
    const { one, two } = await twoTabsSignedInAsA();
    const stop = two.scope.watchOtherTabs();
    await threeEvents(two);
    let batches = 0;
    const send = async (): Promise<Response> => {
      batches += 1;
      if (batches === 1) {
        one.scope.setSessionUnresolved({ previous: USER_A });
        await vi.waitFor(() => expect(two.scope.sessionUnresolved()).not.toBeNull()); // the page of this tab heard it
      }
      return ok();
    };

    // The acknowledged batch is deleted from the open database: no InvalidStateError, no resend.
    await expect(two.outbox.flush(1, send)).resolves.toEqual({ sent: 1, offline: false, quarantined: 0 });
    expect(await two.outbox.pending()).toBe(2);
    stop();
  });

  it('a change of person still closes the database', async () => {
    const { two } = await twoTabsSignedInAsA();
    await two.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    expect(await two.outbox.pending()).toBe(1);
    two.scope.setCurrentUser(null);
    two.scope.setCurrentUser(USER_A);
    expect(await two.outbox.pending()).toBe(1); // reopened, and A's queue is intact
  });
});
