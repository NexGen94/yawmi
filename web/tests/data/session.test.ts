// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, LogoutError, setAccessToken } from '../../src/api/auth';
import { kvGet, kvSet, readCache, scopeTicket, writeCache } from '../../src/data/cache';
import { clearLocalSessionData, installUnauthorizedWipe, isPaired, logout, pairDevice } from '../../src/data/session';
import { addNote, flushNotes, storedNotes } from '../../src/notes-thread/data';
import { closeDb, enqueue, openDb, pending, quarantined } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { keysNamed } from '../helpers/idb-named';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('session and pairing', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    clearAccessToken();
    window.confirm = vi.fn();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    closeDb();
    vi.unstubAllGlobals();
  });

  it('pairDevice: wrong code throws PairError with "الكود غير صالح أو منتهٍ"', async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: 'الكود غير صالح أو منتهٍ' }, 400));

    await expect(pairDevice('BADCODE')).rejects.toMatchObject({
      name: 'PairError',
      message: 'الكود غير صالح أو منتهٍ',
    });
    expect(await isPaired()).toBe(false);
  });

  it('pairDevice: success saves device_id to kv and sets isPaired to true', async () => {
    // Window width desktop: 1280
    window.innerWidth = 1280;
    fetchMock.mockResolvedValueOnce(
      json({ access_token: 'tok-123', device_id: 'dev-456', refresh_token: null }),
    );

    await pairDevice('GOODCODE');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call0 = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(call0[1]?.body));
    expect(body.code).toBe('GOODCODE');
    expect(body.name).toBe('متصفح الحاسوب');

    expect(await kvGet('device_id')).toBe('dev-456');
    expect(await kvGet('device_name')).toBe('متصفح الحاسوب');
    expect(await isPaired()).toBe(true);
  });

  it('pairDevice: saves "متصفح الجوال" when screen width is under 900px', async () => {
    window.innerWidth = 390;
    fetchMock.mockResolvedValueOnce(
      json({ access_token: 'tok-mob', device_id: 'dev-mob', refresh_token: null }),
    );

    await pairDevice('MOBCODE');

    const call0 = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(call0[1]?.body));
    expect(body.name).toBe('متصفح الجوال');
    expect(await kvGet('device_name')).toBe('متصفح الجوال');
  });

  it('logout() calls POST /v1/auth/logout once, clears access token, cache and device_id', async () => {
    setAccessToken('tok-live');
    await kvGet('device_id');
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-live');
    await writeCache('test-key', { data: 123 }, scopeTicket());

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await logout();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call0 = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(call0[0])).toBe('/v1/auth/logout');
    expect(await isPaired()).toBe(false);
    expect(await readCache('test-key')).toBeUndefined();
  });

  it('logout with 3 pending events tries flush first; if successful, logs out without prompt', async () => {
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    await enqueue('habit_logged', { habit_code: 'h2', status: 'done' });
    await enqueue('habit_logged', { habit_code: 'h3', status: 'done' });
    expect(await pending()).toBe(3);

    const confirmSpy = vi.fn(async () => true);
    // A signed-in device has its token in memory, so the flush sends at once (R-handover M-1:
    // without one it would refresh first).
    setAccessToken('tok-session');

    // First call is flush (POST /v1/events) succeeding:
    fetchMock
      .mockResolvedValueOnce(json({ accepted: 3, duplicates: 0 }))
      // Second call is logout:
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await logout({ confirmUnsent: confirmSpy });

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(await pending()).toBe(0);
    expect(await isPaired()).toBe(false);
  });

  it('logout with 3 pending events prompts user when flush fails, and keeps the queue for the next sign-in if confirmed (#66)', async () => {
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    await enqueue('habit_logged', { habit_code: 'h2', status: 'done' });
    await enqueue('habit_logged', { habit_code: 'h3', status: 'done' });
    expect(await pending()).toBe(3);

    // Flush fails (network offline / TypeError):
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    // Logout call:
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const confirmSpy = vi.fn(async (_message: string) => true);

    await logout({ confirmUnsent: confirmSpy });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(confirmSpy.mock.calls[0]?.[0]).toContain('في الطابور 3 تسجيلات لم تُرسَل. تبقى محفوظة لهذا الحساب على هذا الجهاز، وتُرسَل بعد الدخول التالي.');
    expect(await pending()).toBe(3);
    expect(await isPaired()).toBe(false);
  });

  /** A person signed in on a fresh device (the notes are kept per person); the device is reset after. */
  async function signedIn(user: string, test: () => Promise<void>): Promise<void> {
    freshDevice();
    setCurrentUser(user);
    setAccessToken(tokenFor(user));
    try {
      await test();
    } finally {
      closeDb();
      localStorage.clear();
      loadScope();
    }
  }

  it('logout with a note not sent yet tries to send it first; when that fails it says so, and the note stays for the next sign-in', () => signedIn(USER_A, async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch')); // the note's own try and the try at logout
    addNote('habit', 'h1', 'كُتبت بلا اتصال');
    await vi.waitFor(async () => expect(await storedNotes()).toHaveLength(1));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled()); // the note's own try, without a connection
    await flushNotes(); // and every run before this one has ended

    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(new Response(null, { status: 204 }));
    const confirmSpy = vi.fn(async (_message: string) => true);
    await logout({ confirmUnsent: confirmSpy });

    const tried = fetchMock.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname);
    expect(tried).toEqual(['/v1/notes', '/v1/auth/logout']);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]?.[0]).toContain('في الطابور تسجيل واحد لم يُرسَل.');
    const kept = (await keysNamed(`yawmi-user-${USER_A}`, 'kv')).filter((k) => String(k).startsWith('notes-pending:'));
    expect(kept).toHaveLength(1); // kept in this person's own database
  }));

  it('logout with a note not sent yet that the server now takes signs out without asking', () => signedIn(USER_B, async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    addNote('habit', 'h1', 'تُرسل عند الخروج');
    await vi.waitFor(async () => expect(await storedNotes()).toHaveLength(1));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled()); // the note's own try, without a connection
    await flushNotes(); // and every run before this one has ended

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(json({ id: 'x' }, 201))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const confirmSpy = vi.fn(async () => true);
    await logout({ confirmUnsent: confirmSpy });

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }));

  // R-handover m-7: the prompt was the browser's own window.confirm (English «OK»/«Cancel» on an
  // iPhone); the tests above spied on it. The page now asks in its own dialog (confirmUnsent).
  it('never uses window.confirm, even when no way to ask is given: then nothing is discarded', async () => {
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await logout();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the flush: no logout without a yes
    expect(await pending()).toBe(1);
  });

  it('keeps the outbox after the server confirmed, also an event queued while the logout was out (#66)', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-live');
    fetchMock.mockImplementationOnce(async () => {
      // queued while the logout request is out (no prompt was needed: the queue was empty)
      await enqueue('habit_logged', { habit_code: 'late', status: 'done' });
      return new Response(null, { status: 204 });
    });
    await logout({ confirmUnsent: async () => true });
    expect(await pending()).toBe(1);
    expect(await isPaired()).toBe(false);
  });

  it('logout aborts when user cancels confirmation prompt for remaining events', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-live');
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const confirmSpy = vi.fn(async () => false);

    await logout({ confirmUnsent: confirmSpy });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    // Did not call /v1/auth/logout:
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the flush call
    expect(await pending()).toBe(1);
    expect(await isPaired()).toBe(true);
  });

  it('logout while offline rejects with LogoutError, keeps session and local data', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-live');
    await writeCache('test-key', { data: 123 }, scopeTicket());
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });

    vi.stubGlobal('navigator', { onLine: false });

    await expect(logout()).rejects.toBeInstanceOf(LogoutError);

    expect(await isPaired()).toBe(true);
    expect(await kvGet('device_id')).toBe('dev-live');
    expect(await readCache('test-key')).toBeDefined();
    expect(await pending()).toBe(1);
  });

  it('logout on server 500 rejects with LogoutError, keeps session and local data', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-live');
    await writeCache('test-key', { data: 123 }, scopeTicket());

    fetchMock.mockResolvedValueOnce(new Response('Server Error', { status: 500 }));

    await expect(logout()).rejects.toBeInstanceOf(LogoutError);

    expect(await isPaired()).toBe(true);
    expect(await kvGet('device_id')).toBe('dev-live');
    expect(await readCache('test-key')).toBeDefined();
  });

  it('logout on success clears cache and kv and keeps the quarantine (#66)', async () => {
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-live');
    await writeCache('test-key', { data: 123 }, scopeTicket());

    // Place an item directly into quarantine store
    const db = await openDb();
    await db.add('quarantine', {
      id: '01931f3b-0001-7000-8000-000000000099',
      type: 'habit_logged',
      payload: {},
      occurred_at: new Date().toISOString(),
      tz: 'Asia/Riyadh',
      errors: [],
      quarantined_at: new Date().toISOString(),
    });
    expect(await quarantined()).toBe(1);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await logout();

    expect(await isPaired()).toBe(false);
    expect(await readCache('test-key')).toBeUndefined();
    expect(await quarantined()).toBe(1);
  });

  it.each([
    [1, 'في الطابور تسجيل واحد لم يُرسَل. يبقى محفوظاً لهذا الحساب على هذا الجهاز، ويُرسَل بعد الدخول التالي.'],
    [2, 'في الطابور تسجيلان لم يُرسَلا. يبقيان محفوظين لهذا الحساب على هذا الجهاز، ويُرسَلان بعد الدخول التالي.'],
    [3, 'في الطابور 3 تسجيلات لم تُرسَل. تبقى محفوظة لهذا الحساب على هذا الجهاز، وتُرسَل بعد الدخول التالي.'],
    [11, 'في الطابور 11 تسجيلاً لم تُرسَل. تبقى محفوظة لهذا الحساب على هذا الجهاز، وتُرسَل بعد الدخول التالي.'],
    [100, 'في الطابور 100 تسجيل لم تُرسَل. تبقى محفوظة لهذا الحساب على هذا الجهاز، وتُرسَل بعد الدخول التالي.'],
  ])('logout prompts with correct Arabic count phrasing for %i unsent events', async (count, expectedPrompt) => {
    for (let i = 0; i < count; i += 1) {
      await enqueue('habit_logged', { habit_code: `h${i}`, status: 'done' });
    }

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')); // flush fails
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 })); // logout succeeds

    const confirmSpy = vi.fn(async (_message: string) => true);

    await logout({ confirmUnsent: confirmSpy });

    expect(confirmSpy).toHaveBeenCalledWith(expectedPrompt);
  });
});

// A journal draft is private text kept in localStorage; it leaves the device with the session.
describe('logout and the unsent journal drafts', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    clearAccessToken();
    window.confirm = vi.fn();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    localStorage.clear();
    localStorage.setItem('yawmi.draft.day.2026-11-10.morning', '{"note":"نص خاص"}');
    localStorage.setItem('yawmi.draft.day.2026-11-10.evening', '{"note":"نص خاص آخر"}');
    localStorage.setItem('yawmi.theme', 'unrelated');
  });

  afterEach(() => {
    closeDb();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const drafts = (): string[] => Object.keys(localStorage).filter((k) => k.startsWith('yawmi.draft.'));

  it('removes every draft after the server confirmed the logout, and nothing else', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await logout();
    expect(drafts()).toEqual([]);
    expect(localStorage.getItem('yawmi.theme')).toBe('unrelated');
  });

  it('keeps the drafts when the server refuses the logout', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Server Error', { status: 500 }));
    await expect(logout()).rejects.toBeInstanceOf(LogoutError);
    expect(drafts()).toHaveLength(2);
  });

  it('keeps the drafts while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(logout()).rejects.toBeInstanceOf(LogoutError);
    expect(drafts()).toHaveLength(2);
  });

  it('keeps the drafts when the person cancels the prompt about unsent events', async () => {
    await enqueue('habit_logged', { habit_code: 'h', status: 'done' });
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await logout({ confirmUnsent: async () => false });
    expect(drafts()).toHaveLength(2);
  });

  it('still logs out when localStorage refuses access', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await expect(logout()).resolves.toBeUndefined();
    expect(await isPaired()).toBe(false);
  });
});

describe('logout and the running focus session', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    clearAccessToken();
    window.confirm = vi.fn();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('focus_session', { startedAt: '2026-11-10T09:00:00.000Z', plannedMinutes: 25, goalRef: 'G-00000007', habitCode: 'english' });
    await kvSet('focus_ending', '2026-11-10T09:12:00.000Z');
  });

  afterEach(() => {
    closeDb();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('removes the session and its frozen end after the server confirmed the logout', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await logout();
    expect(await kvGet('focus_session')).toBeUndefined();
    expect(await kvGet('focus_ending')).toBeUndefined();
  });

  it('keeps both when the server refuses the logout', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Server Error', { status: 500 }));
    await expect(logout()).rejects.toBeInstanceOf(LogoutError);
    expect(await kvGet('focus_session')).toBeDefined();
    expect(await kvGet('focus_ending')).toBeDefined();
  });

  it('keeps both while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(logout()).rejects.toBeInstanceOf(LogoutError);
    expect(await kvGet('focus_session')).toBeDefined();
  });
});

// R-handover M-10: a device revoked from elsewhere only went to /pair; the person's saved copies,
// drafts, focus session and device id stayed on that browser. The wipe is now shared with logout.
describe('a session that is gone (revoked or expired)', () => {
  beforeEach(async () => {
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    localStorage.clear();
    const { kvSet } = await import('../../src/data/cache');
    await kvSet('device_id', 'dev-revoked');
    await kvSet('device_name', 'متصفح الجوال');
    await kvSet('focus_session', { startedAt: '2026-11-10T09:00:00.000Z', plannedMinutes: 25 });
    await writeCache('goals', { cards: ['خاص'] }, scopeTicket());
    localStorage.setItem('yawmi.draft.day.2026-11-10.evening', '{"note":"نص خاص"}');
    localStorage.setItem('yawmi.theme', 'unrelated');
  });

  afterEach(() => {
    closeDb();
    localStorage.clear();
  });

  it('clearLocalSessionData wipes the saved copies, drafts, focus session and device, and keeps the unsent queue', async () => {
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    await clearLocalSessionData();
    expect(await readCache('goals')).toBeUndefined();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('yawmi.draft.'))).toEqual([]);
    expect(localStorage.getItem('yawmi.theme')).toBe('unrelated');
    expect(await kvGet('focus_session')).toBeUndefined();
    expect(await kvGet('device_id')).toBeUndefined();
    expect(await kvGet('device_name')).toBeUndefined();
    expect(await isPaired()).toBe(false);
    // What was logged and not sent is the person's record: it goes out after pairing again.
    expect(await pending()).toBe(1);
  });

  it('the shell wipes the device when the session is refused, then shows the sign-in (#66: /login, no longer /pair)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'x' }, 401)));
    history.replaceState(null, '', '/goals');
    const stop = installUnauthorizedWipe();
    try {
      clearAccessToken();
      const { authedFetch } = await import('../../src/api/auth');
      await authedFetch('/v1/today').catch(() => undefined);
      await vi.waitFor(() => expect(location.pathname).toBe('/login'));
      expect(await kvGet('device_id')).toBeUndefined();
      expect(await readCache('goals')).toBeUndefined();
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  const refuse = async (headers: Record<string, string>): Promise<void> => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response('{"detail":"x"}', { status: 401, headers })),
    );
    const stop = installUnauthorizedWipe();
    try {
      clearAccessToken();
      const { authedFetch } = await import('../../src/api/auth');
      await Promise.all(['/v1/today', '/v1/goals'].map((url) => authedFetch(url).catch(() => undefined)));
      await vi.waitFor(() => expect(location.pathname).toBe('/login'));
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  };

  const NOTE_KEY = 'notes-pending:0193d000-0000-7000-8000-0000000000aa';
  const queueAndHold = async (): Promise<void> => {
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    // a note of the notes thread not sent yet (V2-P7): unsent too
    await kvSet(NOTE_KEY, { id: '0193d000-0000-7000-8000-0000000000aa', kind: 'habit', item: 'h1', body: 'لم تُرسل', at: '2026-11-10T09:00:00.000Z' });
    const db = await openDb();
    await db.put('quarantine', {
      id: 'held-1',
      type: 'journal_saved',
      payload: {},
      errors: [],
      quarantined_at: '2026-11-10T09:00:00.000Z',
    } as never);
    expect([await pending(), await quarantined()]).toEqual([1, 1]);
    history.replaceState(null, '', '/goals');
  };

  // The owner's decision (2026-11-23): a revoked browser may be lost, so nothing unsent stays on it.
  it('a revoked device also loses the unsent queue and the quarantine', async () => {
    await queueAndHold();
    await refuse({ 'X-Yawmi-Session': 'revoked' });
    expect([await pending(), await quarantined()]).toEqual([0, 0]);
    expect(await kvGet(NOTE_KEY)).toBeUndefined(); // the notes not sent yet go with them
    expect(await kvGet('device_id')).toBeUndefined();
  });

  it('a session that is refused without being revoked (expired, replayed) keeps them for the next pairing', async () => {
    await queueAndHold();
    await refuse({});
    expect([await pending(), await quarantined()]).toEqual([1, 1]);
    expect(await kvGet(NOTE_KEY)).toBeTruthy(); // kept, as the queue is
    expect(await kvGet('device_id')).toBeUndefined();
  });
});
