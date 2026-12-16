// @vitest-environment happy-dom
// V2-P7, review of the notes queue: what the device does with a note the server does not take now.
// - a 404 ends: the item is gone (it is not in the outbox), or it waited 5 tries or 7 days;
// - another tab's queued note is never lost (one key per note);
// - a 429 or a 5xx stops the run, and an item's later notes wait behind its first (their order holds);
// - a refusal keeps its reason (the server's X-Yawmi-Error), leaves the count and stays removable.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { kvSet } from '../../src/data/cache';
import { addNote, flushNotes, forgetNote, unsentNotes } from '../../src/notes-thread/data';
import { flushStoredNotes } from '../../src/notes-thread/stored';
import { countStoredNotes } from '../../src/notes-thread/stored';
import { closeDb, discard, enqueue, listPending, openDb } from '../../src/sync/outbox';
import { flushAll } from '../../src/sync/triggers';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';
import { HABIT, json, MISSING, NEW_TASK, server, stored } from './harness';

const OTHER_HABIT = 'h_walk';

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  vi.useRealTimers();
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

/** Adds notes while the server is down, so none is sent yet, and waits until the device keeps them all. */
async function queued(s: ReturnType<typeof server>, ...notes: [kind: 'task' | 'habit', item: string, body: string][]): Promise<void> {
  s.state.down = true;
  for (const [kind, item, body] of notes) addNote(kind, item, body);
  await vi.waitFor(async () => expect(await stored()).toHaveLength(notes.length));
  // each note's own run tries once without a connection; then one more run, after them, settles them all
  await vi.waitFor(() => expect(s.of('POST', '/v1/notes').length).toBeGreaterThanOrEqual(notes.length));
  await flushNotes();
  s.state.down = false;
}

const reasonOf = async (body: string): Promise<string | undefined> => (await stored()).find((n) => n.body === body)?.refused;

describe('a note the server does not have the item of', () => {
  it('is refused as gone when its item is not in the outbox, leaves the count, and can be removed', async () => {
    const s = server();
    await queued(s, ['habit', MISSING, 'على عادة لم تعد']);
    await flushNotes();
    expect(await reasonOf('على عادة لم تعد')).toBe('gone');
    expect(await unsentNotes()).toBe(0);
    const tries = s.of('POST', '/v1/notes').length;
    await flushNotes();
    expect(s.of('POST', '/v1/notes')).toHaveLength(tries); // a refused note is not sent again
    forgetNote((await stored())[0]?.id ?? '');
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
  });

  it('waits while the outbox still carries its task, and is refused after 5 tries', async () => {
    const s = server();
    s.state.down = true;
    await enqueue('task_saved', { task_id: NEW_TASK, title: 'مهمة جديدة', goal_ref: null, due_day: null, note: '', done: false, archived: false });
    await queued(s, ['task', NEW_TASK, 'على مهمة في الطريق']);
    for (let i = 1; i <= 4; i++) {
      await flushStoredNotes(true); // a run of the app's sync that reached the server
      expect(await reasonOf('على مهمة في الطريق')).toBeUndefined();
      expect(await unsentNotes()).toBe(1);
    }
    await flushStoredNotes(true); // the fifth try
    expect(await reasonOf('على مهمة في الطريق')).toBe('waited');
    expect(await unsentNotes()).toBe(0);
  });

  it("the thread's own retry on screen does not count a try: only the app's sync does", async () => {
    const s = server();
    s.state.down = true;
    await enqueue('task_saved', { task_id: NEW_TASK, title: 'مهمة', goal_ref: null, due_day: null, note: '', done: false, archived: false });
    await queued(s, ['task', NEW_TASK, 'تنتظر مهمتها']);
    const tries = (await stored())[0]?.tries ?? 0; // what the note's own first run counted
    for (let i = 0; i < 10; i++) await flushNotes(); // as the thread on screen retries
    expect(await reasonOf('تنتظر مهمتها')).toBeUndefined();
    expect((await stored())[0]?.tries ?? 0).toBe(tries);
  });

  it('is refused once it waited 7 days, whatever the tries', async () => {
    const s = server();
    s.state.down = true;
    await enqueue('task_saved', { task_id: NEW_TASK, title: 'مهمة', goal_ref: null, due_day: null, note: '', done: false, archived: false });
    await queued(s, ['task', NEW_TASK, 'قديمة']);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * 24 * 3600 * 1000 + 1000 });
    await flushNotes();
    expect(await reasonOf('قديمة')).toBe('waited');
  });
});

const saveTask = (): Promise<string> =>
  enqueue('task_saved', { task_id: NEW_TASK, title: 'مهمة جديدة', goal_ref: null, due_day: null, note: '', done: false, archived: false });

describe('a 404 while the task is on its way (M-A)', () => {
  it('a task_saved sent and removed from the outbox between the send and the 404 does not make the note gone', async () => {
    const s = server();
    s.state.down = true;
    const event = await saveTask();
    await queued(s, ['task', NEW_TASK, 'سبقت مهمتها']);
    // the outbox delivers the task while the note's 404 is on its way back
    s.state.post = (body) => {
      if (body?.item !== NEW_TASK) return undefined;
      void discard(event);
      return json({ detail: 'العنصر غير موجود' }, 404);
    };
    await flushStoredNotes(true);
    expect(await listPending()).toEqual([]);
    expect(await reasonOf('سبقت مهمتها')).toBeUndefined(); // it waits: the task was on its way when the run began
  });

  it('a task_saved held in the quarantine keeps the note waiting (it can still be sent again)', async () => {
    const s = server();
    s.state.down = true;
    await queued(s, ['task', NEW_TASK, 'مهمتها في الحجز']);
    const db = await openDb();
    await db.put('quarantine', {
      id: 'held-task',
      type: 'task_saved',
      payload: { task_id: NEW_TASK, title: 'مهمة', goal_ref: null, due_day: null, note: '', done: false, archived: false },
      errors: [],
      quarantined_at: '2026-12-14T06:00:00.000Z',
    } as never);
    await flushStoredNotes(true);
    expect(await reasonOf('مهمتها في الحجز')).toBeUndefined();
  });

  it('notes added before the outbox sends their task count no try: five of them, none waited', async () => {
    const s = server();
    await saveTask(); // the task waits in the outbox (nothing sends the outbox here)
    for (let i = 1; i <= 5; i++) addNote('task', NEW_TASK, `ملاحظة ${i}`);
    await vi.waitFor(async () => expect(await stored()).toHaveLength(5));
    await vi.waitFor(() => expect(s.of('POST', '/v1/notes').length).toBeGreaterThanOrEqual(5));
    await flushNotes();
    const notes = await stored();
    expect(notes.filter((n) => n.refused)).toEqual([]);
    expect(notes.map((n) => n.tries ?? 0)).toEqual([0, 0, 0, 0, 0]);
  });

  it("the app's sync counts a try only when it reached the server, never when the page is going away", async () => {
    const s = server();
    await saveTask();
    await queued(s, ['task', NEW_TASK, 'تُعدّ محاولاتها']);
    const tries = async (): Promise<number> => (await stored())[0]?.tries ?? 0;
    for (let i = 0; i < 3; i++) await flushAll(true).catch(() => undefined); // hidden, pagehide
    expect(await tries()).toBe(0);
    await flushAll(false).catch(() => undefined); // the outbox did not get through: not a sync
    expect(await tries()).toBe(0);
    s.state.down = true;
    await flushAll(false).catch(() => undefined); // no connection: not a sync
    expect(await tries()).toBe(0);
  });

  it("the app's sync that got through, the server taking its batch with a 200, counts one try", async () => {
    const s = server();
    s.state.events = () => json({ accepted: 1, duplicates: 0 });
    await queued(s, ['task', NEW_TASK, 'مهمتها في الحجز وتُعدّ']);
    // the task waits in the quarantine (it can still be sent again), so the note's 404 is a wait, not gone
    const db = await openDb();
    await db.put('quarantine', {
      id: 'held-task',
      type: 'task_saved',
      payload: { task_id: NEW_TASK, title: 'مهمة', goal_ref: null, due_day: null, note: '', done: false, archived: false },
      errors: [],
      quarantined_at: '2026-12-14T06:00:00.000Z',
    } as never);
    await enqueue('habit_logged', { habit_code: HABIT, status: 'done' }); // what the sync sends
    expect((await stored())[0]?.tries ?? 0).toBe(0);
    await flushAll(false);
    expect(s.of('POST', '/v1/events')).toHaveLength(1);
    expect(await listPending()).toEqual([]); // the batch was taken
    expect((await stored())[0]).toMatchObject({ tries: 1 });
    expect(await reasonOf('مهمتها في الحجز وتُعدّ')).toBeUndefined();
  });
});

describe('the order and the end of a run', () => {
  it('an item whose first note waits holds its later notes back, and another item goes on', async () => {
    const s = server();
    s.state.down = true;
    await enqueue('task_saved', { task_id: NEW_TASK, title: 'مهمة', goal_ref: null, due_day: null, note: '', done: false, archived: false });
    await queued(s, ['task', NEW_TASK, 'الأولى'], ['task', NEW_TASK, 'الثانية'], ['habit', HABIT, 'على عادة']);
    const before = s.of('POST', '/v1/notes').length;
    await flushNotes();
    const sent = s.of('POST', '/v1/notes').slice(before).map((c) => c.body?.body);
    expect(sent).toEqual(['الأولى', 'على عادة']); // «الثانية» waits behind «الأولى»
  });

  it.each([429, 500, 503])('a %i stops the run: the notes after it are not tried', async (status) => {
    const s = server();
    await queued(s, ['habit', HABIT, 'أولى'], ['habit', OTHER_HABIT, 'ثانية']);
    s.state.post = () => json({ detail: 'busy' }, status);
    const before = s.of('POST', '/v1/notes').length;
    await flushNotes();
    expect(s.of('POST', '/v1/notes').slice(before)).toHaveLength(1);
    expect(await unsentNotes()).toBe(2); // both wait for the next try
  });
});

describe('a refusal keeps its reason', () => {
  it.each([
    [409, 'item_note_limit', 'item_note_limit'],
    [409, 'note_limit', 'note_limit'],
    [409, 'note_id_taken', 'note_id_taken'],
    [422, undefined, 'invalid'],
  ])('%i %s is refused as %s', async (status, header, reason) => {
    const s = server();
    await queued(s, ['habit', HABIT, 'مرفوضة']);
    s.state.post = () => json({ detail: 'لا' }, status, header ? { 'X-Yawmi-Error': header } : {});
    await flushNotes();
    expect(await reasonOf('مرفوضة')).toBe(reason);
    expect(await unsentNotes()).toBe(0);
  });
});

describe('two tabs of one person', () => {
  it("a note another tab queued is not lost when this tab adds and sends its own", async () => {
    const s = server();
    await queued(s, ['habit', HABIT, 'من هذا التبويب']);
    // the other tab writes its own note to the same database
    await kvSet('notes-pending:0193b000-0000-7000-8000-0000000000bb', {
      id: '0193b000-0000-7000-8000-0000000000bb',
      kind: 'habit',
      item: HABIT,
      body: 'من التبويب الآخر',
      at: new Date().toISOString(),
    });
    s.state.down = true;
    const before = s.of('POST', '/v1/notes').length;
    addNote('habit', HABIT, 'ثانية من هذا التبويب');
    await vi.waitFor(async () => expect((await stored()).map((n) => n.body).sort()).toEqual(['ثانية من هذا التبويب', 'من التبويب الآخر', 'من هذا التبويب'].sort()));
    await vi.waitFor(() => expect(s.of('POST', '/v1/notes').length).toBeGreaterThan(before)); // its own try, offline
    await flushNotes();
    s.state.down = false;
    await flushNotes();
    expect(s.notes.map((n) => n.body).sort()).toEqual(['ثانية من هذا التبويب', 'من التبويب الآخر', 'من هذا التبويب'].sort());
    expect(await stored()).toEqual([]);
  });

  it("the sign-out's count reads the device: a queued note counts, and nothing once it is sent", async () => {
    const s = server();
    expect(await countStoredNotes()).toBe(0);
    await queued(s, ['habit', HABIT, 'تنتظر']);
    expect(await countStoredNotes()).toBe(1);
    await flushNotes();
    expect(await countStoredNotes()).toBe(0);
  });
});
