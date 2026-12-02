// @vitest-environment happy-dom
// SEC-5: `useQuery` keeps a reply only in the scope the reading was started for. The `dbName()` check it
// had cannot tell A from A, then B, then A, and does not see a sign-out another tab made but whose event
// has not arrived here.
import 'fake-indexeddb/auto';

import { act, renderHook } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ticketHolds } from '../../src/data/cache';
import { useQuery } from '../../src/data/query';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { cachedValue } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40));

function held<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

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

describe('useQuery keeps a reply only in the scope it was asked in', () => {
  it('control: with no change of person the reply is shown and saved', async () => {
    const reply = held<{ v: string }>();
    const { result } = renderHook(() => useQuery('k', () => reply.promise));
    await act(async () => {
      reply.resolve({ v: 'أ' });
      await settle();
    });
    expect(result.current.data).toEqual({ v: 'أ' });
    expect(result.current.ticket).toBeDefined();
    expect(ticketHolds(result.current.ticket!)).toBe(true);
    expect(await cachedValue(A_DB, 'k')).toEqual({ v: 'أ' });
  });

  it('A, then B, then A again: the reply is neither shown nor saved', async () => {
    const reply = held<{ v: string }>();
    const { result } = renderHook(() => useQuery('k', () => reply.promise));
    setCurrentUser(USER_B);
    setCurrentUser(USER_A);
    await act(async () => {
      reply.resolve({ v: 'أ' });
      await settle();
    });
    expect(result.current.data).toBeUndefined();
    expect(await cachedValue(A_DB, 'k')).toBeUndefined();
    expect(await cachedValue(B_DB, 'k')).toBeUndefined();
    expect(await cachedValue(SIGNED_OUT, 'k')).toBeUndefined();
  });

  it('another tab signed out and no event arrived (a stale tab): the reply is neither shown nor saved', async () => {
    const reply = held<{ v: string }>();
    const { result } = renderHook(() => useQuery('k', () => reply.promise));
    localStorage.removeItem('yawmi.user');
    await act(async () => {
      reply.resolve({ v: 'أ' });
      await settle();
    });
    expect(result.current.data).toBeUndefined();
    expect(await cachedValue(A_DB, 'k')).toBeUndefined();
    expect(await cachedValue(SIGNED_OUT, 'k')).toBeUndefined();
  });
});
