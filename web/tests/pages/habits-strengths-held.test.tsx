// @vitest-environment happy-dom
// SEC-7 R4 on the habits board: `useStrengths` takes its ticket in its effect. The existing scope test mounts the
// hook BEFORE the sign-out, so its ticket is the old scope's. Here the hook mounts AFTER: its ticket is the new
// scope's and passes, so only `mayAct()` stops the reply being kept (shown, not kept: D-122).
import 'fake-indexeddb/auto';

import { renderHook, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { progressQueryKey } from '../../src/habits/progress';
import { useStrengths } from '../../src/pages/habits/useStrengths';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser, syncScope } from '../../src/sync/scope';
import { cachedValue } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { DAY, type ProgressOut } from '../helpers/today-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';
const KEY = progressQueryKey('wake_water', DAY);

const progressOf = (strength: number): ProgressOut => ({
  adherence: 0.8,
  challenge: null,
  last_8_periods: [0.5],
  period_progress: { completion: 0.5, done: 1, expected: 2, need_per_day: 1, on_track: true, reached: false, target: 2 },
  streak: 3,
  strength,
  total_done: 10,
});
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150));

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.stubGlobal('fetch', vi.fn(async () => json(progressOf(0.72))));
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  clearAccessToken();
  localStorage.clear();
  loadScope();
});

describe('a strength asked after the page was held', () => {
  it('after this tab signed out the progress is shown and kept nowhere, not in the database of nobody', async () => {
    endScope();

    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    await waitFor(() => expect(result.current.get('wake_water')).toBe(0.72));
    await settle();

    expect(await cachedValue(SIGNED_OUT, KEY)).toBeUndefined();
  });

  it("on a page that followed another tab to B, A's progress is not kept in B's database", async () => {
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    await waitFor(() => expect(result.current.get('wake_water')).toBe(0.72));
    await settle();

    expect(await cachedValue(B_DB, KEY)).toBeUndefined();
  });
});
