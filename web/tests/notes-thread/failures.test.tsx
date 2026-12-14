// @vitest-environment happy-dom
// V2-P7: what the notes queue does when this device fails it. A note whose local write fails is not lost: it
// stays on screen, said, the field keeps its text, and adding it again writes the same note (not a second one).
// An outbox that cannot be read at the start of a run counts every task as on its way: a 404 then waits.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { kvSet } from '../../src/data/cache';
import { flushStoredNotes } from '../../src/notes-thread/stored';
import { NotesThread } from '../../src/notes-thread/NotesThread';
import { closeDb, listPending, openDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';
import { HABIT, NEW_TASK, server, stored } from './harness';

const broken = vi.hoisted(() => ({ write: false, outbox: false, requeue: undefined as string | undefined }));
vi.mock('../../src/sync/outbox', async (real) => {
  const outbox = await real<typeof import('../../src/sync/outbox')>();
  // `broken.requeue`: the first read of the events on their way also starts a retry that moves that task from
  // the quarantine back to the outbox, as a tap on «إعادة المحاولة» would while a run of the notes begins
  const racing = <T,>(read: () => Promise<T>) => (): Promise<T> => {
    const reading = read();
    const id = broken.requeue;
    broken.requeue = undefined;
    if (id !== undefined) void outbox.requeue(id);
    return reading;
  };
  return {
    ...outbox,
    // `broken.write`: the device refuses to keep a note (a full quota); since V2-F7 a note is kept through
    // `keepUnsent`, which reads the cut of a revoked session in the transaction of the write
    keepUnsent: (key: string, ...rest: [unknown, number, () => boolean]) =>
      broken.write && key.startsWith('notes-pending:') ? Promise.reject(new Error('QuotaExceededError')) : outbox.keepUnsent(key, ...rest),
    listPending: racing(() => (broken.outbox ? Promise.reject(new Error('blocked')) : outbox.listPending())),
    listUnsent: racing(() => (broken.outbox ? Promise.reject(new Error('blocked')) : outbox.listUnsent())),
  };
});

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  broken.write = false;
  broken.outbox = false;
  broken.requeue = undefined;
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

describe('when this device fails the notes queue', () => {
  it('a note the device could not keep stays on screen, said, with its text in the field; adding again keeps that same note', async () => {
    server().state.down = true;
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText(/لا ملاحظات بعد|يحتاج اتصالاً/);
    broken.write = true;
    const field = screen.getByLabelText('ملاحظة جديدة في السلسلة') as HTMLTextAreaElement;
    fireEvent.input(field, { target: { value: 'لم تُحفظ' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة الملاحظة' }));
    expect(await screen.findByText(/تعذّر حفظ الملاحظة على هذا الجهاز/)).toBeTruthy();
    expect(field.value).toBe('لم تُحفظ');
    expect(screen.getByText(/لم تُحفظ على هذا الجهاز/)).toBeTruthy();
    expect(await stored()).toEqual([]);

    broken.write = false;
    fireEvent.click(screen.getByRole('button', { name: 'إضافة الملاحظة' }));
    await waitFor(async () => expect((await stored()).map((n) => n.body)).toEqual(['لم تُحفظ']));
    await waitFor(() => expect(field.value).toBe(''));
    expect(screen.getAllByText('لم تُحفظ')).toHaveLength(1); // one note, not two
  });

  it('an outbox that cannot be read at the start of a run: a 404 waits, never gone', async () => {
    server();
    await kvSet(`notes-pending:0193e000-0000-7000-8000-0000000000aa`, { id: '0193e000-0000-7000-8000-0000000000aa', kind: 'task', item: NEW_TASK, body: 'تنتظر', at: new Date().toISOString() });
    broken.outbox = true;
    await flushStoredNotes(true);
    const [note] = await stored();
    expect(note?.refused).toBeUndefined();
  });
  it('a task moved from the quarantine back to the outbox as a run begins is still on its way: its 404 waits', async () => {
    server();
    const event = { id: '0193e000-0000-7000-8000-0000000000ee', type: 'task_saved', occurred_at: new Date().toISOString(), payload: { task_id: NEW_TASK } };
    await (await openDb()).put('quarantine', { ...event, errors: [], quarantined_at: new Date().toISOString() } as never);
    await kvSet(`notes-pending:0193e000-0000-7000-8000-0000000000ab`, { id: '0193e000-0000-7000-8000-0000000000ab', kind: 'task', item: NEW_TASK, body: 'تنتظر مهمتها', at: new Date().toISOString() });
    broken.requeue = event.id;
    await flushStoredNotes(true);
    expect((await listPending()).map((e) => e.id)).toEqual([event.id]); // the retry did move it
    const [note] = await stored();
    expect(note?.refused).toBeUndefined();
    expect(note?.tries).toBe(1);
  });

  it('a note the device could not keep, whose text then changed, can be removed and is not retried', async () => {
    server().state.down = true;
    const every = vi.spyOn(globalThis, 'setInterval');
    const stop = vi.spyOn(globalThis, 'clearInterval');
    const retries = (): unknown[] => {
      const stopped = new Set(stop.mock.calls.map(([timer]) => timer));
      return every.mock.calls.flatMap(([, ms], at) => (ms === 5000 ? [every.mock.results[at]?.value] : [])).filter((timer) => !stopped.has(timer));
    };
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText(/لا ملاحظات بعد|يحتاج اتصالاً/);
    broken.write = true;
    const field = screen.getByLabelText('ملاحظة جديدة في السلسلة') as HTMLTextAreaElement;
    fireEvent.input(field, { target: { value: 'قديمة' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة الملاحظة' }));
    expect(await screen.findByText(/لم تُحفظ على هذا الجهاز/)).toBeTruthy();
    fireEvent.input(field, { target: { value: 'نص آخر' } });
    await waitFor(() => expect(retries()).toHaveLength(0)); // nothing on the device to retry: no retry runs
    const row = screen.getByText('قديمة').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: /^إزالة من الجهاز/ }));
    await waitFor(() => expect(screen.queryByText('قديمة')).toBeNull());
    expect(field.value).toBe('نص آخر');
    every.mockRestore();
    stop.mockRestore();
  });
});
