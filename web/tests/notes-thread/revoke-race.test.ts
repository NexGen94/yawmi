// @vitest-environment happy-dom
// V2-F7: the wipe of a revoked session (`installUnauthorizedWipe`, `clearUnsent` in data/session.ts) and what
// another tab of the same browser writes meanwhile. The unsent stores are read by database name.
// 1. The wipe is decided for one person's database and one session (its device id); it runs under the transition
//    lock, and does nothing once a later session holds that database: the same person signed in again in another
//    tab (with or without a device id), another person, or a sign-out of this browser (a revoke it caused itself).
// 2. What the revoked session writes meanwhile does not stay, nor a write it began before the wipe that lands after
//    it: the note sender's answer that was on its way, the outbox's refused batch, an event or a note begun earlier,
//    or a write in the gap after the device id went. A new session (`establishSession`) ends the refusal.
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

/** Two tabs of one session of A (device `dev-1`); tab one wipes when its session is refused. Unless `blank`, the
 *  session has queued an event and kept a note before the revoke (`old`). */
async function twoTabsOfA(blank = false): Promise<{ one: Tab; two: Tab; old: { event: string; note: string }; stop: () => void }> {
  const one = await openTab();
  one.scope.setCurrentUser(USER_A);
  await stampDevice(one, 'dev-1');
  const two = await openTab();
  expect(two.scope.currentUser()).toBe(USER_A);
  const old = blank
    ? { event: '', note: '' }
    : { event: await two.outbox.enqueue('habit_logged', { habit_code: 'old', status: 'done' }), note: await keep(two, 'قبل الإبطال') };
  return { one, two, old, stop: one.session.installUnauthorizedWipe() };
}

/** Tab `tab` signs A in again (it was signed out there): a new session through `establishSession`. Run it as a
 *  transition, as every sign-in does. */
async function signInAgain(tab: Tab, deviceId: string | null, me: () => Response = () => json({ id: USER_A, email: null })): Promise<void> {
  tab.scope.setCurrentUser(null);
  routes['/v1/me'] = me;
  await tab.authSession.establishSession({ token: tokenFor(USER_A), deviceId, deviceName: 'متصفح' });
}

/** Tab two holds the transition lock with `work` while tab one's revoke is decided; resolves once all settled. */
async function whileTwoHoldsTheLock(one: Tab, two: Tab, work: () => Promise<void>): Promise<void> {
  const gate = deferred();
  const held = two.transition.exclusive(async () => {
    await gate.promise;
    await work();
  });
  await revoke(one); // decided now: the wipe waits for the lock
  await pastMs(Date.now());
  gate.resolve();
  await held;
  await one.session.wipeSettled();
}

const unsentOf = async (user: string): Promise<string[][]> => [(await keysNamed(db(user), 'outbox')).map(String), await notesIn(user)];

describe('the wipe of a revoked session, decided for one database and one session', () => {
  it.each([
    ['with a device id of its own', 'dev-2'],
    ['without a device id', null],
  ])('does nothing once the same person signed in again in another tab while it waited (%s)', async (_, device) => {
    const { one, two, old, stop } = await twoTabsOfA();
    try {
      const fresh: { event?: string; note?: string } = {};
      await whileTwoHoldsTheLock(one, two, async () => {
        await signInAgain(two, device);
        fresh.event = await two.outbox.enqueue('habit_logged', { habit_code: 'new', status: 'done' });
        fresh.note = await keep(two, 'بعد الدخول من جديد');
      });
      // The browser is in the person's hands again: nothing of theirs goes, and the new session goes on.
      expect(await unsentOf(USER_A)).toEqual([[old.event, fresh.event], [old.note, fresh.note].sort()]);
      expect(one.scope.currentUser()).toBe(USER_A);
    } finally {
      stop();
    }
  });

  it("does nothing when this browser's own sign-out in another tab caused the revoke (a refresh with the old cookie)", async () => {
    const { one, two, old, stop } = await twoTabsOfA();
    try {
      two.auth.setAccessToken(tokenFor(USER_A));
      routes['/v1/events'] = () => json({ detail: 'busy' }, 503);
      routes['/v1/notes'] = () => json({ detail: 'busy' }, 503);
      const out = deferred<Response>();
      routes['/v1/auth/logout'] = () => out.promise;
      // Tab two signs out, keeping the unsent for the next sign-in; its logout holds the lock while the server ends
      // the session, and tab one's refresh, with the old cookie, comes back revoked.
      const leaving = two.session.logout({ confirmUnsent: async () => true });
      await vi.waitFor(() => expect(sentTo('/v1/auth/logout')).toBe(1));
      await revoke(one);
      out.resolve(new Response(null, { status: 204 }));
      await leaving;
      await one.session.wipeSettled();
      expect(await unsentOf(USER_A)).toEqual([[old.event], [old.note]]);
    } finally {
      stop();
    }
  });

  it("does nothing to A's database once another tab signed another person in", async () => {
    const { one, two, old, stop } = await twoTabsOfA();
    try {
      const fresh: { event?: string; note?: string } = {};
      await whileTwoHoldsTheLock(one, two, async () => {
        two.scope.setCurrentUser(USER_B);
        fresh.event = await two.outbox.enqueue('habit_logged', { habit_code: 'b1', status: 'done' });
        fresh.note = await keep(two, 'لشخص آخر');
      });
      expect(await unsentOf(USER_A)).toEqual([[old.event], [old.note]]);
    } finally {
      stop();
    }
  });

  it('still clears and signs out when the device id could not be read at the decision', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      const gate = deferred();
      const held = two.transition.exclusive(() => gate.promise);
      // The browser refuses to open the database while the revoke is decided (storage blocked for a moment).
      const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      });
      await revoke(one);
      open.mockRestore();
      gate.resolve();
      await held;
      await one.session.wipeSettled();
      expect(await unsentOf(USER_A)).toEqual([[], []]);
      expect(one.scope.currentUser()).toBeNull(); // the revoked session ended here
    } finally {
      stop();
    }
  });

  it('keeps what a new session writes after the wipe when its identity check fails (the session is in force)', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await revoke(one);
      await one.session.wipeSettled();
      const signing = await two.transition
        .exclusive(() => signInAgain(two, 'dev-2', () => json({ detail: 'busy' }, 503)))
        .then(() => 'signed in', (error: Error) => error.message);
      expect(signing).toContain('503');
      expect(await keysNamed(db(USER_A), 'kv')).not.toContain('unsent-cut');
      const event = await two.outbox.enqueue('habit_logged', { habit_code: 'after', status: 'done' });
      const note = await keep(two, 'بعد فشل التحقق');
      expect(await unsentOf(USER_A)).toEqual([[event], [note]]);
    } finally {
      stop();
    }
  });

  it('keeps nothing the revoked session itself writes in another tab while the wipe waits for the lock', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await whileTwoHoldsTheLock(one, two, async () => {
        await two.outbox.enqueue('habit_logged', { habit_code: 'meanwhile', status: 'done' });
        await keep(two, 'في الجلسة الملغاة');
      });
      expect(await unsentOf(USER_A)).toEqual([[], []]);
    } finally {
      stop();
    }
  });

  it('refuses what the revoked session writes after its device id went and before its scope ended, until a new sign-in', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      const push = holdPush(); // the wipe stops after the device id went, before the scope ends
      await revoke(one);
      await vi.waitFor(() => expect(push.reached()).toBe(true));
      await pastMs(Date.now());
      const event = await two.outbox.enqueue('habit_logged', { habit_code: 'gap', status: 'done' }).then(
        () => 'kept',
        (error: Error) => error.name,
      );
      expect(await two.stored.keepNote({ id: uuidv7(), kind: 'habit', item: 'h_read', body: 'في الفجوة', at: new Date().toISOString() }, two.scope.scopeTicket())).toBe(false);
      push.release();
      await one.session.wipeSettled();
      expect(event).toBe('ScopeHeldError');
      expect(await unsentOf(USER_A)).toEqual([[], []]);
    } finally {
      stop();
    }
  });

  it('keeps what a new session of the same person writes after the wipe, without a device id and on a clock set back', async () => {
    const { one, two, stop } = await twoTabsOfA();
    try {
      await revoke(one);
      await one.session.wipeSettled();
      await two.transition.exclusive(() => signInAgain(two, null));
      expect(await keysNamed(db(USER_A), 'kv')).not.toContain('unsent-cut'); // the new session ended it
      const back = Date.now() - 60_000; // the clock was set back a minute
      const clock = vi.spyOn(Date, 'now').mockReturnValue(back);
      const event = two.outbox.enqueue('habit_logged', { habit_code: 'later', status: 'done' });
      clock.mockRestore();
      const note = await keep(two, 'بعد الدخول بساعة مرجوعة', back);
      expect(await unsentOf(USER_A)).toEqual([[await event], [note]]);
    } finally {
      stop();
    }
  });
});

describe('a write the revoked session started before the wipe, landing after it', () => {
  it("does not bring a note back: the sender's answer that was on its way", async () => {
    const { one, two, stop } = await twoTabsOfA(true);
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
    const { one, two, stop } = await twoTabsOfA(true);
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
    const { one, two, stop } = await twoTabsOfA(true);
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
