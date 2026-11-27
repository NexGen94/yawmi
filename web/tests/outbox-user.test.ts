// @vitest-environment happy-dom
// Per-user offline data (issue #66): the outbox, the quarantine, the saved copies and `kv` belong to
// the person who made them. Another person on the same browser never sees them and never sends
// them; the old unscoped data of the time before accounts goes to the owner only.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../src/api/auth';
import { adoptUser } from '../src/auth/session';
import { kvGet, kvSet, readCache, writeCache } from '../src/data/cache';
import { installUnauthorizedWipe } from '../src/data/session';
import { closeDb, enqueue, flush, listPending, pending, quarantined } from '../src/sync/outbox';
import { currentUser, LEGACY_DB, loadScope, setCurrentUser } from '../src/sync/scope';

import { OWNER, tokenFor, USER_A as A, USER_B as B } from './helpers/tokens';

const ok = (): Response =>
  new Response(JSON.stringify({ accepted: 1, duplicates: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** The ids of the events each POST /v1/events carried. */
function sentIds(fetchMock: ReturnType<typeof vi.fn>): string[][] {
  return fetchMock.mock.calls
    .filter(([input]) => String(input) === '/v1/events')
    .map(([, init]) => (JSON.parse(String((init as RequestInit).body)) as { events: { id: string }[] }).events.map((e) => e.id));
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  fetchMock = vi.fn(async () => ok());
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

describe('the outbox belongs to one person', () => {
  it('outbox of user A is not flushed as user B, and flushes again for A', async () => {
    setCurrentUser(A);
    setAccessToken(tokenFor(A));
    const a1 = await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    const a2 = await enqueue('habit_logged', { habit_code: 'a2', status: 'done' });

    // A signs out: nothing is sent while nobody is signed in, and nothing of A shows.
    setCurrentUser(null);
    clearAccessToken();
    expect(await flush()).toEqual({ sent: 0, offline: false, quarantined: 0 });
    expect(await pending()).toBe(0);

    // B signs in on the same browser and logs one event: only that one goes, as B.
    setCurrentUser(B);
    setAccessToken(tokenFor(B));
    const b1 = await enqueue('habit_logged', { habit_code: 'b1', status: 'done' });
    expect(await listPending()).toHaveLength(1);
    await flush();
    expect(sentIds(fetchMock)).toEqual([[b1]]);

    // A signs in again: A's two events go, as A.
    setCurrentUser(A);
    setAccessToken(tokenFor(A));
    expect(await pending()).toBe(2);
    await flush();
    expect(sentIds(fetchMock)).toEqual([[b1], [a1, a2]]);
    const authHeaders = fetchMock.mock.calls.map(([, init]) => new Headers((init as RequestInit).headers).get('Authorization'));
    expect(authHeaders).toEqual([`Bearer ${tokenFor(B)}`, `Bearer ${tokenFor(A)}`]);
    expect(await pending()).toBe(0);
  });

  it('never sends a queue with the token of another person (a sign-in in another tab)', async () => {
    setCurrentUser(A);
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    // The token in memory now names B (another tab replaced the cookie, and a refresh followed).
    setAccessToken(tokenFor(B));
    const result = await flush();
    expect(result.sent).toBe(0);
    expect(sentIds(fetchMock)).toEqual([]);
    expect(await pending()).toBe(1);
  });

  it('does not replay a queue as another person after a refresh', async () => {
    setCurrentUser(A);
    setAccessToken(tokenFor(A));
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ access_token: tokenFor(B) }), { status: 200 });
      }
      return new Response('{}', { status: 401 });
    });
    const result = await flush();
    expect(result.sent).toBe(0);
    expect(sentIds(fetchMock)).toHaveLength(1); // the first try, refused with A's stale token
    // The refreshed token is B's: this browser now works for B (review S2), A's queue is intact.
    expect(currentUser()).toBe(B);
    setCurrentUser(A);
    expect(await pending()).toBe(1);
  });
});

// Security review of PR 75: the guard that binds a send to a person fails closed.
describe('the send guard fails closed', () => {
  it('a legacy queue with a non-owner token sends nothing, before or after that person is adopted', async () => {
    await enqueue('habit_logged', { habit_code: 'old', status: 'done' });
    setAccessToken(tokenFor(B));
    expect((await flush()).sent).toBe(0);
    await adoptUser({ id: B, is_owner: false });
    expect((await flush()).sent).toBe(0);
    expect(sentIds(fetchMock)).toEqual([]);
  });

  it('a legacy queue with the owner token sends nothing until adoption, then sends as the owner', async () => {
    const old = await enqueue('habit_logged', { habit_code: 'old', status: 'done' });
    setAccessToken(tokenFor(OWNER));
    expect((await flush()).sent).toBe(0);
    expect(sentIds(fetchMock)).toEqual([]);
    await adoptUser({ id: OWNER, is_owner: true });
    expect((await flush()).sent).toBe(1);
    expect(sentIds(fetchMock)).toEqual([[old]]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${tokenFor(OWNER)}`);
  });

  it('a scoped queue is not sent with a token that names nobody', async () => {
    setCurrentUser(A);
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    setAccessToken('a-token-without-uid');
    expect((await flush()).sent).toBe(0);
    expect(sentIds(fetchMock)).toEqual([]);
  });

  it('a flush racing establishSession for a different user sends nothing from the old queue', async () => {
    setCurrentUser(A);
    setAccessToken(tokenFor(A));
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/v1/me') {
        return new Response(JSON.stringify({ id: B, email: null, is_owner: false }), { status: 200 });
      }
      return ok();
    });
    const { establishSession } = await import('../src/auth/session');
    const flushing = flush();
    const signingIn = establishSession({ token: tokenFor(B), deviceId: 'dev-b', deviceName: 'متصفح الحاسوب' });
    // The scope moved in the same tick as the token, before anything was awaited.
    expect(currentUser()).toBe(B);
    await Promise.all([flushing, signingIn]);
    expect(sentIds(fetchMock)).toEqual([]);
    setCurrentUser(A);
    expect(await pending()).toBe(1);
  });

  it('sendLeaving (the page going away) refuses another person token too, and sends nothing', async () => {
    const { sendLeaving } = await import('../src/sync/outbox');
    const { UserChanged } = await import('../src/api/auth');
    setCurrentUser(A);
    setAccessToken(tokenFor(B));
    await expect(sendLeaving('/v1/events', { method: 'POST', body: '{"events":[]}' }, A)).rejects.toBeInstanceOf(UserChanged);
    await expect(sendLeaving('/v1/events', { method: 'POST', body: '{"events":[]}' }, null)).rejects.toBeInstanceOf(UserChanged);
    expect(fetchMock).not.toHaveBeenCalled();
    // and a flush made as the page goes away sends none of A's queue
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    expect((await flush(100, sendLeaving)).sent).toBe(0);
    expect(sentIds(fetchMock)).toEqual([]);
  });

  it('a send that names no user is a programming error: it throws and sends nothing', async () => {
    const { authedFetchAs } = await import('../src/api/auth');
    setAccessToken(tokenFor(A));
    await expect(authedFetchAs(undefined as unknown as string, '/v1/events', { method: 'POST', body: '{}' })).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('cached data belongs to one person', () => {
  it('a different user on the same browser sees none of the saved copies and kv values', async () => {
    setCurrentUser(A);
    await writeCache('goals', { cards: ['خاص بالأول'] });
    await kvSet('device_id', 'dev-a');
    await kvSet('focus_session', { startedAt: '2026-11-27T08:00:00.000Z', plannedMinutes: 25 });

    setCurrentUser(B);
    expect(await readCache('goals')).toBeUndefined();
    expect(await kvGet('device_id')).toBeUndefined();
    expect(await kvGet('focus_session')).toBeUndefined();

    setCurrentUser(null);
    expect(await readCache('goals')).toBeUndefined();

    setCurrentUser(A);
    expect((await readCache('goals'))?.value).toEqual({ cards: ['خاص بالأول'] });
    expect(await kvGet('device_id')).toBe('dev-a');
  });

  it('keeps the user across a reload (the id is remembered, not the token)', async () => {
    setCurrentUser(A);
    await writeCache('goals', { cards: [1] });
    closeDb();
    loadScope();
    expect(currentUser()).toBe(A);
    expect(await readCache('goals')).toBeDefined();
    expect(Object.values(localStorage).join(' ')).not.toContain('sig');
  });
});

describe('the data of the time before accounts', () => {
  /** What is left in the old unscoped database. */
  async function legacy(): Promise<{ outbox: number; quarantine: number; cache: number; kv: number }> {
    closeDb();
    const db = await openDB(LEGACY_DB, 3);
    const counts = {
      outbox: await db.count('outbox'),
      quarantine: await db.count('quarantine'),
      cache: await db.count('cache'),
      kv: await db.count('kv'),
    };
    db.close();
    return counts;
  }

  beforeEach(async () => {
    // A device paired before accounts: everything is in the unscoped database.
    await enqueue('habit_logged', { habit_code: 'old', status: 'done' });
    const db = await (await import('../src/sync/outbox')).openDb();
    await db.put('quarantine', {
      id: '01931f3b-0001-7000-8000-000000000099',
      type: 'habit_logged',
      payload: {},
      occurred_at: '2026-11-01T08:00:00.000Z',
      tz: 'Asia/Riyadh',
      errors: [],
      quarantined_at: '2026-11-01T08:00:00.000Z',
    });
    await writeCache('goals', { cards: ['قديم'] });
    await kvSet('device_id', 'dev-old');
  });

  it('stays untouched and unsent when the first person to sign in is not the owner', async () => {
    await adoptUser({ id: B, is_owner: false });
    expect(currentUser()).toBe(B);
    expect(await pending()).toBe(0);
    expect(await readCache('goals')).toBeUndefined();
    setAccessToken(tokenFor(B));
    await flush();
    expect(sentIds(fetchMock)).toEqual([]);
    expect(await legacy()).toEqual({ outbox: 1, quarantine: 1, cache: 1, kv: 1 });

    // Signed out after that, the old data is still not sent.
    setCurrentUser(null);
    clearAccessToken();
    await flush();
    expect(sentIds(fetchMock)).toEqual([]);
  });

  it('moves to the owner, and then flushes as the owner', async () => {
    await adoptUser({ id: OWNER, is_owner: true });
    expect(await pending()).toBe(1);
    expect(await quarantined()).toBe(1);
    expect((await readCache('goals'))?.value).toEqual({ cards: ['قديم'] });
    expect(await kvGet('device_id')).toBe('dev-old');
    expect(await legacy()).toEqual({ outbox: 0, quarantine: 0, cache: 0, kv: 0 });

    setAccessToken(tokenFor(OWNER));
    await flush();
    expect(sentIds(fetchMock)).toHaveLength(1);
    expect(await pending()).toBe(0);
  });

  it('moves to the owner who signs in after a non-owner, never to the non-owner', async () => {
    await adoptUser({ id: B, is_owner: false });
    await adoptUser({ id: OWNER, is_owner: true });
    expect(await pending()).toBe(1);
    await adoptUser({ id: B, is_owner: false });
    expect(await pending()).toBe(0);
  });

  it('moves the journal drafts of that time to the owner, by the same rule (re-review S-B)', async () => {
    const { readDraft } = await import('../src/pages/day/draft');
    localStorage.setItem('yawmi.draft.day.2026-11-26.evening', '{"note":"مسودة قديمة"}');
    localStorage.setItem('yawmi.draft.day.2026-11-26.evening.saved', '["x"]');
    await adoptUser({ id: B, is_owner: false });
    expect(readDraft('2026-11-26', 'evening')).toBeUndefined();
    expect(localStorage.getItem('yawmi.draft.day.2026-11-26.evening')).not.toBeNull();
    await adoptUser({ id: OWNER, is_owner: true });
    expect(readDraft('2026-11-26', 'evening')).toEqual({ note: 'مسودة قديمة' });
    expect(localStorage.getItem(`yawmi.draft.u.${OWNER}.day.2026-11-26.evening.saved`)).toBe('["x"]');
    expect(Object.keys(localStorage).filter((key) => key.startsWith('yawmi.draft.day.'))).toEqual([]);
  });

  it('keeps a value the owner already has over the old copy', async () => {
    setCurrentUser(OWNER);
    await kvSet('device_id', 'dev-new');
    await adoptUser({ id: OWNER, is_owner: true });
    expect(await kvGet('device_id')).toBe('dev-new');
  });
});

describe('the revoked-device wipe stays scoped to the person it was for', () => {
  it('clears the unsent events of the revoked user and nobody else', async () => {
    setCurrentUser(B);
    await enqueue('habit_logged', { habit_code: 'b1', status: 'done' });
    setCurrentUser(A);
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });

    history.replaceState(null, '', '/goals');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"detail":"x"}', { status: 401, headers: { 'X-Yawmi-Session': 'revoked' } })),
    );
    const stop = installUnauthorizedWipe();
    try {
      clearAccessToken();
      const { authedFetch } = await import('../src/api/auth');
      await authedFetch('/v1/today').catch(() => undefined);
      await vi.waitFor(() => expect(location.pathname).toBe('/login'));
    } finally {
      stop();
    }
    expect(currentUser()).toBeNull();
    setCurrentUser(A);
    expect(await pending()).toBe(0);
    setCurrentUser(B);
    expect(await pending()).toBe(1);
  });
});
