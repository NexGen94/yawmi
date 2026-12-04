// @vitest-environment happy-dom
// SEC-7 R3 (the habits taps): a tap's `logHabit` runs only when the earlier taps have finished. A change of
// person in this tab (no `held`) between two taps must not queue the later tap in B's outbox, and another tab's
// change must not make the later tap reject.
import 'fake-indexeddb/auto';

import { act, renderHook, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import { useHabitsToday } from '../../src/habits/useHabitsToday';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser, userDbName } from '../../src/sync/scope';
import { keysNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { NOON_RIYADH, routeFetch, SLEEP_1, WAKE_1 } from '../helpers/today-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

let afterEvent: (() => void) | undefined;
vi.mock('../../src/data/events', async (original) => {
  const real = await original<typeof import('../../src/data/events')>();
  return {
    ...real,
    logHabit: async (...args: Parameters<typeof real.logHabit>) => {
      const id = await real.logHabit(...args);
      const hook = afterEvent;
      afterEvent = undefined;
      hook?.();
      return id;
    },
  };
});
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);
const becomeB = (): void => {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
};

beforeEach(() => {
  freshDevice();
  afterEvent = undefined;
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function ready() {
  routeFetch(fetch as unknown as ReturnType<typeof vi.fn>, {});
  const hook = renderHook(() => useHabitsToday());
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  return hook;
}

describe('two taps made back to back', () => {
  it("a change of person in this tab after the first tap queues the second for nobody but A", async () => {
    const { result } = await ready();
    afterEvent = becomeB;

    await act(async () => {
      await Promise.all([result.current.tick(SLEEP_1.code), result.current.tick(WAKE_1.code)]);
    });

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1);
  });

  it('a change written by another tab after the first tap leaves the second tap resolved, with nothing for B', async () => {
    const { result } = await ready();
    afterEvent = () => localStorage.setItem('yawmi.user', USER_B);

    await act(async () => {
      await Promise.all([result.current.tick(SLEEP_1.code), result.current.tick(WAKE_1.code)]);
    });

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });

  it('control: with A in force both taps are queued for A', async () => {
    const { result } = await ready();

    await act(async () => {
      await Promise.all([result.current.tick(SLEEP_1.code), result.current.tick(WAKE_1.code)]);
    });

    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(2);
  });
});
