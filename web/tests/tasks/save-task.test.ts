// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearOutbox, closeDb, listPending } from '../../src/sync/outbox';
import { applyOverlay } from '../../src/tasks/overlay';
import { saveTask, setTaskDone, stateOf, TASK_NOTE_MAX, TASK_TITLE_MAX, TaskInvalid } from '../../src/tasks/save-task';
import { serverTask, uuid } from './fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
});
afterEach(async () => {
  await clearOutbox().catch(() => undefined);
  closeDb();
});

describe('saveTask: one task_saved with the full state', () => {
  it('a new task: exactly one event, a uuidv7 id, done and archived false, nothing else missing', async () => {
    const { id } = await saveTask({ title: '  مهمة تجريبية ', due_day: '2026-12-01', goal_ref: null, note: null });
    expect(id).toMatch(UUID_V7);
    const events = await listPending();
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('task_saved');
    expect(events[0]?.payload).toEqual({
      task_id: id,
      title: 'مهمة تجريبية',
      goal_ref: null,
      due_day: '2026-12-01',
      note: null,
      done: false,
      archived: false,
    });
  });

  it('an empty note is sent as null, a note is trimmed', async () => {
    await saveTask({ title: 'أ', due_day: null, goal_ref: null, note: '   ' });
    await saveTask({ title: 'ب', due_day: null, goal_ref: null, note: ' ملاحظة ' });
    const notes = (await listPending()).map((e) => (e.payload as { note: unknown }).note);
    expect(notes).toEqual([null, 'ملاحظة']);
  });

  it('editing a done task sends done:true (an edit never unticks)', async () => {
    const row = serverTask({ n: 1, title: 'منجزة', done_at: '2026-11-30T09:00:00Z', due_day: '2026-11-30' });
    const [item] = applyOverlay([row], []);
    await saveTask({ ...stateOf(item!), title: 'منجزة بعد التعديل' });
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ task_id: row.id, title: 'منجزة بعد التعديل', done: true, archived: false });
  });

  it('archiving sends archived:true with the rest of the state', async () => {
    const [item] = applyOverlay([serverTask({ n: 2, due_day: '2026-12-02', goal_ref: 'G-00000001', note: 'ن' })], []);
    await saveTask({ ...stateOf(item!), archived: true });
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ archived: true, done: false, due_day: '2026-12-02', goal_ref: 'G-00000001', note: 'ن' });
  });

  it('refuses an existing task that does not say done and archived', async () => {
    const partial = { id: uuid(5), title: 'أ', due_day: null, goal_ref: null, note: null } as unknown as Parameters<typeof saveTask>[0];
    await expect(saveTask(partial)).rejects.toThrow(TypeError);
    expect(await listPending()).toHaveLength(0);
  });

  it.each([
    ['an empty title', { title: '' }, 'العنوان فارغ'],
    ['a blank title', { title: '   ' }, 'العنوان فارغ'],
    ['a title over 200 characters', { title: 'ا'.repeat(TASK_TITLE_MAX + 1) }, '200'],
    ['a note over 500 characters', { title: 'أ', note: 'ا'.repeat(TASK_NOTE_MAX + 1) }, '500'],
  ])('rejects %s before anything is queued, with an Arabic sentence', async (_name, over, word) => {
    const error = await saveTask({ due_day: null, goal_ref: null, note: null, ...over }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TaskInvalid);
    expect((error as Error).message).toContain(word);
    expect((error as Error).message).toMatch(/[؀-ۿ]/);
    expect(await listPending()).toHaveLength(0);
  });

  it('accepts the limits themselves', async () => {
    await saveTask({ title: 'ا'.repeat(TASK_TITLE_MAX), due_day: null, goal_ref: null, note: 'ا'.repeat(TASK_NOTE_MAX) });
    expect(await listPending()).toHaveLength(1);
  });
});

describe('setTaskDone: a tick is a goal_task_set, unless a save of the task is still queued', () => {
  it('a task the server has: one goal_task_set', async () => {
    const [item] = applyOverlay([serverTask({ n: 3 })], []);
    await setTaskDone(item!, true);
    const events = await listPending();
    expect(events.map((e) => e.type)).toEqual(['goal_task_set']);
    expect(events[0]?.payload).toEqual({ task_id: item!.id, done: true });
  });

  it('a task whose creation is still queued: a task_saved with done:true, never a goal_task_set (the server applies ticks before saves)', async () => {
    const { id } = await saveTask({ title: 'جديدة', due_day: '2026-12-01', goal_ref: null, note: null });
    const [item] = applyOverlay([], await listPending());
    expect(item).toMatchObject({ id, pendingSave: true });
    await setTaskDone(item!, true);
    const events = await listPending();
    expect(events.map((e) => e.type)).toEqual(['task_saved', 'task_saved']);
    expect(events[1]?.payload).toMatchObject({ task_id: id, title: 'جديدة', due_day: '2026-12-01', done: true, archived: false });
  });

  it('a task with a queued edit: the tick is a task_saved too, so the batch cannot lose the edit', async () => {
    const row = serverTask({ n: 4, title: 'قبل' });
    const [first] = applyOverlay([row], []);
    await saveTask({ ...stateOf(first!), title: 'بعد' });
    const [edited] = applyOverlay([row], await listPending());
    await setTaskDone(edited!, true);
    const events = await listPending();
    expect(events.map((e) => e.type)).toEqual(['task_saved', 'task_saved']);
    expect(events[1]?.payload).toMatchObject({ title: 'بعد', done: true });
  });

  it('an untick of a task the server has is a goal_task_set with done:false', async () => {
    const [item] = applyOverlay([serverTask({ n: 5, done_at: '2026-11-30T09:00:00Z' })], []);
    await setTaskDone(item!, false);
    const [event] = await listPending();
    expect(event).toMatchObject({ type: 'goal_task_set', payload: { done: false } });
  });
});

describe('saveTask: the time and the alerts of a task (V2-P10)', () => {
  it('a timed task carries its time and alerts', async () => {
    await saveTask({ title: 'تقرير', due_day: '2026-12-01', goal_ref: null, note: null, due_time: '09:30', alert_minutes: [60, 0] });
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ due_day: '2026-12-01', due_time: '09:30', alert_minutes: [60, 0] });
  });

  it('a task without a day never sends a time or an alert (the server refuses a time without a day)', async () => {
    const row = serverTask({ n: 1, title: 'موقوتة', due_day: '2026-11-30' });
    const [item] = applyOverlay([{ ...row, due_time: '08:00', alert_minutes: [15] }], []);
    await saveTask({ ...stateOf(item!), due_day: null });
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ due_day: null, due_time: null, alert_minutes: [] });
  });

  it('an edit keeps the time and the alerts it does not change', async () => {
    const row = serverTask({ n: 2, title: 'موقوتة', due_day: '2026-11-30' });
    const [item] = applyOverlay([{ ...row, due_time: '08:00', alert_minutes: [15] }], []);
    await saveTask({ ...stateOf(item!), title: 'بعنوان جديد' });
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ title: 'بعنوان جديد', due_time: '08:00', alert_minutes: [15] });
  });

  it('a queued save is laid over the row as the server will store it', async () => {
    const row = { ...serverTask({ n: 3, title: 'موقوتة', due_day: '2026-11-30' }), due_time: '08:00', alert_minutes: [15] };
    const keep = { id: 'e1', type: 'task_saved', occurred_at: '2026-11-30T05:00:00Z', payload: { task_id: row.id, title: 'أ', due_day: '2026-12-02', done: false } };
    const clear = { ...keep, id: 'e2', payload: { ...keep.payload, due_day: null, due_time: '08:00' } };
    expect(applyOverlay([row], [keep] as never)[0]).toMatchObject({ due_day: '2026-12-02', due_time: '08:00', alert_minutes: [15] });
    expect(applyOverlay([row], [clear] as never)[0]).toMatchObject({ due_day: null, due_time: null, alert_minutes: [] });
  });
});
