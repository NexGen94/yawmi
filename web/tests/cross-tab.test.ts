// @vitest-environment happy-dom
// Re-review 2 of PR 75, S-3 and S-4: session transitions are serialised across the tabs of this
// origin with the Web Lock `yawmi-session-transition`, and the stored person is read again inside
// the lock. Two tabs are simulated with two instances of the modules (vi.resetModules) sharing the
// same localStorage, IndexedDB and lock manager, as two tabs share them.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER, tokenFor, USER_A, USER_B } from './helpers/tokens';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

/** One lock manager for the whole browser: exclusive locks, granted in the order asked. */
function fakeLocks() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, _options: unknown, callback: () => Promise<T>): Promise<T> {
      const previous = queues.get(name) ?? Promise.resolve();
      const run = previous.then(() => callback());
      queues.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

type Modules = {
  scope: typeof import('../src/sync/scope');
  transition: typeof import('../src/auth/transition');
  session: typeof import('../src/data/session');
  auth: typeof import('../src/api/auth');
  outbox: typeof import('../src/sync/outbox');
};

/** A tab: its own copy of every module. */
async function openTab(): Promise<Modules> {
  vi.resetModules();
  return {
    scope: await import('../src/sync/scope'),
    transition: await import('../src/auth/transition'),
    session: await import('../src/data/session'),
    auth: await import('../src/api/auth'),
    outbox: await import('../src/sync/outbox'),
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let routes: Record<string, () => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.stubGlobal('navigator', { onLine: true, locks: fakeLocks() });
  routes = {};
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('two tabs', () => {
  it('a transition in one tab waits for the other tab\'s, and then sees the person it set', async () => {
    const one = await openTab();
    one.scope.setCurrentUser(USER_A);
    const two = await openTab();
    expect(two.scope.currentUser()).toBe(USER_A);

    // Tab two holds the transition lock and signs B in.
    const gate = deferred();
    const twoSwitch = two.transition.exclusive(async () => {
      await gate.promise;
      two.scope.setCurrentUser(USER_B);
    });
    // Tab one, still showing A, starts a sign-in decided for A: it must wait.
    const establish = vi.fn(async () => undefined);
    const oneSwitch = one.session.becomeSignedIn({ live: false, user: USER_A, email: null }, false, establish);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(establish).not.toHaveBeenCalled();

    gate.resolve();
    await twoSwitch;
    // Inside the lock tab one reads the stored person again: B, not the A it asked about.
    await expect(oneSwitch).rejects.toMatchObject({ name: 'SessionChanged' });
    expect(establish).not.toHaveBeenCalled();
    expect(one.scope.currentUser()).toBe(USER_B);
    expect(localStorage.getItem('yawmi.user')).toBe(USER_B);
  });

  it('a wipe decided in one tab for A does nothing once the other tab signed B in', async () => {
    const one = await openTab();
    one.scope.setCurrentUser(USER_A);
    await one.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    const two = await openTab();
    const stop = one.session.installUnauthorizedWipe();
    try {
      // Tab two holds the lock while it signs B in.
      const gate = deferred();
      const twoSwitch = two.transition.exclusive(async () => {
        await gate.promise;
        two.scope.setCurrentUser(USER_B);
      });
      // Meanwhile tab one's refresh is refused: its wipe, decided for A, queues for the lock.
      routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
      one.auth.clearAccessToken();
      await one.auth.authedFetch('/v1/today').catch(() => undefined);
      gate.resolve();
      await twoSwitch;
      await one.session.wipeSettled();
      // B stays signed in for both tabs; nothing told the other tabs "nobody".
      expect(localStorage.getItem('yawmi.user')).toBe(USER_B);
      expect(one.scope.currentUser()).toBe(USER_B);
    } finally {
      stop();
    }
  });
});

describe('the owner claim with another tab changing the person (S-4)', () => {
  it('another tab signed someone else in while the dialog was open: nothing claimed, moved or deleted', async () => {
    const tab = await openTab();
    tab.scope.setCurrentUser(USER_A);
    await tab.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    const { render, fireEvent, screen, within } = await import('@testing-library/preact');
    const { h } = await import('preact');
    const client = await import('../src/auth/client');
    const { ClaimDialog } = await import('../src/pages/settings/ClaimDialog');
    client.rememberSupabaseToken('sb-access', Date.now() + 3_600_000);
    routes['/v1/auth/claim-owner'] = () => new Response(null, { status: 204 });

    render(h(ClaimDialog, { open: true, onClose: () => undefined }));
    // Another tab: B signs in.
    localStorage.setItem('yawmi.user', USER_B);
    const dialog = screen.getByRole('dialog', { name: 'ربط بيانات سابقة' });
    fireEvent.input(within(dialog).getByLabelText('كود الربط'), { target: { value: 'ABCD2345' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ربط' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe('تغيّر الحساب المفتوح على هذا المتصفح أثناء الدخول. إعادة المحاولة متاحة.');
    expect(fetchMock).not.toHaveBeenCalled();
    const names = (await indexedDB.databases()).map((db) => db.name);
    expect(names).toContain(`yawmi-user-${USER_A}`);
    tab.scope.setCurrentUser(USER_A);
    expect(await tab.outbox.pending()).toBe(1);
  });

  it('a change of person in another tab during the exchange stops before anything is moved or deleted', async () => {
    const tab = await openTab();
    tab.scope.setCurrentUser(USER_A);
    await tab.outbox.enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    const { render, fireEvent, screen, within } = await import('@testing-library/preact');
    const { h } = await import('preact');
    const client = await import('../src/auth/client');
    const navigate = await import('../src/lib/navigate');
    const reload = vi.spyOn(navigate, 'reloadPage').mockImplementation(() => undefined);
    const { ClaimDialog } = await import('../src/pages/settings/ClaimDialog');
    client.rememberSupabaseToken('sb-access', Date.now() + 3_600_000);
    routes['/v1/auth/claim-owner'] = () => new Response(null, { status: 204 });
    routes['/v1/auth/logout'] = () => new Response(null, { status: 204 });
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(OWNER), device_id: 'dev-owner', refresh_token: null });
    routes['/v1/me'] = () => {
      // Another tab signs B in while this tab's exchange is out.
      localStorage.setItem('yawmi.user', USER_B);
      return json({ id: OWNER, email: 'a@example.com', is_owner: true });
    };

    render(h(ClaimDialog, { open: true, onClose: () => undefined }));
    const dialog = screen.getByRole('dialog', { name: 'ربط بيانات سابقة' });
    fireEvent.input(within(dialog).getByLabelText('كود الربط'), { target: { value: 'ABCD2345' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ربط' }));
    await within(dialog).findByRole('alert');
    expect(reload).not.toHaveBeenCalled();
    const names = (await indexedDB.databases()).map((db) => db.name);
    expect(names).toContain(`yawmi-user-${USER_A}`);
    tab.scope.setCurrentUser(USER_A);
    expect(await tab.outbox.pending()).toBe(1);
  });
});
