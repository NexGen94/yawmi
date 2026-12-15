// @vitest-environment happy-dom
// V2-P1 (D-158 م1, م6): the quick-action links open the tasks form (`?new=1`, with `&due=today`), and a task
// row carries the favorites star. The harness is the one of tests/pages/tasks.test.tsx.
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setDigits } from '../../src/lib/format';
import TasksPage from '../../src/pages/tasks';
import { getFavorites, restoreFavorites, toggleFavorite } from '../../src/data/favorites';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { goals as plan } from '../helpers/goals-fixtures';
import { USER_A } from '../helpers/tokens';
import { type GoalTaskOut, serverTask } from '../tasks/fixtures';

// The page reads today ONLY from lib/today.ts: this mock sets the day, and an instant given to it still
// goes through the real function (the done day of a task is the day of its instant).
const clock = vi.hoisted(() => ({ day: '2026-12-01' }));
vi.mock('../../src/lib/today', async (original) => {
  const real = await original<typeof import('../../src/lib/today')>();
  return {
    ...real,
    userToday: (at?: Date) => (at === undefined ? clock.day : real.userToday(at)),
    onDayChange: () => () => undefined,
  };
});
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

// Tuesday 2026-12-01. The goals are G-00000001 «الصحة الجسدية» and G-00000002 «الصحة النفسية».
const HEALTH = 'G-00000001';
const MIND = 'G-00000002';
const REPORT = serverTask({ n: 1, title: 'تقرير الأسبوع', due_day: '2026-11-28', goal_ref: HEALTH });
const BUDGET = serverTask({ n: 2, title: 'مراجعة الميزانية', due_day: '2026-11-30' });
const GIFT = serverTask({ n: 3, title: 'شراء هدية', due_day: '2026-12-01' });
const BOOKING = serverTask({ n: 4, title: 'حجز موعد', due_day: '2026-12-01', goal_ref: MIND });
const DESK = serverTask({ n: 5, title: 'ترتيب المكتب', due_day: '2026-12-03' });
const CHAPTER = serverTask({ n: 6, title: 'قراءة فصل', goal_ref: HEALTH, note: 'من الكتاب الأول' });
const LETTER = serverTask({ n: 7, title: 'كتابة الرسالة', due_day: '2026-11-29', done_at: '2026-11-30T09:00:00Z' });
const OLD = serverTask({ n: 8, title: 'مهمة قديمة', done_at: '2026-10-01T09:00:00Z' });
const TASKS: GoalTaskOut[] = [REPORT, BUDGET, GIFT, BOOKING, DESK, CHAPTER, LETTER, OLD];

let fetchMock: ReturnType<typeof vi.fn>;
let served: GoalTaskOut[];
let mode: 'ok' | 'network' | 'error' | 'hang' = 'ok';
let taskCalls: string[];

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function serve(): void {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = new URL((input as Request).url);
    if (url.pathname === '/v1/tasks') {
      taskCalls.push(url.search);
      if (mode === 'hang') return new Promise<Response>(() => undefined);
      if (mode === 'network') throw new TypeError('Failed to fetch');
      if (mode === 'error') return json({ detail: 'خطأ' }, 500);
      return json({ items: served });
    }
    if (url.pathname === '/v1/goals') return json(plan());
    return json({ detail: 'غير موجود' }, 404);
  });
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  clock.day = '2026-12-01';
  // the instant of a tick is the real clock's: noon in Riyadh on the day the page believes it is
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T09:00:00Z'));
  served = [...TASKS];
  mode = 'ok';
  taskCalls = [];
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  serve();
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  loadScope();
  setDigits('latn');
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

async function open(search = ''): Promise<ReturnType<typeof render>> {
  history.replaceState(null, '', `/tasks${search}`);
  const view = render(
    <LocationProvider>
      <TasksPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'المهام' });
  return view;
}

/** The page has its rows (not the skeleton). */
async function ready(search = ''): Promise<ReturnType<typeof render>> {
  const view = await open(search);
  await screen.findByRole('radio', { name: /^اليوم/ });
  return view;
}

describe('the quick links of the rail open the tasks form', () => {
  it('?new=1 opens «مهمة جديدة» with the title field focused', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: 'العنوان' })));
  });

  it('?new=1&due=today puts today in the date, whatever the scope open behind it', async () => {
    await ready('?scope=nodate&new=1');
    let dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    expect((within(dialog).getByRole('textbox', { name: 'يوم محدد' }) as HTMLInputElement).value).toBe('');
    cleanup();

    await ready('?scope=nodate&new=1&due=today');
    dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    expect((within(dialog).getByRole('textbox', { name: 'يوم محدد' }) as HTMLInputElement).value).toBe('2026-12-01');
  });

  it('closing the form drops `due`, so the next «مهمة جديدة» starts from the scope again', async () => {
    await ready('?scope=nodate&new=1&due=today');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(location.search).not.toContain('due=');
  });
});

describe('a task row carries the favorites star', () => {
  it('«إضافة إلى المفضلة: <title>» stars the task, and the same press takes it off', async () => {
    await ready();
    const star = screen.getByRole('button', { name: 'إضافة إلى المفضلة: شراء هدية' });
    expect(star.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(star);
    await waitFor(() => expect(getFavorites()).toEqual([{ kind: 'task', ref: GIFT.id, title: 'شراء هدية' }]));
    const on = await screen.findByRole('button', { name: 'إزالة من المفضلة: شراء هدية' });
    expect(on.getAttribute('aria-pressed')).toBe('true');
    // a row has one star, and the others are untouched
    expect(screen.getAllByRole('button', { name: /^إضافة إلى المفضلة: / })).toHaveLength(3);
    fireEvent.click(on);
    await waitFor(() => expect(getFavorites()).toEqual([]));
  });
});

describe('favorites of tasks follow the tasks the page loaded', () => {
  it('drops a task that is gone or done, renames one that changed, leaves goals and habits alone', async () => {
    await restoreFavorites();
    await toggleFavorite({ kind: 'task', ref: 'task-gone', title: 'مهمة حُذفت' });
    await toggleFavorite({ kind: 'task', ref: LETTER.id, title: LETTER.title });
    await toggleFavorite({ kind: 'task', ref: BUDGET.id, title: 'اسم قديم للميزانية' });
    await toggleFavorite({ kind: 'goal', ref: HEALTH, title: 'الصحة الجسدية' });
    await toggleFavorite({ kind: 'habit', ref: 'H-1', title: 'القراءة' });
    expect(getFavorites()).toHaveLength(5);

    await ready();
    await waitFor(() =>
      expect(getFavorites().map((f) => `${f.kind}:${f.ref}:${f.title}`)).toEqual([
        'habit:H-1:القراءة',
        'goal:G-00000001:الصحة الجسدية',
        `task:${BUDGET.id}:مراجعة الميزانية`,
      ]),
    );
  });

  it('prunes nothing while the page shows only a saved copy (the server could not be reached)', async () => {
    await restoreFavorites();
    await toggleFavorite({ kind: 'task', ref: 'task-gone', title: 'مهمة حُذفت' });
    mode = 'network';
    await open();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(getFavorites().map((f) => f.ref)).toEqual(['task-gone']);
  });

  it('a done task shows no star: a done task is not kept among the favorites', async () => {
    await ready('?scope=done');
    await screen.findByText(LETTER.title);
    expect(screen.queryAllByRole('button', { name: /المفضلة/ })).toHaveLength(0);
  });
});
