// @vitest-environment happy-dom
// V2-P7: what the notes queue does when this device fails it. A note whose local write fails is not lost: it
// stays on screen, said, the field keeps its text, and adding it again writes the same note (not a second one).
// An outbox that cannot be read at the start of a run counts every task as on its way: a 404 then waits.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { kvSet } from '../../src/data/cache';
import { flushStoredNotes } from '../../src/notes-thread/stored';
import { NotesThread } from '../../src/notes-thread/NotesThread';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';
import { HABIT, NEW_TASK, server, stored } from './harness';

const broken = vi.hoisted(() => ({ write: false, outbox: false }));
vi.mock('../../src/data/cache', async (real) => {
  const cache = await real<typeof import('../../src/data/cache')>();
  return {
    ...cache,
    kvSetFor: (key: string, value: unknown, ticket: Parameters<typeof cache.kvSetFor>[2]) =>
      broken.write && key.startsWith('notes-pending:') ? Promise.reject(new Error('QuotaExceededError')) : cache.kvSetFor(key, value, ticket),
  };
});
vi.mock('../../src/sync/outbox', async (real) => {
  const outbox = await real<typeof import('../../src/sync/outbox')>();
  return { ...outbox, listPending: () => (broken.outbox ? Promise.reject(new Error('blocked')) : outbox.listPending()) };
});

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  broken.write = false;
  broken.outbox = false;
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
});
