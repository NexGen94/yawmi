// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, render, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearOutbox, closeDb, listPending } from '../../src/sync/outbox';
import { stateOf } from '../../src/tasks/save-task';
import { pollTimeouts, type UseTasks, useTasks } from '../../src/tasks/useTasks';
import { serverTask } from './fixtures';

// V2-P5 (S1): an event taken back is not an event sent. One reader of the tasks queues a move; another reader,
// drawn while the move waits (the evening's form is drawn anew when it folds), sees it waiting. The first takes the
// move back: the second must not lay it over the tasks as sent (offline, no fresh reading would ever correct it).

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const TODAY = '2026-11-10';
const TOMORROW = '2026-11-11';
const TASK = serverTask({ n: 1, title: 'إرسال الملف', due_day: TODAY });

let online = true;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  online = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (!online) throw new TypeError('Failed to fetch');
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
      if (url.pathname === '/v1/tasks') return json({ items: [TASK] });
      return new Response('{}', { status: 404 });
    }),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearOutbox();
});

function Probe({ into }: { into: (t: UseTasks) => void }) {
  into(useTasks());
  return null;
}

describe('useTasks: an event taken back by one reader is not «sent» for another', () => {
  it('the other reader keeps the task on its day after the take-back, through rounds of the pending poll, offline', async () => {
    const before = pollTimeouts.pendingMs;
    pollTimeouts.pendingMs = 20;
    try {
      let a: UseTasks | undefined;
      let b: UseTasks | undefined;
      render(<Probe into={(t) => (a = t)} />);
      await waitFor(() => expect(a?.items.map((t) => t.due_day)).toEqual([TODAY]));

      const item = a?.items[0];
      if (!a || !item) throw new Error('no task read');
      let eventId = '';
      await act(async () => {
        eventId = (await (a as UseTasks).save({ ...stateOf(item), due_day: TOMORROW })).eventId;
      });
      // another reader comes in while the move waits (the evening folds on closing and its form is drawn anew)
      render(<Probe into={(t) => (b = t)} />);
      await waitFor(() => expect(b?.items.map((t) => t.due_day)).toEqual([TOMORROW]));

      online = false;
      let left: string[] = ['not run'];
      await act(async () => {
        left = await (a as UseTasks).takeBack([eventId]);
      });
      expect(left).toEqual([]);
      expect(await listPending()).toHaveLength(0);

      await act(() => new Promise((r) => setTimeout(r, 200)));
      expect(b?.items.map((t) => t.due_day)).toEqual([TODAY]);
      expect(a.items.map((t) => t.due_day)).toEqual([TODAY]);
    } finally {
      pollTimeouts.pendingMs = before;
    }
  });
});
