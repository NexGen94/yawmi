// @vitest-environment happy-dom
// The custom duration of the focus page is kept on this device, per person (SEC-5): the digits pattern.
// Real IndexedDB and a real scope; no stub.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CUSTOM_KEY, rememberCustom, restoreCustom } from '../../src/focus/custom';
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
});

afterEach(() => {
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('the custom focus minutes', () => {
  it('remembers per person and forgets on person change', async () => {
    rememberCustom(40);
    expect(await restoreCustom()).toBe(40);
    setCurrentUser(USER_B);
    expect(await restoreCustom()).toBeUndefined();
    // The first person's own value is still theirs, in their own database.
    setCurrentUser(USER_A);
    expect(await restoreCustom()).toBe(40);
  });

  it('a read that ends after another person was paired gives nothing', async () => {
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 40);
    const restored = restoreCustom();
    setCurrentUser(USER_B);
    expect(await restored).toBeUndefined();
  });

  it('a read that ends after the sign-out gives nothing', async () => {
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 40);
    const restored = restoreCustom();
    endScope();
    expect(await restored).toBeUndefined();
  });

  it('a stored value out of the limits is clamped, and a stored non-number is ignored', async () => {
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 500);
    expect(await restoreCustom()).toBe(180);
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 'abc');
    expect(await restoreCustom()).toBeUndefined();
  });

  it('what is remembered is the clamped step, never the raw number', async () => {
    rememberCustom(42);
    expect(await restoreCustom()).toBe(40);
  });
});
