// @vitest-environment happy-dom
// The home page as a board (V2-P2): the first screen holds the indicators, today's tasks and today's habits;
// «تخصيص» shows, hides and reorders the other cards; the choice stays on the device and goes with the person.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvGet, kvSet } from '../../src/data/cache';
import { defaultLayout } from '../../src/home/layout';
import { setDigits } from '../../src/lib/format';
import HomePage from '../../src/pages/home/index';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { NOON_RIYADH, routeFetch, todayOut, STORY_HABITS } from '../helpers/today-fixtures';
import { homeCardsLoaded } from '../helpers/home-layout';
import { USER_A, USER_B } from '../helpers/tokens';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const TASKS = [
  { id: 'a0000000-0000-7000-8000-000000000001', title: 'مهمة اليوم', due_day: '2026-11-10', goal_ref: null, note: null, done: false, done_at: null, archived: false, position: 2 },
  { id: 'a0000000-0000-7000-8000-000000000002', title: 'مهمة متأخرة', due_day: '2026-11-08', goal_ref: null, note: null, done: false, done_at: null, archived: false, position: 1 },
  { id: 'a0000000-0000-7000-8000-000000000003', title: 'مهمة قادمة', due_day: '2026-11-20', goal_ref: null, note: null, done: false, done_at: null, archived: false, position: 3 },
];

/** The story day of `routeFetch`, plus the tasks of the person. */
function serve(data: Parameters<typeof routeFetch>[1] = {}, tasks: unknown[] = TASKS): void {
  routeFetch(fetchMock, data);
  const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const request = input as Request;
    if (request.method === 'GET' && new URL(request.url).pathname === '/v1/tasks') return json({ items: tasks, next_cursor: null });
    return base(input);
  });
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  setDigits('latn');
  vi.restoreAllMocks();
  await clearOutbox();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

async function renderBoard(): Promise<ReturnType<typeof render>> {
  const view = render(<HomePage />);
  await screen.findByRole('region', { name: 'العادات المستحقة' });
  await homeCardsLoaded();
  return view;
}

const board = (container: HTMLElement): HTMLElement => container.querySelector('.home-board') as HTMLElement;
const regions = (): string[] =>
  screen.getAllByRole('region').map((r) => r.getAttribute('aria-label') ?? r.querySelector('h2')?.textContent ?? '');
const follows = (a: HTMLElement, b: HTMLElement): boolean => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('home: the first screen', () => {
  it('holds the indicators, then today tasks, then today habits', async () => {
    serve();
    await renderBoard();
    const strip = screen.getByRole('region', { name: 'المؤشرات' });
    const tasks = screen.getByRole('region', { name: 'مهام اليوم' });
    const habits = screen.getByRole('region', { name: 'العادات المستحقة' });
    expect(follows(strip, tasks)).toBe(true);
    expect(follows(tasks, habits)).toBe(true);
    // the late task comes first, then the one of today; a task of another day is not on the day's list
    const rows = await within(tasks).findAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('مهمة متأخرة'), expect.stringContaining('مهمة اليوم')]);
    expect(within(tasks).queryByText('مهمة قادمة')).toBeNull();
  });

  it('draws the indicators: habits as «3 من 6», and a health slot that waits («قريباً») with the sleep it has', async () => {
    serve({ today: todayOut(STORY_HABITS, { health: { data_quality: 'ok', recovery_7d: [], recovery_score: null, sleep_minutes: 450, strain_score: null } as never }) });
    await renderBoard();
    const strip = screen.getByRole('region', { name: 'المؤشرات' });
    expect(within(strip).getByText(/من \d+/)).toBeTruthy();
    const health = within(strip).getByRole('group', { name: 'الصحة' });
    expect(within(health).getByText('قريباً')).toBeTruthy();
    expect(within(health).getByText(/7 س 30 د/)).toBeTruthy();
    // the two the app cannot read yet say so, and no number is made up for them
    expect(within(health).getByText('نبض الراحة').parentElement?.textContent).toContain('—');
    expect(within(health).getByText('الخطوات').parentElement?.textContent).toContain('—');
  });

  it('a read that fails for one indicator leaves a dash there and the page whole', async () => {
    serve();
    await renderBoard();
    const strip = screen.getByRole('region', { name: 'المؤشرات' });
    const mood = within(strip).getByRole('group', { name: 'المزاج' });
    await waitFor(() => expect(mood.textContent).toContain('—'));
    expect(screen.getByRole('region', { name: 'العادات المستحقة' })).toBeTruthy();
  });

  it('a task title opens that task on the tasks page', async () => {
    serve();
    await renderBoard();
    const tasks = screen.getByRole('region', { name: 'مهام اليوم' });
    const link = await within(tasks).findByRole('link', { name: 'مهمة اليوم' });
    expect(link.getAttribute('href')).toBe('/tasks?task=a0000000-0000-7000-8000-000000000001');
  });

  it('a tick on a task keeps it on the list, marked done', async () => {
    serve();
    await renderBoard();
    const tick = await screen.findByRole('button', { name: 'إنجاز: مهمة اليوم' });
    expect(tick.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(tick);
    await waitFor(() => expect(screen.getByRole('button', { name: 'إنجاز: مهمة اليوم' }).getAttribute('aria-pressed')).toBe('true'));
  });
});

describe('home: «تخصيص الرئيسية»', () => {
  const open = async (): Promise<HTMLElement> => {
    fireEvent.click(screen.getByRole('button', { name: 'تخصيص الرئيسية' }));
    return screen.findByRole('dialog', { name: 'تخصيص الرئيسية' });
  };

  it('opens a sheet that names every card; the three core ones are locked and the others switch', async () => {
    serve();
    await renderBoard();
    const sheet = await open();
    for (const name of ['المؤشرات', 'مهام اليوم', 'العادات المستحقة']) {
      const lock = within(sheet).getByRole('switch', { name: new RegExp(name) });
      expect((lock as HTMLButtonElement).disabled).toBe(true);
      expect(lock.getAttribute('aria-checked')).toBe('true');
    }
    const late = within(sheet).getByRole('switch', { name: /قيد الاستحقاق/ });
    expect((late as HTMLButtonElement).disabled).toBe(false);
    expect(late.getAttribute('aria-checked')).toBe('true');
    // the cards the sample took off the first screen start off
    expect(within(sheet).getByRole('switch', { name: /إدخالات اليوم/ }).getAttribute('aria-checked')).toBe('false');
  });

  it('hides and shows a card at once', async () => {
    serve();
    await renderBoard();
    expect(screen.getByRole('region', { name: 'قيد الاستحقاق' })).toBeTruthy();
    const sheet = await open();
    fireEvent.click(within(sheet).getByRole('switch', { name: /قيد الاستحقاق/ }));
    expect(screen.queryByRole('region', { name: 'قيد الاستحقاق' })).toBeNull();
    fireEvent.click(within(sheet).getByRole('switch', { name: /قيد الاستحقاق/ }));
    expect(screen.getByRole('region', { name: 'قيد الاستحقاق' })).toBeTruthy();
  });

  it('hide, reorder and compact persist after a reload of the page', async () => {
    serve();
    const first = await renderBoard();
    const sheet = await open();
    fireEvent.click(within(sheet).getByRole('switch', { name: /قيد الاستحقاق/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: /^أعلى: وصول سريع/ }));
    fireEvent.click(within(sheet).getByRole('radio', { name: 'مضغوطة' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(board(first.container).getAttribute('data-compact')).toBe('true');
    first.unmount();
    closeDb();

    await renderBoard();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'قيد الاستحقاق' })).toBeNull());
    expect(board(document.body).getAttribute('data-compact')).toBe('true');
    const stored = (await kvGet('home-layout')) as { order: string[]; hidden: string[]; compact: boolean };
    expect(stored.compact).toBe(true);
    expect(stored.hidden).toContain('late');
    expect(stored.order.indexOf('quick')).toBe(defaultLayout().order.indexOf('quick') - 1);
  });

  it('keyboard arrows reorder in the customize sheet, and the focus stays on the card that moved', async () => {
    serve();
    await renderBoard();
    const sheet = await open();
    const before = within(sheet).getAllByRole('listitem').map((li) => li.getAttribute('data-card'));
    const lateUp = within(sheet).getByRole('button', { name: /^أعلى: قيد الاستحقاق/ });
    lateUp.focus();
    fireEvent.keyDown(lateUp, { key: 'ArrowDown' });
    const after = within(sheet).getAllByRole('listitem').map((li) => li.getAttribute('data-card'));
    const i = before.indexOf('late');
    expect(after[i + 1]).toBe('late');
    expect(after[i]).toBe(before[i + 1]);
    // the new place is said aloud, and the key that moved it still has the focus
    await waitFor(() => expect(within(sheet).getByRole('status').textContent).toContain(`الموضع ${i + 2} من ${before.length}`));
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^أعلى: قيد الاستحقاق/);
    // and up again
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(within(sheet).getAllByRole('listitem').map((li) => li.getAttribute('data-card'))).toEqual(before);
    // the three core cards are never lost from the order by it
    expect(before.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
  });

  it('the first and last card cannot go further (the button says so and keeps the focus)', async () => {
    serve();
    await renderBoard();
    const sheet = await open();
    const first = within(sheet).getAllByRole('listitem')[0] as HTMLElement;
    const up = within(first).getByRole('button', { name: /^أعلى:/ });
    expect(up.getAttribute('aria-disabled')).toBe('true');
    up.focus();
    fireEvent.click(up);
    expect(within(sheet).getAllByRole('listitem')[0]).toBe(first);
    expect(document.activeElement).toBe(up);
  });

  it('restores the default order with an undo', async () => {
    serve();
    await renderBoard();
    const sheet = await open();
    fireEvent.click(within(sheet).getByRole('switch', { name: /قيد الاستحقاق/ }));
    fireEvent.click(within(sheet).getByRole('radio', { name: 'مضغوطة' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'استعادة الترتيب الافتراضي' }));
    expect(screen.getByRole('region', { name: 'قيد الاستحقاق' })).toBeTruthy();
    expect(board(document.body).getAttribute('data-compact')).toBe('false');
    fireEvent.click(within(sheet).getByRole('button', { name: 'تراجع' }));
    expect(screen.queryByRole('region', { name: 'قيد الاستحقاق' })).toBeNull();
    expect(board(document.body).getAttribute('data-compact')).toBe('true');
  });

  it('layout resets on person change', async () => {
    setCurrentUser(USER_A);
    await kvSet('home-layout', { ...defaultLayout(), hidden: ['late', 'entries', 'domains', 'summary'], compact: true });
    serve();
    await renderBoard();
    await waitFor(() => expect(board(document.body).getAttribute('data-compact')).toBe('true'));
    expect(screen.queryByRole('region', { name: 'قيد الاستحقاق' })).toBeNull();
    // B signs in on this browser: B's own database has no layout, so the default comes back
    act(() => setCurrentUser(USER_B));
    expect(await screen.findByRole('region', { name: 'قيد الاستحقاق' })).toBeTruthy();
    expect(board(document.body).getAttribute('data-compact')).toBe('false');
  });

  it('the undo of one person is gone when another signs in, and it never writes their layout to the next one', async () => {
    setCurrentUser(USER_A);
    serve();
    await renderBoard();
    const sheet = await open();
    fireEvent.click(within(sheet).getByRole('switch', { name: /قيد الاستحقاق/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'استعادة الترتيب الافتراضي' }));
    expect(within(sheet).getByRole('button', { name: 'تراجع' })).toBeTruthy();
    // B signs in on this browser while the sheet is open
    act(() => setCurrentUser(USER_B));
    await screen.findByRole('region', { name: 'قيد الاستحقاق' });
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
    // nothing of A's layout reached B's own database
    expect(await kvGet('home-layout')).toBeUndefined();
    // the sheet itself is closed for the next person
    expect(screen.queryByRole('dialog', { name: 'تخصيص الرئيسية' })).toBeNull();
  });

  it('the sheet is closed when another person signs in', async () => {
    setCurrentUser(USER_A);
    serve();
    await renderBoard();
    await open();
    act(() => setCurrentUser(USER_B));
    await screen.findByRole('region', { name: 'قيد الاستحقاق' });
    expect(screen.queryByRole('dialog', { name: 'تخصيص الرئيسية' })).toBeNull();
  });

  it('starts with the day summary, the quick access and the day entries off, all of them still in the sheet', async () => {
    serve();
    await renderBoard();
    for (const card of ['summary', 'quick', 'entries', 'domains']) expect(document.querySelector(`[data-card="${card}"]`)).toBeNull();
    for (const card of ['late', 'mission']) expect(document.querySelector(`[data-card="${card}"]`)).toBeTruthy();
    const sheet = await open();
    for (const name of [/ملخص اليوم/, /وصول سريع/, /إدخالات اليوم/]) {
      const row = within(sheet).getByRole('switch', { name });
      expect(row.getAttribute('aria-checked')).toBe('false');
    }
  });

  it('keeps the regions in the order of the layout, in the order of the page', async () => {
    await kvSet('home-layout', { ...defaultLayout(), order: ['indicators', 'habits', 'tasks', 'late', 'mission', 'quick', 'entries', 'domains', 'summary'] });
    serve();
    await renderBoard();
    await waitFor(() => {
      const names = regions();
      expect(names.indexOf('العادات المستحقة')).toBeLessThan(names.indexOf('مهام اليوم'));
    });
  });
});

describe('home: the compact density is a phone setting', () => {
  const FIVE = [1, 2, 3, 4, 5].map((n) => ({
    id: `a0000000-0000-7000-8000-00000000010${n}`,
    title: `مهمة ${n}`,
    due_day: '2026-11-10',
    goal_ref: null,
    note: null,
    done: false,
    done_at: null,
    archived: false,
    position: n,
  }));
  const stubWidth = (wide: boolean): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width') ? wide : false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      media: query,
    }));
  };
  const taskRows = async (): Promise<number> => {
    const tasks = screen.getByRole('region', { name: 'مهام اليوم' });
    await within(tasks).findAllByRole('listitem');
    return within(tasks).getAllByRole('listitem').length;
  };

  it('on a phone «مضغوطة» keeps three task rows', async () => {
    await kvSet('home-layout', { ...defaultLayout(), compact: true });
    stubWidth(false);
    serve({}, FIVE);
    await renderBoard();
    await waitFor(() => expect(board(document.body).getAttribute('data-compact')).toBe('true'));
    expect(await taskRows()).toBe(3);
  });

  it('on a desk the same setting cuts no task row (five of five)', async () => {
    await kvSet('home-layout', { ...defaultLayout(), compact: true });
    stubWidth(true);
    serve({}, FIVE);
    await renderBoard();
    await waitFor(() => expect(board(document.body).getAttribute('data-compact')).toBe('true'));
    expect(await taskRows()).toBe(5);
  });
});
