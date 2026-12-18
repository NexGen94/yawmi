// @vitest-environment happy-dom
// The custom duration of the focus page is kept on this device, per person (SEC-5): the digits pattern.
// Real IndexedDB and a real scope; no stub.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CHOICE_KEY, CUSTOM_KEY, rememberChoice, rememberCustom, restoreChoice, restoreCustom } from '../../src/focus/custom';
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

describe('the kind of the last duration picked (focus-choice)', () => {
  it('remembers a preset or a custom pick per person, and forgets on person change', async () => {
    rememberChoice({ kind: 'preset', minutes: 90 });
    expect(await restoreChoice()).toEqual({ kind: 'preset', minutes: 90 });
    rememberChoice({ kind: 'custom', minutes: 42 });
    expect(await restoreChoice()).toEqual({ kind: 'custom', minutes: 40 });
    setCurrentUser(USER_B);
    expect(await restoreChoice()).toBeUndefined();
    setCurrentUser(USER_A);
    expect(await restoreChoice()).toEqual({ kind: 'custom', minutes: 40 });
  });

  it('without a kept choice, the custom minutes of before come back as a custom pick (the old devices)', async () => {
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 50);
    expect(await restoreChoice()).toEqual({ kind: 'custom', minutes: 50 });
  });

  it('a kept choice wins over the custom minutes of before', async () => {
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 50);
    await seedNamed(A_DB, 'kv', CHOICE_KEY, { kind: 'preset', minutes: 25 });
    expect(await restoreChoice()).toEqual({ kind: 'preset', minutes: 25 });
  });

  it('a kept choice that is not a valid one is ignored, and the custom minutes of before are used', async () => {
    await seedNamed(A_DB, 'kv', CUSTOM_KEY, 50);
    for (const bad of [{ kind: 'preset', minutes: 33 }, { kind: 'other', minutes: 25 }, { kind: 'custom', minutes: 'x' }, 'preset', 25]) {
      await seedNamed(A_DB, 'kv', CHOICE_KEY, bad);
      expect(await restoreChoice(), JSON.stringify(bad)).toEqual({ kind: 'custom', minutes: 50 });
    }
  });

  it('a read that ends after another person was paired gives nothing', async () => {
    await seedNamed(A_DB, 'kv', CHOICE_KEY, { kind: 'preset', minutes: 90 });
    const restored = restoreChoice();
    setCurrentUser(USER_B);
    expect(await restored).toBeUndefined();
  });
});
