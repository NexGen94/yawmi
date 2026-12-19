// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import { setDigits } from '../../src/lib/format';
import TasksPage from '../../src/pages/tasks';
import { clearOutbox, closeDb, discard, listPending } from '../../src/sync/outbox';
import { goals as plan } from '../helpers/goals-fixtures';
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

const row = (title: string): HTMLElement => {
  const el = screen.getByRole('button', { name: title }).closest('li');
  if (!el) throw new Error(`no row for ${title}`);
  return el;
};
const rowTitles = (): string[] => [...document.querySelectorAll('.task-row .task-title')].map((b) => b.textContent ?? '');
const radio = (label: RegExp | string) => screen.getByRole('radio', { name: label });
const note = (): string => document.querySelector('.toast-message')?.textContent ?? '';
const saves = async (): Promise<Record<string, unknown>[]> =>
  (await listPending()).filter((e) => e.type === 'task_saved').map((e) => e.payload as Record<string, unknown>);

describe('the tasks page: scopes and counts', () => {
  it('opens on «اليوم»: overdue first, then today; counts on every scope; one request for open and done', async () => {
    await ready();
    expect(radio(/^اليوم/).getAttribute('aria-checked')).toBe('true');
    expect(radio(/^اليوم/).textContent).toBe('اليوم 4');
    expect(radio(/^القادمة/).textContent).toBe('القادمة 1');
    expect(radio(/^بلا موعد/).textContent).toBe('بلا موعد 1');
    expect(radio(/^المنجزة/).textContent).toBe('المنجزة 1');
    expect(rowTitles()).toEqual(['تقرير الأسبوع', 'مراجعة الميزانية', 'شراء هدية', 'حجز موعد']);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    expect(headings[0]).toContain('متأخرة');
    expect(headings[1]).toMatch(/^اليوم/);
    expect(taskCalls).toEqual(['?status=all']);
  });

  it('?scope=done shows the done tasks of the last 30 days, newest first, with their day', async () => {
    await ready('?scope=done');
    expect(radio(/^المنجزة/).getAttribute('aria-checked')).toBe('true');
    expect(rowTitles()).toEqual(['كتابة الرسالة']);
    expect(within(row('كتابة الرسالة')).getByText(/أُنجزت أمس/)).toBeTruthy();
  });

  it('an invalid scope falls back to today', async () => {
    await ready('?scope=weekly');
    expect(radio(/^اليوم/).getAttribute('aria-checked')).toBe('true');
  });

  it('choosing a scope puts it in the address', async () => {
    await ready();
    fireEvent.click(radio(/^القادمة/));
    await waitFor(() => expect(location.search).toBe('?scope=upcoming'));
    expect(rowTitles()).toEqual(['ترتيب المكتب']);
    fireEvent.click(radio(/^اليوم/));
    await waitFor(() => expect(rowTitles()).toHaveLength(4));
  });

  it('reads today only from lib/today.ts: on 2026-12-03 the task due that day is today, and the week moves', async () => {
    clock.day = '2026-12-03';
    await ready();
    expect(rowTitles()).toEqual(['تقرير الأسبوع', 'مراجعة الميزانية', 'شراء هدية', 'حجز موعد', 'ترتيب المكتب']);
    expect(within(row('ترتيب المكتب')).queryByText(/متأخرة/)).toBeNull();
    expect(within(row('شراء هدية')).getByText(/متأخرة يومين/)).toBeTruthy();
  });

  it('says each due day in words, with the whole date in its accessible name', async () => {
    await ready();
    const gift = within(row('شراء هدية'));
    expect(gift.getByText('اليوم')).toBeTruthy();
    expect(row('شراء هدية').textContent).toContain('الثلاثاء، 1 ديسمبر 2026');
    expect(row('شراء هدية').textContent).not.toMatch(/هـ|\(/);
    expect(within(row('تقرير الأسبوع')).getByText(/متأخرة 3 أيام/)).toBeTruthy();
    expect(within(row('مراجعة الميزانية')).getByText(/متأخرة يوماً واحداً/)).toBeTruthy();
    fireEvent.click(radio(/^القادمة/));
    await waitFor(() => expect(rowTitles()).toEqual(['ترتيب المكتب']));
    expect(within(row('ترتيب المكتب')).getByText(/بعد يومين/)).toBeTruthy();
  });
});

describe('goal filter and grouping', () => {
  it('?goal=free shows only the tasks of no goal', async () => {
    await ready('?goal=free');
    expect(rowTitles()).toEqual(['مراجعة الميزانية', 'شراء هدية']);
    expect(screen.getByRole('button', { name: /بلا هدف فقط، إزالة الترشيح/ })).toBeTruthy();
  });

  it('?goal=<ref> shows that goal; «إزالة الترشيح» clears it', async () => {
    await ready(`?goal=${HEALTH}`);
    expect(rowTitles()).toEqual(['تقرير الأسبوع']);
    fireEvent.click(screen.getByRole('button', { name: 'الصحة الجسدية، إزالة الترشيح' }));
    await waitFor(() => expect(rowTitles()).toHaveLength(4));
    expect(location.search).not.toContain('goal');
  });

  it('a goal that does not exist is ignored (no filter, no crash)', async () => {
    await ready('?goal=G-deadbeef');
    expect(rowTitles()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /إزالة الترشيح/ })).toBeNull();
  });

  it('shows the goal of a row as a link to it', async () => {
    await ready();
    const link = within(row('تقرير الأسبوع')).getByRole('link', { name: /الصحة الجسدية/ });
    expect(link.getAttribute('href')).toBe(`/goals/${HEALTH}`);
  });

  it('?group=goal draws a section per goal, «بلا هدف» last', async () => {
    await ready('?group=goal');
    // the sections of the list (the side cards «ملخص» and «الأهداف» have headings of their own)
    const main = document.querySelector('.tasks-main') as HTMLElement;
    const names = within(main).getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    expect(names).toEqual(['الصحة الجسدية', 'الصحة النفسية', 'بلا هدف']);
    expect(screen.getByRole('button', { name: /تجميع بالهدف/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the group chip turns grouping on and off', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /تجميع بالهدف/ }));
    await waitFor(() => expect(location.search).toContain('group=goal'));
    fireEvent.click(screen.getByRole('button', { name: /تجميع بالهدف/ }));
    await waitFor(() => expect(location.search).not.toContain('group'));
  });
});

describe('the two columns: «ملخص» and «الأهداف» beside the list (V3-07)', () => {
  const kv = (region: HTMLElement): Record<string, string> =>
    Object.fromEntries([...region.querySelectorAll('dt')].map((dt) => [dt.textContent ?? '', dt.nextElementSibling?.textContent ?? '']));

  it('the list and a side column: the side comes after the list in the reading order (it falls below on a phone)', async () => {
    await ready();
    const layout = document.querySelector('.tasks-layout');
    expect(layout).not.toBeNull();
    const [first, second] = [...(layout?.children ?? [])];
    expect(first?.classList.contains('tasks-main')).toBe(true);
    expect(second?.tagName).toBe('ASIDE');
    expect(second?.classList.contains('tasks-aside')).toBe(true);
    expect(within(first as HTMLElement).getAllByRole('button', { name: /^إنجاز: / }).length).toBeGreaterThan(0);
  });

  it('the quick add spans both columns: it stands above the list and the side column, not inside the list', async () => {
    await ready();
    const quick = document.querySelector('form.task-quick') as HTMLElement;
    const layout = document.querySelector('.tasks-layout') as HTMLElement;
    expect(quick.closest('.tasks-layout')).toBeNull();
    expect(quick.compareDocumentPosition(layout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('on a phone the button of the quick add takes the whole width, under the field', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/tasks/tasks.css'), 'utf8');
    const phone = css.split('@media (width < 640px)').slice(1).join('');
    expect(phone).toMatch(/\.task-quick-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*;/);
    expect(phone).toMatch(/\.task-quick-add\s*\{[^}]*inline-size:\s*100%/);
  });

  it('«ملخص» counts the open tasks, the late ones, and what was done today and in the last 7 days', async () => {
    await ready();
    const summary = screen.getByRole('region', { name: 'ملخص' });
    expect(kv(summary)).toEqual({ 'مفتوحة': '6', 'متأخرة': '2', 'أُنجزت اليوم': '0', 'أُنجزت في 7 أيام': '1' });
  });

  it('«ملخص» does not follow the goal filter: it is the whole list', async () => {
    await ready(`?goal=${HEALTH}`);
    expect(kv(screen.getByRole('region', { name: 'ملخص' }))['مفتوحة']).toBe('6');
  });

  it('«الأهداف» lists each goal of an open task with its count, then «بلا هدف»; all is chosen at first', async () => {
    await ready();
    const facet = screen.getByRole('region', { name: 'الأهداف' });
    const radios = within(facet).getAllByRole('radio') as HTMLInputElement[];
    const names = radios.map((r) => r.closest('label')?.textContent ?? '');
    expect(names).toEqual(['كل الأهداف6', 'الصحة الجسدية2', 'الصحة النفسية1', 'بلا هدف3']);
    expect(radios.map((r) => r.checked)).toEqual([true, false, false, false]);
  });

  it('choosing a goal filters the list and writes ?goal=; choosing all clears it', async () => {
    await ready();
    const facet = screen.getByRole('region', { name: 'الأهداف' });
    fireEvent.click(within(facet).getByRole('radio', { name: /الصحة الجسدية/ }));
    await waitFor(() => expect(location.search).toContain(`goal=${HEALTH}`));
    await waitFor(() => expect(rowTitles()).toEqual(['تقرير الأسبوع']));
    fireEvent.click(within(screen.getByRole('region', { name: 'الأهداف' })).getByRole('radio', { name: /بلا هدف/ }));
    await waitFor(() => expect(location.search).toContain('goal=free'));
    fireEvent.click(within(screen.getByRole('region', { name: 'الأهداف' })).getByRole('radio', { name: /كل الأهداف/ }));
    await waitFor(() => expect(location.search).not.toContain('goal'));
  });

  it('the chosen goal is read back from the address after a reload', async () => {
    await ready(`?goal=${MIND}`);
    const chosen = within(screen.getByRole('region', { name: 'الأهداف' })).getByRole('radio', { name: /الصحة النفسية/ }) as HTMLInputElement;
    expect(chosen.checked).toBe(true);
    expect(rowTitles()).toEqual(['حجز موعد']);
  });

  it('«نقل الكل إلى اليوم» moves only the late tasks on screen: with a goal chosen, the others keep their day', async () => {
    await ready(`?goal=${HEALTH}`);
    fireEvent.click(screen.getByRole('button', { name: /نقل الكل إلى اليوم/ }));
    await waitFor(async () => expect(await saves()).toHaveLength(1));
    expect((await saves()).map((p) => [p.task_id, p.due_day])).toEqual([[REPORT.id, '2026-12-01']]);
  });
});

describe('the task form keeps its title and its buttons in sight (V3-07, 3.5 criterion 2)', () => {
  it('the title field is in the scrolling body, the three buttons in the pinned footer, and the notice has its own place', async () => {
    await ready('?task=' + CHAPTER.id);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    const title = within(dialog).getByRole('textbox', { name: 'العنوان' });
    expect(title.closest('.layer-body')).not.toBeNull();
    const footer = dialog.querySelector('.layer-actions') as HTMLElement;
    for (const name of ['حفظ المهمة', 'إلغاء', 'أرشفة المهمة']) {
      expect(within(footer).getByRole('button', { name })).toBeTruthy();
    }
    expect(dialog.querySelector('.layer-head h2')?.textContent).toBe('تعديل المهمة');
    expect(dialog.querySelector('.layer-notice')).not.toBeNull();
  });
});

describe('quick add', () => {
  it('«غداً» adds a standalone task due 2026-12-02: one task_saved, the row shows at once, waiting', async () => {
    await ready();
    const field = screen.getByRole('textbox', { name: 'إضافة سريعة' });
    fireEvent.input(field, { target: { value: 'مهمة تجريبية' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'موعد المهمة المضافة' })).getByRole('button', { name: 'غداً' }));
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(async () => expect(await saves()).toHaveLength(1));
    expect((await saves())[0]).toMatchObject({ title: 'مهمة تجريبية', due_day: '2026-12-02', goal_ref: null, done: false, archived: false });
    // under «القادمة», the day after today
    fireEvent.click(radio(/^القادمة/));
    await waitFor(() => expect(rowTitles()).toContain('مهمة تجريبية'));
    expect(within(row('مهمة تجريبية')).getByText('بانتظار الإرسال')).toBeTruthy();
    expect(row('مهمة تجريبية').textContent).toContain('محفوظة على هذا الجهاز');
  });

  it('starts on the chip of the scope: «اليوم» on today, «غداً» on upcoming, «بلا موعد» on no date', async () => {
    await ready();
    const chips = () => screen.getByRole('group', { name: 'موعد المهمة المضافة' });
    const on = () => within(chips()).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent?.trim());
    expect(on()).toEqual(['اليوم']);
    fireEvent.click(radio(/^القادمة/));
    await waitFor(() => expect(on()).toEqual(['غداً']));
    fireEvent.click(radio(/^بلا موعد/));
    await waitFor(() => expect(on()).toEqual(['بلا موعد']));
  });

  it('«هذا الأسبوع» is the end of the week: Saturday 2026-12-05 (the week starts on Sunday)', async () => {
    await ready();
    fireEvent.input(screen.getByRole('textbox', { name: 'إضافة سريعة' }), { target: { value: 'أ' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'موعد المهمة المضافة' })).getByRole('button', { name: 'هذا الأسبوع' }));
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(async () => expect((await saves())[0]).toMatchObject({ due_day: '2026-12-05' }));
  });

  it('an empty title says so in a neutral line and adds nothing', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    expect(await screen.findByText('العنوان فارغ: كلمة أو كلمتان تكفيان.')).toBeTruthy();
    expect(await listPending()).toHaveLength(0);
  });

  it('a calm note says what was added and offers «تراجع», which takes the unsent task back', async () => {
    await ready();
    fireEvent.input(screen.getByRole('textbox', { name: 'إضافة سريعة' }), { target: { value: 'ورقة' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(() => expect(note()).toContain('ورقة'));
    expect(note()).toContain('«اليوم»');
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(rowTitles()).not.toContain('ورقة'));
  });
});

describe('ticking, moving and archiving', () => {
  it('a tick is a goal_task_set, the row stays in place and counts as done at once', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }));
    await waitFor(async () => expect((await listPending()).map((e) => e.type)).toEqual(['goal_task_set']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }).getAttribute('aria-pressed')).toBe('true'));
    expect(rowTitles()).toContain('شراء هدية');
    expect(radio(/^المنجزة/).textContent).toBe('المنجزة 2');
    expect(radio(/^اليوم/).textContent).toBe('اليوم 3');
    expect(within(row('شراء هدية')).getByText('بانتظار الإرسال')).toBeTruthy();
    expect(note()).toContain('شراء هدية');
    // a done task shows under «المنجزة» with today as its day
    fireEvent.click(radio(/^المنجزة/));
    await waitFor(() => expect(rowTitles()).toEqual(['شراء هدية', 'كتابة الرسالة']));
    expect(within(row('شراء هدية')).getByText(/أُنجزت اليوم/)).toBeTruthy();
  });

  it('«تراجع» after a tick takes the unsent tick back', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }));
    await waitFor(() => expect(note()).toContain('شراء هدية'));
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }).getAttribute('aria-pressed')).toBe('false'));
    expect(await listPending()).toHaveLength(0);
  });

  it('ticking a task that was just added is a task_saved with done:true', async () => {
    await ready();
    fireEvent.input(screen.getByRole('textbox', { name: 'إضافة سريعة' }), { target: { value: 'جديدة' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(() => expect(rowTitles()).toContain('جديدة'));
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: جديدة' }));
    await waitFor(async () => expect(await saves()).toHaveLength(2));
    expect((await listPending()).map((e) => e.type)).toEqual(['task_saved', 'task_saved']);
    expect((await saves())[1]).toMatchObject({ title: 'جديدة', done: true });
  });

  it('«لليوم» moves one overdue task to today, with its note and «تراجع»', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'لليوم: تقرير الأسبوع' }));
    await waitFor(async () => expect((await saves())[0]).toMatchObject({ title: 'تقرير الأسبوع', due_day: '2026-12-01', goal_ref: HEALTH, done: false }));
    await waitFor(() => expect(note()).toContain('نُقلت إلى اليوم'));
    expect(screen.queryByRole('button', { name: 'لليوم: تقرير الأسبوع' })).toBeNull();
    // the row is no longer late
    expect(within(row('تقرير الأسبوع')).queryByText(/متأخرة/)).toBeNull();
  });

  it('«نقل الكل إلى اليوم» moves every overdue task with one note, and one «تراجع» restores their own dates', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /نقل الكل إلى اليوم/ }));
    await waitFor(async () => expect(await saves()).toHaveLength(2));
    expect((await saves()).map((p) => p.due_day)).toEqual(['2026-12-01', '2026-12-01']);
    expect(screen.queryByRole('button', { name: /نقل الكل إلى اليوم/ })).toBeNull();
    expect(document.querySelectorAll('.toast')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(within(row('تقرير الأسبوع')).getByText(/متأخرة 3 أيام/)).toBeTruthy());
    expect(within(row('مراجعة الميزانية')).getByText(/متأخرة يوماً واحداً/)).toBeTruthy();
  });

  it('a late task wears the late hue, never the signal red', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/tasks/tasks.css'), 'utf8');
    expect(css).not.toMatch(/--c-signal/);
  });
});

describe('the form', () => {
  it('?new=1 opens «مهمة جديدة»: title, date, goal (only the goals that exist), note, one primary', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    expect(within(dialog).getByRole('textbox', { name: 'العنوان' })).toBeTruthy();
    expect(within(dialog).getByRole('textbox', { name: 'يوم محدد' })).toBeTruthy();
    expect(within(dialog).getByRole('textbox', { name: /ملاحظة/ })).toBeTruthy();
    const goal = within(dialog).getByRole('combobox', { name: /الهدف/ });
    const options = [...goal.querySelectorAll('option')].map((o) => o.textContent);
    expect(options[0]).toBe('بلا هدف');
    expect(options).toContain('الصحة الجسدية');
    expect(within(dialog).getByRole('button', { name: 'حفظ المهمة' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'إلغاء' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'أرشفة المهمة' })).toBeNull();
  });

  it('saving a new task queues one task_saved with the goal and the note, and closes', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.input(within(dialog).getByRole('textbox', { name: 'العنوان' }), { target: { value: 'مهمة من النموذج' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: /الهدف/ }), { target: { value: MIND } });
    fireEvent.input(within(dialog).getByRole('textbox', { name: /ملاحظة/ }), { target: { value: 'تفصيل' } });
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'الموعد' })).getByRole('button', { name: 'غداً' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(async () => expect(await saves()).toHaveLength(1));
    expect((await saves())[0]).toMatchObject({ title: 'مهمة من النموذج', goal_ref: MIND, note: 'تفصيل', due_day: '2026-12-02', done: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the date field takes a day and says no Hijri date beside it (D-159)', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    const field = within(dialog).getByRole('textbox', { name: 'يوم محدد' }) as HTMLInputElement;
    fireEvent.input(field, { target: { value: '2026-12-02' } });
    await waitFor(() => expect(field.value).toBe('2026-12-02'));
    expect(dialog.textContent).not.toMatch(/هـ/);
  });

  it('an empty title is not saved and says so', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    expect(await within(dialog).findByText('العنوان فارغ: كلمة أو كلمتان تكفيان.')).toBeTruthy();
    expect(await listPending()).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('?task=<id> opens the edit form with the task; saving a done task keeps it done', async () => {
    await ready(`?task=${LETTER.id}&scope=done`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    expect((within(dialog).getByRole('textbox', { name: 'العنوان' }) as HTMLInputElement).value).toBe('كتابة الرسالة');
    fireEvent.input(within(dialog).getByRole('textbox', { name: 'العنوان' }), { target: { value: 'كتابة الرسالة الجديدة' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(async () => expect((await saves())[0]).toMatchObject({ task_id: LETTER.id, title: 'كتابة الرسالة الجديدة', done: true, archived: false }));
  });

  it('the task\'s own note and a new note of its thread have two labels that say which is which', async () => {
    await ready(`?task=${LETTER.id}&scope=done`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    expect(within(dialog).getByRole('textbox', { name: 'ملاحظة المهمة (اختيارية)' })).toBeTruthy();
    expect(await within(dialog).findByRole('textbox', { name: 'ملاحظة جديدة في السلسلة' })).toBeTruthy();
  });

  it('a new note typed and not added: saving warns once and saves nothing; saving again saves the task', async () => {
    await ready(`?task=${LETTER.id}&scope=done`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    fireEvent.input(await within(dialog).findByRole('textbox', { name: 'ملاحظة جديدة في السلسلة' }), { target: { value: 'لم تُضف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('لم يُضَف إلى السلسلة');
    expect(await saves()).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(async () => expect(await saves()).toHaveLength(1));
  });

  it('a new note typed and not added: closing warns once and stays open; closing again closes', async () => {
    await ready(`?task=${LETTER.id}&scope=done`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    fireEvent.input(await within(dialog).findByRole('textbox', { name: 'ملاحظة جديدة في السلسلة' }), { target: { value: 'لم تُضف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('لم يُضَف إلى السلسلة');
    expect(screen.getByRole('dialog', { name: 'تعديل المهمة' })).toBe(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('an unknown ?task= id does not open the form and does not crash', async () => {
    await ready('?task=00000000-0000-4000-8000-00000000ffff');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rowTitles()).toHaveLength(4);
  });

  it('«أرشفة المهمة» hides the row with one note; «تراجع» brings it back at its place', async () => {
    await ready(`?task=${GIFT.id}`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'أرشفة المهمة' }));
    await waitFor(() => expect(rowTitles()).not.toContain('شراء هدية'));
    expect(note()).toContain('أُرشفت المهمة');
    expect((await saves())[0]).toMatchObject({ task_id: GIFT.id, archived: true });
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(rowTitles()).toEqual(['تقرير الأسبوع', 'مراجعة الميزانية', 'شراء هدية', 'حجز موعد']));
  });

  it('opening the form pushes a history step, so Back closes it', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'مهمة جديدة' }));
    await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    expect(location.search).toContain('new=1');
    await act(async () => {
      history.back();
      await new Promise((r) => setTimeout(r, 30));
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('«إلغاء» closes it without saving', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await listPending()).toHaveLength(0);
  });
});

describe('keyboard focus survives a row or a button leaving', () => {
  const held = (): Element | null => document.activeElement;
  const lostToBody = (): boolean => held() === null || held() === document.body || !held()?.isConnected;
  const titleOf = (name: string): HTMLElement => within(row(name)).getByRole('button', { name });

  it('«لليوم»: the row moves to the today section, and the focus goes on to the next overdue «لليوم»', async () => {
    await ready();
    const act = screen.getByRole('button', { name: 'لليوم: تقرير الأسبوع' });
    act.focus();
    expect(held()).toBe(act);
    fireEvent.click(act);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'لليوم: تقرير الأسبوع' })).toBeNull());
    await waitFor(() => expect(held()).toBe(screen.getByRole('button', { name: 'لليوم: مراجعة الميزانية' })));
    expect(lostToBody()).toBe(false);
  });

  it('«لليوم» on the last overdue row: the focus lands on the moved row title in the today section', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'لليوم: تقرير الأسبوع' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'لليوم: تقرير الأسبوع' })).toBeNull());
    const last = screen.getByRole('button', { name: 'لليوم: مراجعة الميزانية' });
    last.focus();
    fireEvent.click(last);
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: /متأخرة/ })).toBeNull());
    await waitFor(() => expect(held()).toBe(titleOf('مراجعة الميزانية')));
    expect(titleOf('مراجعة الميزانية').closest('section')?.querySelector('h2')?.textContent).toMatch(/^اليوم/);
  });

  it('«نقل الكل إلى اليوم»: the button goes, and the focus lands on the heading of the today section', async () => {
    await ready();
    const bulk = screen.getByRole('button', { name: /نقل الكل إلى اليوم/ });
    bulk.focus();
    fireEvent.click(bulk);
    await waitFor(() => expect(screen.queryByRole('button', { name: /نقل الكل إلى اليوم/ })).toBeNull());
    await waitFor(() => expect(lostToBody()).toBe(false));
    const heading = screen.getByRole('heading', { level: 2, name: /^اليوم/ });
    expect(held()).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
  });

  it('«أرشفة المهمة»: once the dialog is gone the focus lands on the next row title', async () => {
    await ready(`?task=${GIFT.id}`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    const archive = within(dialog).getByRole('button', { name: 'أرشفة المهمة' });
    archive.focus();
    fireEvent.click(archive);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(rowTitles()).not.toContain('شراء هدية'));
    await waitFor(() => expect(held()).toBe(titleOf('حجز موعد')));
  });

  it('«أرشفة المهمة» of the last row: the focus goes to the page heading', async () => {
    served = [GIFT];
    await ready(`?task=${GIFT.id}`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'أرشفة المهمة' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(held()).toBe(screen.getByRole('heading', { level: 1, name: 'المهام' })));
  });

  it('saving an edit that moves the row out of the scope leaves the focus on the next row, not on the page', async () => {
    await ready(`?task=${GIFT.id}`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    fireEvent.input(within(dialog).getByRole('textbox', { name: 'يوم محدد' }), { target: { value: '2026-12-09' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(rowTitles()).not.toContain('شراء هدية'));
    await waitFor(() => expect(held()).toBe(titleOf('حجز موعد')));
  });
});

describe('a write that fails', () => {
  it('quick add keeps what was typed when nothing was saved, and says so', async () => {
    await ready();
    const outbox = await import('../../src/sync/outbox');
    const fail = vi.spyOn(outbox, 'enqueue').mockRejectedValue(new Error('quota'));
    const box = screen.getByRole('textbox', { name: 'إضافة سريعة' }) as HTMLInputElement;
    fireEvent.input(box, { target: { value: 'مهمة لم تُحفظ' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(() => expect(note()).toContain('تعذّر حفظ المهمة'));
    expect((screen.getByRole('textbox', { name: 'إضافة سريعة' }) as HTMLInputElement).value).toBe('مهمة لم تُحفظ');
    fail.mockRestore();
  });

  it('the form stays open with what was typed and says so in a neutral line', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    const outbox = await import('../../src/sync/outbox');
    const fail = vi.spyOn(outbox, 'enqueue').mockRejectedValue(new Error('quota'));
    fireEvent.input(within(dialog).getByRole('textbox', { name: 'العنوان' }), { target: { value: 'مهمة لم تُحفظ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    expect(await within(dialog).findByText(/تعذّر حفظ المهمة/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((within(dialog).getByRole('textbox', { name: 'العنوان' }) as HTMLInputElement).value).toBe('مهمة لم تُحفظ');
    expect((within(dialog).getByRole('button', { name: 'حفظ المهمة' }) as HTMLButtonElement).disabled).toBe(false);
    fail.mockRestore();
  });

  it('«أرشفة المهمة» that cannot be saved keeps the form and says so', async () => {
    await ready(`?task=${GIFT.id}`);
    const dialog = await screen.findByRole('dialog', { name: 'تعديل المهمة' });
    const outbox = await import('../../src/sync/outbox');
    const fail = vi.spyOn(outbox, 'enqueue').mockRejectedValue(new Error('quota'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'أرشفة المهمة' }));
    expect(await within(dialog).findByText(/تعذّر حفظ المهمة/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fail.mockRestore();
  });
});

describe('the five states', () => {
  it('loading: a skeleton and the status line, no rows', async () => {
    mode = 'hang';
    await open();
    expect(screen.getByText('جارٍ التحميل')).toBeTruthy();
    expect(document.querySelector('.skeleton')).not.toBeNull();
    expect(document.querySelector('.task-row')).toBeNull();
  });

  it('empty: «لا مهام بعد» with the one-line meaning of a task, and the way to add one', async () => {
    served = [];
    await open();
    expect(await screen.findByText('لا مهام بعد')).toBeTruthy();
    expect(screen.getByText(/المهمة عمل يُنجَز مرة واحدة/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'إضافة سريعة' })).toBeTruthy();
  });

  // V3-13 (D-159): an empty list keeps the whole frame of the page, as V3-00 (`?screen=tasks&state=empty`) does: the
  // scopes, «تجميع بالهدف», the quick add and the side column stay, and the empty words sit in the list's own column.
  it('empty keeps the frame: the scopes, the side column and the quick add, the empty words inside the list column', async () => {
    served = [];
    await open();
    const title = await screen.findByText('لا مهام بعد');
    expect(screen.getByRole('group', { name: 'ترشيح المهام' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'القسم' })).toBeTruthy();
    expect(document.querySelector('.tasks-layout .tasks-aside')).not.toBeNull();
    expect(title.closest('.tasks-main')).not.toBeNull();
    expect(document.querySelector('.state-empty')).toBeNull();
  });

  it('empty in «المنجزة» keeps the frame too', async () => {
    served = [];
    await open('?scope=done');
    await screen.findByText('لا مهام بعد');
    expect(radio(/^المنجزة/).getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('.tasks-layout .tasks-aside')).not.toBeNull();
  });

  it('offline with an empty saved copy keeps the frame, with the badge', async () => {
    await writeCache('tasks:all', [], scopeTicket());
    mode = 'network';
    await open();
    expect(await screen.findByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
    expect(screen.getByText('لا مهام بعد').closest('.tasks-main')).not.toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'القسم' })).toBeTruthy();
    expect(document.querySelector('.tasks-layout .tasks-aside')).not.toBeNull();
  });

  it('each scope with nothing in it says so in its own line', async () => {
    served = [GIFT];
    await ready();
    fireEvent.click(radio(/^القادمة/));
    expect(await screen.findByText(/لا مهام قادمة/)).toBeTruthy();
    fireEvent.click(radio(/^بلا موعد/));
    expect(await screen.findByText(/لا مهام بلا موعد/)).toBeTruthy();
    fireEvent.click(radio(/^المنجزة/));
    expect(await screen.findByText(/لا مهام منجزة في آخر 30 يوماً/)).toBeTruthy();
  });

  it('error with no copy: the shared error state and a retry', async () => {
    mode = 'error';
    await open();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });

  it('error with no copy still lets a new task be written (it goes to the outbox)', async () => {
    mode = 'error';
    await open();
    await screen.findByRole('button', { name: 'إعادة المحاولة' });
    fireEvent.click(screen.getByRole('button', { name: 'مهمة جديدة' }));
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.input(within(dialog).getByRole('textbox', { name: 'العنوان' }), { target: { value: 'تُحفظ رغم الخطأ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(async () => expect(await saves()).toHaveLength(1));
  });

  it('error after a good load keeps the last copy on screen, says so, and keeps the writes queued', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    // the outbox sends it (it leaves the queue) and the server then fails the reading
    mode = 'error';
    const [sent] = await listPending();
    await discard(sent?.id ?? '');
    const banner = await screen.findByText(/تعذّر تحديث المهام الآن/, undefined, { timeout: 8000 });
    expect(banner.closest('[role="alert"]')).not.toBeNull();
    expect(rowTitles()).toContain('تقرير الأسبوع');
    // a new write still goes to the queue
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: حجز موعد' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
  }, 15_000);

  it('offline: the saved copy, the badge, and the note that writes stay on this device', async () => {
    await writeCache('tasks:all', TASKS, scopeTicket());
    mode = 'network';
    await open();
    expect(await screen.findByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
    expect(screen.getByText(/تُحفظ على هذا الجهاز بعلامة «بانتظار الإرسال»/)).toBeTruthy();
    expect(rowTitles()).toContain('شراء هدية');
    // a write while offline is still taken
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
  });

  it('success: a calm note with «تراجع», which Escape dismisses while the focus is on it', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'إنجاز: شراء هدية' }));
    await waitFor(() => expect(note()).not.toBe(''));
    const undo = screen.getByRole('button', { name: 'تراجع' });
    // the page listens for Escape once it has drawn the note
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // Escape anywhere else is not the note's: the page body, then another button
    const away = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(away);
    expect(away.defaultPrevented).toBe(false);
    expect(note()).not.toBe('');
    undo.focus();
    fireEvent.keyDown(undo, { key: 'Escape' });
    await waitFor(() => expect(note()).toBe(''));
  });
});

describe('dates and digits', () => {
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  async function everyDateIsGregorianAlone(): Promise<void> {
    const texts = [...document.querySelectorAll<HTMLElement>('.task-row, h2')].map((el) => el.textContent ?? '');
    let dates = 0;
    for (const text of texts) {
      if (!MONTHS.some((m) => text.includes(m))) continue;
      dates += 1;
      expect(text, text).not.toMatch(/هـ/);
    }
    expect(dates).toBeGreaterThan(0);
  }

  it('every date on today, upcoming and done is Gregorian, with no Hijri date beside it', async () => {
    await ready();
    await everyDateIsGregorianAlone();
    fireEvent.click(radio(/^القادمة/));
    await waitFor(() => expect(rowTitles()).toEqual(['ترتيب المكتب']));
    await everyDateIsGregorianAlone();
    fireEvent.click(radio(/^المنجزة/));
    await waitFor(() => expect(rowTitles()).toEqual(['كتابة الرسالة']));
    await everyDateIsGregorianAlone();
  });

  it('a date a week or more away is written out, Gregorian alone', async () => {
    served = [serverTask({ n: 1, title: 'بعيدة', due_day: '2026-12-20' })];
    await ready('?scope=upcoming');
    expect(row('بعيدة').textContent).toContain('20 ديسمبر');
    expect(row('بعيدة').textContent).not.toMatch(/هـ|\(/);
  });

  it('follows the digits setting', async () => {
    setDigits('arab');
    await ready();
    expect(radio(/^اليوم/).textContent).toBe('اليوم ٤');
    expect(row('شراء هدية').textContent).toContain('١ ديسمبر');
  });
});

describe('the sources of the page', () => {
  const root = resolve(import.meta.dirname, '../../src');
  const files = (dir: string): string[] =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .map((f) => join(root, dir, f));

  it('has no physical left or right in its stylesheet (logical properties only)', () => {
    const css = readFileSync(join(root, 'pages/tasks/tasks.css'), 'utf8');
    expect(css).not.toMatch(/(^|[\s{;])(margin|padding|border|inset)?-?(left|right)\s*:/m);
    expect(css).not.toMatch(/text-align:\s*(left|right)/);
    expect(css).not.toMatch(/\b(left|right)\s*:/);
  });

  it('never reads the clock itself: no Date.now( and no argument-less new Date() under tasks/ and pages/tasks/', () => {
    const all = [...files('tasks'), ...files('pages/tasks')];
    expect(all.length).toBeGreaterThan(8);
    for (const file of all) {
      const code = readFileSync(file, 'utf8');
      expect(code, file).not.toMatch(/Date\.now\(/);
      expect(code, file).not.toMatch(/new Date\(\s*\)/);
    }
  });

  it('has no inline style attribute', () => {
    for (const file of files('pages/tasks')) {
      if (!file.endsWith('.tsx')) continue;
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/\sstyle=\{/);
    }
  });
});

describe('the form: the time and the alerts of a task (V2-P10)', () => {
  it('a task with a day takes a time and two alerts; they are saved with it', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.input(within(dialog).getByRole('textbox', { name: 'العنوان' }), { target: { value: 'اتصال' } });
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'الموعد' })).getByRole('button', { name: 'غداً' }));
    fireEvent.input(within(dialog).getByLabelText('الوقت (اختياري)'), { target: { value: '09:30' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'التنبيه' }), { target: { value: '60' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'التنبيه الثاني' }), { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(async () => expect(await saves()).toHaveLength(1));
    expect((await saves())[0]).toMatchObject({ title: 'اتصال', due_day: '2026-12-02', due_time: '09:30', alert_minutes: [60, 0] });
  });

  it('a task without a day shows no time and no alert', async () => {
    await ready('?new=1');
    const dialog = await screen.findByRole('dialog', { name: 'مهمة جديدة' });
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'الموعد' })).getByRole('button', { name: 'بلا موعد' }));
    expect(within(dialog).queryByLabelText('الوقت (اختياري)')).toBeNull();
    expect(within(dialog).queryByRole('combobox', { name: 'التنبيه' })).toBeNull();
  });
});
