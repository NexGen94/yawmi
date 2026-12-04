// @vitest-environment happy-dom
// SEC-7 R3 (the tasks page): «نقل الكل إلى اليوم» queues one `task_saved` per late task in a loop, and «تراجع»
// takes them back and then queues a revert for each one it could not take out of the outbox. A change of
// person in this tab (no `held`) partway through must not put A's remaining tasks, or A's reverts, into B's
// outbox: the action throws to the page's existing `SAVE_FAILED`.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import TasksPage from '../../src/pages/tasks';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser, userDbName } from '../../src/sync/scope';
import { SAVE_FAILED } from '../../src/tasks/words';
import { goals as plan } from '../helpers/goals-fixtures';
import { keysNamed, readNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';
import { type GoalTaskOut, serverTask } from '../tasks/fixtures';

const clock = vi.hoisted(() => ({ day: '2026-12-01' }));
vi.mock('../../src/lib/today', async (original) => {
  const real = await original<typeof import('../../src/lib/today')>();
  return {
    ...real,
    userToday: (at?: Date) => (at === undefined ? clock.day : real.userToday(at)),
    onDayChange: () => () => undefined,
  };
});

let afterSaveTask: (() => void) | undefined;
let afterDiscard: (() => void) | undefined;
let discards = 0;
vi.mock('../../src/tasks/save-task', async (original) => {
  const real = await original<typeof import('../../src/tasks/save-task')>();
  return {
    ...real,
    saveTask: async (...args: Parameters<typeof real.saveTask>) => {
      const result = await real.saveTask(...args);
      const hook = afterSaveTask;
      afterSaveTask = undefined;
      hook?.();
      return result;
    },
  };
});
vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  return {
    ...real,
    scheduleFlush: vi.fn(),
    discard: async (id: string) => {
      const found = await real.discard(id);
      discards += 1;
      const hook = afterDiscard;
      afterDiscard = undefined;
      hook?.();
      return found;
    },
  };
});

const REPORT = serverTask({ n: 1, title: 'تقرير الأسبوع', due_day: '2026-11-28' });
const BUDGET = serverTask({ n: 2, title: 'مراجعة الميزانية', due_day: '2026-11-30' });
const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const becomeB = (): void => {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
};
const note = (): string => document.querySelector('.toast-message')?.textContent ?? '';
async function saved(db: string): Promise<Record<string, unknown>[]> {
  const found = await Promise.all((await keysNamed(db, 'outbox')).map((id) => readNamed<{ type: string; payload: Record<string, unknown> }>(db, 'outbox', id)));
  return found.filter((e) => e?.type === 'task_saved').map((e) => e?.payload ?? {});
}

beforeEach(async () => {
  freshDevice();
  afterSaveTask = afterDiscard = undefined;
  discards = 0;
  clock.day = '2026-12-01';
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T09:00:00Z'));
  const tasks: GoalTaskOut[] = [REPORT, BUDGET];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
      if (url.pathname === '/v1/tasks') return json({ items: tasks });
      if (url.pathname === '/v1/goals') return json(plan());
      return json({ detail: 'غير موجود' }, 404);
    }),
  );
  history.replaceState(null, '', '/tasks');
  render(
    <LocationProvider>
      <TasksPage />
    </LocationProvider>,
  );
  await screen.findByRole('radio', { name: /^اليوم/ });
});
afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const moveAll = (): void => void fireEvent.click(screen.getByRole('button', { name: /نقل الكل إلى اليوم/ }));

describe('«نقل الكل إلى اليوم»', () => {
  it("a change of person in this tab after the first task queues nothing more for B, and the page says it failed", async () => {
    afterSaveTask = becomeB;
    moveAll();
    await waitFor(() => expect(note()).not.toBe(''));

    expect(await saved(B_DB)).toEqual([]);
    expect(await saved(A_DB)).toHaveLength(1);
    expect(note()).toBe(SAVE_FAILED);
  });

  it('control: with A in force both tasks move, the note says so, and «تراجع» takes both moves back', async () => {
    moveAll();
    await waitFor(async () => expect(await saved(A_DB)).toHaveLength(2));
    await waitFor(() => expect(note()).toContain('نُقلت إلى اليوم'));

    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await saved(A_DB)).toHaveLength(0));
  });
});

describe('«تراجع» on the moves', () => {
  it("a change of person partway through the take-back queues none of A's reverts for B", async () => {
    moveAll();
    await waitFor(() => expect(note()).toContain('نُقلت إلى اليوم'));
    afterDiscard = becomeB;
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(discards).toBe(2));
    await waitFor(async () => expect((await keysNamed(B_DB, 'outbox')).length > 0 || note() === SAVE_FAILED).toBe(true));

    expect(await saved(B_DB)).toEqual([]);
    expect(await saved(A_DB)).toHaveLength(1);
    expect(note()).toBe(SAVE_FAILED);
  });
});
