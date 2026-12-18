// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { CUSTOM_WORDS } from '../../src/pages/calendar/AlertSelect';
import { alertOptions, alertWords } from '../../src/pages/calendar/alerts';
import { EDIT_WORDS, NEW_WORDS } from '../../src/pages/calendar/NewSheet';
import { logHabit } from '../../src/data/events';
import { emitHabitsLogged } from '../../src/habits/logged';
import { clearOutbox, discard, flush, listPending } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { REST_BUSY, REST_PARTIAL, REST_SENT, REST_UNDONE, REST_UNREAD } from '../../src/pages/calendar/words';
import { calendarOut, habit, item, json, useCalendarHarness } from '../helpers/calendar-fixtures';
import { scopeTicket as cacheTicket, writeCache } from '../../src/data/cache';
import { calendarKey } from '../../src/pages/calendar/data';
import { habit as habitOut } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  return { ...real, scheduleFlush: vi.fn(), flush: vi.fn(async () => undefined) };
});

// V3-06 on the calendar: the weekly rest day in force shaded and named in the month and week cells (the
// server names the days), «يوم راحة لهذا اليوم» with its count and «تراجع», the all-day appointments in
// their own group, the week's appointment lines reachable by the keyboard, no line of keys (D-171), and
// «جديد» as a drawer whose custom alert is one for the appointment and the task. Tuesday 2026-11-10.

const server = useCalendarHarness();
const isRest = (e: { type: string; payload: unknown }): boolean => e.type === 'habit_logged' && (e.payload as { status?: string }).status === 'vacation';

async function open(search: string): Promise<void> {
  history.replaceState(null, '', `/calendar${search}`);
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  if (!search.includes('view=agenda')) await waitFor(() => expect(document.querySelector('.cal-panel')).not.toBeNull());
}

const cellOf = (day: string): HTMLElement => {
  const found = screen.getAllByRole('cell').find((c) => c.getAttribute('data-day') === day);
  if (!found) throw new Error(`no cell for ${day}`);
  return found;
};
const nameOf = (cell: HTMLElement): string => cell.querySelector('.cal-name')?.textContent ?? '';
const panel = () => within(document.querySelector('.cal-panel') as HTMLElement);
const sheet = async (): Promise<HTMLElement> => screen.findByRole('dialog', { name: NEW_WORDS.title });
const value = (box: HTMLElement, label: string): string => (within(box).getByLabelText(label) as HTMLInputElement).value;

describe('rest_day_cells', () => {
  it.each(['month', 'week'])('%s view: the rest day in force is shaded and named, and no other day', async (view) => {
    server.restDays = ['2026-11-13'];
    await open(`?view=${view}&day=2026-11-10`);
    await screen.findByRole('table');
    await waitFor(() => expect(cellOf('2026-11-13').getAttribute('data-rest')).toBe('true'));
    expect(nameOf(cellOf('2026-11-13'))).toContain('يوم راحة');
    expect(cellOf('2026-11-12').getAttribute('data-rest')).toBeNull();
    expect(nameOf(cellOf('2026-11-12'))).not.toContain('يوم راحة');
  });

  it('a change of the rest day: the days before it keep their own (the server names each day)', async () => {
    // Saturday from the 10th on: Friday the 6th stays a rest day, Saturday the 7th stays a working day
    server.restDays = ['2026-11-06', '2026-11-14', '2026-11-21', '2026-11-28'];
    await open('?view=month&day=2026-11-10');
    await screen.findByRole('table');
    await waitFor(() => expect(cellOf('2026-11-06').getAttribute('data-rest')).toBe('true'));
    expect(cellOf('2026-11-07').getAttribute('data-rest')).toBeNull();
    expect(cellOf('2026-11-13').getAttribute('data-rest')).toBeNull();
    expect(cellOf('2026-11-14').getAttribute('data-rest')).toBe('true');
  });

  // V3-06 review round 2 (5): the saved copy shown on a server error kept its items but dropped its rest days
  it('on a server error, the saved copy still shades and names its rest day', async () => {
    await writeCache(calendarKey('2026-11-08', '2026-11-14'), calendarOut('2026-11-08', '2026-11-14', [], 'sun', ['2026-11-13']), cacheTicket());
    server.mode = 'error';
    await open('?view=week&day=2026-11-10');
    await screen.findByText('نسخة محفوظة');
    const saved = document.querySelector('.cal-saved') as HTMLElement;
    const friday = saved.querySelector('[role="cell"][data-day="2026-11-13"]') as HTMLElement;
    expect(friday.getAttribute('data-rest')).toBe('true');
    expect(nameOf(friday)).toContain('يوم راحة');
  });

  it('the day panel says «يوم راحة» on a rest day', async () => {
    server.restDays = ['2026-11-13'];
    await open('?view=week&day=2026-11-13');
    expect(await panel().findByText('يوم راحة')).toBeTruthy();
  });
});

describe('the keys and the summary', () => {
  it('there is no line of keys and the grid is described by nothing (D-171)', async () => {
    await open('?view=month&day=2026-11-10');
    const grid = await screen.findByRole('table');
    expect(document.querySelector('.cal-keys')).toBeNull();
    expect(screen.queryByText(/PageDown/)).toBeNull();
    expect(grid.getAttribute('aria-describedby')).toBeNull();
  });
});

describe('week_appointment_lines', () => {
  // V3-06 review (MAJOR 4): every appointment line is a Tab stop, not only the selected day's (it was -1)
  it('an appointment line in a week cell is a button the keyboard reaches and opens, on every day', async () => {
    server.items = [
      { ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: 'a1', status: 'open', start: '09:00' }), end: '10:00' },
      { ...item({ kind: 'appointment', day: '2026-11-11', title: 'اجتماع', source: 'a2', status: 'open', start: '11:00' }), end: '12:00' },
    ];
    await open('?view=week&day=2026-11-10');
    const line = await waitFor(() => within(cellOf('2026-11-10')).getByRole('button', { name: /طبيب/ }));
    expect(line.tabIndex).toBe(0);
    expect(within(cellOf('2026-11-11')).getByRole('button', { name: /اجتماع/ }).tabIndex).toBe(0);
    // Enter on the line is the button's own: the grid does not take it
    expect(fireEvent.keyDown(line, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(line, { key: ' ' })).toBe(true);
    // a press on another day's line reads that day's appointments and opens «تعديل الموعد» on this one;
    // it does not reach the cell (selecting the day would take the focus before the drawer records its
    // opener), and closing gives the focus back to the line
    const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (url.pathname !== '/v1/appointments') return calendar(input);
        asked.push(url.searchParams.get('from') ?? '');
        const row = {
          id: 'a2',
          title: 'اجتماع',
          starts_at: '2026-11-11T11:00:00+03:00',
          ends_at: '2026-11-11T12:00:00+03:00',
          all_day: false,
          tz: 'Asia/Riyadh',
          note: null,
          alert_minutes: [],
          created_at: '2026-11-01T06:00:00Z',
          updated_at: '2026-11-01T06:00:00Z',
        };
        return json({ items: url.searchParams.get('from') === '2026-11-11' ? [row] : [], next_cursor: null });
      }),
    );
    const other = within(cellOf('2026-11-11')).getByRole('button', { name: /اجتماع/ });
    other.focus();
    fireEvent.click(other);
    expect(new URL(location.href).searchParams.get('day')).toBe('2026-11-10');
    const box = await screen.findByRole('dialog', { name: EDIT_WORDS.title });
    expect(asked).toEqual(['2026-11-11']);
    expect(value(box, 'العنوان')).toBe('اجتماع');
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(other));
  });
});

describe('all_day_group', () => {
  it('an all-day appointment is in its own group, not at 00:00', async () => {
    server.items = [
      item({ kind: 'appointment', day: '2026-11-10', title: 'إجازة', source: 'a3', status: 'open', start: null }),
      { ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: 'a1', status: 'open', start: '09:00' }), end: '10:00' },
    ];
    await open('?view=week&day=2026-11-10');
    const group = await panel().findByRole('heading', { name: /طوال اليوم/ });
    const list = group.closest('section') as HTMLElement;
    expect(within(list).getByText('إجازة')).toBeTruthy();
    expect(within(list).queryByText('طبيب')).toBeNull();
    // the hours toolbar has its own «00:00» button; the appointment rows never say 00:00
    expect(within(list).queryByText(/00:00/)).toBeNull();
  });
});

describe('rest_today', () => {
  it('«يوم راحة لهذا اليوم» says how many habits, rests them, and «تراجع» takes it back', async () => {
    vi.mocked(flush).mockClear();
    server.habits = [habitOut('water', 'كوب ماء'), habitOut('walk', 'المشي')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water'), habit('2026-11-10', 'none', 'المشي', 'walk')];
    await open('?view=week&day=2026-11-10');
    const button = await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ });
    await waitFor(() => expect(button.textContent).toContain('2'));
    fireEvent.click(button);
    const ask = await screen.findByRole('dialog', { name: 'يوم راحة' });
    fireEvent.click(within(ask).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect((await listPending()).filter(isRest)).toHaveLength(2));
    // the rest forces no send: its logs wait for the outbox's scheduled one, so «تراجع» can still take them
    expect(flush).not.toHaveBeenCalled();
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    fireEvent.click(undo);
    await waitFor(async () => expect((await listPending()).filter(isRest)).toHaveLength(0));
  });

  it('«تراجع» takes back the rest\'s own logs only: a log made inside the window stays', async () => {
    server.habits = [habitOut('water', 'كوب ماء')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water')];
    await open('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect((await listPending()).filter(isRest)).toHaveLength(1));
    // a log from elsewhere on the screen (the quick log), told to the page as the app does
    await logHabit('water', { status: 'done', value: 1 });
    emitHabitsLogged({});
    await new Promise((resolve) => setTimeout(resolve, 50));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect((await listPending()).filter(isRest)).toHaveLength(0));
    const left = await listPending();
    expect(left.filter((e) => e.type === 'habit_logged' && (e.payload as { status?: string }).status === 'done')).toHaveLength(1);
  });

  it('a change of person takes the «تراجع» of a rest day away', async () => {
    server.habits = [habitOut('water', 'كوب ماء')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water')];
    await open('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await screen.findByRole('button', { name: 'تراجع' });
    setCurrentUser('00000000-0000-7000-8000-00000000000b');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull());
  });

  it('reads the day again before it rests: a habit done on another device is left as it is, and each log names its day', async () => {
    server.habits = [habitOut('water', 'كوب ماء'), habitOut('walk', 'المشي')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water'), habit('2026-11-10', 'none', 'المشي', 'walk')];
    await open('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    const ask = await screen.findByRole('dialog', { name: 'يوم راحة' });
    server.logs = [{ day: '2026-11-10', habit_code: 'walk', status: 'done', value: 1 }];
    fireEvent.click(within(ask).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await screen.findByRole('button', { name: 'تراجع' });
    const rests = (await listPending()).filter(isRest);
    expect(rests.map((e) => (e.payload as { habit_code: string }).habit_code)).toEqual(['water']);
    expect(rests[0]?.payload).toMatchObject({ day: '2026-11-10' });
  });

  // V3-06 review round 2 (MAJOR 1): the dialog closed before the day was read again, so a second confirm
  // queued a second rest and «تراجع» took back only the second. One rest at a time now, from the first
  // confirm until its logs are queued.
  it('one rest at a time: the action waits from the confirm until the logs are queued, and «تراجع» takes them all back', async () => {
    server.habits = [habitOut('water', 'كوب ماء'), habitOut('walk', 'المشي')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water'), habit('2026-11-10', 'none', 'المشي', 'walk')];
    const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
    let reads = 0;
    let release: () => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (url.pathname === '/v1/habit-logs' && url.searchParams.get('from') === url.searchParams.get('to')) {
          reads += 1;
          await new Promise<void>((resolve) => (release = resolve));
        }
        return calendar(input);
      }),
    );
    await open('?view=week&day=2026-11-10');
    const action = await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ });
    fireEvent.click(action);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(() => expect(reads).toBe(1));
    expect((panel().getByRole('button', { name: /يوم راحة لهذا اليوم/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(panel().getByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    expect(screen.queryByRole('dialog', { name: 'يوم راحة' })).toBeNull();
    release();
    await screen.findByRole('button', { name: 'تراجع' });
    expect(reads).toBe(1);
    expect((await listPending()).filter(isRest)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect((await listPending()).filter(isRest)).toHaveLength(0));
  });

  // V3-06 review round 2 (4): when the day cannot be read again, the rest is refused and said so, rather
  // than queued from the page's own (older) reading
  it('refuses the rest, and says so, when the day cannot be read again', async () => {
    server.habits = [habitOut('water', 'كوب ماء')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water')];
    const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
    await open('?view=week&day=2026-11-10');
    const action = await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (url.pathname === '/v1/habit-logs' && url.searchParams.get('from') === url.searchParams.get('to')) throw new TypeError('Failed to fetch');
        return calendar(input);
      }),
    );
    fireEvent.click(action);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    expect(await screen.findByText(REST_UNREAD)).toBeTruthy();
    expect((await listPending()).filter(isRest)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
  });

  it('«تراجع» that cannot take the rest back says it may be sent already, not «أُلغي»', async () => {
    server.habits = [habitOut('water', 'كوب ماء')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water')];
    await open('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await screen.findByRole('button', { name: 'تراجع' });
    // another tab sent it: the row is gone from the shared outbox
    await clearOutbox();
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(REST_SENT)).toBeTruthy();
    expect(REST_SENT).toContain('ربما');
    expect(screen.queryByText(REST_UNDONE)).toBeNull();
  });

  // V3-06 cleanup round: while another tab sends, nothing is taken back and that is not «sent»
  it('«تراجع» while another tab sends takes nothing, says so, and stays offered', async () => {
    server.habits = [habitOut('water', 'كوب ماء')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water')];
    await open('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await screen.findByRole('button', { name: 'تراجع' });
    // another tab holds the flush lock: a request «if available» gets no lock
    const busy = { request: (_name: string, _options: unknown, task: (lock: null) => unknown) => Promise.resolve(task(null)) };
    Object.defineProperty(globalThis.navigator, 'locks', { value: busy, configurable: true });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
      expect(await screen.findByText(REST_BUSY)).toBeTruthy();
      expect(screen.queryByText(REST_SENT)).toBeNull();
      expect((await listPending()).filter(isRest)).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'تراجع' })).toBeTruthy();
    } finally {
      Reflect.deleteProperty(globalThis.navigator, 'locks');
    }
    // the lock is free again: the same «تراجع» takes it back
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(REST_UNDONE)).toBeTruthy();
    expect((await listPending()).filter(isRest)).toHaveLength(0);
  });

  it('«تراجع» that takes back some of the rest and finds the rest sent says it was partial', async () => {
    server.habits = [habitOut('water', 'كوب ماء'), habitOut('read', 'قراءة')];
    server.items = [habit('2026-11-10', 'none', 'كوب ماء', 'water'), habit('2026-11-10', 'none', 'قراءة', 'read')];
    await open('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /يوم راحة لهذا اليوم/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await screen.findByRole('button', { name: 'تراجع' });
    const rests = (await listPending()).filter(isRest);
    expect(rests).toHaveLength(2);
    // another tab sent one of them
    expect(await discard(rests[0]!.id)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(REST_PARTIAL)).toBeTruthy();
    expect(screen.queryByText(REST_UNDONE)).toBeNull();
    expect((await listPending()).filter(isRest)).toHaveLength(0);
  });

  it('is offered on today only', async () => {
    server.habits = [habitOut('water', 'كوب ماء')];
    await open('?view=week&day=2026-11-12');
    await screen.findByRole('table');
    expect(panel().queryByRole('button', { name: /يوم راحة لهذا اليوم/ })).toBeNull();
  });
});

describe('new_drawer', () => {
  it('«جديد» opens as a drawer, and the day is said in words under its field', async () => {
    await open('?view=week&day=2026-12-15&new=event');
    const box = await sheet();
    expect(box.classList.contains('drawer')).toBe(true);
    expect(box.textContent).toContain('15 ديسمبر 2026');
  });

  it('«قبل 10 دقائق» is no longer a ready choice; a stored 10 still reads', () => {
    expect(alertOptions(true).map((o) => o.value)).not.toContain('10');
    expect(alertOptions(true).map((o) => o.value)).toContain('15');
    expect(alertWords(10)).toBe('قبل 10 دقائق');
  });

  it('the custom alert is one for both kinds: a switch to a task keeps it, and the task is saved with it', async () => {
    await open('?view=week&day=2026-11-12&new=event');
    const box = await sheet();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'تقرير' } });
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: 'custom' } });
    fireEvent.input(within(box).getByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`), { target: { value: '3' } });
    fireEvent.change(within(box).getByLabelText(`${CUSTOM_WORDS.unit} (التنبيه)`), { target: { value: 'hour' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'مهمة' }));
    expect(value(box, `${CUSTOM_WORDS.amount} (التنبيه)`)).toBe('3');
    fireEvent.input(within(box).getByLabelText('الوقت (اختياري)'), { target: { value: '18:00' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [saved] = (await listPending()).filter((e) => e.type === 'task_saved');
    expect(saved?.payload).toMatchObject({ title: 'تقرير', due_day: '2026-11-12', due_time: '18:00', alert_minutes: [180] });
  });

  it('each kind keeps its own draft: the first switch carries the title, and each comes back as it was left', async () => {
    await open('?view=week&day=2026-11-12&new=event');
    const box = await sheet();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'مهمة' }));
    expect(value(box, 'العنوان')).toBe('طبيب');
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'شراء دواء' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'موعد' }));
    expect(value(box, 'العنوان')).toBe('طبيب');
    fireEvent.click(within(box).getByRole('radio', { name: 'مهمة' }));
    expect(value(box, 'العنوان')).toBe('شراء دواء');
  });

  // V3-06 review (MAJOR 5): a restored draft redrew its alerts and lost the amount and unit typed
  it('each kind keeps its own custom alert as typed, amount and unit', async () => {
    await open('?view=week&day=2026-11-12&new=event');
    const box = await sheet();
    const amount = (): string => value(box, `${CUSTOM_WORDS.amount} (التنبيه)`);
    const unit = (): string => value(box, `${CUSTOM_WORDS.unit} (التنبيه)`);
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: 'custom' } });
    fireEvent.input(within(box).getByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`), { target: { value: '3' } });
    fireEvent.change(within(box).getByLabelText(`${CUSTOM_WORDS.unit} (التنبيه)`), { target: { value: 'hour' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'مهمة' }));
    fireEvent.input(within(box).getByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`), { target: { value: '2' } });
    fireEvent.change(within(box).getByLabelText(`${CUSTOM_WORDS.unit} (التنبيه)`), { target: { value: 'day' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'موعد' }));
    expect([amount(), unit()]).toEqual(['3', 'hour']);
    fireEvent.click(within(box).getByRole('radio', { name: 'مهمة' }));
    expect([amount(), unit()]).toEqual(['2', 'day']);
  });

  it('a task whose day is cleared keeps its time and alert: it asks for a day, and nothing is saved', async () => {
    await open('?view=week&day=2026-11-12&new=task&time=18:00');
    const box = await sheet();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'تقرير' } });
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: '30' } });
    fireEvent.input(within(box).getByLabelText('اليوم'), { target: { value: '' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ المهمة' }));
    expect(await within(box).findByText(NEW_WORDS.dayForTime)).toBeTruthy();
    expect(value(box, 'الوقت (اختياري)')).toBe('18:00');
    expect(value(box, 'التنبيه')).toBe('30');
    expect((await listPending()).filter((e) => e.type === 'task_saved')).toHaveLength(0);
  });

  it('a task with no day and no time or alert is saved with no day', async () => {
    await open('?view=week&day=2026-11-12&new=task');
    const box = await sheet();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'فكرة' } });
    fireEvent.input(within(box).getByLabelText('اليوم'), { target: { value: '' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [saved] = (await listPending()).filter((e) => e.type === 'task_saved');
    expect(saved?.payload).toMatchObject({ title: 'فكرة', due_day: null, due_time: null, alert_minutes: [] });
  });
});

// V3-06 review (minors): the month cell names its first appointments and tasks as the prototype does;
// an empty day offers «موعد جديد» and «مهمة جديدة»; a first-run hint that stays closed once closed.
describe('v3_06_review_minors', () => {
  it('a month cell shows its first two appointments and tasks with their times, and how many more', async () => {
    server.items = [
      item({ kind: 'appointment', day: '2026-11-12', title: 'طبيب', source: 'a1', status: 'open', start: '09:00' }),
      item({ kind: 'task', day: '2026-11-12', title: 'تقرير', source: 't1' }),
      item({ kind: 'appointment', day: '2026-11-12', title: 'اجتماع', source: 'a2', status: 'open', start: '15:00' }),
      habit('2026-11-12', 'done', 'ماء', 'water'),
    ];
    await open('?view=month&day=2026-11-10');
    await screen.findByRole('table');
    await waitFor(() => expect(cellOf('2026-11-12').querySelector('.cal-its')).not.toBeNull());
    const lines = cellOf('2026-11-12').querySelector('.cal-its') as HTMLElement;
    expect(lines.textContent).toContain('09:00 طبيب');
    expect(lines.textContent).toContain('تقرير');
    expect(lines.textContent).not.toContain('اجتماع');
    expect(lines.textContent).not.toContain('ماء');
    expect(lines.querySelector('.cal-it-more')?.textContent).toBe('+1 أخرى');
  });

  // V3-13 (D-188): a cell is narrow, and V3-00 cuts a line there with an ellipsis (`.ce > span:last-child`, `.wb b`); the
  // line then carries its whole words as its title, so the cut is never the only place they are.
  it('a line of a month or week cell carries its whole words as its title', async () => {
    server.items = [
      item({ kind: 'appointment', day: '2026-11-12', title: 'المحطة التجريبية الثانية في خانة ضيقة', source: 'a1', status: 'open', start: '09:00' }),
      item({ kind: 'appointment', day: '2026-11-12', title: 'إجازة', source: 'a3', status: 'open', start: null }),
      item({ kind: 'task', day: '2026-11-11', title: 'تقرير', source: 't1' }),
    ];
    await open('?view=week&day=2026-11-10');
    await screen.findByRole('table');
    await waitFor(() => expect(cellOf('2026-11-12').querySelectorAll('.cal-it')).toHaveLength(2));
    expect([...cellOf('2026-11-12').querySelectorAll<HTMLElement>('.cal-it')].map((el) => el.getAttribute('title'))).toEqual([
      'طوال اليوم · إجازة',
      '09:00 المحطة التجريبية الثانية في خانة ضيقة',
    ]);
    expect(within(cellOf('2026-11-11')).getByRole('link', { name: /تقرير/ }).getAttribute('title')).toBe('تقرير');
  });

  // V3-06 review round 2 (5): the week cell put an all-day appointment among the timed ones, and its tasks
  // did not open
  it('a week cell sets the all-day appointments apart, first, and its task lines open the task', async () => {
    server.items = [
      item({ kind: 'appointment', day: '2026-11-12', title: 'طبيب', source: 'a1', status: 'open', start: '09:00' }),
      item({ kind: 'appointment', day: '2026-11-12', title: 'إجازة', source: 'a3', status: 'open', start: null }),
      item({ kind: 'task', day: '2026-11-11', title: 'تقرير', source: 't1' }),
    ];
    await open('?view=week&day=2026-11-10');
    await screen.findByRole('table');
    await waitFor(() => expect(cellOf('2026-11-12').querySelectorAll('.cal-it')).toHaveLength(2));
    const [first, second] = [...cellOf('2026-11-12').querySelectorAll<HTMLElement>('.cal-it')];
    expect(first!.classList.contains('cal-it-allday')).toBe(true);
    expect(first!.textContent).toContain('طوال اليوم');
    expect(first!.textContent).toContain('إجازة');
    expect(second!.textContent).toContain('09:00 طبيب');
    const task = within(cellOf('2026-11-11')).getByRole('link', { name: /تقرير/ });
    expect(task.getAttribute('href')).toBe('/tasks?task=t1');
    // the app's router takes the press (it listens on the window and prevents the page load): a line that
    // stopped the click on its way up would load the whole app again
    expect(fireEvent.click(task)).toBe(false);
    await waitFor(() => expect(location.pathname).toBe('/tasks'));
    expect(location.search).toBe('?task=t1');
  });

  it('an empty day offers a new appointment and a new task on that day', async () => {
    await open('?view=week&day=2026-11-12');
    await waitFor(() => expect(panel().getByRole('button', { name: 'مهمة جديدة' })).toBeTruthy());
    fireEvent.click(panel().getByRole('button', { name: 'مهمة جديدة' }));
    const box = await sheet();
    expect(within(box).getByRole('radio', { name: 'مهمة' }).getAttribute('aria-checked')).toBe('true');
    expect(new URL(location.href).searchParams.get('day')).toBe('2026-11-12');
  });

  it('a first-run hint says how the page works and stays closed once closed', async () => {
    localStorage.removeItem('yawmi:calendar-hint-closed');
    await open('?view=month&day=2026-11-10');
    const close = await screen.findByRole('button', { name: 'إخفاء التلميح' });
    fireEvent.click(close);
    expect(screen.queryByRole('button', { name: 'إخفاء التلميح' })).toBeNull();
    expect(localStorage.getItem('yawmi:calendar-hint-closed')).toBe('1');
  });
});
