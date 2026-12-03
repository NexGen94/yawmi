// @vitest-environment happy-dom
// SEC-5 on the habits board (W10): `useStrengths` asks the server for each habit's progress, shows it, and
// keeps the reply as the copy the detail page reads. The reply can arrive after the person changed, so the
// scope is taken before the first `await`, the reply is shown and kept only while it holds, and the same ticket
// goes to `writeCache`. The real hook, real scope and real IndexedDB, read by name; only `fetch` is stubbed.
import 'fake-indexeddb/auto';

import { renderHook, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { progressQueryKey } from '../../src/habits/progress';
import { useStrengths } from '../../src/pages/habits/useStrengths';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { cachedValue, seedNamed } from '../helpers/idb-named';
import { DAY, type ProgressOut } from '../helpers/today-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';
const KEY = progressQueryKey('wake_water', DAY);

const progressOf = (strength: number): ProgressOut => ({
  adherence: 0.8,
  challenge: null,
  last_8_periods: [0.5],
  period_progress: { completion: 0.5, done: 1, expected: 2, need_per_day: 1, on_track: true, reached: false, target: 2 },
  streak: 3,
  strength,
  total_done: 10,
});

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 120));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  clearAccessToken();
  localStorage.clear();
  loadScope();
});

/** `GET /v1/habits/wake_water/progress` waits until `reply` is called. */
function holdProgress(): { reply: (strength: number) => void; asked: () => boolean } {
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => (release = resolve));
  let asked = false;
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.includes('/v1/habits/wake_water/progress')) throw new TypeError(`unexpected ${url}`);
    asked = true;
    return held;
  });
  return { reply: (strength) => release(json(progressOf(strength))), asked: () => asked };
}

describe('the strength of a habit answered after the person changed', () => {
  it('control: in the same scope the reply is shown and kept, in the database of the person', async () => {
    const server = holdProgress();
    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    await waitFor(() => expect(server.asked()).toBe(true));
    server.reply(0.72);
    await waitFor(() => expect(result.current.get('wake_water')).toBe(0.72));
    await waitFor(async () => expect((await cachedValue<ProgressOut>(A_DB, KEY))?.strength).toBe(0.72));
  });

  it('a reply after another person was paired is not shown and is kept in no database', async () => {
    const server = holdProgress();
    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    await waitFor(() => expect(server.asked()).toBe(true));
    setCurrentUser(USER_B);
    server.reply(0.72);
    await settle();
    expect(result.current.get('wake_water')).toBeUndefined();
    expect(await cachedValue(A_DB, KEY)).toBeUndefined();
    expect(await cachedValue(B_DB, KEY)).toBeUndefined();
  });

  it('a reply after A, then B, then A again is not shown or kept: it was asked in the first scope', async () => {
    const server = holdProgress();
    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    await waitFor(() => expect(server.asked()).toBe(true));
    setCurrentUser(USER_B);
    setCurrentUser(USER_A);
    server.reply(0.72);
    await settle();
    expect(result.current.get('wake_water')).toBeUndefined();
    expect(await cachedValue(A_DB, KEY)).toBeUndefined();
  });

  it('a reply after the sign-out is kept nowhere, not even in the database of nobody', async () => {
    const server = holdProgress();
    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    await waitFor(() => expect(server.asked()).toBe(true));
    endScope();
    server.reply(0.72);
    await settle();
    expect(result.current.get('wake_water')).toBeUndefined();
    expect(await cachedValue(A_DB, KEY)).toBeUndefined();
    expect(await cachedValue(SIGNED_OUT, KEY)).toBeUndefined();
  });

  it('the saved copy is read in the scope of the hook: the copy of the person who was there is not shown to the next', async () => {
    await seedNamed(A_DB, 'cache', KEY, { value: progressOf(0.9), savedAt: '2026-11-10T00:00:00Z' });
    fetchMock.mockImplementation(async () => {
      throw new TypeError('offline');
    });
    const { result } = renderHook(() => useStrengths(['wake_water'], DAY));
    // the person changes in the same step the hook starts, before its read of the saved copy ends
    setCurrentUser(USER_B);
    await settle();
    expect(result.current.has('wake_water')).toBe(false);
  });
});
