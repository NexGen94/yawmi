// @vitest-environment happy-dom
// The home page of v3 (V3-04, the approved prototype and HOME.md): the date as the heading, five indicators that are
// links, each card standing on its own read (a failed journal does not take the tasks down), the late milestones in
// the tasks card, the plan and the goals of the day, and the customize sheet with its locked core cards.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvGet } from '../../src/data/cache';
import { fmt, setDigits } from '../../src/lib/format';
import HomePage from '../../src/pages/home/index';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';
import { goals as plan, milestone, outcome } from '../helpers/goals-fixtures';
import { homeCardsLoaded } from '../helpers/home-layout';
import { DAY, NOON_RIYADH, routeFetch } from '../helpers/today-fixtures';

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
];

interface Serve {
  data?: Parameters<typeof routeFetch>[1];
  tasks?: unknown[];
  /** Paths answered with a server error, whatever the story holds. */
  fail?: string[];
  extra?: Record<string, unknown>;
}

function serve({ data = {}, tasks = TASKS, fail = [], extra = {} }: Serve = {}): void {
  routeFetch(fetchMock, data);
  const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && fail.includes(path)) return json({ detail: 'خطأ' }, 500);
    if (request.method === 'GET' && path === '/v1/tasks') return json({ items: tasks, next_cursor: null });
    if (request.method === 'GET' && path in extra) return json(extra[path]);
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

const tasksCard = (): HTMLElement => screen.getByRole('region', { name: /مهام اليوم/ });

describe('home v3: each card stands on its own read (acceptance 2)', () => {
  it('a journal that cannot be read leaves the tasks card whole, with its rows and its tick', async () => {
    serve({ fail: ['/v1/journal'] });
    render(<HomePage />);
    await screen.findByText('مهمة اليوم');
    await homeCardsLoaded();
    const card = tasksCard();
    expect(within(card).getByText('مهمة متأخرة')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'إنجاز: مهمة اليوم' }).getAttribute('aria-pressed')).toBe('false');
    // the habits card stands too: its rows are the day's, read from /v1/today and the logs
    expect(screen.getByRole('region', { name: 'العادات المستحقة' })).toBeTruthy();
  });

  it('a day bundle that cannot be read says so in the habits card alone, and the tasks stay', async () => {
    serve({ fail: ['/v1/today', '/v1/habits', '/v1/habit-logs'] });
    render(<HomePage />);
    await screen.findByText('مهمة اليوم');
    const habits = await screen.findByRole('region', { name: 'العادات المستحقة' });
    expect(within(habits).getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(within(tasksCard()).getByText('مهمة متأخرة')).toBeTruthy();
  });
});

async function renderHome(options: Serve = {}): Promise<void> {
  serve(options);
  render(<HomePage />);
  await screen.findByText('مهمة اليوم');
  await homeCardsLoaded();
}

const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

describe('home v3: the head', () => {
  it('names the page for a screen reader, greets by the hour, and shows the date and the customize button', async () => {
    await renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeTruthy();
    // 12:00 in Riyadh: the morning greeting is over
    expect(screen.getByText('مساء الخير')).toBeTruthy();
    expect(screen.getByText(fmt.day(DAY))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تخصيص الرئيسية' })).toBeTruthy();
  });
});

describe('home v3: the five indicators are links (§8: tasks in place of health)', () => {
  it('lists tasks, habits, focus, mood and breathing with meditation, each a named link to its page', async () => {
    await renderHome();
    const list = screen.getByRole('list', { name: 'المؤشرات' });
    const links = within(list).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/tasks', '/habits', '/focus', '/review?tab=mood', '/breath']);
    expect(links[0]?.getAttribute('aria-label')).toMatch(/^المهام: /);
    expect(links[1]?.getAttribute('aria-label')).toMatch(/^العادات: 3 من 6/);
    expect(links[4]?.getAttribute('aria-label')).toMatch(/^التنفّس والتأمل: /);
    // the health slot waits for Apple Health in a later plan: it is not on the strip (§8)
    expect(within(list).queryByText('الصحة')).toBeNull();
  });

  it('with no habit yet the habits tile says 0, not a dash (a dash is for a read that failed)', async () => {
    serve({ data: { habits: [] } });
    render(<HomePage />);
    const tiles = within(await screen.findByRole('list', { name: 'المؤشرات' }));
    await waitFor(() => expect(tiles.getAllByRole('link')[1]?.getAttribute('aria-label')).toMatch(/^العادات: 0، /));
  });

  it('says the tasks done of today and how many are left and late', async () => {
    await renderHome();
    const tasks = within(screen.getByRole('list', { name: 'المؤشرات' })).getAllByRole('link')[0] as HTMLElement;
    expect(tasks.getAttribute('aria-label')).toBe('المهام: 0 من 2، 2 متبقية · 1 متأخرة');
  });

  // D-189 (V3-13): the line under the number may be cut on one line (as in V3-00); its whole text is on it for the pointer
  it('keeps the whole line under the number in the title of that line', async () => {
    await renderHome();
    const tasks = within(screen.getByRole('list', { name: 'المؤشرات' })).getAllByRole('link')[0] as HTMLElement;
    expect(tasks.querySelector('.kpi-sub')?.getAttribute('title')).toBe('2 متبقية · 1 متأخرة');
  });

  it('counts breathing against its weekly target and meditation beside it, in minutes, from the sessions', async () => {
    const session = (id: string, kind: 'breath' | 'meditation', pattern: string, seconds: number) => ({
      id, kind, pattern, day: DAY, started_at: `${DAY}T05:00:00Z`, ended_at: null, duration_seconds: seconds, completed: true, breaths_per_min: null, feeling: null,
    });
    await renderHome({
      data: { settings: { breath_weekly_target_min: 15 } },
      extra: { '/v1/breath/sessions': { items: [session('s1', 'breath', 'calm', 300), session('s2', 'meditation', 'silent', 180)], next_cursor: null } },
    });
    const breath = within(screen.getByRole('list', { name: 'المؤشرات' })).getAllByRole('link')[4] as HTMLElement;
    await waitFor(() => expect(breath.getAttribute('aria-label')).toBe('التنفّس والتأمل: 5 من 15 د، تأمل 3 د، بالدقائق هذا الأسبوع، مقابل هدف التنفّس'));
  });
});

describe('home v3: the tasks card', () => {
  it('a tick says so with «تراجع», marks the row as waiting to be sent, and «تراجع» opens the task again', async () => {
    await renderHome();
    const check = within(tasksCard()).getByRole('button', { name: 'إنجاز: مهمة اليوم' });
    fireEvent.click(check);
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    expect(screen.getByRole('status').textContent).toContain('أُنجزت');
    await waitFor(() => expect(tasksCard().querySelector('[data-task][data-pending]')?.textContent).toContain('بانتظار الإرسال'));
    fireEvent.click(undo);
    await waitFor(() => expect(within(tasksCard()).getByRole('button', { name: 'إنجاز: مهمة اليوم' }).getAttribute('aria-pressed')).toBe('false'));
  });

  it('with no connection and no copy on this device it says so, not «لا مهام لليوم»', async () => {
    serve();
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (new URL((input as Request).url).pathname === '/v1/tasks') throw new TypeError('Failed to fetch');
      return base(input);
    });
    render(<HomePage />);
    await waitFor(() => expect(tasksCard().textContent).toContain('بلا اتصال'));
    expect(tasksCard().textContent).not.toContain('لا مهام لليوم');
    expect(within(tasksCard()).getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    // the tile of the strip does not count the tasks it could not read: no «0 من 0», no «لا مهام لليوم»
    const tile = within(screen.getByRole('list', { name: 'المؤشرات' })).getAllByRole('link')[0] as HTMLElement;
    await waitFor(() => expect(tile.getAttribute('aria-label')).toMatch(/^المهام: /));
    expect(tile.getAttribute('aria-label')).not.toMatch(/0 من 0|لا مهام لليوم/);
    expect(tile.getAttribute('aria-label')).toContain('تعذّرت قراءة المهام');
  });

  it('while the tasks are read the card shows its skeleton rows', async () => {
    serve();
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      new URL((input as Request).url).pathname === '/v1/tasks' ? new Promise<Response>(() => undefined) : base(input),
    );
    render(<HomePage />);
    await waitFor(() => expect(tasksCard().querySelector('.skeleton')).not.toBeNull());
    expect(tasksCard().getAttribute('aria-busy')).toBe('true');
    // the tile of the strip waits as well: no count, and no «could not read» while the first read is on its way
    const tile = within(screen.getByRole('list', { name: 'المؤشرات' })).getAllByRole('link')[0] as HTMLElement;
    expect(tile.getAttribute('aria-label')).toBe('المهام: —، مهام اليوم');
  });

  it('puts the late milestones of the goals with the late tasks, each a link to its page with its sentence', async () => {
    await renderHome({
      data: {
        goals: plan({
          outcomes: [outcome('G-00000001', { milestones_total: 2, milestones_done: 0, milestones_due: 1 })],
          milestones: [milestone('m1', 'محطة متأخرة', { outcome_code: 'G-00000001', due_date: '2026-11-05' }), milestone('m2', 'لاحقة', { outcome_code: 'G-00000001', due_date: '2027-05-01' })],
        }),
      },
    });
    const card = tasksCard();
    const link = await within(card).findByRole('link', { name: /محطة متأخرة/ });
    // the milestone's own page, as the late list linked it (e2e indicators-late)
    expect(link.getAttribute('href')).toBe('/goals/m1');
    expect(within(card).getByText(/خلف الوتيرة/)).toBeTruthy();
  });

  it('offers a new task that opens the form of the tasks page', async () => {
    await renderHome();
    expect(within(tasksCard()).getByRole('link', { name: 'مهمة جديدة' }).getAttribute('href')).toBe('/tasks?new=1');
  });

  it('the last task done says so and keeps the done ones behind «منجزة اليوم» (§8)', async () => {
    const doneToday = TASKS.map((t) => ({ ...t, done: true, done_at: `${DAY}T08:00:00Z` }));
    serve({ tasks: doneToday });
    render(<HomePage />);
    const card = await screen.findByRole('region', { name: /مهام اليوم/ });
    await within(card).findByText('أُنجزت كل مهام اليوم');
    const fold = within(card).getByRole('button', { name: 'منجزة اليوم (2)' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(fold);
    expect(within(card).getByText('مهمة اليوم')).toBeTruthy();
  });

  it('on a phone three rows show, then «عرض الكل», so the habits are on the first screen (§8)', async () => {
    setWidth(390);
    try {
      const four = [...TASKS, ...[3, 4].map((n) => ({ ...TASKS[0], id: `a0000000-0000-7000-8000-00000000000${n}`, title: `مهمة ${n}` }))];
      await renderHome({ tasks: four });
      const card = tasksCard();
      expect(card.querySelectorAll('.home-task')).toHaveLength(3);
      expect(within(card).getByRole('link', { name: 'عرض الكل (4)' })).toBeTruthy();
    } finally {
      setWidth(1024);
    }
  });
});

describe('home v3: the habits card', () => {
  it('keeps one action on the row and puts «تخطي» and «التفاصيل» behind «⋯»', async () => {
    await renderHome();
    const card = screen.getByRole('region', { name: 'العادات المستحقة' });
    const more = within(card).getAllByRole('button', { name: /^خيارات: / })[0] as HTMLElement;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(more.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(within(panel).getByRole('button', { name: /^تخطي / })).toBeTruthy();
    expect(within(panel).getByRole('link', { name: /^التفاصيل: / })).toBeTruthy();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('home v3: the cards under the core ones (HOME.md §5)', () => {
  it('«خطة اليوم» names the next timed item of the day and what follows it', async () => {
    const item = (id: string, title: string, start: string) => ({
      id, kind: 'appointment', title, day: DAY, start, end: null, status: 'open', category: null, goal_ref: null, minutes: null, part: null, source_ref: id,
    });
    await renderHome({ extra: { '/v1/calendar': { from: DAY, to: DAY, days: 1, items: [item('c0', 'فات', '09:00'), item('c1', 'موعد الطبيب', '15:00'), item('c2', 'اتصال', '17:30')] } } });
    const card = await screen.findByRole('region', { name: 'خطة اليوم' });
    await within(card).findByText('موعد الطبيب');
    expect(within(card).getByText('اتصال')).toBeTruthy();
    expect(within(card).queryByText('فات')).toBeNull();
    expect(within(card).getByText(/بعد 3 ساعات/)).toBeTruthy();
  });

  it('«خطة اليوم» drops a timed task as soon as it is done here, and adds one made here', async () => {
    const appointment = { id: 'c1', kind: 'appointment', title: 'موعد الطبيب', day: DAY, start: '17:30', end: null, status: 'open', category: null, goal_ref: null, minutes: null, part: null, source_ref: 'c1' };
    // as the API sends it (agenda/assemble.py): a composite id, and the task's own id in source_ref
    const task = { ...appointment, id: `task:${TASKS[0]!.id}:${DAY}`, kind: 'task', title: 'مهمة اليوم', start: '15:00', source_ref: TASKS[0]!.id };
    const local = { id: 'a0000000-0000-7000-8000-000000000009', title: 'مهمة بموعد', due_day: DAY, due_time: '16:00', goal_ref: null, note: null, done: false, done_at: null, archived: false, position: 3 };
    // the task is in both cards under one title: wait for it in the tasks card, not on the whole page
    serve({ tasks: [{ ...TASKS[0]!, due_time: '15:00' }, TASKS[1], local], extra: { '/v1/calendar': { from: DAY, to: DAY, days: 1, items: [task, appointment] } } });
    render(<HomePage />);
    await within(await screen.findByRole('region', { name: /مهام اليوم/ })).findByText('مهمة اليوم');
    await homeCardsLoaded();
    const card = await screen.findByRole('region', { name: 'خطة اليوم' });
    await waitFor(() => expect(card.querySelector('.plan-next .plan-title')?.textContent).toBe('مهمة اليوم'));
    // a task the calendar does not have yet (made here, waiting to be sent) is in the plan at its time
    expect(within(card).getByText('مهمة بموعد')).toBeTruthy();
    // the calendar's row and the one known here are the same task: it is in the plan once
    expect(within(card).getAllByText('مهمة اليوم')).toHaveLength(1);
    fireEvent.click(within(tasksCard()).getByRole('button', { name: 'إنجاز: مهمة اليوم' }));
    await waitFor(() => expect(card.querySelector('.plan-next .plan-title')?.textContent).toBe('مهمة بموعد'));
    expect(within(card).queryByText('مهمة اليوم')).toBeNull();
    expect(within(card).getByText('موعد الطبيب')).toBeTruthy();
  });

  it('«أهدافي الجارية» lists the nearest goals as links to them', async () => {
    await renderHome({
      data: {
        goals: plan({
          outcomes: [
            outcome('G-00000002', { title: 'بعيد', target_date: '2030-01-01' }),
            outcome('G-00000001', { title: 'قريب', target_date: '2027-01-01' }),
          ],
        }),
      },
    });
    const card = await screen.findByRole('region', { name: 'أهدافي الجارية' });
    const links = within(card).getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/goals/G-'));
    expect(links.map((a) => a.textContent)).toEqual([expect.stringContaining('قريب'), expect.stringContaining('بعيد')]);
  });

  it('«مراجعة الأسبوع» shows on the day of the weekly review only', async () => {
    // 2026-11-10 is a Tuesday: bit 2 of the mask
    await renderHome({ data: { settings: { weekly_review_enabled: true, day_reminders: { weekly: { days_mask: 1 << 2, time: '20:00' } } } } });
    const card = await screen.findByRole('region', { name: 'مراجعة الأسبوع' });
    expect(within(card).getByRole('link', { name: 'بدء المراجعة' }).getAttribute('href')).toBe('/review');
  });

  it('no review card on another day', async () => {
    await renderHome({ data: { settings: { weekly_review_enabled: true, day_reminders: { weekly: { days_mask: 1 << 5, time: '20:00' } } } } });
    expect(screen.queryByRole('region', { name: 'مراجعة الأسبوع' })).toBeNull();
  });
});

describe('home v3: the customize sheet', () => {
  async function openSheet(): Promise<HTMLElement> {
    await renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'تخصيص الرئيسية' }));
    return screen.findByRole('dialog', { name: 'تخصيص الرئيسية' });
  }

  it('says the order and the cards shown follow the account, and the density stays on this device', async () => {
    const sheet = await openSheet();
    const intro = sheet.querySelector('.sheet-intro')?.textContent ?? '';
    // V3-12: the old line addressed the reader («في حسابك فيتبعانك على أجهزتك»); the account is named, not owned.
    expect(intro).toContain('في الحساب');
    expect(intro).toContain('على كل الأجهزة');
    expect(intro).toContain('لهذا الجهاز');
  });

  it('locks the three core cards at the top: no grip, no arrows, and a word that says so', async () => {
    const sheet = await openSheet();
    for (const title of ['المؤشرات', 'مهام اليوم', 'العادات المستحقة']) {
      const row = within(sheet).getByRole('switch', { name: title }).closest('li') as HTMLElement;
      expect(within(row).queryByRole('button', { name: new RegExp(`^(نقل|أعلى|أسفل): ${title}$`) })).toBeNull();
      expect(row.textContent).toContain('ثابتة في الأعلى');
    }
  });

  it('a grip lifts a card with Space, the arrows move it, Space drops it, and the order stays after a reload', async () => {
    const sheet = await openSheet();
    const grip = within(sheet).getByRole('button', { name: 'نقل: أهدافي الجارية' });
    expect(grip.getAttribute('aria-roledescription')).toBe('قابل للترتيب');
    fireEvent.keyDown(grip, { key: ' ' });
    expect(grip.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(grip, { key: 'ArrowUp' });
    fireEvent.keyDown(within(sheet).getByRole('button', { name: 'نقل: أهدافي الجارية' }), { key: ' ' });
    expect(within(sheet).getByRole('status').textContent).toMatch(/أهدافي الجارية/);
    await waitFor(async () => {
      const kept = (await kvGet('home-layout')) as { order: string[] } | undefined;
      expect(kept?.order.indexOf('goals')).toBe(kept ? kept.order.indexOf('plan') - 1 : -2);
    });
  });

  it('Escape while a card is lifted puts it back where it was', async () => {
    const sheet = await openSheet();
    const before = [...sheet.querySelectorAll('li[data-card]')].map((li) => (li as HTMLElement).dataset.card);
    const grip = within(sheet).getByRole('button', { name: 'نقل: أهدافي الجارية' });
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowUp' });
    fireEvent.keyDown(within(sheet).getByRole('button', { name: 'نقل: أهدافي الجارية' }), { key: 'Escape' });
    expect([...sheet.querySelectorAll('li[data-card]')].map((li) => (li as HTMLElement).dataset.card)).toEqual(before);
    expect(screen.getByRole('dialog', { name: 'تخصيص الرئيسية' })).toBeTruthy();
  });

  it('«تم» closes the sheet', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'تم' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'تخصيص الرئيسية' })).toBeNull());
  });
});
