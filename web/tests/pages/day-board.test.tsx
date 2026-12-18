// @vitest-environment happy-dom
// V3-05: the full «اليوم» board on `/day` (D-171 #11, plan section 3.2): the tasks and habits of the day in one
// column, «خط اليوم» in the other, and the links to the morning, the evening and the log. `/day` is the board:
// it never sends the person on to the morning form.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';

// the one-session start of the focus (V3-02): stubbed, so the test sees what the board asks of it
const begin = vi.hoisted(() => vi.fn());
vi.mock('../../src/focus/start', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/focus/start')>();
  return { ...original, beginFocus: begin };
});

vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

import DayBoard from '../../src/pages/day/board';
import { clearOutbox, closeDb, listPending, openDb } from '../../src/sync/outbox';
import { habit, type HabitLogOut, type HabitOut, type JournalEntryOut, todayOut } from '../helpers/today-fixtures';

type CalendarItem = components['schemas']['CalendarItem'];
type GoalTaskOut = components['schemas']['GoalTaskOut'];

// 10:40 in Riyadh on Tuesday 2026-11-10.
const NOW = '2026-11-10T07:40:00Z';
const DAY = '2026-11-10';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const task = (id: string, title: string, over: Partial<GoalTaskOut> = {}): GoalTaskOut => ({
  archived: false,
  done_at: null,
  due_day: DAY,
  goal_ref: null,
  id,
  note: null,
  position: 1,
  title,
  ...over,
});

const cal = (over: Partial<CalendarItem>): CalendarItem => ({
  category: null,
  day: DAY,
  end: null,
  goal_ref: null,
  rest: false,
  id: `c:${over.title ?? 'x'}`,
  kind: 'appointment',
  minutes: null,
  part: null,
  source_ref: 'a1',
  start: null,
  status: 'open',
  title: 'موعد',
  ...over,
});

interface Server {
  tasks?: GoalTaskOut[];
  habits?: HabitOut[];
  logs?: HabitLogOut[];
  journal?: JournalEntryOut[];
  calendar?: CalendarItem[];
  fail?: 'network';
  /** These paths answer 500 (a refusal, not a lost connection). */
  refuse?: readonly string[];
}

function serve(data: Server = {}) {
  const habits = data.habits ?? [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : new Request(String(input));
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'POST') return new Promise<Response>(() => undefined);
    if (data.fail === 'network') throw new TypeError('Failed to fetch');
    if (data.refuse?.includes(url.pathname)) return json({ detail: 'خطأ' }, 500);
    switch (url.pathname) {
      case '/v1/today':
        return json(todayOut(habits));
      case '/v1/habits':
        return json(habits);
      case '/v1/habit-logs':
        return json({ logs: data.logs ?? [] });
      case '/v1/journal':
        return json({ entries: data.journal ?? [] });
      case '/v1/mood':
        return json({ logs: [] });
      case '/v1/tasks':
        return json({ items: data.tasks ?? [] });
      case '/v1/calendar':
        return json({ from: DAY, to: DAY, days: 1, items: data.calendar ?? [] });
      default:
        return json({ detail: 'not found' }, 404);
    }
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function Routed() {
  return (
    <LocationProvider>
      <Router>
        <Route path="/day" component={DayBoard} />
        <Route path="/day/morning" component={() => <h1>يومية الصباح</h1>} />
      </Router>
    </LocationProvider>
  );
}

async function openBoard() {
  history.replaceState(null, '', '/day');
  const view = render(<Routed />);
  await screen.findByRole('heading', { level: 1, name: 'اليوم' });
  return view;
}

const region = (name: string | RegExp): Promise<HTMLElement> => screen.findByRole('region', { name });

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  begin.mockReset();
  begin.mockResolvedValue({ startedAt: NOW, plannedMinutes: 50 });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  await clearOutbox();
});

afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('/day is the board (acceptance 1)', () => {
  it('stays on /day and shows the tasks, the habits and the line of the day', async () => {
    serve({ tasks: [task('t1', 'مراجعة الميزانية')], habits: [habit('walk', 'المشي')] });
    await openBoard();
    await screen.findByText('مراجعة الميزانية');
    expect(location.pathname).toBe('/day');
    expect(await region(/^مهام اليوم/)).toBeTruthy();
    expect(await region(/^عادات اليوم/)).toBeTruthy();
    expect(await region('خط اليوم')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'يومية الصباح' })).toBeNull();
  });

  it('names the day in Gregorian, and links to the morning, the evening and the log with their state', async () => {
    serve({ journal: [{ day: DAY, part: 'morning', logged_at: `${DAY}T04:00:00Z`, answers: { priorities: [] } }] });
    await openBoard();
    expect(screen.getByText(/الثلاثاء، 10 نوفمبر 2026/)).toBeTruthy();
    const morning = await screen.findByRole('link', { name: /يومية الصباح/ });
    expect(morning.getAttribute('href')).toBe('/day/morning');
    await waitFor(() => expect(morning.textContent).toContain('محفوظة'));
    const evening = screen.getByRole('link', { name: /يومية المساء/ });
    expect(evening.getAttribute('href')).toBe('/day/evening');
    expect(evening.textContent).toContain('مفتوحة');
    expect(screen.getByRole('link', { name: /الحماس والامتنان/ }).getAttribute('href')).toBe('/day/log');
  });
});

// GPT review r1 #4: the header's next step after a saved morning carries its planned minutes, by the same start
// as the morning's dock (one session at a time); without a positive figure it is the plain focus page.
describe('the next step of the header', () => {
  const morning = (planned: number | null): JournalEntryOut => ({
    day: DAY,
    part: 'morning',
    logged_at: `${DAY}T04:00:00Z`,
    answers: { priorities: [], planned_minutes: planned },
  });

  it('after a saved morning of 50 minutes is «بدء تركيز 50 دقيقة», which starts that session and opens /focus', async () => {
    serve({ journal: [morning(50)] });
    await openBoard();
    const head = document.querySelector('.board-head') as HTMLElement;
    const start = await within(head).findByRole('link', { name: 'بدء تركيز 50 دقيقة' });
    expect(start.getAttribute('href')).toBe('/focus?minutes=50');
    fireEvent.click(start);
    await waitFor(() => expect(location.pathname).toBe('/focus'));
    expect(begin).toHaveBeenCalledWith({ minutes: 50 });
  });

  it('after a saved morning of 0 minutes is the plain «بدء تركيز», and starts nothing', async () => {
    serve({ journal: [morning(0)] });
    await openBoard();
    const head = document.querySelector('.board-head') as HTMLElement;
    const start = await within(head).findByRole('link', { name: 'بدء تركيز' });
    expect(start.getAttribute('href')).toBe('/focus');
    expect(begin).not.toHaveBeenCalled();
  });
});

describe('«مهام اليوم»', () => {
  it('splits the late from the due, with counts, and «كل المهام»', async () => {
    serve({
      tasks: [
        task('t1', 'إرسال العرض', { due_day: '2026-11-09' }),
        task('t2', 'مراجعة الميزانية'),
        task('t3', 'حجز الموعد', { position: 2 }),
      ],
    });
    await openBoard();
    const card = await region(/^مهام اليوم/);
    await within(card).findByText('إرسال العرض');
    expect(within(card).getByText('متأخرة (1)')).toBeTruthy();
    expect(within(card).getByText('مستحقة اليوم (2)')).toBeTruthy();
    expect(within(card).getByRole('link', { name: /كل المهام/ }).getAttribute('href')).toBe('/tasks');
  });

  it('«نقل إلى اليوم» moves the late rows shown to today, and «تراجع» takes the move back', async () => {
    serve({ tasks: [task('t1', 'إرسال العرض', { due_day: '2026-11-09' }), task('t2', 'مراجعة الميزانية')] });
    await openBoard();
    const card = await region(/^مهام اليوم/);
    await within(card).findByText('إرسال العرض');
    fireEvent.click(within(card).getByRole('button', { name: /نقل إلى اليوم/ }));
    await waitFor(async () => expect((await listPending()).filter((e) => e.type === 'task_saved')).toHaveLength(1));
    const saved = (await listPending()).find((e) => e.type === 'task_saved');
    expect((saved?.payload as { task_id: string }).task_id).toBe('t1');
    expect((saved?.payload as { due_day: string }).due_day).toBe(DAY);
    await screen.findByText(/نُقلت إلى اليوم/);
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect((await listPending()).filter((e) => e.type === 'task_saved')).toHaveLength(0));
  });

  it('with seven late tasks five are shown, «نقل الكل إلى اليوم» moves those five only, and the rest is a link', async () => {
    serve({ tasks: Array.from({ length: 7 }, (_, i) => task(`l${i}`, `متأخرة ${i + 1}`, { due_day: '2026-11-0' + (i + 1), position: i })) });
    await openBoard();
    const card = await region(/^مهام اليوم/);
    await within(card).findByText('متأخرة (7)');
    expect(within(card).getAllByRole('button', { name: /^إنجاز: متأخرة/ })).toHaveLength(5);
    expect(within(card).getByRole('link', { name: /2 مهام أخرى في المهام/ }).getAttribute('href')).toBe('/tasks');
    fireEvent.click(within(card).getByRole('button', { name: /نقل الكل إلى اليوم/ }));
    await waitFor(async () => expect((await listPending()).filter((e) => e.type === 'task_saved')).toHaveLength(5));
    const moved = (await listPending()).map((e) => (e.payload as { task_id: string }).task_id).sort();
    expect(moved).toEqual(['l0', 'l1', 'l2', 'l3', 'l4']);
  });

  it('a tick on the last open task says «أُنجزت كل مهام اليوم» and keeps the done list', async () => {
    serve({ tasks: [task('t1', 'مراجعة الميزانية')] });
    await openBoard();
    const card = await region(/^مهام اليوم/);
    fireEvent.click(await within(card).findByRole('button', { name: 'إنجاز: مراجعة الميزانية' }));
    await within(card).findByText('أُنجزت كل مهام اليوم');
    expect(within(card).getByText(/منجزة اليوم \(1\)/)).toBeTruthy();
  });

  it('adds a task to today from the inline field', async () => {
    serve({ tasks: [task('t1', 'مراجعة الميزانية')] });
    await openBoard();
    const card = await region(/^مهام اليوم/);
    await within(card).findByText('مراجعة الميزانية');
    fireEvent.input(within(card).getByLabelText('إضافة مهمة إلى اليوم'), { target: { value: 'شراء المستلزمات' } });
    fireEvent.click(within(card).getByRole('button', { name: 'إضافة' }));
    await waitFor(async () => {
      const added = (await listPending()).find((e) => e.type === 'task_saved');
      expect((added?.payload as { title: string; due_day: string } | undefined)?.title).toBe('شراء المستلزمات');
      expect((added?.payload as { due_day: string }).due_day).toBe(DAY);
    });
  });
});

describe('«عادات اليوم»', () => {
  it('lists the habits due today, the current group first, and «كل العادات»', async () => {
    serve({ habits: [habit('read', 'القراءة', { anchor: 'before_sleep' }), habit('walk', 'المشي')] });
    await openBoard();
    const card = await region(/^عادات اليوم/);
    await within(card).findByText('المشي');
    expect(within(card).getByText('القراءة')).toBeTruthy();
    expect(within(card).getByRole('link', { name: /كل العادات/ }).getAttribute('href')).toBe('/habits');
  });
});

describe('«خط اليوم»', () => {
  it('puts an all-day appointment in «طوال اليوم» and timed items on the hours, each a link to itself', async () => {
    serve({
      calendar: [
        cal({ title: 'يوم وطني', start: null }),
        cal({ title: 'اجتماع الربع', start: '13:30', end: '14:30', id: 'c2' }),
        cal({ kind: 'task', title: 'إرسال العرض', start: '16:00', source_ref: 't9', id: 'c3' }),
      ],
    });
    await openBoard();
    const line = await region('خط اليوم');
    const allDay = await within(line).findByRole('group', { name: 'طوال اليوم' });
    expect(within(allDay).getByText('يوم وطني')).toBeTruthy();
    const meeting = within(line).getByRole('link', { name: /اجتماع الربع/ });
    // GPT review r1 #3: the block links to its appointment, which the calendar opens
    expect(meeting.getAttribute('href')).toBe(`/calendar?view=week&day=${DAY}&appointment=a1`);
    expect(within(line).getByRole('link', { name: /إرسال العرض/ }).getAttribute('href')).toBe('/tasks?task=t9');
    // nothing all-day is drawn at 00:00
    expect(within(line).queryByRole('link', { name: /يوم وطني/ })).toBeNull();
  });

  // GPT review r1 #4: the reading order is the visual one: on a phone the parts come «الآن والتالي», the tasks,
  // the habits, then the hours, and the DOM says them in that order; in the hours, each hour then its items
  it('says its parts in the order they are drawn on a phone', async () => {
    serve({ tasks: [task('t1', 'مراجعة الميزانية')], habits: [habit('walk', 'المشي')] });
    await openBoard();
    const parts = [await region('الآن والتالي'), await region(/^مهام اليوم/), await region(/^عادات اليوم/), await region('خط اليوم')];
    for (let i = 1; i < parts.length; i += 1) {
      expect(parts[i - 1]!.compareDocumentPosition(parts[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('puts each item in the hour it starts in, after that hour\'s label', async () => {
    serve({ calendar: [cal({ title: 'اجتماع الربع', start: '13:30', end: '14:30', id: 'c2' })] });
    await openBoard();
    const line = await region('خط اليوم');
    const meeting = await within(line).findByRole('link', { name: /اجتماع الربع/ });
    const hour = meeting.closest('li.tl-hour') as HTMLElement;
    expect(hour?.dataset.hour).toBe('13');
    expect(within(hour).getByText('13:00').compareDocumentPosition(meeting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says what is now and what is next', async () => {
    serve({ calendar: [cal({ title: 'اجتماع الربع', start: '13:30', end: '14:30' })] });
    await openBoard();
    const live = await region('الآن والتالي');
    await within(live).findByText(/وقت متاح حتى 13:30/);
    expect(within(live).getByText(/التالي 13:30/)).toBeTruthy();
    expect(within(live).getByRole('link', { name: 'اجتماع الربع' })).toBeTruthy();
  });

  it('an empty hour opens «جديد» with that hour filled in', async () => {
    serve();
    await openBoard();
    const line = await region('خط اليوم');
    const nine = await within(line).findByRole('link', { name: 'موعد جديد عند 09:00' });
    expect(nine.getAttribute('href')).toBe('/calendar?new=event&time=09:00');
    expect(within(line).getByRole('link', { name: /التقويم/ }).getAttribute('href')).toBe('/calendar');
  });

  // GPT re-review of 22147f13 (minor): an hour is taken by the real span of its items; the drawn height of a short
  // item (taller than it lasts) is for the lanes only, and leaves the next hour's «+» in place
  it('a short item takes its own hour only: the next hour keeps its «+»', async () => {
    serve({ calendar: [cal({ title: 'مكالمة قصيرة', start: '10:30', end: '10:35', id: 'c5' })] });
    await openBoard();
    const line = await region('خط اليوم');
    await within(line).findByRole('link', { name: /مكالمة قصيرة/ });
    expect(within(line).queryByRole('link', { name: 'موعد جديد عند 10:00' })).toBeNull();
    expect(within(line).getByRole('link', { name: 'موعد جديد عند 11:00' })).toBeTruthy();
  });

  // D-191 (V3-13): a short item's title is cut on one line; its whole text is on it for the pointer
  it('keeps the whole title of an item in the title of its line', async () => {
    serve({ calendar: [cal({ title: 'مكالمة قصيرة مع فريق التصميم حول الأولويات', start: '10:30', end: '10:35', id: 'c5' })] });
    await openBoard();
    const line = await region('خط اليوم');
    const item = await within(line).findByRole('link', { name: /مكالمة قصيرة مع فريق التصميم/ });
    expect(item.querySelector('.tl-ev-t')?.getAttribute('title')).toBe('مكالمة قصيرة مع فريق التصميم حول الأولويات');
  });
});

// Re-review of ae9b8270: a narrow line holds as many lanes as fit a whole target each; the items past the last
// lane fold into one «+N» that opens the day in the calendar
describe('«خط اليوم» on a narrow line', () => {
  it('folds the items past the lanes the width holds into «+N», a link to the day in the calendar', async () => {
    // the line's items are 100px wide here: two lanes of 48px
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly cb: (entries: { contentRect: { width: number } }[]) => void) {}
        observe(): void {
          this.cb([{ contentRect: { width: 100 } }]);
        }
        disconnect(): void {}
      },
    );
    const titles = ['جلسة أ', 'جلسة ب', 'جلسة ج', 'جلسة د'];
    serve({ calendar: titles.map((title, i) => cal({ kind: 'focus', title, start: '09:00', end: '09:20', id: `s${i}`, source_ref: `s${i}` })) });
    await openBoard();
    const line = await region('خط اليوم');
    const more = await within(line).findByRole('link', { name: /^3 أخرى من 09:00 إلى 09:20 · في التقويم$/ });
    expect(more.textContent?.trim()).toBe('+3');
    expect(more.getAttribute('href')).toBe(`/calendar?day=${DAY}`);
    expect(within(line).getByRole('link', { name: /^جلسة أ/ })).toBeTruthy();
    for (const hidden of titles.slice(1)) expect(within(line).queryByRole('link', { name: new RegExp(`^${hidden}`) })).toBeNull();
  });

  // last fix before merge: a «+N» spans its items, so its name gives the span, to the end of the last of them
  it('«+N» over a span names where it starts and where its items end', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly cb: (entries: { contentRect: { width: number } }[]) => void) {}
        observe(): void {
          this.cb([{ contentRect: { width: 100 } }]);
        }
        disconnect(): void {}
      },
    );
    serve({
      calendar: [
        cal({ kind: 'focus', title: 'جلسة أ', start: '09:00', end: '12:00', id: 's0', source_ref: 's0' }),
        cal({ kind: 'focus', title: 'جلسة ب', start: '09:00', end: '12:00', id: 's1', source_ref: 's1' }),
        cal({ kind: 'focus', title: 'جلسة ج', start: '10:30', end: '10:40', id: 's2', source_ref: 's2' }),
      ],
    });
    await openBoard();
    const line = await region('خط اليوم');
    const more = await within(line).findByRole('link', { name: /^2 أخرى من 09:00 إلى 12:00 · في التقويم$/ });
    expect(more.textContent?.trim()).toBe('+2');
  });

  // round 7 (SHOULD): a part of a pixel short of two lanes is one lane, not two
  it('a width a fraction short of two lanes holds one', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly cb: (entries: { contentRect: { width: number } }[]) => void) {}
        observe(): void {
          this.cb([{ contentRect: { width: 95.6 } }]);
        }
        disconnect(): void {}
      },
    );
    const titles = ['جلسة أ', 'جلسة ب', 'جلسة ج', 'جلسة د'];
    serve({ calendar: titles.map((title, i) => cal({ kind: 'focus', title, start: '09:00', end: '09:20', id: `s${i}`, source_ref: `s${i}` })) });
    await openBoard();
    const line = await region('خط اليوم');
    expect((await within(line).findByRole('link', { name: /^4 أخرى من 09:00 إلى 09:20 · في التقويم$/ })).textContent?.trim()).toBe('+4');
  });

  // round 7 (NIT): without ResizeObserver the width is measured once, so the lanes are still capped
  it('without ResizeObserver, the width is measured once and the lanes still fold', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { width: this.classList.contains('tl-ruler') ? 100 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      const titles = ['جلسة أ', 'جلسة ب', 'جلسة ج', 'جلسة د'];
      serve({ calendar: titles.map((title, i) => cal({ kind: 'focus', title, start: '09:00', end: '09:20', id: `s${i}`, source_ref: `s${i}` })) });
      await openBoard();
      const line = await region('خط اليوم');
      expect((await within(line).findByRole('link', { name: /^3 أخرى من 09:00 إلى 09:20 · في التقويم$/ })).textContent?.trim()).toBe('+3');
    } finally {
      rect.mockRestore();
    }
  });
});

describe('the five states', () => {
  it('empty: a quiet day without tasks or habits, with the two ways to fill it', async () => {
    // a task for another day: the person has used the app, today is just quiet
    serve({ tasks: [task('t1', 'حجز الطيران', { due_day: '2026-11-20' })] });
    await openBoard();
    const card = await region('مهام اليوم وعاداته');
    await within(card).findByText('يوم هادئ بلا مهام ولا عادات مجدولة');
    expect(within(card).getByRole('link', { name: 'مهمة جديدة' }).getAttribute('href')).toBe('/tasks?new=1&due=today');
    expect(within(card).getByRole('link', { name: 'عادة جديدة' }).getAttribute('href')).toBe('/habits/new');
  });

  it('first run: nothing at all yet, says how to start', async () => {
    serve();
    await openBoard();
    const card = await region('مهام اليوم وعاداته');
    await within(card).findByText('أول يوم هنا');
    expect(within(card).getByRole('link', { name: 'مهمة جديدة' })).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'عادة جديدة' })).toBeTruthy();
  });

  it('loading: two columns of skeletons, busy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    await openBoard();
    expect(document.querySelector('.board-skeleton[aria-busy="true"]')).not.toBeNull();
  });

  it('error: both reads refused with nothing saved shows the retries, never «أول يوم هنا»', async () => {
    serve({ refuse: ['/v1/tasks', '/v1/habits', '/v1/today', '/v1/habit-logs'] });
    await openBoard();
    const tasksCard = await region(/^مهام اليوم/);
    expect(await within(tasksCard).findByRole('button', { name: /إعادة المحاولة/ })).toBeTruthy();
    expect(screen.queryByText('أول يوم هنا')).toBeNull();
    expect(screen.queryByText('يوم هادئ بلا مهام ولا عادات مجدولة')).toBeNull();
  });

  it('error: one read refused and the other empty keeps the refused card and its retry', async () => {
    serve({ refuse: ['/v1/tasks'] });
    await openBoard();
    const tasksCard = await region(/^مهام اليوم/);
    expect(await within(tasksCard).findByRole('button', { name: /إعادة المحاولة/ })).toBeTruthy();
    expect(screen.queryByText('يوم هادئ بلا مهام ولا عادات مجدولة')).toBeNull();
  });

  it('offline with nothing saved: says so, and the board is still drawn', async () => {
    serve({ fail: 'network' });
    await openBoard();
    await screen.findByText(/بلا اتصال/);
    expect(await region('خط اليوم')).toBeTruthy();
  });

  // GPT review r1 #2: the board says changes are kept on the device; the inline add stays with it, even with no
  // saved list, and the task goes to the outbox for the person's day
  it('offline with nothing saved keeps the inline add, and a task added there waits in the outbox for today', async () => {
    serve({ fail: 'network' });
    await openBoard();
    await screen.findByText(/بلا اتصال/);
    const card = await region(/^مهام اليوم/);
    const field = await within(card).findByLabelText('إضافة مهمة إلى اليوم');
    fireEvent.input(field, { target: { value: 'شراء الخبز' } });
    fireEvent.click(within(card).getByRole('button', { name: 'إضافة' }));
    await waitFor(async () => expect((await listPending()).filter((e) => e.type === 'task_saved')).toHaveLength(1));
    const saved = (await listPending()).find((e) => e.type === 'task_saved');
    expect(saved?.payload).toMatchObject({ title: 'شراء الخبز', due_day: DAY });
  });
});

describe('a refused save of the day is said on the board', () => {
  it('a refused morning save shows one line with a link to the morning, where the reason and the retry are', async () => {
    const db = await openDb();
    await db.put('quarantine', {
      id: '00000000-0000-7000-8000-0000000000aa',
      type: 'journal_saved',
      payload: { day: DAY, part: 'morning', answers: {} },
      occurred_at: NOW,
      errors: [{ loc: ['body'], type: 'value_error', msg: 'x' }],
      quarantined_at: NOW,
    } as never);
    serve();
    await openBoard();
    const line = await screen.findByRole('alert');
    expect(line.textContent).toContain('لم يقبل الخادم حفظ يومية الصباح');
    expect(within(line).getByRole('link', { name: 'فتح يومية الصباح' }).getAttribute('href')).toBe('/day/morning');
  });
});

describe('habit rows are the shared ones', () => {
  it('a tick queues one habit_logged', async () => {
    serve({ habits: [habit('walk', 'المشي')] });
    await openBoard();
    const card = await region(/^عادات اليوم/);
    await within(card).findByText('المشي');
    fireEvent.click(within(card).getByRole('button', { name: /^المشي/ }));
    await waitFor(async () => expect((await listPending()).filter((e) => e.type === 'habit_logged')).toHaveLength(1));
  });
});
