// @vitest-environment happy-dom
// SEC-5 round 4 (isolation review of 7534e57, SHOULD): the notice that the server refused a batch is
// state about one person's queue. `SyncAlert` shows it to whoever is in force, so it must not outlive
// the person it was about: B must not be told, until B's own first clean flush, that a batch was refused.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BatchRejected, closeDb, enqueue, flush, lastRefusal, onOutboxChange, type SendFn } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser, setSessionUnresolved } from '../../src/sync/scope';
import { USER_A, USER_B } from '../helpers/tokens';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
});
afterEach(() => {
  closeDb();
  localStorage.clear();
  loadScope();
});

/** A is signed in and the server refuses their batch: the notice is in force. */
async function refusedForA(): Promise<void> {
  setCurrentUser(USER_A);
  await enqueue('habit_logged', { habit_code: 'h-1', status: 'done' });
  const send = vi.fn<SendFn>(async () => new Response('x', { status: 500 }));
  await expect(flush(100, send)).rejects.toBeInstanceOf(BatchRejected);
  expect(lastRefusal()).not.toBeNull();
}

describe('the notice that a batch was refused', () => {
  it("is gone when another person signs in, and the notice area is told", async () => {
    await refusedForA();
    const heard = vi.fn();
    const off = onOutboxChange(heard);

    setCurrentUser(USER_B);

    expect(lastRefusal()).toBeNull();
    expect(heard).toHaveBeenCalled();
    off();
  });

  it('is gone when the session ends here', async () => {
    await refusedForA();
    endScope();
    expect(lastRefusal()).toBeNull();
  });

  it("is not set by A's flush that ends after B signed in", async () => {
    setCurrentUser(USER_A);
    await enqueue('habit_logged', { habit_code: 'h-1', status: 'done' });
    let answer!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (answer = resolve));
    const send = vi.fn<SendFn>(() => gate);
    const flushing = flush(100, send).catch((e: unknown) => e);
    await vi.waitFor(() => expect(send).toHaveBeenCalled());

    setCurrentUser(USER_B);
    answer(new Response('x', { status: 500 }));
    await flushing;

    expect(lastRefusal()).toBeNull();
  });

  it('control: the unsettled-change marker is not a change of person and keeps it', async () => {
    await refusedForA();
    setSessionUnresolved({ previous: USER_A });
    setSessionUnresolved(null);
    expect(lastRefusal()).not.toBeNull();
  });
});
