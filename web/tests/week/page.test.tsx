// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import { goalsQueryKey } from '../../src/goals/data';
import { setCalendar } from '../../src/lib/calendar';
import { calendarKey } from '../../src/pages/calendar/data';
import WeekPage from '../../src/pages/week';
import { enqueue, listPending } from '../../src/sync/outbox';
import { SAVE_FAILED } from '../../src/tasks/words';
import { TITLE_EMPTY } from '../../src/tasks/save-task';
import { TASKS_KEY } from '../../src/tasks/useTasks';
import { calendarOut, habit } from '../helpers/calendar-fixtures';
import { EMPTY_GOALS, milestone, outcome } from '../helpers/goals-fixtures';
import { serverTask } from '../tasks/fixtures';
import { useWeekHarness } from './harness';

vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  // enqueue stays the real one; a test can make one write fail (the device store refusing it)
  return { ...real, scheduleFlush: vi.fn(), enqueue: vi.fn(real.enqueue) };
});

// The page `/week` against a fake server. Today is Tuesday 2026-11-10; the person's week starts on
// Sunday unless a test says otherwise, so the week of today is 8 to 14 November.

const server = useWeekHarness();

async function open(search = ''): Promise<void> {
  history.replaceState(null, '', `/week${search}`);
  render(
    <LocationProvider>
      <WeekPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'هذا الأسبوع' });
}

const strip = (): HTMLElement => screen.getByRole('list', { name: 'أيام الأسبوع' });
const stripDays = (): string[] => within(strip()).getAllByRole('listitem').map((li) => li.getAttribute('data-day') ?? '');
const tasksCard = (): HTMLElement => screen.getByRole('region', { name: 'مهام الأسبوع' });

const LATE = serverTask({ n: 1, title: 'تقرير متأخر', due_day: '2026-11-03' });
const MONDAY = serverTask({ n: 2, title: 'حجز موعد', due_day: '2026-11-09' });
const TUESDAY = serverTask({ n: 3, title: 'شراء هدية', due_day: '2026-11-10' });
const NEXT = serverTask({ n: 4, title: 'مهمة الأسبوع القادم', due_day: '2026-11-17' });

describe('week_start', () => {
  it('starts the week of today on Sunday by default, and marks today', async () => {
    await open();
    await waitFor(() => expect(stripDays()).toHaveLength(7));
    expect(stripDays()[0]).toBe('2026-11-08');
    expect(stripDays()[6]).toBe('2026-11-14');
    const today = within(strip()).getAllByRole('listitem').find((li) => li.getAttribute('aria-current') === 'date');
    expect(today?.getAttribute('data-day')).toBe('2026-11-10');
    expect(within(today as HTMLElement).getByText('اليوم')).toBeTruthy();
    await waitFor(() => expect(server.spans).toContainEqual({ from: '2026-11-08', to: '2026-11-14' }));
  });

  it('starts on the day the person chose (Saturday)', async () => {
    setCalendar({ weekStart: 'sat' });
    await open();
    await waitFor(() => expect(stripDays()[0]).toBe('2026-11-07'));
    await waitFor(() => expect(server.spans).toContainEqual({ from: '2026-11-07', to: '2026-11-13' }));
  });
});

describe('week_navigation', () => {
  it('opens the week of ?start=, snapped to its first day', async () => {
    await open('?start=2026-11-18');
    await waitFor(() => expect(stripDays()[0]).toBe('2026-11-15'));
    expect(screen.getByText(/15 نوفمبر – 21 نوفمبر 2026/)).toBeTruthy();
  });

  it('steps to the next and previous week in the address, and «هذا الأسبوع» comes back', async () => {
    await open();
    const nav = screen.getByRole('group', { name: 'التنقل بين الأسابيع' });
    // on the week of today there is no way «back to this week»
    expect(within(nav).queryByRole('button', { name: 'هذا الأسبوع' })).toBeNull();
    fireEvent.click(within(nav).getByRole('button', { name: 'الأسبوع التالي' }));
    await waitFor(() => expect(location.search).toBe('?start=2026-11-15'));
    await waitFor(() => expect(stripDays()[0]).toBe('2026-11-15'));
    fireEvent.click(within(nav).getByRole('button', { name: 'الأسبوع السابق' }));
    fireEvent.click(screen.getByRole('button', { name: 'الأسبوع السابق' }));
    await waitFor(() => expect(location.search).toBe('?start=2026-11-01'));
    fireEvent.click(within(nav).getByRole('button', { name: 'هذا الأسبوع' }));
    await waitFor(() => expect(location.pathname + location.search).toBe('/week'));
    await waitFor(() => expect(stripDays()[0]).toBe('2026-11-08'));
  });
});

describe('week_tasks', () => {
  it('groups the tasks by their day, the late ones first, and counts them on the strip', async () => {
    server.tasks = [NEXT, TUESDAY, MONDAY, LATE];
    await open();
    const card = await waitFor(() => tasksCard());
    await within(card).findByText('شراء هدية');
    const groups = within(card).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(groups[0]).toMatch(/^متأخرة/);
    expect(groups.slice(1)).toEqual([
      expect.stringMatching(/^الأحد 8 نوفمبر/),
      expect.stringMatching(/^الاثنين 9 نوفمبر/),
      expect.stringMatching(/^الثلاثاء 10 نوفمبر/),
      expect.stringMatching(/^الأربعاء 11 نوفمبر/),
      expect.stringMatching(/^الخميس 12 نوفمبر/),
      expect.stringMatching(/^الجمعة 13 نوفمبر/),
      expect.stringMatching(/^السبت 14 نوفمبر/),
    ]);
    const late = within(card).getByRole('heading', { level: 3, name: /^متأخرة/ }).closest('section') as HTMLElement;
    expect(within(late).getByText('تقرير متأخر')).toBeTruthy();
    const monday = within(card).getByRole('heading', { level: 3, name: /^الاثنين/ }).closest('section') as HTMLElement;
    expect(within(monday).getByText('حجز موعد')).toBeTruthy();
    expect(within(card).queryByText('مهمة الأسبوع القادم')).toBeNull();
    const tuesday = within(strip()).getAllByRole('listitem')[2] as HTMLElement;
    expect(tuesday.textContent).toContain('المهام 0 من 1');
  });

  it('adds a task on the day chosen, through the outbox, and it shows under that day at once', async () => {
    await open();
    const card = await waitFor(() => tasksCard());
    const field = await within(card).findByLabelText('مهمة جديدة لهذا الأسبوع');
    fireEvent.click(within(card).getByRole('button', { name: /الخميس/ }));
    fireEvent.input(field, { target: { value: 'زيارة الأهل' } });
    fireEvent.click(within(card).getByRole('button', { name: 'إضافة' }));
    await waitFor(async () => {
      const queued = await listPending();
      expect(queued.map((e) => [e.type, e.payload.title, e.payload.due_day])).toEqual([['task_saved', 'زيارة الأهل', '2026-11-12']]);
    });
    const thursday = (await within(card).findByRole('heading', { level: 3, name: /^الخميس/ })).closest('section') as HTMLElement;
    expect(await within(thursday).findByText('زيارة الأهل')).toBeTruthy();
  });

  it('an empty title is said under the field and nothing is queued', async () => {
    await open();
    const card = await waitFor(() => tasksCard());
    await within(card).findByLabelText('مهمة جديدة لهذا الأسبوع');
    fireEvent.click(within(card).getByRole('button', { name: 'إضافة' }));
    expect(await within(card).findByText(TITLE_EMPTY)).toBeTruthy();
    expect(await listPending()).toEqual([]);
  });

  it('a task the device could not save says so where it was typed, and the title stays', async () => {
    await open();
    const card = await waitFor(() => tasksCard());
    const field = await within(card).findByLabelText('مهمة جديدة لهذا الأسبوع');
    vi.mocked(enqueue).mockRejectedValueOnce(new Error('the store refused'));
    fireEvent.input(field, { target: { value: 'زيارة الأهل' } });
    fireEvent.click(within(card).getByRole('button', { name: 'إضافة' }));
    expect(await within(card).findByText(SAVE_FAILED)).toBeTruthy();
    expect((field as HTMLInputElement).value).toBe('زيارة الأهل');
  });

  it('a tick the device could not save says so on the page, not only to a screen reader', async () => {
    server.tasks = [TUESDAY];
    await open();
    const card = await waitFor(() => tasksCard());
    const check = await within(card).findByRole('button', { name: 'إنجاز: شراء هدية' });
    vi.mocked(enqueue).mockRejectedValueOnce(new Error('the store refused'));
    fireEvent.click(check);
    const note = await screen.findByText(SAVE_FAILED);
    expect(note.closest('.visually-hidden')).toBeNull();
  });

  it('opens a task in the tasks page', async () => {
    server.tasks = [TUESDAY];
    await open();
    const title = await within(await waitFor(() => tasksCard())).findByRole('link', { name: 'شراء هدية' });
    expect(title.getAttribute('href')).toBe(`/tasks?task=${TUESDAY.id}`);
  });
});

describe('week_habits_and_goals', () => {
  it('draws a habit × day grid with a word in each cell, and the day share on the strip', async () => {
    server.items = [habit('2026-11-09', 'done', 'كوب ماء', 'water'), habit('2026-11-10', 'none', 'كوب ماء', 'water'), habit('2026-11-09', 'none', 'مشي', 'walk')];
    await open();
    const table = await screen.findByRole('table', { name: 'العادات في أيام الأسبوع' });
    const row = within(table).getByRole('rowheader', { name: 'كوب ماء' }).closest('tr') as HTMLElement;
    const cells = within(row).getAllByRole('cell');
    expect(cells).toHaveLength(7);
    expect(cells[1]?.textContent).toContain('منجزة');
    expect(cells[2]?.textContent).toContain('مجدولة');
    expect(cells[0]?.textContent).toContain('غير مجدولة');
    const monday = within(strip()).getAllByRole('listitem')[1] as HTMLElement;
    expect(monday.textContent).toContain('العادات 1 من 2');
    expect(within(monday).getByRole('img', { name: /50%/ })).toBeTruthy();
  });

  it('while the next week loads, the habits of the week are not said to be none', async () => {
    server.items = [habit('2026-11-09', 'done', 'كوب ماء', 'water')];
    await open();
    await screen.findByRole('rowheader', { name: 'كوب ماء' });
    server.mode.calendar = 'hang';
    fireEvent.click(screen.getByRole('button', { name: 'الأسبوع التالي' }));
    await waitFor(() => expect(stripDays()[0]).toBe('2026-11-15'));
    expect(screen.queryByText('لا عادات مجدولة في هذا الأسبوع.')).toBeNull();
    expect(within(strip()).queryByText('لا عادات')).toBeNull();
    expect(within(strip()).getAllByText('…')).toHaveLength(7);
  });

  it('lists the running goals with the milestones due this week', async () => {
    server.goals = {
      ...EMPTY_GOALS,
      outcomes: [outcome('G-00000002', { completion: 0.5, milestones_total: 2, milestones_done: 1 })],
      milestones: [milestone('m1', 'إنهاء الفصل الأول', { outcome_code: 'G-00000002', due_date: '2026-11-12' })],
    };
    await open();
    const card = await screen.findByRole('region', { name: 'الأهداف' });
    const goal = await within(card).findByRole('link', { name: 'الصحة النفسية' });
    expect(goal.getAttribute('href')).toBe('/goals/G-00000002');
    expect(within(card).getByText('إنهاء الفصل الأول')).toBeTruthy();
    expect(within(card).getByText(/الخميس 12 نوفمبر/)).toBeTruthy();
  });
});

describe('week_states', () => {
  it('empty: calm sentences in each section, and the seven days still drawn', async () => {
    await open();
    expect(await screen.findByText('لا مهام لهذا الأسبوع بعد.')).toBeTruthy();
    expect(await screen.findByText('لا عادات مجدولة في هذا الأسبوع.')).toBeTruthy();
    expect(await screen.findByText('لا أهداف جارية.')).toBeTruthy();
    expect(stripDays()).toHaveLength(7);
  });

  it('offline: the saved copies, with the note «نسخة محفوظة · بلا اتصال»', async () => {
    const ticket = scopeTicket();
    await writeCache(calendarKey('2026-11-08', '2026-11-14'), calendarOut('2026-11-08', '2026-11-14', [habit('2026-11-09', 'done', 'كوب ماء')]), ticket);
    await writeCache(TASKS_KEY, [MONDAY], ticket);
    await writeCache(goalsQueryKey, { ...EMPTY_GOALS, outcomes: [outcome('G-00000001')] }, ticket);
    server.all('network');
    await open();
    expect(await within(await waitFor(() => tasksCard())).findByText('حجز موعد')).toBeTruthy();
    expect(await screen.findByRole('rowheader', { name: 'كوب ماء' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'الصحة الجسدية' })).toBeTruthy();
    expect((await screen.findAllByText('نسخة محفوظة · بلا اتصال')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('load failure: each section says so with a retry, and a retry that works brings the data', async () => {
    server.all('error');
    await open();
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(3));
    expect(screen.getAllByRole('button', { name: 'إعادة المحاولة' })).toHaveLength(3);
    server.all('ok');
    server.tasks = [TUESDAY];
    fireEvent.click(within(tasksCard()).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await within(tasksCard()).findByText('شراء هدية')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
  });
});
