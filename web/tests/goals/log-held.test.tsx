// @vitest-environment happy-dom
// SEC-7 R4 on the goal log: `useLog.refresh` takes its ticket when it is called. A refresh asked after this
// tab's own sign-out, or after the page followed another tab to B, carries the NEW scope's ticket, so the log
// read for A would be kept in `yawmi-signed-out` or in B's database. It is shown, not kept (D-122).
import 'fake-indexeddb/auto';

import { act, renderHook } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { useGoalChanges } from '../../src/goals/edits';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser, syncScope } from '../../src/sync/scope';
import { goalChange } from '../helpers/goals-fixtures';
import { cachedValue } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';
const LOG = { key: 'g1', ids: ['g1'] };
const KEY = 'goal-changes:g1';
const ids = (value: { id: string }[] | undefined): string[] | undefined => value?.map((c) => c.id);

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200));

let reads: number;
beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  reads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      reads += 1;
      return json({ items: [goalChange(reads === 1 ? 'first' : 'second')] });
    }),
  );
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  clearAccessToken();
  localStorage.clear();
  loadScope();
});

/** The first log is read and kept as A's. */
async function loaded() {
  const hook = renderHook(() => useGoalChanges(true, LOG));
  await vi.waitFor(async () => expect(ids(await cachedValue(A_DB, KEY))).toEqual(['first']));
  return hook;
}

describe('a log refreshed after the page was held', () => {
  it('after this tab signed out the refreshed log is kept nowhere, not in the database of nobody', async () => {
    const { result } = await loaded();
    endScope();

    await act(async () => {
      await result.current.refresh();
    });
    await settle();

    expect(reads).toBe(2);
    expect(await cachedValue(SIGNED_OUT, KEY)).toBeUndefined();
  });

  it("on a page that followed another tab to B, A's refreshed log is not kept in B's database", async () => {
    const { result } = await loaded();
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    await act(async () => {
      await result.current.refresh();
    });
    await settle();

    expect(reads).toBe(2);
    expect(await cachedValue(B_DB, KEY)).toBeUndefined();
  });

  it("control: with A in force the refreshed log is kept in A's database", async () => {
    const { result } = await loaded();

    await act(async () => {
      await result.current.refresh();
    });

    await vi.waitFor(async () => expect(ids(await cachedValue(A_DB, KEY))).toEqual(['second']));
  });
});
