import { describe, expect, it } from 'vitest';

import { applyOverlay } from '../../src/tasks/overlay';
import { saved, serverTask, tick, uuid } from './fixtures';

describe('applyOverlay: the outbox laid over the server rows, in the order it was queued', () => {
  it('a server task still open + a queued tick: done and waiting', () => {
    const row = serverTask({ n: 1, due_day: '2026-12-01' });
    const [out] = applyOverlay([row], [tick(row.id, true, '2026-12-01T10:00:00Z')]);
    expect(out).toMatchObject({ id: row.id, done: true, pending: true, done_at: '2026-12-01T10:00:00.000Z' });
  });

  it('with nothing queued a row is not waiting', () => {
    const [out] = applyOverlay([serverTask({ n: 1 })], []);
    expect(out).toMatchObject({ pending: false, pendingSave: false, done: false });
  });

  it('a queued task_saved for a new id adds a row, waiting', () => {
    const id = uuid(900);
    const out = applyOverlay([], [saved(id, { title: 'جديدة', due_day: '2026-12-02', goal_ref: 'G-00000001', note: 'ملاحظة' })]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id,
      title: 'جديدة',
      due_day: '2026-12-02',
      goal_ref: 'G-00000001',
      note: 'ملاحظة',
      done: false,
      pending: true,
      pendingSave: true,
    });
  });

  it('a tick and then an edit that carries done:true: still done, with the new title', () => {
    const row = serverTask({ n: 2, title: 'قديم' });
    const out = applyOverlay([row], [tick(row.id, true), saved(row.id, { title: 'جديد', done: true })]);
    expect(out[0]).toMatchObject({ title: 'جديد', done: true, pending: true });
  });

  it('a queued task_saved with archived:true hides the row', () => {
    const row = serverTask({ n: 3 });
    expect(applyOverlay([row], [saved(row.id, { archived: true })])).toEqual([]);
  });

  it('a later event wins over an earlier one for the same task', () => {
    const row = serverTask({ n: 4 });
    const out = applyOverlay([row], [tick(row.id, true), tick(row.id, false)]);
    expect(out[0]).toMatchObject({ done: false, done_at: null, pending: true });
  });

  it('a tick for a task that is on no list changes nothing', () => {
    expect(applyOverlay([], [tick(uuid(777), true)])).toEqual([]);
  });

  it('a task_saved replaces title, day, goal, note, done and archived, and clears what it sends as null', () => {
    const row = serverTask({ n: 5, title: 'أ', due_day: '2026-12-01', goal_ref: 'G-1', note: 'ن' });
    const [out] = applyOverlay([row], [saved(row.id, { title: 'ب', due_day: null, goal_ref: null, note: null, done: false })]);
    expect(out).toMatchObject({ title: 'ب', due_day: null, goal_ref: null, note: null, done: false });
  });

  it('ignores events of other types and payloads of another shape', () => {
    const row = serverTask({ n: 6 });
    const stray = { ...tick(row.id, true), type: 'mood_logged' as const };
    const broken = { ...saved(row.id), payload: { task_id: row.id, title: 7 } };
    expect(applyOverlay([row], [stray, broken])[0]).toMatchObject({ done: false, pending: false });
  });

  it('keeps the position of the server row, and puts a new one last', () => {
    const row = serverTask({ n: 7, position: 3 });
    const out = applyOverlay([row], [saved(uuid(901), { title: 'ج' })]);
    expect(out.map((t) => t.position)).toEqual([3, Number.MAX_SAFE_INTEGER]);
  });
});
