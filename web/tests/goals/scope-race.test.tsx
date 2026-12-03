// @vitest-environment happy-dom
// SEC-5 (F28, F34, F37): a reply that comes back after the scope it was asked in has ended or changed is
// neither kept nor shown. The real hooks, the real `logout()` and real IndexedDB; only `fetch` and the
// service worker are stubbed. Each database is read by name: `readCache()` follows the current scope and
// would pass without looking at the database that matters.
import 'fake-indexeddb/auto';

import { act, renderHook } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { installTabSync } from '../../src/auth/tabs';
import { storageLimits } from '../../src/data/limits';
import { logout } from '../../src/data/session';
import { useGoalColumns } from '../../src/goals/columnsData';
import { useEditableGoals } from '../../src/goals/editable';
import { createCard, createMilestone, EditError, editCard, editMilestone, editOutcome, undoChange, useGoalChanges } from '../../src/goals/edits';
import { setDigits } from '../../src/lib/format';
import * as navigateModule from '../../src/lib/navigate';
import { pushTimeouts } from '../../src/push/subscribe';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser, watchOtherTabs } from '../../src/sync/scope';
import { cachedValue, seedNamed } from '../helpers/idb-named';
import { type GoalsOut, goals } from '../helpers/goals-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';

const ORIGINAL_LIMITS = { ...storageLimits };
const ORIGINAL_PUSH = { ...pushTimeouts };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const urlOf = (input: RequestInfo | URL): string => (input instanceof Request ? input.url : String(input));

function held<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Holds the push unsubscribe, which the end of a session waits for: the window between the clear and the end. */
function holdPush(): { reached: () => boolean; release: () => void } {
  let reached = false;
  let release!: () => void;
  const gate = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: () => {
        reached = true;
        return gate;
      },
    },
  });
  return { reached: () => reached, release };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  history.replaceState(null, '', '/goals');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  Object.assign(storageLimits, ORIGINAL_LIMITS);
  Object.assign(pushTimeouts, ORIGINAL_PUSH);
  setDigits('latn');
  Reflect.deleteProperty(navigator, 'serviceWorker');
  clearAccessToken();
  localStorage.clear();
  loadScope();
});

const change = (id: string) => ({
  id,
  target_kind: 'milestone',
  target_id: 'p',
  field: 'title',
  old_value: 'أ',
  new_value: 'ب',
  note: '',
  at: '2026-11-01T00:00:00Z',
  undone_at: null,
  undoable: true,
});

describe('F34: the change log refreshed while the session ends', () => {
  // A reply that lands after the saved copies were cleared and before the scope ended finds the ticket
  // still holding, so only the clear after the end removes it.
  const LOG = { key: 'g1', ids: ['g1'] };

  it('a reply that lands between the clear and the end does not stay in the departed database', async () => {
    const refreshed = held<Response>();
    let reads = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes('/v1/goal-changes')) {
        reads += 1;
        return reads === 1 ? json({ items: [change('first')] }) : refreshed.promise;
      }
      if (url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
      throw new TypeError(`unexpected ${url}`);
    });
    const push = holdPush();

    const { result } = renderHook(() => useGoalChanges(true, LOG));
    await vi.waitFor(async () =>
      expect((await cachedValue<{ id: string }[]>(A_DB, 'goal-changes:g1'))?.map((c) => c.id)).toEqual(['first']),
    );
    await seedNamed(A_DB, 'cache', 'goals', { value: 'sentinel', savedAt: '2026-11-10T09:00:00.000Z' });

    // the refresh is out
    act(() => {
      void result.current.refresh();
    });
    await vi.waitFor(() => expect(reads).toBe(2));

    // the sign-out clears the saved copies, then waits for the push unsubscribe
    const signingOut = logout();
    await vi.waitFor(async () => expect(await cachedValue(A_DB, 'goals')).toBeUndefined());
    await vi.waitFor(() => expect(push.reached()).toBe(true));

    // the reply lands inside that window, and is written (the ticket still holds)
    refreshed.resolve(json({ items: [change('second')] }));
    await vi.waitFor(async () =>
      expect((await cachedValue<{ id: string }[]>(A_DB, 'goal-changes:g1'))?.map((c) => c.id)).toEqual(['second']),
    );

    push.release();
    await signingOut;
    expect(await cachedValue(A_DB, 'goal-changes:g1')).toBeUndefined();
    expect(await cachedValue(SIGNED_OUT, 'goal-changes:g1')).toBeUndefined();
  });

  it('a reply that lands after the sign-out ended is kept nowhere', async () => {
    const refreshed = held<Response>();
    let reads = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes('/v1/goal-changes')) {
        reads += 1;
        return reads === 1 ? json({ items: [change('first')] }) : refreshed.promise;
      }
      if (url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
      throw new TypeError(`unexpected ${url}`);
    });

    const { result } = renderHook(() => useGoalChanges(true, LOG));
    await vi.waitFor(async () =>
      expect((await cachedValue<{ id: string }[]>(A_DB, 'goal-changes:g1'))?.map((c) => c.id)).toEqual(['first']),
    );
    act(() => {
      void result.current.refresh();
    });
    await vi.waitFor(() => expect(reads).toBe(2));

    await logout();
    refreshed.resolve(json({ items: [change('second')] }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await cachedValue(SIGNED_OUT, 'goal-changes:g1')).toBeUndefined();
    expect(await cachedValue(A_DB, 'goal-changes:g1')).toBeUndefined();
    // nothing of the late reply is shown either: the rows are still the first reading
    expect(result.current.items?.map((c) => c.id)).toEqual(['first']);
  });
});

const named = (title: string): GoalsOut => ({ ...goals(), cards: [{ ...goals().cards[0]!, title }] });
const titleOf = (data: GoalsOut | undefined): string | undefined => data?.cards[0]?.title;
const settleShort = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 600));

describe('F37: the goals plan read or edited for a person who is no longer in force', () => {
  /** GET /v1/goals answers the first plan, then holds each later request until it is resolved. */
  function stubPlan() {
    const later = held<Response>();
    let reads = 0;
    let edits = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/goals')) {
        reads += 1;
        return reads === 1 ? json(named('الأولى')) : later.promise;
      }
      if (url.includes('/v1/milestones/')) {
        edits += 1;
        return later.promise;
      }
      if (url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
      throw new TypeError(`unexpected ${url}`);
    });
    return { reads: () => reads, edits: () => edits, reply: (body: unknown) => later.resolve(json(body)) };
  }

  /** The editable plan, mounted, with its first reading shown and saved. */
  async function mounted() {
    const hook = renderHook(() => useEditableGoals());
    await vi.waitFor(() => expect(titleOf(hook.result.current.data)).toBe('الأولى'));
    await vi.waitFor(async () => expect(titleOf(await cachedValue<GoalsOut>(A_DB, 'goals'))).toBe('الأولى'));
    return hook;
  }

  const untouched = async (screen: GoalsOut | undefined, extraDbs: string[]): Promise<void> => {
    for (const name of extraDbs) expect(await cachedValue(name, 'goals')).toBeUndefined();
    expect(titleOf(await cachedValue<GoalsOut>(A_DB, 'goals'))).toBe('الأولى');
    expect(titleOf(screen)).toBe('الأولى');
  };

  it('(a) another tab signed out while a refetch was out and no event arrived: the plan is not shown or saved', async () => {
    const server = stubPlan();
    const { result } = await mounted();
    let refetching: Promise<void> = Promise.resolve();
    act(() => {
      refetching = result.current.refetch();
    });
    await vi.waitFor(() => expect(server.reads()).toBe(2));
    localStorage.removeItem('yawmi.user');
    server.reply(named('تغيّرت'));
    await act(async () => {
      await refetching;
    });
    await settleShort();
    await untouched(result.current.data, [SIGNED_OUT]);
  });

  it('(a-prime) the same in this tab, with the change delivered', async () => {
    const server = stubPlan();
    const { result } = await mounted();
    let refetching: Promise<void> = Promise.resolve();
    act(() => {
      refetching = result.current.refetch();
    });
    await vi.waitFor(() => expect(server.reads()).toBe(2));
    setCurrentUser(null);
    server.reply(named('تغيّرت'));
    await act(async () => {
      await refetching;
    });
    await settleShort();
    await untouched(result.current.data, [SIGNED_OUT]);
  });

  it('(b) an edit reply that comes back after another person was paired is refused and saved nowhere', async () => {
    const server = stubPlan();
    const { result } = await mounted();
    const milestone = result.current.data!.milestones[0]!;
    let outcome: unknown;
    const editing = (async () => {
      try {
        result.current.replaceMilestone(await editMilestone(milestone.page_id, { title: 'معدّلة' }));
      } catch (error) {
        outcome = error;
      }
    })();
    await vi.waitFor(() => expect(server.edits()).toBe(1));
    setCurrentUser(USER_B);
    server.reply({ ...milestone, title: 'معدّلة' });
    await act(async () => {
      await editing;
    });
    await settleShort();
    expect(await cachedValue(B_DB, 'goals')).toBeUndefined();
    expect(outcome).toBeInstanceOf(EditError);
    expect(result.current.data?.milestones[0]?.title).toBe(milestone.title);
  });
});

describe('SEC-5 check 5: a held page lays nothing over the plan', () => {
  it('a plan read after the session of this tab ended is neither shown nor saved', async () => {
    // The ticket of a reading asked after the end still holds (it is the new generation), so only the
    // page being held can refuse it.
    let reads = 0;
    const later = held<Response>();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/goals')) {
        reads += 1;
        return reads === 1 ? json(named('الأولى')) : later.promise;
      }
      throw new TypeError(`unexpected ${url}`);
    });
    const { result } = renderHook(() => useEditableGoals());
    await vi.waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
    await vi.waitFor(async () => expect(titleOf(await cachedValue<GoalsOut>(A_DB, 'goals'))).toBe('الأولى'));
    endScope();
    let refetching: Promise<void> = Promise.resolve();
    act(() => {
      refetching = result.current.refetch();
    });
    await vi.waitFor(() => expect(reads).toBe(2));
    later.resolve(json(named('تغيّرت')));
    await act(async () => {
      await refetching;
    });
    await settleShort();
    expect(titleOf(result.current.data)).toBe('الأولى');
    expect(await cachedValue(SIGNED_OUT, 'goals')).toBeUndefined();
  });

  it('an edit reply is not laid over a plan read on a page that is already held', async () => {
    endScope();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/goals')) return json(named('الأولى'));
      throw new TypeError(`unexpected ${url}`);
    });
    const { result } = renderHook(() => useEditableGoals());
    await vi.waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
    const card = result.current.data!.cards[0]!;
    act(() => {
      result.current.replaceCard({ ...card, title: 'معدّلة' });
    });
    await settleShort();
    expect(titleOf(result.current.data)).toBe('الأولى');
  });
});

describe('F37: the plan written by the effect', () => {
  it('a refetch reply accepted just before the person changes is not written into the database of the new person', async () => {
    // The reply is accepted while its ticket holds; the effect that saves it runs after paint, so the
    // person can change in between. The effect must ask the ticket the plan came with, not a fresh one.
    const later = held<Response>();
    let reads = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/goals')) {
        reads += 1;
        return reads === 1 ? json(named('الأولى')) : later.promise;
      }
      throw new TypeError(`unexpected ${url}`);
    });
    const { result } = renderHook(() => useEditableGoals());
    await vi.waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
    await vi.waitFor(async () => expect(titleOf(await cachedValue<GoalsOut>(A_DB, 'goals'))).toBe('الأولى'));
    let refetching: Promise<void> = Promise.resolve();
    act(() => {
      refetching = result.current.refetch();
    });
    await vi.waitFor(() => expect(reads).toBe(2));
    later.resolve(json(named('تغيّرت')));
    // outside act(): the plan is accepted, and the effect that saves it has not run yet
    await refetching;
    setCurrentUser(USER_B);
    await settleShort();
    expect(await cachedValue(B_DB, 'goals')).toBeUndefined();
    expect(titleOf(await cachedValue<GoalsOut>(A_DB, 'goals'))).toBe('الأولى');
  });
});

describe('F37 with two tabs', () => {
  /** Tab 1: its own copy of every module, sharing localStorage and IndexedDB with this file's modules (tab 2). */
  async function openTab(): Promise<{ session: typeof import('../../src/data/session') }> {
    vi.resetModules();
    return { session: await import('../../src/data/session') };
  }

  for (const delivered of [false, true]) {
    it(`tab 1 signs out while tab 2 has a refetch out (the event ${delivered ? 'reaches' : 'never reaches'} tab 2): nothing of the plan is kept or shown`, async () => {
      const later = held<Response>();
      let reads = 0;
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        if (url.endsWith('/v1/goals')) {
          reads += 1;
          return reads === 1 ? json(named('الأولى')) : later.promise;
        }
        if (url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
        throw new TypeError(`unexpected ${url}`);
      });
      const stopWatching = delivered ? watchOtherTabs() : () => undefined;
      try {
        const { result } = renderHook(() => useEditableGoals());
        await vi.waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
        await vi.waitFor(async () => expect(titleOf(await cachedValue<GoalsOut>(A_DB, 'goals'))).toBe('الأولى'));
        let refetching: Promise<void> = Promise.resolve();
        act(() => {
          refetching = result.current.refetch();
        });
        await vi.waitFor(() => expect(reads).toBe(2));

        const tab1 = await openTab();
        await tab1.session.logout();
        if (delivered) window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', newValue: null }));

        later.resolve(json(named('تغيّرت')));
        await act(async () => {
          await refetching;
        });
        await settleShort();
        expect(await cachedValue(A_DB, 'goals')).toBeUndefined();
        expect(await cachedValue(SIGNED_OUT, 'goals')).toBeUndefined();
        expect(titleOf(result.current.data)).toBe('الأولى');
      } finally {
        stopWatching();
      }
    });
  }
});

const settingsOf = (mission: string) => ({ mission, vision: 'رؤية أ', digits: 'latn' });
const isPatch = (input: RequestInfo | URL, init?: RequestInit): boolean =>
  (input instanceof Request ? input.method : (init?.method ?? 'GET')) === 'PATCH';

describe('F28: the goal-columns save answered after the person changed', () => {
  /** GET /v1/settings answers A's settings at once; the PATCH is held until `reply` is resolved. */
  function stubSettings(): { reply: (body: unknown) => void; patched: () => boolean } {
    const patch = held<Response>();
    let patched = false;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.includes('/v1/settings')) {
        if (isPatch(input, init)) {
          patched = true;
          return patch.promise;
        }
        return json(settingsOf('قديمة'));
      }
      if (url.endsWith('/v1/auth/logout')) return new Response(null, { status: 204 });
      throw new TypeError(`unexpected ${url}`);
    });
    return { reply: (body) => patch.resolve(json(body)), patched: () => patched };
  }

  /** The columns hook, with its first reading settled and saved. */
  async function mounted() {
    const hook = renderHook(() => useGoalColumns());
    await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('قديمة'));
    return hook;
  }

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 250));

  it('control: with no change of person the saved copy is written', async () => {
    const server = stubSettings();
    const { result } = await mounted();
    let saved: Promise<boolean> = Promise.resolve(false);
    act(() => {
      saved = result.current.save('cards', ['title']);
    });
    await vi.waitFor(() => expect(server.patched()).toBe(true));
    server.reply(settingsOf('رسالة أ'));
    expect(await saved).toBe(true);
    await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('رسالة أ'));
  });

  it('a reply after another person was paired in this tab is not saved into their database, and the save is not reported done', async () => {
    const server = stubSettings();
    const { result } = await mounted();
    let saved: Promise<boolean> = Promise.resolve(true);
    act(() => {
      saved = result.current.save('cards', ['title']);
    });
    await vi.waitFor(() => expect(server.patched()).toBe(true));
    setCurrentUser(USER_B);
    server.reply(settingsOf('رسالة أ'));
    const reported = await saved;
    await settle();
    expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
    expect(reported).toBe(false);
  });

  it('a reply after the sign-out is saved neither into yawmi-signed-out nor back into the departed database', async () => {
    const server = stubSettings();
    const { result } = await mounted();
    let saved: Promise<boolean> = Promise.resolve(true);
    act(() => {
      saved = result.current.save('cards', ['title']);
    });
    await vi.waitFor(() => expect(server.patched()).toBe(true));
    await logout();
    server.reply(settingsOf('رسالة أ'));
    const reported = await saved;
    await settle();
    expect(await cachedValue(SIGNED_OUT, 'settings')).toBeUndefined();
    expect(await cachedValue(A_DB, 'settings')).toBeUndefined();
    expect(reported).toBe(false);
  });

  it('the request has a time limit: a server that never answers ends the save', async () => {
    storageLimits.settingsSaveMs = 30;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!urlOf(input).includes('/v1/settings')) throw new TypeError('unexpected');
      if (!isPatch(input, init)) return json(settingsOf('قديمة'));
      const signal = input instanceof Request ? input.signal : init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const { result } = await mounted();
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.save('cards', ['title']);
    });
    expect(saved).toBe(false);
  });
});

describe('a write pressed in a stale tab (the stored person is B, this page holds A, no event arrived)', () => {
  /** Answers every request at once and counts the writes that reach `fetch`. The shared cookie is B's. */
  function stubStale() {
    const writes = { settings: 0, milestones: 0, cards: 0 };
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/auth/refresh')) return json({ access_token: tokenFor(USER_B) });
      if (url.includes('/v1/settings')) {
        if (!isPatch(input, init)) return json(settingsOf('قديمة'));
        writes.settings += 1;
        return json(settingsOf('رسالة أ'));
      }
      if (url.includes('/v1/milestones/')) {
        writes.milestones += 1;
        return json({});
      }
      if (url.endsWith('/v1/cards')) {
        writes.cards += 1;
        return json({});
      }
      throw new TypeError(`unexpected ${url}`);
    });
    return writes;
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

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 250));

  it('a goal-columns save sends nothing, reports false, and leaves B with no settings entry', async () => {
    const writes = stubStale();
    const { result } = await (async () => {
      const hook = renderHook(() => useGoalColumns());
      await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('قديمة'));
      return hook;
    })();
    localStorage.setItem('yawmi.user', USER_B);
    let reported: boolean | undefined;
    await act(async () => {
      reported = await result.current.save('cards', ['title']);
    });
    await settle();
    expect(reload).toHaveBeenCalled();
    expect(writes.settings).toBe(0);
    expect(reported).toBe(false);
    expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
  });

  it('an edit sends nothing and is refused', async () => {
    const writes = stubStale();
    let outcome: unknown;
    localStorage.setItem('yawmi.user', USER_B);
    await act(async () => {
      try {
        await editMilestone('p', { title: 'نص أ' });
      } catch (error) {
        outcome = error;
      }
    });
    expect(reload).toHaveBeenCalled();
    expect(writes.milestones).toBe(0);
    expect(outcome).toBeInstanceOf(EditError);
  });

  it('a creation sends nothing and is refused', async () => {
    const writes = stubStale();
    let outcome: unknown;
    localStorage.setItem('yawmi.user', USER_B);
    await act(async () => {
      try {
        await createCard({ title: 'نص أ' } as Parameters<typeof createCard>[0]);
      } catch (error) {
        outcome = error;
      }
    });
    expect(writes.cards).toBe(0);
    expect(outcome).toBeInstanceOf(EditError);
  });
});

// A person's own content is sent only under that person's token (SEC-5, fix round 2). The guard at press
// time cannot see a change that happens inside the request: the first send answers 401, the client
// refreshes, the shared cookie is now B's, and the replay would carry A's text under B's token.
describe('a write whose first send is refused (401) while the shared cookie has become B’s', () => {
  const bearer = (uid: string): string => `Bearer ${tokenFor(uid)}`;
  const authOf = (input: RequestInfo | URL, init?: RequestInit): string | null =>
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('Authorization');

  /** Every write answers 401 to A's token and 200 to any other; a refresh brings B's token. Returns the writes' tokens by route. */
  function stubReplay() {
    const sent: Record<'settings' | 'milestones' | 'cards', (string | null)[]> = { settings: [], milestones: [], cards: [] };
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/auth/refresh')) return json({ access_token: tokenFor(USER_B) });
      const auth = authOf(input, init);
      const refused = auth === bearer(USER_A);
      if (url.includes('/v1/settings')) {
        if (!isPatch(input, init)) return json(settingsOf('قديمة'));
        sent.settings.push(auth);
        return refused ? json({}, 401) : json(settingsOf('رسالة أ'));
      }
      if (url.includes('/v1/milestones/')) {
        sent.milestones.push(auth);
        return refused ? json({}, 401) : json({});
      }
      if (url.endsWith('/v1/cards')) {
        sent.cards.push(auth);
        return refused ? json({}, 401) : json({});
      }
      throw new TypeError(`unexpected ${url}`);
    });
    return sent;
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

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 250));

  it('a goal-columns save sends once, under A’s token, and reports false', async () => {
    const sent = stubReplay();
    const hook = renderHook(() => useGoalColumns());
    await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('قديمة'));
    let reported: boolean | undefined;
    await act(async () => {
      reported = await hook.result.current.save('cards', ['title']);
    });
    await settle();
    expect(sent.settings).toEqual([bearer(USER_A)]);
    expect(reported).toBe(false);
    expect(await cachedValue(B_DB, 'settings')).toBeUndefined();
  });

  it('a goal-columns save sends nothing when there is no token yet and the first refresh brings B’s', async () => {
    const sent = stubReplay();
    const hook = renderHook(() => useGoalColumns());
    await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('قديمة'));
    clearAccessToken();
    let reported: boolean | undefined;
    await act(async () => {
      reported = await hook.result.current.save('cards', ['title']);
    });
    await settle();
    expect(sent.settings).toEqual([]);
    expect(reported).toBe(false);
  });

  it('an edit sends once, under A’s token, and is refused with the existing text', async () => {
    const sent = stubReplay();
    let outcome: unknown;
    await act(async () => {
      try {
        await editMilestone('p', { title: 'نص أ' });
      } catch (error) {
        outcome = error;
      }
    });
    expect(sent.milestones).toEqual([bearer(USER_A)]);
    expect(outcome).toBeInstanceOf(EditError);
  });

  it('every other edit route sends once, under A’s token: no request is built without the scoped fetch', async () => {
    const sent: (string | null)[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (urlOf(input).endsWith('/v1/auth/refresh')) return json({ access_token: tokenFor(USER_B) });
      const auth = authOf(input, init);
      sent.push(auth);
      return auth === bearer(USER_A) ? json({}, 401) : json({});
    });
    const calls: [string, () => Promise<unknown>][] = [
      ['editCard', () => editCard('p', { title: 'نص أ' } as Parameters<typeof editCard>[1])],
      ['editOutcome', () => editOutcome('O1', { title: 'نص أ' } as Parameters<typeof editOutcome>[1])],
      ['createMilestone', () => createMilestone({ title: 'نص أ' } as Parameters<typeof createMilestone>[0])],
      ['undoChange', () => undoChange('c')],
    ];
    for (const [name, call] of calls) {
      sent.length = 0;
      // every round starts as A again: the previous one followed B's token
      localStorage.clear();
      loadScope();
      setCurrentUser(USER_A);
      setAccessToken(tokenFor(USER_A));
      let outcome: unknown;
      await act(async () => {
        try {
          await call();
        } catch (error) {
          outcome = error;
        }
      });
      expect(sent, name).toEqual([bearer(USER_A)]);
      expect(outcome, name).toBeInstanceOf(EditError);
    }
  });

  it('a creation sends nothing when there is no token yet and the first refresh brings B’s', async () => {
    const sent = stubReplay();
    clearAccessToken();
    let outcome: unknown;
    await act(async () => {
      try {
        await createCard({ title: 'نص أ' } as Parameters<typeof createCard>[0]);
      } catch (error) {
        outcome = error;
      }
    });
    expect(sent.cards).toEqual([]);
    expect(outcome).toBeInstanceOf(EditError);
  });
});

describe('a write pressed in a stale tab whose stored person is nobody (signed out in another tab, no event yet)', () => {
  it('a goal-columns save and an edit send nothing and do not ask for a session', async () => {
    const requests: string[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.endsWith('/v1/auth/refresh')) {
        requests.push('refresh');
        return json({ access_token: tokenFor(USER_B) });
      }
      if (url.includes('/v1/settings') && !isPatch(input, init)) return json(settingsOf('قديمة'));
      requests.push(`${isPatch(input, init) ? 'patch' : 'other'} ${url}`);
      return json({});
    });
    const navigate = vi.spyOn(navigateModule, 'navigate').mockImplementation(() => undefined);
    const stopTabs = installTabSync();
    try {
      const hook = renderHook(() => useGoalColumns());
      await vi.waitFor(async () => expect((await cachedValue<{ mission: string }>(A_DB, 'settings'))?.mission).toBe('قديمة'));
      localStorage.removeItem('yawmi.user');
      let reported: boolean | undefined;
      let outcome: unknown;
      await act(async () => {
        reported = await hook.result.current.save('cards', ['title']);
        try {
          await editMilestone('p', { title: 'نص أ' });
        } catch (error) {
          outcome = error;
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(requests).toEqual([]);
      expect(reported).toBe(false);
      expect(outcome).toBeInstanceOf(EditError);
    } finally {
      stopTabs();
      navigate.mockRestore();
    }
  });
});
