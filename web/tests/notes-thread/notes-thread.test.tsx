// @vitest-environment happy-dom
// V2-P7 (D-158 م4): the notes thread of a task or a habit. Empty, a note added and read back from the server,
// a note added without a connection (kept on the device, sent when the connection returns, with the same id),
// and a change of person (the notes in memory are gone; the device list stays in the first person's database).
// Real IndexedDB and real scope; the server is a stub.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { api } from '../../src/api/client';
import { kvGet } from '../../src/data/cache';
import { addNote, flushNotes, restorePending, unsentNotes } from '../../src/notes-thread/data';
import { NotesThread } from '../../src/notes-thread/NotesThread';
import { closeDb } from '../../src/sync/outbox';
import { installFlushTriggers } from '../../src/sync/triggers';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { json, stubServer } from '../helpers/ai-fixtures';
import { readNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const HABIT = 'h_read';
/** An item the server does not have (yet): a note on it waits. */
const MISSING = 'h_missing';

type Stored = { id: string; kind: string; item: string; body: string };

/** A server that keeps the notes it takes; `down` makes every request fail as without a connection. */
function server() {
  const notes: Stored[] = [];
  const state = { down: false };
  const out = (n: Stored) => ({
    ...n,
    created_at: '2026-12-14T06:00:00+00:00',
    edited_at: null,
    deleted_at: null,
    editable_until: '2999-12-15T06:00:00+00:00',
  });
  const stub = stubServer({
    'GET /v1/notes': () => (state.down ? Promise.reject(new TypeError('offline')) : json({ items: notes.map(out), next_cursor: null })),
    'POST /v1/notes': (call) => {
      if (state.down) return Promise.reject(new TypeError('offline'));
      const body = call.body as Stored;
      if (body.item === MISSING) return json({ detail: 'العنصر غير موجود' }, 404);
      const known = notes.find((n) => n.id === body.id);
      if (known) return json(out(known), 200);
      notes.push(body);
      return json(out(body), 201);
    },
  });
  return { ...stub, notes, state };
}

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
  fireEvent.input(screen.getByLabelText('ملاحظة جديدة'), { target: { value: text } });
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
    expect(await kvGet('notes-pending')).toEqual([]);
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
    await waitFor(async () => expect(await kvGet('notes-pending')).toHaveLength(1));
    const kept = (await kvGet<Stored[]>('notes-pending'))?.[0];
    expect(s.notes).toHaveLength(0);

    s.state.down = false;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(s.notes).toHaveLength(1));
    expect(s.notes[0]?.id).toBe(kept?.id);
    await waitFor(() => expect(screen.queryByText(/تُرسل عند الاتصال/)).toBeNull());
    expect(await screen.findByText('بلا اتصال')).toBeTruthy();
    expect(await kvGet('notes-pending')).toEqual([]);
  });

  it("a change of person takes the first person's unsent notes off the screen and keeps them in that person's database", async () => {
    const s = server();
    render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    s.state.down = true;
    write('خاصة بالأول');
    await screen.findByText('خاصة بالأول');
    await waitFor(async () => expect(await kvGet('notes-pending')).toHaveLength(1));

    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });
    await waitFor(() => expect(screen.queryByText('خاصة بالأول')).toBeNull());
    expect(await kvGet('notes-pending')).toBeUndefined();
    const inA = (await readNamed(`yawmi-user-${USER_A}`, 'kv', 'notes-pending')) as Stored[] | undefined;
    expect(inA?.map((n) => n.body)).toEqual(['خاصة بالأول']);
    expect(s.notes).toHaveLength(0);
  });

  it("a note written offline is sent by the app's own sync after its page is gone, and only once", async () => {
    const s = server();
    const view = render(<NotesThread kind="habit" item={HABIT} />);
    await screen.findByText('لا ملاحظات بعد.');
    s.state.down = true;
    write('كُتبت ثم غادرت الصفحة');
    await waitFor(async () => expect(await kvGet('notes-pending')).toHaveLength(1));
    const kept = (await kvGet<Stored[]>('notes-pending'))?.[0];
    view.unmount(); // the thread is no longer on screen

    s.state.down = false;
    const triedOffline = s.of('POST', '/v1/notes').length; // the tries made without a connection
    const stop = installFlushTriggers(); // the app's sync: at start, and on every return of the connection
    try {
      await waitFor(() => expect(s.notes).toHaveLength(1));
      expect(s.notes[0]?.id).toBe(kept?.id);
      await waitFor(async () => expect(await kvGet('notes-pending')).toEqual([]));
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
    const auth: string[] = [];
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.method === 'POST' && new URL(request.url, 'http://localhost').pathname === '/v1/notes') {
        auth.push(request.headers.get('Authorization') ?? '');
      }
      return inner(input, init);
    });
    s.state.down = true;
    addNote('habit', HABIT, 'للأول وحده');
    await waitFor(async () => expect(await kvGet('notes-pending')).toHaveLength(1));
    auth.length = 0; // the try made while offline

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
      expect(auth).toEqual([]);

      await act(async () => {
        setCurrentUser(USER_A);
        setAccessToken(tokenFor(USER_A));
      });
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await waitFor(() => expect(s.notes.map((n) => n.body)).toEqual(['للأول وحده']));
      expect(auth).toEqual([`Bearer ${tokenFor(USER_A)}`]);
    } finally {
      stop();
    }
  });

  it('a send started for one person that resumes after a change of person sends nothing as the first person', async () => {
    const s = server();
    const auth: string[] = [];
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.method === 'POST' && new URL(request.url, 'http://localhost').pathname === '/v1/notes') {
        auth.push(request.headers.get('Authorization') ?? '');
      }
      return inner(input, init);
    });
    await restorePending(); // the first person's queue is read (empty)
    const posts = vi.spyOn(api, 'POST');

    const started = flushNotes(); // waits on its read of the queue
    setCurrentUser(USER_B);
    setAccessToken(tokenFor(USER_B));
    addNote('habit', HABIT, 'للثاني'); // the second person's note, in memory before the first send resumes
    await started;
    await waitFor(() => expect(s.notes.map((n) => n.body)).toEqual(['للثاني']));
    // the second person's own send is the only try: the first person's run stopped at the change
    expect(posts.mock.calls.filter((call) => (call as unknown[])[0] === '/v1/notes')).toHaveLength(1);
    expect(auth).toEqual([`Bearer ${tokenFor(USER_B)}`]);
    posts.mockRestore();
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

  it('a note whose item is not on the server yet waits without holding back the others', async () => {
    const s = server();
    s.state.down = true;
    addNote('habit', MISSING, 'تنتظر عنصرها');
    addNote('habit', HABIT, 'تُرسل الآن');
    await waitFor(async () => expect(await kvGet('notes-pending')).toHaveLength(2));
    s.state.down = false;
    await flushNotes();
    expect(s.notes.map((n) => n.body)).toEqual(['تُرسل الآن']);
    const left = await kvGet<Stored[]>('notes-pending');
    expect(left?.map((n) => n.body)).toEqual(['تنتظر عنصرها']);
  });
});
