// @vitest-environment happy-dom
// V2-F7: the wipe of a revoked session (`installUnauthorizedWipe`, `clearUnsent` in data/session.ts) and what
// another tab of the same browser writes meanwhile. The unsent stores are read by database name.
// 1. The wipe is decided for one person's database at one moment. What the same person writes after signing in
//    again while the wipe waited for the transition lock stays (even on a clock set back), and so does what
//    another person writes; what the revoked session itself writes meanwhile does not.
// 2. A write the revoked session started before the wipe and that lands after it does not stay: the note
//    sender's answer that was on its way, the outbox's refused batch, an event or a note whose write began earlier.
// Each session has its own device id (auth/session.ts keeps it in `kv`, as `stampDevice` does here).
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { holdPush } from '../helpers/scope-fixtures';
import { keysNamed } from '../helpers/idb-named';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';
import { deferred, fakeLocks, openTab, pastMs, type Tab } from '../helpers/two-tabs';
import { uuidv7 } from '../../src/sync/uuidv7';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let routes: Record<string, () => Response | Promise<Response>>;
let paths: string[];

beforeEach(() => {
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.stubGlobal('navigator', { onLine: true, locks: fakeLocks() });
  // No message between the tabs: each learns of the other's change only by reading the stored person again.
  vi.stubGlobal('BroadcastChannel', undefined);
  routes = {};
  paths = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = input instanceof Request ? new URL(input.url).pathname : String(input);
      paths.push(path);
      const route = routes[path];
      if (!route) throw new TypeError(`unexpected ${path}`);
      return route();
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const db = (user: string): string => `yawmi-user-${user}`;
const notesIn = async (user: string): Promise<string[]> =>
  (await keysNamed(db(user), 'kv')).map(String).filter((k) => k.startsWith('notes-pending:')).map((k) => k.slice('notes-pending:'.length));
const sentTo = (path: string): number => paths.filter((p) => p === path).length;

/** A note kept on this device by `tab`, made at `at`; resolves its id. */
async function keep(tab: Tab, body: string, at = Date.now()): Promise<string> {
  const id = uuidv7(at);
  await tab.stored.keepNote({ id, kind: 'habit', item: 'h_read', body, at: new Date(at).toISOString() }, tab.scope.scopeTicket());
  return id;
}

/** The server tells `tab` its device was revoked; resolves once the wipe is decided (it may still wait). */
async function revoke(tab: Tab): Promise<void> {
  routes['/v1/auth/refresh'] = () => new Response('{"detail":"x"}', { status: 401, headers: { 'X-Yawmi-Session': 'revoked' } });
  tab.auth.clearAccessToken();
  await tab.auth.authedFetch('/v1/today').catch(() => undefined);
}

/** What a sign-in keeps: the device id the server gave the session (auth/session.ts, `establishSession`). */
const stampDevice = (tab: Tab, device: string): Promise<void> => tab.cache.kvSet('device_id', device);

/** Resolves once the revoked session's wipe has cleared `user`'s database and left its cut. */
const cutIn = (user: string): Promise<void> =>
  vi.waitFor(async () => expect(await keysNamed(db(user), 'kv')).toContain('unsent-cut'));

/** Two tabs of one session of A (device `dev-1`); tab one wipes when its session is refused. */
async function twoTabsOfA(): Promise<{ one: Tab; two: Tab; stop: () => void }> {
  const one = await openTab();
  one.scope.setCurrentUser(USER_A);
  await stampDevice(one, 'dev-1');
  const two = await openTab();
  expect(two.scope.currentUser()).toBe(USER_A);
  return { one, two, stop: one.session.installUnauthorizedWipe() };
}

/** Tab `tab` signs A in again: a new session, with a device id of its own. */
async function signInAgain(tab: Tab): Promise<void> {
  tab.scope.setCurrentUser(null);
  tab.scope.setCurrentUser(USER_A);
  await stampDevice(tab, 'dev-2');
}

describe('the wipe of a revoked session, decided for one database at one moment', () => {
  it('keeps what the same person wrote after signing in again in another tab while the wipe waited', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await two.outbox.enqueue('habit_logged', { habit_code: 'old', status: 'done' });
      await keep(two, 'قبل الإبطال');
      const fresh: { event?: string; note?: string } = {};
      // Tab two holds the transition lock: the person signs out there and signs in again.
      const gate = deferred();
      const again = two.transition.exclusive(async () => {
        await gate.promise;
        await signInAgain(two);
        fresh.event = await two.outbox.enqueue('habit_logged', { habit_code: 'new', status: 'done' });
        fresh.note = await keep(two, 'بعد الدخول من جديد');
      });
      await revoke(one); // decided now; the rest of the wipe waits for the lock
      await cutIn(USER_A); // a sign-in takes the server's answer: it lands after the clear began
      await pastMs(Date.now());
      gate.resolve();
      await again;
      await one.session.wipeSettled();
      // The revoked session's own writes went; the new session's stayed.
      expect(await keysNamed(db(USER_A), 'outbox')).toEqual([fresh.event]);
      expect(await notesIn(USER_A)).toEqual([fresh.note]);
    } finally {
      stop();
    }
  });

  it('keeps what the same person writes after signing in again on a clock set back before the cut', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await revoke(one);
      await one.session.wipeSettled();
      await signInAgain(two);
      const back = Date.now() - 60_000; // the clock was set back a minute
      const clock = vi.spyOn(Date, 'now').mockReturnValue(back);
      const event = two.outbox.enqueue('habit_logged', { habit_code: 'later', status: 'done' });
      clock.mockRestore();
      const note = await keep(two, 'بعد الدخول بساعة مرجوعة', back);
      expect(await keysNamed(db(USER_A), 'outbox')).toEqual([await event]);
      expect(await notesIn(USER_A)).toEqual([note]);
    } finally {
      stop();
    }
  });

  it('keeps nothing the revoked session itself writes in another tab while the wipe waits for the lock', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      // Tab two holds the transition lock and stays in the revoked session (it has not heard of the revoke).
      const gate = deferred();
      const held = two.transition.exclusive(() => gate.promise);
      await revoke(one);
      await cutIn(USER_A);
      await pastMs(Date.now());
      const event = await two.outbox.enqueue('habit_logged', { habit_code: 'meanwhile', status: 'done' }).then(
        () => 'kept',
        (error: Error) => error.name,
      );
      await keep(two, 'في الجلسة الملغاة');
      gate.resolve();
      await held;
      await one.session.wipeSettled();
      expect(event).toBe('ScopeHeldError');
      expect(await keysNamed(db(USER_A), 'outbox')).toEqual([]);
      expect(await notesIn(USER_A)).toEqual([]);
    } finally {
      stop();
    }
  });

  it("never touches another person's database: what B wrote after A's wipe was decided stays", async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      const gate = deferred();
      const fresh: { event?: string; note?: string } = {};
      const asB = two.transition.exclusive(async () => {
        await gate.promise;
        two.scope.setCurrentUser(USER_B);
        fresh.event = await two.outbox.enqueue('habit_logged', { habit_code: 'b1', status: 'done' });
        fresh.note = await keep(two, 'لشخص آخر');
      });
      await revoke(one);
      gate.resolve();
      await asB;
      await one.session.wipeSettled();
      expect(await keysNamed(db(USER_B), 'outbox')).toEqual([fresh.event]);
      expect(await notesIn(USER_B)).toEqual([fresh.note]);
    } finally {
      stop();
    }
  });
});

describe('a write the revoked session started before the wipe, landing after it', () => {
  it("does not bring a note back: the sender's answer that was on its way", async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await keep(two, 'على عادة لم تعد');
      two.auth.setAccessToken(tokenFor(USER_A));
      const answer = deferred<Response>();
      routes['/v1/notes'] = () => answer.promise;
      const push = holdPush(); // the wipe stops between the clear and the end of the session
      const run = two.stored.flushStoredNotes(); // tab two's run reads the note and sends it
      await vi.waitFor(() => expect(sentTo('/v1/notes')).toBe(1));
      await revoke(one);
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      expect(await notesIn(USER_A)).toEqual([]); // cleared
      answer.resolve(json({ detail: 'العنصر غير موجود' }, 404)); // the sender would keep it as refused
      await run;
      push.release();
      await one.session.wipeSettled();
      expect(await notesIn(USER_A)).toEqual([]);
    } finally {
      stop();
    }
  });

  it("does not bring an event back into the quarantine: the outbox's refusal that was on its way", async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await two.outbox.enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
      two.auth.setAccessToken(tokenFor(USER_A));
      const answer = deferred<Response>();
      routes['/v1/events'] = () => answer.promise;
      const push = holdPush();
      const sending = two.outbox.flush().catch(() => undefined);
      await vi.waitFor(() => expect(sentTo('/v1/events')).toBe(1));
      await revoke(one);
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      expect([await keysNamed(db(USER_A), 'outbox'), await keysNamed(db(USER_A), 'quarantine')]).toEqual([[], []]);
      answer.resolve(json({ errors: [{ loc: ['body', 'events', 0, 'payload'], msg: 'x', type: 'value_error' }] }, 422));
      await sending;
      push.release();
      await one.session.wipeSettled();
      expect([await keysNamed(db(USER_A), 'outbox'), await keysNamed(db(USER_A), 'quarantine')]).toEqual([[], []]);
    } finally {
      stop();
    }
  });

  it('does not keep an event or a note whose write began before the wipe and lands after it', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await two.outbox.enqueue('habit_logged', { habit_code: 'warm', status: 'done' }); // tab two's database is open
      const before = Date.now() - 1; // a moment before the wipe is decided
      const push = holdPush();
      await revoke(one);
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      // Both writes began at `before` (their database was slow to open, say) and land now, after the clear.
      const clock = vi.spyOn(Date, 'now').mockReturnValue(before);
      const event = two.outbox.enqueue('habit_logged', { habit_code: 'late', status: 'done' });
      clock.mockRestore();
      const note = keep(two, 'بدأت قبل المحو', before);
      expect(await event.then(() => 'kept', (error: Error) => error.name)).toBe('ScopeHeldError');
      await note;
      push.release();
      await one.session.wipeSettled();
      expect(await keysNamed(db(USER_A), 'outbox')).toEqual([]);
      expect(await notesIn(USER_A)).toEqual([]);
    } finally {
      stop();
    }
  });
});
