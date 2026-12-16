// @vitest-environment happy-dom
// V2-P7 (D-158 م4): the notes thread of a task or a habit. Empty, a note added and read back from the server,
// a note added without a connection (kept on the device, sent when the connection returns, with the same id),
// and a change of person (the notes in memory are gone; the device list stays in the first person's database).
// Real IndexedDB and real scope; the server is a stub.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { addNote, flushNotes, restorePending, unsentNotes } from '../../src/notes-thread/data';
import { NotesThread } from '../../src/notes-thread/NotesThread';
import { closeDb } from '../../src/sync/outbox';
import { installFlushTriggers } from '../../src/sync/triggers';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';
import { kvSet } from '../../src/data/cache';
import { HABIT, json, server, stored, storedIn } from './harness';

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

function write(text: string): void {
  fireEvent.input(screen.getByLabelText('ملاحظة جديدة في السلسلة'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'إضافة الملاحظة' }));
}

describe('the notes thread', () => {
  it('an item without notes says so', async () => {
    server();
    render(<NotesThread kind="habit" item={HABIT} />);
    expect(await screen.findByText('لا ملاحظات بعد.')).toBeTruthy();
  });

  it('the notes already written when a day was logged stay, above the thread', async () => {
    server();
    render(
      <NotesThread
        kind="habit"
        item={HABIT}
        pinned={[
          { day: '2026-11-09', text: 'قبل النوم بنصف ساعة' },
          { day: '2026-11-10', text: '' },
        ]}
      />,
    );
    const pinned = await screen.findByRole('list', { name: 'ملاحظات الإكمال' });
    expect(pinned.textContent).toContain('قبل النوم بنصف ساعة');
    expect(pinned.textContent).toContain('9');
    expect(pinned.querySelectorAll('li')).toHaveLength(1); // a blank note is not a note
    expect(await screen.findByText('لا ملاحظات بعد.')).toBeTruthy(); // the thread itself is still empty
  });

  it('a note is sent with its own id and shows from the server', async () => {
    const s = server();
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    write('قرأت عشر صفحات');
    await waitFor(() => expect(s.notes).toHaveLength(1));
    expect(s.notes[0]).toMatchObject({ kind: 'habit', item: HABIT, body: 'قرأت عشر صفحات' });
    expect(s.notes[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText('قرأت عشر صفحات')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/تُرسل عند الاتصال/)).toBeNull());
    expect(await stored()).toEqual([]);
  });

  it('two quick taps on «إضافة الملاحظة» keep one note, not two', async () => {
    server().state.down = true;
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText(/لا ملاحظات بعد|يحتاج اتصالاً/);
    const field = screen.getByLabelText('ملاحظة جديدة في السلسلة') as HTMLTextAreaElement;
    fireEvent.input(field, { target: { value: 'مرة واحدة' } });
    const submit = screen.getByRole('button', { name: 'إضافة الملاحظة' });
    fireEvent.click(submit);
    fireEvent.click(submit); // before the first write ends
    await waitFor(() => expect(field.value).toBe(''));
    await new Promise((settle) => setTimeout(settle, 50)); // any second write would have ended by now
    expect((await stored()).map((n) => n.body)).toEqual(['مرة واحدة']);
    expect(screen.getAllByText('مرة واحدة')).toHaveLength(1);
  });

  it('text typed while a note is being kept stays in the field', async () => {
    server().state.down = true;
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText(/لا ملاحظات بعد|يحتاج اتصالاً/);
    const field = screen.getByLabelText('ملاحظة جديدة في السلسلة') as HTMLTextAreaElement;
    fireEvent.input(field, { target: { value: 'الأولى' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة الملاحظة' }));
    fireEvent.input(field, { target: { value: 'الثانية تُكتب' } }); // before the write ends
    await waitFor(async () => expect((await stored()).map((n) => n.body)).toEqual(['الأولى']));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(field.value).toBe('الثانية تُكتب');
  });

  it('a blank note is not added', async () => {
    const s = server();
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    write('   ');
    expect(await screen.findByText('الملاحظة فارغة.')).toBeTruthy();
    expect(s.of('POST', '/v1/notes')).toHaveLength(0);
  });

  it('without a connection the note stays on the device and is sent, once, when the connection returns', async () => {
    const s = server();
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    s.state.down = true;
    write('بلا اتصال');
    expect(await screen.findByText('بلا اتصال')).toBeTruthy();
    expect(screen.getByText(/تُرسل عند الاتصال/)).toBeTruthy();
    await waitFor(async () => expect(await stored()).toHaveLength(1));
    const kept = (await stored())[0];
    expect(s.notes).toHaveLength(0);

    s.state.down = false;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(s.notes).toHaveLength(1));
    expect(s.notes[0]?.id).toBe(kept?.id);
    await waitFor(() => expect(screen.queryByText(/تُرسل عند الاتصال/)).toBeNull());
    expect(await screen.findByText('بلا اتصال')).toBeTruthy();
    expect(await stored()).toEqual([]);
  });

  it("a change of person takes the first person's unsent notes off the screen and keeps them in that person's database", async () => {
    const s = server();
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    s.state.down = true;
    write('خاصة بالأول');
    await screen.findByText('خاصة بالأول');
    await waitFor(async () => expect(await stored()).toHaveLength(1));

    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });
    await waitFor(() => expect(screen.queryByText('خاصة بالأول')).toBeNull());
    expect(await stored()).toEqual([]);
    expect((await storedIn(USER_A)).map((n) => n.body)).toEqual(['خاصة بالأول']);
    expect(s.notes).toHaveLength(0);
  });

  it("a note written offline is sent by the app's own sync after its page is gone, and only once", async () => {
    const s = server();
    const view = render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    s.state.down = true;
    write('كُتبت ثم غادرت الصفحة');
    await waitFor(async () => expect(await stored()).toHaveLength(1));
    const kept = (await stored())[0];
    view.unmount(); // the thread is no longer on screen

    s.state.down = false;
    const triedOffline = s.of('POST', '/v1/notes').length; // the tries made without a connection
    const stop = installFlushTriggers(); // the app's sync: at start, and on every return of the connection
    try {
      await waitFor(() => expect(s.notes).toHaveLength(1));
      expect(s.notes[0]?.id).toBe(kept?.id);
      await waitFor(async () => expect(await stored()).toEqual([]));
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(s.of('POST', '/v1/notes')).toHaveLength(triedOffline + 1); // sent once, not again on `online`
    } finally {
      stop();
    }
  });

  it("the app's sync never sends one person's unsent notes as another; they go with their own person later", async () => {
    const s = server();
    const auth = (): string[] => s.of('POST', '/v1/notes').map((c) => c.auth);
    s.state.down = true;
    addNote('habit', HABIT, 'للأول وحده');
    await waitFor(async () => expect(await stored()).toHaveLength(1));
    const offline = auth().length; // the tries made while offline

    s.state.down = false;
    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });
    const stop = installFlushTriggers();
    try {
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(s.notes).toHaveLength(0);
      expect(auth().slice(offline)).toEqual([]);

      await act(async () => {
        setCurrentUser(USER_A);
        setAccessToken(tokenFor(USER_A));
      });
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await waitFor(() => expect(s.notes.map((n) => n.body)).toEqual(['للأول وحده']));
      expect(auth().slice(offline)).toEqual([`Bearer ${tokenFor(USER_A)}`]);
    } finally {
      stop();
    }
  });

  it('a send started for one person that resumes after a change of person sends nothing as the first person', async () => {
    const s = server();
    const auth = (): string[] => s.of('POST', '/v1/notes').map((c) => c.auth);
    await restorePending(); // the first person's queue is read (empty)

    const started = flushNotes(); // waits on its read of the queue
    setCurrentUser(USER_B);
    setAccessToken(tokenFor(USER_B));
    addNote('habit', HABIT, 'للثاني'); // the second person's note, in memory before the first send resumes
    await started;
    await waitFor(() => expect(s.notes.map((n) => n.body)).toEqual(['للثاني']));
    // the second person's own send is the only try: the first person's run stopped at the change
    expect(auth()).toEqual([`Bearer ${tokenFor(USER_B)}`]);
  });

  it('a count of the notes not sent, started for one person, says nothing of the next person', async () => {
    server().state.down = true;
    const counting = unsentNotes(); // starts reading the first person's queue (empty)
    setCurrentUser(USER_B);
    setAccessToken(tokenFor(USER_B));
    addNote('habit', HABIT, 'للثاني'); // the second person's note, in memory before the count resumes
    expect(await counting).toBe(0);
    expect(await unsentNotes()).toBe(1); // the second person's own count
  });
});

const ONE = '0193c000-0000-7000-8000-000000000001';
const TWO = '0193c000-0000-7000-8000-000000000002';
/** The row of a note by its id (its text is a field while it is edited). */
const rowOf = (id: string): HTMLElement => {
  const li = document.querySelector<HTMLElement>(`[data-note="${id}"]`);
  if (!li) throw new Error(`no row for ${id}`);
  return li;
};
const button = (row: HTMLElement, name: RegExp): HTMLElement => within(row).getByRole('button', { name });

describe('the notes thread: what each answer says, and where the focus goes', () => {
  it('a note the server refused says why, is not counted as waiting, and can be removed from the device', async () => {
    server();
    await kvSet(`notes-pending:${ONE}`, { id: ONE, kind: 'habit', item: HABIT, body: 'فوق الحد', at: '2026-12-14T06:00:00.000Z', refused: 'note_limit' });
    render(<NotesThread kind="habit" item={HABIT} />);
    const row = (await screen.findByText('فوق الحد')).closest('li') as HTMLElement;
    expect(row.textContent).toContain('لم تُرسل: بلغت ملاحظات الحساب كلها حدّها.');
    expect(row.textContent).not.toContain('تُرسل عند الاتصال');
    fireEvent.click(button(row, /^إزالة من الجهاز/));
    await waitFor(() => expect(screen.queryByText('فوق الحد')).toBeNull());
    expect(await stored()).toEqual([]);
  });

  it('an edit after its 24 hours says the edit time is over; a note gone meanwhile says so', async () => {
    const s = server();
    s.notes.push({ id: ONE, kind: 'habit', item: HABIT, body: 'الأولى' }, { id: TWO, kind: 'habit', item: HABIT, body: 'الثانية' });
    s.state.patch = (_body, id) => (id === ONE ? json({ detail: 'انتهت' }, 409) : json({ detail: 'غير موجودة' }, 404));
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('الأولى');
    for (const [id, said] of [
      [ONE, 'انتهت مدة التعديل'],
      [TWO, 'الملاحظة لم تعد موجودة.'],
    ] as const) {
      fireEvent.click(button(rowOf(id), /^تعديل/));
      fireEvent.input(within(rowOf(id)).getByLabelText('نص الملاحظة'), { target: { value: 'نص آخر' } });
      fireEvent.click(button(rowOf(id), /^حفظ التعديل/));
      expect((await within(rowOf(id)).findByRole('alert')).textContent).toContain(said);
    }
  });

  it('the same text saved again sends no edit', async () => {
    const s = server();
    s.notes.push({ id: ONE, kind: 'habit', item: HABIT, body: 'كما هي' });
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('كما هي');
    fireEvent.click(button(rowOf(ONE), /^تعديل/));
    fireEvent.click(button(rowOf(ONE), /^حفظ التعديل/));
    await waitFor(() => expect(screen.queryByLabelText('نص الملاحظة')).toBeNull());
    expect(s.calls.filter((c) => c.method === 'PATCH')).toEqual([]);
  });

  it('editing puts the focus in the text and gives it back to «تعديل»; every button names its note', async () => {
    const s = server();
    s.notes.push({ id: ONE, kind: 'habit', item: HABIT, body: 'تُعدّل' });
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('تُعدّل');
    const edit = button(rowOf(ONE), /^تعديل/);
    expect(edit.getAttribute('aria-label')).toMatch(/^تعديل: ملاحظة .*14/);
    expect(button(rowOf(ONE), /^حذف/).getAttribute('aria-label')).toMatch(/^حذف: ملاحظة .*14/);
    fireEvent.click(edit);
    await waitFor(() => expect(document.activeElement).toBe(within(rowOf(ONE)).getByLabelText('نص الملاحظة')));
    fireEvent.click(button(rowOf(ONE), /^إلغاء التعديل/));
    await waitFor(() => expect(document.activeElement).toBe(button(rowOf(ONE), /^تعديل/)));
  });

  it('a delete asks first, «إلغاء» keeps the note and the focus on «حذف»; once deleted the focus goes to the next note', async () => {
    const s = server();
    s.notes.push({ id: ONE, kind: 'habit', item: HABIT, body: 'تُحذف' }, { id: TWO, kind: 'habit', item: HABIT, body: 'تبقى' });
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('تُحذف');
    fireEvent.click(button(rowOf(ONE), /^حذف/));
    await waitFor(() => expect(document.activeElement).toBe(button(rowOf(ONE), /^تأكيد الحذف/)));
    fireEvent.click(button(rowOf(ONE), /^إلغاء الحذف/));
    await waitFor(() => expect(document.activeElement).toBe(button(rowOf(ONE), /^حذف/)));
    expect(s.calls.filter((c) => c.method === 'DELETE')).toEqual([]);

    fireEvent.click(button(rowOf(ONE), /^حذف/));
    fireEvent.click(button(rowOf(ONE), /^تأكيد الحذف/));
    await waitFor(() => expect(screen.queryByText('تُحذف')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button(rowOf(TWO), /^تعديل/)));
    expect(s.notes.map((n) => n.body)).toEqual(['تبقى']);
  });

  it('the last note deleted puts the focus in the field of a new note', async () => {
    const s = server();
    s.notes.push({ id: ONE, kind: 'habit', item: HABIT, body: 'الوحيدة' });
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('الوحيدة');
    fireEvent.click(button(rowOf(ONE), /^حذف/));
    fireEvent.click(button(rowOf(ONE), /^تأكيد الحذف/));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('ملاحظة جديدة في السلسلة')));
  });

  it('without a connection and nothing saved it says so, not «لا ملاحظات بعد»; «إعادة قراءة الملاحظات» reads again', async () => {
    const s = server();
    s.state.down = true;
    render(<NotesThread kind="habit" item={HABIT} />);
    expect(await screen.findByText(/لا نسخة محفوظة من ملاحظات هذا العنصر/)).toBeTruthy();
    expect(screen.queryByText('لا ملاحظات بعد.')).toBeNull();
    s.state.down = false;
    fireEvent.click(screen.getByRole('button', { name: 'إعادة قراءة الملاحظات' }));
    expect(await screen.findByText('لا ملاحظات بعد.')).toBeTruthy();
  });

  it('a read the server failed says so with a retry, and never «لا ملاحظات بعد»', async () => {
    const s = server();
    s.state.get = () => json({ detail: 'خطأ' }, 500);
    render(<NotesThread kind="habit" item={HABIT} />);
    expect(await screen.findByText('تعذّرت قراءة الملاحظات.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة قراءة الملاحظات' })).toBeTruthy();
    expect(screen.queryByText('لا ملاحظات بعد.')).toBeNull();
  });
});

