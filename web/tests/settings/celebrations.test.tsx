// @vitest-environment happy-dom
// V2-P9: the celebrations switch and the one celebration a day are kept on this device, in the person's own
// store. Real IndexedDB, real scope; no stub.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { celebrationsEnabled, setCelebrationsEnabled, takeCelebration } from '../../src/settings/celebrations';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { USER_A, USER_B } from '../helpers/tokens';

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

describe('the celebrations switch', () => {
  it('is on until it is switched off, and stays off', async () => {
    expect(await celebrationsEnabled()).toBe(true);
    expect(await setCelebrationsEnabled(false)).toBe(true);
    expect(await celebrationsEnabled()).toBe(false);
  });

  it("is one person's: another person on the same device has their own", async () => {
    await setCelebrationsEnabled(false);
    setCurrentUser(USER_B);
    expect(await celebrationsEnabled()).toBe(true);
  });

  it("a switch made after the sign-out is not the person's who signed out", async () => {
    endScope();
    await setCelebrationsEnabled(false);
    setCurrentUser(USER_A);
    expect(await celebrationsEnabled()).toBe(true);
  });
});

describe('one celebration a day at most', () => {
  it('the first of the day is shown, the next ones that day are not, and the next day may show one', async () => {
    expect(await takeCelebration('2026-11-10')).toBe(true);
    expect(await takeCelebration('2026-11-10')).toBe(false);
    expect(await takeCelebration('2026-11-11')).toBe(true);
  });

  it('none is shown while the switch is off', async () => {
    await setCelebrationsEnabled(false);
    expect(await takeCelebration('2026-11-10')).toBe(false);
    await setCelebrationsEnabled(true);
    expect(await takeCelebration('2026-11-10')).toBe(true);
  });

  it("a take that ends after the person changed shows nothing and marks nothing for the next one", async () => {
    const taken = takeCelebration('2026-11-10');
    setCurrentUser(USER_B);
    expect(await taken).toBe(false);
    expect(await takeCelebration('2026-11-10')).toBe(true);
  });
});
