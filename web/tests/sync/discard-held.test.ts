// @vitest-environment happy-dom
// Isolation review of 22dc036f (SHOULD 1): `discard` takes an event out of the outbox of the person in force.
// A page that followed another tab to another person is held (`scopeHeld`), as for `enqueue`: an «تراجع»
// left on A's screen must not take an event out of B's outbox.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { closeDb, discard, enqueue } from '../../src/sync/outbox';
import { followTokenUser, loadScope, setCurrentUser } from '../../src/sync/scope';
import { keysNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

const B_DB = `yawmi-user-${USER_B}`;

beforeEach(() => {
  freshDevice();
});
afterEach(() => {
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('discard on a held page', () => {
  it("a page held after following B takes nothing out of B's outbox", async () => {
    setCurrentUser(USER_B);
    const id = await enqueue('habit_logged', { habit_code: 'h-1', status: 'vacation' });
    setCurrentUser(USER_A);
    followTokenUser(USER_B);

    expect(await discard(id)).toBe(false);
    expect(await keysNamed(B_DB, 'outbox')).toHaveLength(1);
  });

  it("the person's own page still takes back an unsent event", async () => {
    setCurrentUser(USER_B);
    const id = await enqueue('habit_logged', { habit_code: 'h-1', status: 'vacation' });

    expect(await discard(id)).toBe(true);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });
});
