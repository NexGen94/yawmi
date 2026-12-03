// @vitest-environment happy-dom
// SEC-5, F32 and F33: every end of a session (logout, the wipe of a refused session, a switch) ends the
// scope first, then removes what could still have landed for the person who left: the journal drafts,
// the database from before accounts, and the saved copies of `yawmi-signed-out`.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authedFetch, clearAccessToken } from '../../src/api/auth';
import { establishSession } from '../../src/auth/session';
import { kvGet, scopeTicket, writeCache } from '../../src/data/cache';
import { draftKeys } from '../../src/data/drafts';
import { storageLimits } from '../../src/data/limits';
import { closeScope } from '../../src/data/scope-end';
import { installUnauthorizedWipe, logout, wipeSettled } from '../../src/data/session';
import { markSaved, writeDraft } from '../../src/pages/day/draft';
import { pushTimeouts } from '../../src/push/subscribe';
import { getTimeZone, getWeekStart, resetCalendar } from '../../src/lib/calendar';
import { setDigits } from '../../src/lib/format';
import { restoreCalendar } from '../../src/settings/calendar';
import { settingsQueryKey } from '../../src/settings/data';
import { closeDb, enqueue, pending, withDbNamed } from '../../src/sync/outbox';
import { currentUser, loadScope, scopeHeld, setCurrentUser, syncScope } from '../../src/sync/scope';
import { cachedValue, databaseNames, keysNamed, seedNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const DAY = '2026-11-10';
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT = 'yawmi-signed-out';
const LEGACY = 'yawmi';

const ORIGINAL_LIMITS = { ...storageLimits };
const ORIGINAL_PUSH = { ...pushTimeouts };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  clearAccessToken();
  history.replaceState(null, '', '/day');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  Object.assign(storageLimits, ORIGINAL_LIMITS);
  Object.assign(pushTimeouts, ORIGINAL_PUSH);
  setDigits('latn');
  resetCalendar();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  localStorage.clear();
  loadScope();
});

const noContent = (): Response => new Response(null, { status: 204 });
const refused = (revoked: boolean): Response =>
  new Response('{"detail":"x"}', { status: 401, headers: revoked ? { 'X-Yawmi-Session': 'revoked' } : {} });

/** Holds the push unsubscribe, which the end of a session waits for: the window between the clear and the end. */
function holdPush(): { reached: () => boolean; release: () => void } {
  let reached = false;
  let release!: () => void;
  const gate = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: () => {
        reached = true;
        return gate;
      },
    },
  });
  return { reached: () => reached, release };
}

/** The session is refused by the server on the next request: the shell wipes the device. */
async function refuseSession(revoked: boolean): Promise<() => void> {
  fetchMock.mockImplementation(async () => refused(revoked));
  const stop = installUnauthorizedWipe();
  void authedFetch('/v1/today').catch(() => undefined);
  return stop;
}

async function wiped(): Promise<void> {
  await vi.waitFor(() => expect(location.pathname).toBe('/login'));
  await wipeSettled();
}

/** A connection that never answers `versionchange`: it holds its version against any other open or delete. */
function rawOpen(name: string, version?: number, stores: string[] = []): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      for (const store of stores) request.result.createObjectStore(store, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function versionOf(name: string): Promise<number | undefined> {
  return (await indexedDB.databases()).find((d) => d.name === name)?.version;
}

/** A browser from before accounts holding a cached reply and an unsent event in `yawmi`. */
async function seedLegacy(): Promise<void> {
  expect(currentUser()).toBeNull();
  await writeCache('journal', { text: 'نص خاص' }, scopeTicket());
  await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
  expect(await databaseNames()).toContain(LEGACY);
}

describe('F32: the database from before accounts goes at the end of a session, once accounts are in use', () => {
  it('logout deletes it', async () => {
    await seedLegacy();
    setCurrentUser(USER_A);
    fetchMock.mockResolvedValueOnce(noContent());
    await logout();
    expect(await databaseNames()).not.toContain(LEGACY);
  });

  it.each([
    ['revoked', true],
    ['refused without being revoked', false],
  ])('the wipe of a session that is %s deletes it', async (_label, revoked) => {
    await seedLegacy();
    setCurrentUser(USER_A);
    const stop = await refuseSession(revoked);
    try {
      await wiped();
    } finally {
      stop();
    }
    expect(await databaseNames()).not.toContain(LEGACY);
  });

  it('a logout on a browser that never used accounts keeps it and its outbox (R-handover M-10)', async () => {
    await writeCache('journal', { text: 'نص خاص' }, scopeTicket());
    fetchMock.mockImplementationOnce(async () => {
      // queued while the logout request is out (no prompt was needed: the queue was empty)
      await enqueue('habit_logged', { habit_code: 'late', status: 'done' });
      return noContent();
    });
    await logout();
    expect(await databaseNames()).toContain(LEGACY);
    expect(await pending()).toBe(1);
  });

  it('a blocked delete does not hold the sign-out, and finishes when the other connection closes', async () => {
    const raw = await rawOpen(LEGACY);
    storageLimits.sweepMs = 50;
    setCurrentUser(USER_A);
    fetchMock.mockResolvedValueOnce(noContent());
    const started = Date.now();
    await logout();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(await databaseNames()).toContain(LEGACY);
    raw.close();
    await vi.waitFor(async () => expect(await databaseNames()).not.toContain(LEGACY));
  });

  it('a blocked clear of yawmi-signed-out does not hold the sign-out, and leaves nothing open when it comes late', async () => {
    const raw = await rawOpen(SIGNED_OUT, 2, ['outbox', 'quarantine']);
    storageLimits.sweepMs = 50;
    setCurrentUser(USER_A);
    fetchMock.mockResolvedValueOnce(noContent());
    const started = Date.now();
    await logout();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(await versionOf(SIGNED_OUT)).toBe(2);
    raw.close();
    await vi.waitFor(async () => expect(await versionOf(SIGNED_OUT)).toBe(3));
    // a short wait for the late connection's own close; a connection left open would still be open when the delete runs
    await new Promise((resolve) => setTimeout(resolve, 30));
    // the late connection was closed at once: nothing keeps a delete waiting
    let blocked = false;
    await deleteDB(SIGNED_OUT, {
      blocked() {
        blocked = true;
      },
    });
    expect(blocked).toBe(false);
  });

  it('withDbNamed: a connection that opens after the bound does not run its work, and is closed at once', async () => {
    // a clear that came late could empty a fresh database of the same person who signed in again meanwhile
    const raw = await rawOpen(SIGNED_OUT, 2, ['outbox', 'quarantine']);
    const work = vi.fn(async () => undefined);
    const started = Date.now();
    await withDbNamed(SIGNED_OUT, 50, work);
    expect(Date.now() - started).toBeLessThan(2_000);
    raw.close();
    await vi.waitFor(async () => expect(await versionOf(SIGNED_OUT)).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(work).not.toHaveBeenCalled();
    let blocked = false;
    await deleteDB(SIGNED_OUT, {
      blocked() {
        blocked = true;
      },
    });
    expect(blocked).toBe(false);
  });

  it('withDbNamed: a browser whose storage cannot be opened still resolves, and runs nothing', async () => {
    // `indexedDB.open` can throw at once (no IndexedDB, or a SecurityError with storage blocked)
    Object.assign(globalThis, {
      indexedDB: {
        open: () => {
          throw new DOMException('storage is blocked', 'SecurityError');
        },
      },
    });
    const work = vi.fn(async () => undefined);
    await expect(withDbNamed(SIGNED_OUT, 50, work)).resolves.toBeUndefined();
    expect(work).not.toHaveBeenCalled();
  });

  it('both sweeps blocked at once wait for the bound once, not twice (wall-clock: timing-based)', async () => {
    const legacy = await rawOpen(LEGACY);
    const signedOut = await rawOpen(SIGNED_OUT, 2, ['outbox', 'quarantine']);
    // one wait takes about 1 s and two in a row at least 2 s: the bound sits between them with 0.9 s of room
    // for a loaded runner, where 2 x 300 ms left 0.3 s
    storageLimits.sweepMs = 1_000;
    setCurrentUser(USER_A);
    const started = Date.now();
    await closeScope();
    const took = Date.now() - started;
    legacy.close();
    signedOut.close();
    expect(took).toBeLessThan(1.9 * storageLimits.sweepMs);
  });

  it('the sweep never reaches a live person: a switch inside it leaves B untouched', async () => {
    const queued = {
      id: '0193b000-0000-7000-8000-0000000000e1',
      type: 'habit_logged',
      payload: { habit_code: 'h', status: 'done' },
      occurred_at: '2026-11-10T09:00:00.000Z',
      tz: 'Asia/Riyadh',
    };
    await seedNamed(B_DB, 'cache', 'goals', { value: { cards: ['ب'] }, savedAt: '2026-11-10T09:00:00.000Z' });
    await seedNamed(B_DB, 'outbox', undefined, queued);
    await seedNamed(SIGNED_OUT, 'cache', 'left', { value: 1, savedAt: '2026-11-10T09:00:00.000Z' });
    await seedNamed(SIGNED_OUT, 'kv', 'left', 'x');
    setCurrentUser(USER_A);
    const ended = closeScope();
    // steps 1 and 2 have run, steps 3 and 4 have started: the switch lands inside the sweep
    setCurrentUser(USER_B);
    await ended;
    expect(await cachedValue(B_DB, 'goals')).toEqual({ cards: ['ب'] });
    expect(await keysNamed(B_DB, 'outbox')).toEqual([queued.id]);
    expect(await keysNamed(SIGNED_OUT, 'cache')).toEqual([]);
    expect(await keysNamed(SIGNED_OUT, 'kv')).toEqual([]);
  });

  it('the scope has ended when closeScope() returns its promise', async () => {
    setCurrentUser(USER_A);
    const ended = closeScope();
    expect(currentUser()).toBeNull();
    expect(scopeHeld()).toBe(true);
    await ended;
  });
});

describe('F29: the calendar of the person who left is not back in force after the sign-out', () => {
  it('a saved copy read in the window between the clear and the end of the scope is put back to the default at the end', async () => {
    setCurrentUser(USER_A);
    const push = holdPush();
    fetchMock.mockResolvedValueOnce(noContent());
    const out = logout();
    try {
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      // the clear has run (its calendar reset is behind us), A's ticket still holds: a read of A's
      // saved settings that lands now is put in force
      await writeCache(settingsQueryKey, { time_zone: 'Europe/London', week_start: 'mon' }, scopeTicket());
      await restoreCalendar();
      expect(getTimeZone()).toBe('Europe/London');
      push.release();
      await out;
    } finally {
      push.release();
    }
    expect(getTimeZone()).toBe('Asia/Riyadh');
    expect(getWeekStart()).toBe('sun');
  });
});

describe('F33: a draft written while a session ends does not stay on the device', () => {
  const keystroke = (): void => writeDraft(DAY, 'evening', { note: 'نص خاص' });

  it('a draft typed while the wipe waits for the push unsubscribe is gone after it, and the page writes no more', async () => {
    setCurrentUser(USER_A);
    const push = holdPush();
    const stop = await refuseSession(false);
    try {
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      keystroke();
      // the page still belongs to the person in force: the keystroke is written, which is the window
      expect(draftKeys()).toHaveLength(1);
      push.release();
      await wiped();
    } finally {
      push.release();
      stop();
    }
    expect(draftKeys()).toEqual([]);
    keystroke();
    markSaved(DAY, 'evening', ['id-1']);
    expect(draftKeys()).toEqual([]);
  });

  it('the same wipe on a browser from before accounts leaves no unscoped draft, now or after', async () => {
    const push = holdPush();
    const stop = await refuseSession(false);
    try {
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      keystroke();
      push.release();
      await wiped();
    } finally {
      push.release();
      stop();
    }
    expect(draftKeys()).toEqual([]);
    keystroke();
    keystroke();
    expect(draftKeys()).toEqual([]);
  });

  it('a stale tab whose person signed out elsewhere writes nothing', async () => {
    setCurrentUser(USER_A);
    localStorage.removeItem('yawmi.user');
    keystroke();
    expect(draftKeys()).toEqual([]);
  });

  it('a stale tab whose person was replaced elsewhere writes nothing, under either person', async () => {
    setCurrentUser(USER_A);
    localStorage.setItem('yawmi.user', USER_B);
    keystroke();
    keystroke();
    markSaved(DAY, 'evening', ['id-1']);
    expect(draftKeys(`yawmi.draft.u.${USER_A}.`)).toEqual([]);
    expect(draftKeys(`yawmi.draft.u.${USER_B}.`)).toEqual([]);
    expect(draftKeys()).toEqual([]);
  });

  it('the same when something else noticed the change first (the flush calls syncScope)', async () => {
    setCurrentUser(USER_A);
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();
    keystroke();
    keystroke();
    markSaved(DAY, 'evening', ['id-1']);
    expect(draftKeys()).toEqual([]);
  });

  it('a new sign-in in this tab releases the page: the draft is written under that person again', async () => {
    setCurrentUser(USER_A);
    localStorage.setItem('yawmi.user', USER_B);
    keystroke();
    expect(draftKeys()).toEqual([]);
    setCurrentUser(USER_A);
    keystroke();
    expect(draftKeys(`yawmi.draft.u.${USER_A}.`)).toHaveLength(1);
  });

  it('a device paired before accounts still keeps its draft while it is in use', async () => {
    keystroke();
    expect(draftKeys()).toHaveLength(1);
    expect(await kvGet('device_id')).toBeUndefined();
  });

  it('a new session on a browser from before accounts releases the page, even when its token names nobody', async () => {
    // the token of a session from before accounts carries no `uid`
    const part = (value: unknown): string => btoa(JSON.stringify(value)).replace(/=+$/, '');
    const nobody = `${part({ alg: 'HS256' })}.${part({ sub: 'dev', kind: 'web' })}.sig`;
    await closeScope();
    expect(scopeHeld()).toBe(true);
    keystroke();
    expect(draftKeys()).toEqual([]);
    await establishSession({ token: nobody, deviceId: null, deviceName: 'متصفح' });
    expect(scopeHeld()).toBe(false);
    keystroke();
    expect(draftKeys()).toHaveLength(1);
  });
});
