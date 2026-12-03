// @vitest-environment happy-dom
// SEC-5 round 6 (isolation review of 9e4ca9f, MUST): an event that a page queues is the page's own content
// (a journal, a habit log, a task). In a stale tab (A in memory, B stored by another tab, no event delivered)
// `enqueue` follows the stored person first, so A's «حفظ» used to go into B's outbox and be sent as B. A page
// that followed another tab to another person is held; while a person is in force, a held page queues nothing.
// What this tab's own sign-out leaves open (events logged with nobody signed in, queued where they are never
// sent) is owner question 6 and stays as it is.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { saveJournal } from '../../src/data/events';
import { closeDb, enqueue, ScopeHeldError } from '../../src/sync/outbox';
import { endScope, followTokenUser, loadScope, setCurrentUser } from '../../src/sync/scope';
import { keysNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';
const DAY = '2026-11-10' as never;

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

describe('a page that followed another tab to another person', () => {
  it("a stale tab (A in memory, B stored, no event delivered) queues nothing: B's outbox stays empty", async () => {
    localStorage.setItem('yawmi.user', USER_B);

    await expect(saveJournal('evening', { note: 'نص خاص بأ' } as never, DAY)).rejects.toBeInstanceOf(ScopeHeldError);

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
  });

  it("a token refresh that names B (the cookie is shared) holds the page too: nothing of A's goes into B's outbox", async () => {
    followTokenUser(USER_B);

    await expect(enqueue('habit_logged', { habit_code: 'h-1', status: 'done' })).rejects.toBeInstanceOf(ScopeHeldError);

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });

  it("B's own sign-in in this tab releases the page: the next event is B's", async () => {
    followTokenUser(USER_B);
    await expect(enqueue('habit_logged', { habit_code: 'h-1', status: 'done' })).rejects.toBeInstanceOf(ScopeHeldError);

    setCurrentUser(USER_A);
    setCurrentUser(USER_B);
    await enqueue('habit_logged', { habit_code: 'h-2', status: 'done' });

    expect(await keysNamed(B_DB, 'outbox')).toHaveLength(1);
  });
});

describe('what stays as it is', () => {
  it("this tab's own sign-out: an event logged with nobody signed in is queued where it is never sent (owner question 6)", async () => {
    endScope();

    await enqueue('habit_logged', { habit_code: 'h-1', status: 'done' });

    expect(await keysNamed(SIGNED_OUT, 'outbox')).toHaveLength(1);
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
  });

  it('control: with the person still in force the event is queued for them', async () => {
    await enqueue('habit_logged', { habit_code: 'h-1', status: 'done' });

    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1);
  });
});
