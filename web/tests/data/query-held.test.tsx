// @vitest-environment happy-dom
// SEC-7 R4: `useQuery` takes its ticket when the reading starts. A reading asked after this tab's own sign-out,
// or after the page followed another tab to B, carries the NEW scope's ticket, so `ticketHolds` passes. The
// page is held: its reading is shown (D-122), but it is not kept — not in `yawmi-signed-out`, which belongs to
// nobody, and not in B's database, from A's page.
import 'fake-indexeddb/auto';

import { renderHook, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useQuery } from '../../src/data/query';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser, syncScope, userDbName } from '../../src/sync/scope';
import { cachedValue } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);
const SIGNED_OUT = 'yawmi-signed-out';
const KEY = 'plan';
const reply = { v: 'أ' };
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200));

async function mountedAndShown() {
  const hook = renderHook(() => useQuery(KEY, async () => reply));
  await waitFor(() => expect(hook.result.current.data).toEqual(reply));
  await settle();
  return hook;
}

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
});
afterEach(() => {
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('a reading asked on a page that no longer belongs to a person in force', () => {
  it('after this tab signed out the reply is shown and kept nowhere, not in the database of nobody', async () => {
    endScope();

    await mountedAndShown();

    expect(await cachedValue(SIGNED_OUT, KEY)).toBeUndefined();
  });

  it("on a page that followed another tab to B the reply is shown, and A's reply is not kept in B's database", async () => {
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    await mountedAndShown();

    expect(await cachedValue(B_DB, KEY)).toBeUndefined();
  });

  it("control: with A in force the reply is kept in A's database", async () => {
    await mountedAndShown();

    expect(await cachedValue(A_DB, KEY)).toEqual(reply);
  });

  it('control: on a browser that never used accounts the reply is kept in the legacy database', async () => {
    localStorage.clear();
    loadScope();

    await mountedAndShown();

    expect(await cachedValue('yawmi', KEY)).toEqual(reply);
  });
});
