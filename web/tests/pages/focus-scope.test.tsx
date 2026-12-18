// @vitest-environment happy-dom
// SEC-7 R2a: the focus actions write local per-person state (`focus_session`, `focus_ending`) and queue the
// session's events. The person the page works for is decided once, when the action starts (`scopeTicket`):
// a page that followed another tab to B, a tab that signed out, and a change of person in this tab while the
// action is in flight never write A's session into B's database, and never delete B's.
import 'fake-indexeddb/auto';

import { act, renderHook, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UseHabitsToday } from '../../src/habits/useHabitsToday';
import { discardWindow, useFocusSession } from '../../src/pages/focus/useSession';
import { closeDb } from '../../src/sync/outbox';
import { endScope, setCurrentUser, syncScope, userDbName } from '../../src/sync/scope';
import { setAccessToken } from '../../src/api/auth';
import { keysNamed, readNamed, seedNamed } from '../helpers/idb-named';
import { freshDevice, becomeB } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

let afterEvent: (() => void) | undefined;
let afterKvDelete: (() => void) | undefined;
// One-shot hooks around the read of the stored session (`loadSession`), armed after the page has mounted.
let beforeSessionRead: (() => void) | undefined;
let afterSessionRead: (() => void) | undefined;
vi.mock('../../src/data/events', async (original) => {
  const real = await original<typeof import('../../src/data/events')>();
  return {
    ...real,
    endFocus: async (...args: Parameters<typeof real.endFocus>) => {
      const id = await real.endFocus(...args);
      const hook = afterEvent;
      afterEvent = undefined;
      hook?.();
      return id;
    },
  };
});
vi.mock('../../src/data/cache', async (original) => {
  const real = await original<typeof import('../../src/data/cache')>();
  return {
    ...real,
    kvGet: async <T,>(key: string): Promise<T | undefined> => {
      if (key !== 'focus_session') return real.kvGet<T>(key);
      const before = beforeSessionRead;
      beforeSessionRead = undefined;
      before?.();
      const value = await real.kvGet<T>(key);
      const after = afterSessionRead;
      afterSessionRead = undefined;
      after?.();
      return value;
    },
    kvDelete: async (...keys: string[]) => {
      await real.kvDelete(...keys);
      const hook = afterKvDelete;
      afterKvDelete = undefined;
      hook?.();
    },
  };
});
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);
const SIGNED_OUT = 'yawmi-signed-out';
const habits = { allItems: [], logs: [], add: async () => undefined } as unknown as UseHabitsToday;
const wrapup = { rating: null, nextStep: '' };
const stateA = { startedAt: new Date(Date.now() - 30 * 60_000).toISOString(), plannedMinutes: 25 };
const stateB = { startedAt: new Date(Date.now() - 10 * 60_000).toISOString(), plannedMinutes: 50 };

const becomeA = (): void => {
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
};

async function mounted() {
  const hook = renderHook(() => useFocusSession(habits, async () => undefined));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  return hook;
}

const savedDiscardMs = discardWindow.ms;
beforeEach(() => {
  freshDevice();
  afterEvent = undefined;
  afterKvDelete = undefined;
  beforeSessionRead = undefined;
  afterSessionRead = undefined;
  becomeA();
});
afterEach(() => {
  discardWindow.ms = savedDiscardMs;
  closeDb();
  vi.unstubAllGlobals();
});

describe('a focus action of a page that no longer belongs to its person', () => {
  it("a page that followed another tab to B writes nothing: A's session never reaches B's kv, and no event is queued", async () => {
    const { result } = await mounted();
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    await act(async () => {
      await result.current.start({ minutes: 25 });
    });

    expect(await readNamed(B_DB, 'kv', 'focus_session')).toBeUndefined();
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(await readNamed(A_DB, 'kv', 'focus_session')).toBeUndefined();
  });

  it('after this tab signed out the state does not land in the signed-out database, and no event is queued', async () => {
    const { result } = await mounted();
    endScope();

    await act(async () => {
      await result.current.start({ minutes: 25 });
    });

    expect(await readNamed(SIGNED_OUT, 'kv', 'focus_session')).toBeUndefined();
    expect(await keysNamed(SIGNED_OUT, 'outbox')).toEqual([]);
  });

  it("«تجاهل الجلسة» followed by another tab's change does not delete B's running session", async () => {
    await seedNamed(A_DB, 'kv', 'focus_session', stateA);
    await seedNamed(B_DB, 'kv', 'focus_session', stateB);
    const { result } = await mounted();
    expect(result.current.session).toEqual(stateA);
    discardWindow.ms = 50;

    await act(async () => {
      await result.current.discard();
    });
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(await readNamed(B_DB, 'kv', 'focus_session')).toEqual(stateB);
  });

  it("a change of person in this tab while `save` ends the session leaves B's running session alone", async () => {
    await seedNamed(A_DB, 'kv', 'focus_session', stateA);
    await seedNamed(B_DB, 'kv', 'focus_session', stateB);
    const { result } = await mounted();
    afterEvent = becomeB;

    await act(async () => {
      await result.current.save(wrapup);
    });

    expect(await readNamed(B_DB, 'kv', 'focus_session')).toEqual(stateB);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });

  it("a change of person between the two deletes of `clearSession` leaves B's frozen end moment alone", async () => {
    await seedNamed(A_DB, 'kv', 'focus_session', stateA);
    await seedNamed(A_DB, 'kv', 'focus_ending', new Date().toISOString());
    await seedNamed(B_DB, 'kv', 'focus_ending', '2026-11-10T09:12:00.000Z');
    const { result } = await mounted();
    afterKvDelete = becomeB;

    await act(async () => {
      await result.current.save(wrapup);
    });

    expect(await readNamed(B_DB, 'kv', 'focus_ending')).toBe('2026-11-10T09:12:00.000Z');
    expect(await readNamed(A_DB, 'kv', 'focus_session')).toBeUndefined();
    expect(await readNamed(A_DB, 'kv', 'focus_ending')).toBeUndefined();
  });
});

// SEC-7 (push review): `save` reads the stored session before it queues `focus_ended`. A change of person in this tab
// does not hold the page, so `enqueue` would queue A's session in B's outbox: the ticket of the start decides after
// every await, before every write.
describe('a change of person in this tab while a focus action reads the stored session', () => {
  const habitItem = {
    habit: { code: 'u_read', kind: 'duration', unit: 'min', title_ar: 'قراءة' },
    valueToday: 0,
  };

  it("`save`: a switch once A's session is read queues no `focus_ended` and logs no habit minutes under B", async () => {
    const linked = { ...stateA, habitCode: 'u_read' };
    await seedNamed(A_DB, 'kv', 'focus_session', linked);
    await seedNamed(B_DB, 'kv', 'focus_session', stateB);
    const add = vi.fn(async () => undefined);
    const linkedHabits = { allItems: [habitItem], logs: [], add } as unknown as UseHabitsToday;
    const hook = renderHook(() => useFocusSession(linkedHabits, async () => undefined));
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    afterSessionRead = becomeB;

    await act(async () => {
      await hook.result.current.save(wrapup);
    });

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(add).not.toHaveBeenCalled();
    expect(await readNamed(B_DB, 'kv', 'focus_session')).toEqual(stateB);
    // A's session is still A's to save: nothing of it was dropped
    expect(await readNamed(A_DB, 'kv', 'focus_session')).toEqual(linked);
  });

  it("`save`: a switch before the read finds no session in B's store and deletes nothing of B's", async () => {
    await seedNamed(A_DB, 'kv', 'focus_session', stateA);
    await seedNamed(B_DB, 'kv', 'focus_ending', '2026-11-10T09:12:00.000Z');
    const { result } = await mounted();
    beforeSessionRead = becomeB;

    await act(async () => {
      await result.current.save(wrapup);
    });

    expect(await readNamed(B_DB, 'kv', 'focus_ending')).toBe('2026-11-10T09:12:00.000Z');
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });

  it("`extend`: a switch once A's session is read writes nothing in B's store", async () => {
    await seedNamed(A_DB, 'kv', 'focus_session', stateA);
    await seedNamed(B_DB, 'kv', 'focus_session', stateB);
    const { result } = await mounted();
    afterSessionRead = becomeB;

    await act(async () => {
      await result.current.extend();
    });

    expect(await readNamed(B_DB, 'kv', 'focus_session')).toEqual(stateB);
    expect(await readNamed(A_DB, 'kv', 'focus_session')).toEqual(stateA);
  });

  it("`beginEnding`: a switch once A's session is read freezes no end in B's store", async () => {
    await seedNamed(A_DB, 'kv', 'focus_session', stateA);
    await seedNamed(B_DB, 'kv', 'focus_session', stateB);
    const { result } = await mounted();
    afterSessionRead = becomeB;

    await act(async () => {
      await result.current.beginEnding();
    });

    expect(await readNamed(B_DB, 'kv', 'focus_ending')).toBeUndefined();
    expect(await readNamed(A_DB, 'kv', 'focus_ending')).toBeUndefined();
  });
});

describe('control: with A in force', () => {
  it('start, extend, beginEnding and save behave as they always did', async () => {
    const { result } = await mounted();

    await act(async () => {
      await result.current.start({ minutes: 25 });
    });
    expect((await readNamed<{ plannedMinutes: number }>(A_DB, 'kv', 'focus_session'))?.plannedMinutes).toBe(25);
    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1);

    await act(async () => {
      await result.current.extend();
    });
    expect((await readNamed<{ plannedMinutes: number }>(A_DB, 'kv', 'focus_session'))?.plannedMinutes).toBe(30);

    await act(async () => {
      await result.current.beginEnding();
    });
    expect(typeof (await readNamed(A_DB, 'kv', 'focus_ending'))).toBe('string');

    await act(async () => {
      await result.current.save(wrapup);
    });
    expect(await readNamed(A_DB, 'kv', 'focus_session')).toBeUndefined();
    expect(await readNamed(A_DB, 'kv', 'focus_ending')).toBeUndefined();
    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(2);
  });
});
