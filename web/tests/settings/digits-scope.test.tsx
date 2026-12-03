// @vitest-environment happy-dom
// SEC-5 round 3 (isolation review of 8eb0f7b, SHOULD): `restoreDigits` reads the saved digits at the start and
// puts them in force after an `await`, so, like `restoreCalendar`, it takes the scope before the first `await`
// and applies what it read only while that scope holds. The read can end after the person changed (a sign-in
// or a sign-out right at the start); the value belongs to the scope it was started for. Real IndexedDB, real
// scope; no stub.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getDigits, setDigits } from '../../src/lib/format';
import { restoreDigits } from '../../src/settings/digits';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { seedNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setDigits('latn');
});

afterEach(() => {
  setDigits('latn');
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('the digits restore at the start, in the scope it was started for', () => {
  it('control: the signed-in person at the start gets their own saved digits', async () => {
    await seedNamed(A_DB, 'kv', 'digits', 'arab');
    await restoreDigits();
    expect(getDigits()).toBe('arab');
  });

  it("a read that ends after another person was paired puts the first person's digits in force for no one", async () => {
    await seedNamed(A_DB, 'kv', 'digits', 'arab');
    const restored = restoreDigits();
    setCurrentUser(USER_B);
    await restored;
    expect(getDigits()).toBe('latn');
  });

  it('a read that ends after the sign-out puts no digits in force', async () => {
    await seedNamed(A_DB, 'kv', 'digits', 'arab');
    const restored = restoreDigits();
    endScope();
    await restored;
    expect(getDigits()).toBe('latn');
  });

  it('a read that ends after A, then B, then A again puts nothing in force (a database name alone cannot tell)', async () => {
    await seedNamed(A_DB, 'kv', 'digits', 'arab');
    const restored = restoreDigits();
    setCurrentUser(USER_B);
    setCurrentUser(USER_A);
    await restored;
    expect(getDigits()).toBe('latn');
  });
});
