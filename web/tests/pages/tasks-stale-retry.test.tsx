// @vitest-environment happy-dom
// V3-03 review, round 2: a failed reading never passes for a fresh one. On a fresh visit that gets HTTP 500 the page shows the
// copy saved on this device under the dated banner; «إعادة المحاولة» stays in the page, and keeps the focus, while the request
// runs; when the answer comes the banner goes and the focus is on the heading of the content. `fresh` (what the stars of the
// side panel are reconciled against) is true only after a reading that succeeded, and not while a retry follows a failure.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import TasksPage from '../../src/pages/tasks';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { useTasks, type UseTasks } from '../../src/tasks/useTasks';
import { goals as plan } from '../helpers/goals-fixtures';
import { type GoalTaskOut, serverTask } from '../tasks/fixtures';

const clock = vi.hoisted(() => ({ day: '2026-12-01' }));
vi.mock('../../src/lib/today', async (original) => {
  const real = await original<typeof import('../../src/lib/today')>();
  return { ...real, userToday: (at?: Date) => (at === undefined ? clock.day : real.userToday(at)), onDayChange: () => () => undefined };
});
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const SAVED = [serverTask({ n: 1, title: 'تقرير الأسبوع', due_day: '2026-12-01' }), serverTask({ n: 2, title: 'شراء هدية', due_day: '2026-12-01' })];
const FRESH: GoalTaskOut[] = [serverTask({ n: 3, title: 'مهمة جديدة من الخادم', due_day: '2026-12-01' })];

let mode: 'ok' | 'error' | 'held' = 'ok';
let release: (() => void) | null = null;
let served: GoalTaskOut[] = FRESH;
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  clock.day = '2026-12-01';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T08:00:00Z'));
  mode = 'ok';
  release = null;
  served = FRESH;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL((input as Request).url);
      if (url.pathname === '/v1/tasks') {
        if (mode === 'held') await new Promise<void>((resolve) => (release = resolve));
        if (mode === 'error') return json({ detail: 'خطأ' }, 500);
        return json({ items: served });
      }
      if (url.pathname === '/v1/goals') return json(plan());
      return json({ detail: 'غير موجود' }, 404);
    }),
  );
});

afterEach(async () => {
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe('the tasks page: a fresh visit that gets HTTP 500, then Retry', () => {
  it('shows the saved copy under the dated banner; Retry stays and keeps the focus while it runs; the answer replaces the copy and the focus goes to the heading', async () => {
    await writeCache('tasks:all', SAVED, scopeTicket());
    mode = 'error';
    history.replaceState(null, '', '/tasks');
    render(
      <LocationProvider>
        <TasksPage />
      </LocationProvider>,
    );
    const banner = await screen.findByText(/تعذّر تحديث المهام الآن/, undefined, { timeout: 8000 });
    expect(banner.closest('[role="alert"]')).not.toBeNull();
    // 08:00 UTC (the instant the copy was saved) is 11:00 in the person's zone
    expect(banner.closest('[role="alert"]')?.textContent).toContain('آخر نسخة 11:00');
    expect(document.querySelectorAll('.task-row .task-title')).toHaveLength(2);

    const retry = screen.getByRole('button', { name: 'إعادة المحاولة' });
    retry.focus();
    mode = 'held';
    fireEvent.click(retry);
    await waitFor(() => expect(release).not.toBeNull());
    // the request is out: the banner, the copy and the same button are all still there, and the focus is on it
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBe(retry);
    expect(screen.getByText(/تعذّر تحديث المهام الآن/)).toBeTruthy();
    expect(document.querySelectorAll('.task-row .task-title')).toHaveLength(2);
    expect(document.activeElement).toBe(retry);

    mode = 'ok';
    await act(async () => {
      release?.();
    });
    await waitFor(() => expect(screen.queryByText(/تعذّر تحديث المهام الآن/)).toBeNull());
    expect([...document.querySelectorAll('.task-row .task-title')].map((b) => b.textContent)).toEqual(['مهمة جديدة من الخادم']);
    await waitFor(() => expect(document.activeElement?.tagName).toMatch(/^H[1-4]$/));
    expect(document.activeElement).not.toBe(document.body);
  }, 20_000);
});

describe('useTasks: `fresh` and `failed` through a failure and its retry', () => {
  let latest: UseTasks | null = null;
  function Probe() {
    latest = useTasks();
    return null;
  }

  it('is not fresh on a saved copy, not fresh while the retry of a failure runs, fresh only after a reading that succeeded', async () => {
    mode = 'ok';
    render(<Probe />);
    await waitFor(() => expect(latest?.state).toBe('ready'));
    expect(latest?.fresh).toBe(true);
    expect(latest?.failed).toBe(false);

    mode = 'error';
    await act(async () => latest?.reload());
    await waitFor(() => expect(latest?.failed).toBe(true));
    expect(latest?.state).toBe('error');
    expect(latest?.stale).toBe(true);
    expect(latest?.fresh).toBe(false);
    expect(latest?.items.map((t) => t.title)).toEqual(['مهمة جديدة من الخادم']);

    mode = 'held';
    await act(async () => latest?.reload());
    await waitFor(() => expect(release).not.toBeNull());
    // the retry is out: what is shown is still the copy of a failure, not a fresh reading
    expect(latest?.refreshing).toBe(true);
    expect(latest?.failed).toBe(true);
    expect(latest?.fresh).toBe(false);
    expect(latest?.state).toBe('error');

    mode = 'ok';
    served = [serverTask({ n: 9, title: 'بعد النجاح', due_day: '2026-12-01' })];
    await act(async () => {
      release?.();
    });
    await waitFor(() => expect(latest?.fresh).toBe(true));
    expect(latest?.failed).toBe(false);
    expect(latest?.state).toBe('ready');
    expect(latest?.items.map((t) => t.title)).toEqual(['بعد النجاح']);
  }, 20_000);
});
