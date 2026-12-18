// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readCache } from '../../src/data/cache';
import { todayQueryKey } from '../../src/habits/todayData';
import { fmt, setDigits } from '../../src/lib/format';
import HabitDetailPage from '../../src/pages/habits/detail';
import { clearOutbox, closeDb, listPending } from '../../src/sync/outbox';
import {
  DAY,
  habit,
  type HabitLogOut,
  type HabitOut,
  NOON_RIYADH,
  type ProgressOut,
  routeFetch,
  todayOut,
} from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

// 85 minutes since 2026-11-01, strength 0.756582, as in the design's examples (section 9).
const ENGLISH = habit('english', 'الإنجليزية', {
  anchor: 'free',
  kind: 'duration',
  unit: 'min',
  period: 'week',
  target_per_period: 285,
  start_day: '2026-11-01',
  outcome: 'G-00000007',
  identity_text: 'أنا شخص يتقن الإنجليزية',
  reminders: [
    { time: '21:30', days_mask: 127 },
    { time: '07:15', days_mask: 0b0011111 },
  ],
});

const PROGRESS: ProgressOut = {
  adherence: 0.8,
  challenge: null,
  last_8_periods: [0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.5],
  period_progress: { completion: 0.55, done: 25, expected: 45, need_per_day: 20, on_track: false, reached: false, target: 45 },
  streak: 3,
  strength: 0.756582,
  total_done: 85,
};

const done = (day: string, value: number): HabitLogOut => ({ habit_code: 'english', day, status: 'done', value });
// Done on the 8th and 9th, skipped on the 7th, a vacation on the 6th, nothing on the 2nd to 5th (the
// habit started on the 1st, which has nothing either) and nothing today yet.
const LOGS: HabitLogOut[] = [
  done('2026-11-09', 45),
  done('2026-11-08', 60),
  { habit_code: 'english', day: '2026-11-07', status: 'skip', value: null },
  { habit_code: 'english', day: '2026-11-06', status: 'vacation', value: null },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  setDigits('latn');
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function serve(data: Parameters<typeof routeFetch>[1] = {}, options: Parameters<typeof routeFetch>[2] = {}): void {
  const habits: HabitOut[] = data.habits ?? [ENGLISH];
  routeFetch(
    fetchMock,
    { habits, today: todayOut(habits), logs: LOGS, progress: { english: PROGRESS }, ...data },
    options,
  );
}

/** The page from the real route: a LocationProvider and a Router that match `/habits/:code`. */
function mount(code = 'english') {
  history.replaceState(null, '', `/habits/${code}`);
  return render(
    <LocationProvider>
      <Router>
        <Route path="/habits/:code" component={HabitDetailPage} />
        <Route default component={() => <p>غير موجود</p>} />
      </Router>
    </LocationProvider>,
  );
}

async function open(data: Parameters<typeof routeFetch>[1] = {}, code = 'english') {
  serve(data);
  const view = mount(code);
  await screen.findByRole('heading', { level: 1, name: 'الإنجليزية' });
  await screen.findByRole('img', { name: /درجة القوة/ });
  return view;
}

/** The parts of each mark of a list: the name of the period, its days, its outcome. */
const range = (from: string, to: string): string => `${fmt.dayShort(from)} – ${fmt.dayShort(to)}`;
const markParts = (list: HTMLElement): string[][] =>
  within(list)
    .getAllByRole('listitem')
    .map((li) => [...li.children].map((c) => c.textContent ?? ''));

describe('habit detail: the notes', () => {
  it('the notes written with its logged days show above its thread, and no other habit’s', async () => {
    await open({
      logs: [
        { ...done('2026-11-09', 45), note: 'درس الأفعال الشاذة' },
        done('2026-11-08', 60),
        { habit_code: 'walk', day: '2026-11-09', status: 'done', value: null, note: 'حول الحي' },
      ],
    });
    const pinned = await screen.findByRole('list', { name: 'ملاحظات الإكمال' });
    expect(pinned.textContent).toContain('درس الأفعال الشاذة');
    expect(pinned.textContent).not.toContain('حول الحي');
    expect(within(pinned).getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('habit detail: the strength', () => {
  it('shows strength 0.756582 as 76: a plain number and a bar named «درجة القوة» (V3-08 round 2, prototype V3-00)', async () => {
    await open();
    const bar = screen.getByRole('img', { name: /درجة القوة/ });
    expect(bar.getAttribute('aria-label')).toBe('درجة القوة: 76%');
    expect(bar.classList.contains('bar')).toBe(true);
    const card = screen.getByRole('region', { name: 'درجة القوة' });
    expect(card.querySelector('.strength-figure')?.textContent).toBe('76');
    expect(card.querySelector('.ring')).toBeNull();
  });

  it('says the score is not reset by a missed day: «لا تُصفَّر»', async () => {
    await open();
    expect(screen.getByText(/لا تُصفَّر/)).toBeTruthy();
  });

  it('writes the score in the digits setting', async () => {
    setDigits('arab');
    serve();
    mount();
    // the score is a plain number now (round 2): no percent sign beside it
    expect(await screen.findByText('٧٦', { selector: '.strength-figure' })).toBeTruthy();
  });
});

describe('habit detail: the last eight periods', () => {
  it('draws eight bars, one per period, as a percentage of the target', async () => {
    await open();
    const bars = screen.getByRole('img', { name: /آخر 8 فترات/ });
    expect(bars.querySelectorAll('.bars-bar')).toHaveLength(8);
    expect(bars.getAttribute('aria-label')).toContain('الأحدث 50');
    expect(bars.getAttribute('aria-label')).toContain('الأعلى 90');
  });

  it('draws fewer when the habit is young (the server drops the periods before its start)', async () => {
    await open({ progress: { english: { ...PROGRESS, last_8_periods: [0.5, 1] } } });
    expect(screen.getByRole('img', { name: /آخر 8 فترات/ }).querySelectorAll('.bars-bar')).toHaveLength(2);
  });
});

describe('habit detail: the 56 days of the cycle', () => {
  const grid = () => screen.getByRole('img', { name: /أيام الدورة/ });

  it('is titled «أيام الدورة» and draws 56 days from day 1 of the cycle, with today inside', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'أيام الدورة' })).toBeTruthy();
    const cells = [...grid().querySelectorAll('g[data-state]')];
    expect(cells).toHaveLength(56);
    // day 11 of the cycle is today (2026-11-10): the first cell is 2026-10-31, the last 2026-12-25
    expect(cells[0]?.querySelector('title')?.textContent).toContain('31 أكتوبر');
    expect(cells[10]?.querySelector('title')?.textContent).toContain('10 نوفمبر');
    expect(cells[55]?.querySelector('title')?.textContent).toContain('25 ديسمبر');
  });

  it('days after today are empty future cells', async () => {
    await open();
    const cells = [...grid().querySelectorAll('g[data-state]')];
    expect(cells.slice(11).every((c) => c.getAttribute('data-state') === 'future')).toBe(true);
    expect(cells.slice(0, 11).some((c) => c.getAttribute('data-state') === 'future')).toBe(false);
  });

  it('falls back to the last 56 days, titled so, when the plan has no day in the cycle', async () => {
    const habits = [ENGLISH];
    serve({ today: todayOut(habits, { plan: { cycle: null, day_in_cycle: null, focus_outcomes: [] } }) });
    mount();
    await screen.findByRole('img', { name: /آخر 56 يوماً/ });
    expect(screen.getByRole('heading', { name: 'آخر 56 يوماً' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: /أيام الدورة/ })).toBeNull();
  });

  it('counts the states in its name, and each one has a word in the key', async () => {
    await open();
    // a weekly habit: done the 8th and 9th, skipped the 7th, a vacation the 6th. The days with nothing
    // logged (the 1st to the 5th, and today) are «لا تسجيل», never a miss.
    const label = grid().getAttribute('aria-label') ?? '';
    expect(label).toContain('منجز 2');
    expect(label).toContain('لم يُنجز 0');
    expect(label).toContain('متخطّى 2');
    expect(label).toContain('غير مجدول 1');
    expect(label).toContain('لا تسجيل 6');
    expect(label).toContain('قادم 45');
    const key = grid().closest('.heatmap')?.querySelector('.heat-key') as HTMLElement;
    for (const word of ['منجز', 'لم يُنجز', 'متخطّى', 'غير مجدول', 'لا تسجيل', 'قادم']) expect(within(key).getByText(word)).toBeTruthy();
  });

  it('a daily habit has a ✕ only on its scheduled past days that were missed', async () => {
    const walk = habit('walk', 'المشي', { start_day: '2026-11-01' });
    serve({ habits: [walk], logs: [{ habit_code: 'walk', day: '2026-11-08', status: 'done', value: null }], progress: { walk: PROGRESS } });
    mount('walk');
    const label = (await screen.findByRole('img', { name: /أيام الدورة/ })).getAttribute('aria-label') ?? '';
    expect(label).toContain('لم يُنجز 8'); // the 1st to the 7th and the 9th
    expect(label).toContain('لا تسجيل 1'); // today
  });

  it('a weekly habit whose weeks are met shows no miss though most days are empty, and a mark for each week', async () => {
    const weekWalk = habit('week_walk', 'مشي أسبوعي', { period: 'week', target_per_period: 2, start_day: '2026-11-01' });
    const logs = ['2026-11-01', '2026-11-03', '2026-11-08', '2026-11-09'].map((day) => ({
      habit_code: 'week_walk',
      day,
      status: 'done' as const,
      value: null,
    }));
    serve({ habits: [weekWalk], logs, progress: { week_walk: PROGRESS } });
    mount('week_walk');
    const label = (await screen.findByRole('img', { name: /أيام الدورة/ })).getAttribute('aria-label') ?? '';
    expect(label).toContain('لم يُنجز 0');
    expect(label).toContain('منجز 4');
    const marks = screen.getByRole('list', { name: 'نتيجة كل أسبوع' });
    // Each week says its own days in the line (Task 11 N-2: the weeks are Sunday to Saturday and the
    // grid's rows start at the cycle's first day, so the number alone did not point to a row).
    expect(markParts(marks)).toEqual([
      ['الأسبوع 1', range('2026-11-01', '2026-11-07'), 'تحقق'],
      ['الأسبوع 2', range('2026-11-08', '2026-11-14'), 'تحقق'],
    ]);
  });

  it('marks a week that fell short «لم يتحقق» and the open one «جارٍ»', async () => {
    serve();
    mount();
    await screen.findByRole('img', { name: /أيام الدورة/ });
    expect(markParts(screen.getByRole('list', { name: 'نتيجة كل أسبوع' }))).toEqual([
      ['الأسبوع 1', range('2026-11-01', '2026-11-07'), 'لم يتحقق'],
      ['الأسبوع 2', range('2026-11-08', '2026-11-14'), 'جارٍ'],
    ]);
  });

  it('a daily habit has no week marks', async () => {
    const walk = habit('walk', 'المشي', { start_day: '2026-11-01' });
    serve({ habits: [walk], progress: { walk: PROGRESS }, logs: [] });
    mount('walk');
    await screen.findByRole('img', { name: /أيام الدورة/ });
    expect(screen.queryByRole('list', { name: /نتيجة كل/ })).toBeNull();
  });

  it('today with nothing logged says so in its own words, with a ring, and the note explains it', async () => {
    const walk = habit('walk', 'المشي', { start_day: '2026-11-01' });
    serve({ habits: [walk], progress: { walk: PROGRESS }, logs: [] });
    mount('walk');
    const img = await screen.findByRole('img', { name: /أيام الدورة/ });
    expect(img.querySelector('.heat-today')).toBeTruthy();
    const titles = [...img.querySelectorAll('title')].map((t) => t.textContent);
    expect(titles.some((t) => t?.includes('اليوم: لم يُسجَّل بعد'))).toBe(true);
    expect(screen.getByText('اليوم يظهر «لا تسجيل» حتى يُسجَّل.')).toBeTruthy();
  });

  it('a weekly habit explains that the period is judged, not the day', async () => {
    await open();
    expect(screen.getByText(/يُحكم عليها بفترتها كلها لا بأيامها/)).toBeTruthy();
  });

  it('a slip is a missed day for an abstain habit, and a day without one is kept (no note about today)', async () => {
    const abstain = habit('no_sugar', 'ترك السكر', { polarity: 'abstain', start_day: '2026-11-01' });
    serve({
      habits: [abstain],
      logs: [{ habit_code: 'no_sugar', day: '2026-11-09', status: 'done', value: null }],
      progress: { no_sugar: PROGRESS },
    });
    mount('no_sugar');
    await screen.findByRole('heading', { level: 1, name: 'ترك السكر' });
    const label = (await screen.findByRole('img', { name: /أيام الدورة/ })).getAttribute('aria-label') ?? '';
    // the 1st to the 8th and today are kept; the 9th is the slip
    expect(label).toContain('منجز 9');
    expect(label).toContain('لم يُنجز 1');
    expect(screen.queryByText(/حتى يُسجَّل/)).toBeNull();
  });

  it('shows a log that is still in the outbox', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'تخطي اليوم' }));
    await waitFor(() => expect(grid().getAttribute('aria-label')).toContain('متخطّى 3'));
  });
});

describe('habit detail: the total', () => {
  it('writes 85 minutes since the start, with the date through fmt.day', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'إجمالي التكرارات' })).toBeTruthy();
    expect(document.querySelector('.votes-total')?.textContent).toBe(`85 دقيقة منذ الأحد، 1 نوفمبر 2026`);
  });

  it('writes the date in the digits setting', async () => {
    setDigits('arab');
    serve();
    mount();
    await screen.findByRole('img', { name: /أيام الدورة/ });
    expect(document.querySelector('.votes-total')?.textContent).toMatch(/٢٠٢٦/);
  });

  it('counts the days of a yes/no habit', async () => {
    const walk = habit('walk', 'المشي', { start_day: '2026-11-01' });
    serve({ habits: [walk], progress: { walk: { ...PROGRESS, total_done: 12 } }, logs: [] });
    mount('walk');
    await screen.findByText(/12 يوماً منذ/);
    expect(document.querySelector('.votes-total')?.textContent).toBe(`12 يوماً منذ الأحد، 1 نوفمبر 2026`);
  });

  it('counts times for a count habit without a unit', async () => {
    const pages = habit('pushups', 'ضغط', { kind: 'count', unit: '', target_per_period: 20, start_day: '2026-11-01' });
    serve({ habits: [pages], progress: { pushups: { ...PROGRESS, total_done: 40 } }, logs: [] });
    mount('pushups');
    await screen.findByText(/40 مرة منذ/);
    expect(document.querySelector('.votes-total')?.textContent).toBe(`40 مرة منذ الأحد، 1 نوفمبر 2026`);
  });

  it('for an abstain habit it is «أيام نظيفة», the clean days the server counts, not repetitions', async () => {
    const abstain = habit('no_sugar', 'ترك السكر', { polarity: 'abstain', start_day: '2026-11-01' });
    serve({ habits: [abstain], logs: [], progress: { no_sugar: { ...PROGRESS, total_done: 7 } } });
    mount('no_sugar');
    await screen.findByRole('heading', { name: 'أيام نظيفة' });
    expect(screen.queryByRole('heading', { name: 'إجمالي التكرارات' })).toBeNull();
    expect(document.querySelector('.votes-total')?.textContent).toBe(`7 أيام منذ الأحد، 1 نوفمبر 2026`);
  });
});

describe('habit detail: the rest of the page', () => {
  it('shows the title, the identity sentence and the anchor, and never the raw outcome code', async () => {
    await open();
    expect(screen.getByText('أنا شخص يتقن الإنجليزية')).toBeTruthy();
    // V3-08 (plan §3.6): the goal is said by its title (tests/pages/habit-detail-v3.test.tsx); with the plan
    // not served here, nothing stands in its place, and never «G-00000007».
    expect(screen.queryByText('G-00000007')).toBeNull();
    expect(screen.getByText('خلال اليوم')).toBeTruthy();
  });

  it('lists the reminders with their days', async () => {
    await open();
    expect(screen.getByText('21:30 · كل يوم')).toBeTruthy();
    expect(screen.getByText('07:15 · الأحد، الاثنين، الثلاثاء، الأربعاء، الخميس')).toBeTruthy();
  });

  it('says so when there is no reminder', async () => {
    await open({ habits: [{ ...ENGLISH, reminders: [] }] });
    expect(screen.getByText('لا تذكيرات.')).toBeTruthy();
  });

  it('shows the streak, the adherence and the progress of the period', async () => {
    // the streak of `/progress` shows when «إنجازاتي» cannot be read (V2-P9: otherwise the card's kept one)
    await open({ achievements: 'fail' });
    expect(await screen.findByText('3 أسابيع')).toBeTruthy();
    expect(screen.getByText('80%')).toBeTruthy();
    // from the logs with the outbox over them, not from the server's copy: 60 + 45 minutes this week
    expect(screen.getByText(/105 من 285 دقيقة هذا الأسبوع/)).toBeTruthy();
  });

  it('draws the challenge when the habit has an end day', async () => {
    await open({
      progress: { english: { ...PROGRESS, challenge: { achieved: 12, total: 30, completion: 0.4, remaining_days: 18 } } },
    });
    // english is a weekly habit: its challenge counts weeks, and the days left are days (R-handover m-5)
    expect(screen.getByText(/12 من 30 أسبوعاً/)).toBeTruthy();
    expect(screen.getByText(/بقي 18 يوماً/)).toBeTruthy();
  });

  it('«تعديل» is the one prominent button and leads to the editor', async () => {
    await open();
    const link = screen.getByRole('link', { name: 'تعديل' });
    expect(link.getAttribute('href')).toBe('/habits/english/edit');
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(link.classList.contains('btn-primary')).toBe(true);
  });

  it('a weekly habit behind its pace carries «خلف الوتيرة», not «متأخرة»', async () => {
    // 60 of 285 minutes after two days of the week: behind the pace (81)
    serve({ logs: [{ habit_code: 'english', day: '2026-11-08', status: 'done', value: 60 }] });
    mount();
    await screen.findByRole('img', { name: /درجة القوة/ });
    expect(screen.getByText('خلف الوتيرة')).toBeTruthy();
    expect(screen.queryByText('متأخرة')).toBeNull();
  });

  it('an abstain habit says «نظيف» for today, not a build target (and not «اليوم: نظيف اليوم», Task 11 M-2)', async () => {
    const abstain = habit('no_sugar', 'ترك السكر', { polarity: 'abstain', start_day: '2026-11-01' });
    serve({ habits: [abstain], logs: [], progress: { no_sugar: PROGRESS } });
    mount('no_sugar');
    const term = await screen.findByText('اليوم', { selector: 'dt' });
    expect(term.nextElementSibling?.textContent).toBe('نظيف');
    expect(screen.queryByText('نظيف اليوم')).toBeNull();
    expect(screen.queryByText(/من 1 مرة/)).toBeNull();
  });

  it('leaves no stand-in for the indicator card of a later task', async () => {
    await open();
    expect(screen.queryByText('إضافة تذكير')).toBeNull();
  });
});

describe('habit detail: skip and vacation', () => {
  it('«تخطي اليوم» queues one skip', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'تخطي اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.type).toBe('habit_logged');
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'skip' });
  });

  it('«يوم راحة» queues one vacation', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'vacation' });
  });

  it('a rest confirmed just after midnight lands on the day the page shows (V3-08 round 3, as RestToday)', async () => {
    await open();
    // the page shows 10 November; the clock passes midnight in Riyadh before the click
    vi.setSystemTime(new Date('2026-11-10T21:00:30Z'));
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'vacation', day: DAY });
  });

  it('after a log today the rest button is off, with a line that says why, and nothing is queued', async () => {
    await open({ logs: [...LOGS, done(DAY, 25)] });
    const button = screen.getByRole('button', { name: 'يوم راحة' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('يوم الراحة متاح لعادة لم يُسجَّل فيها شيء اليوم.')).toBeTruthy();
    fireEvent.click(button);
    expect(await listPending()).toHaveLength(0);
  });

  it('a skip or a rest already logged today also turns it off, and the neutral line is the only note', async () => {
    await open({ logs: [...LOGS, { habit_code: 'english', day: DAY, status: 'skip', value: null }] });
    expect((screen.getByRole('button', { name: 'يوم راحة' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/يوم الراحة متاح/)).toBeNull();
  });

  it('a skip made a moment ago (still in the outbox) turns the rest button off, so it cannot replace it', async () => {
    await open();
    expect((screen.getByRole('button', { name: 'يوم راحة' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/يوم الراحة متاح/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'تخطي اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    await waitFor(() => expect((screen.getByRole('button', { name: 'يوم راحة' }) as HTMLButtonElement).disabled).toBe(true));
  });

  it('says what was logged, and «تراجع» takes it back before the send', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    await screen.findByText('سُجّلت إجازة اليوم: الإنجليزية');
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  it('after the send «تراجع» says the log was sent', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'تخطي اليوم' }));
    await screen.findByText('سُجّل تخطّي اليوم: الإنجليزية');
    await clearOutbox();
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText('أُرسل التسجيل؛ التصحيح بتخطي اليوم')).toBeTruthy();
  });

  it('on a day the habit is not scheduled the two buttons are off, as on the list', async () => {
    const saturdays = habit('sat', 'يوم السبت', { schedule_kind: 'weekdays', weekday_mask: 64, start_day: '2026-11-01' });
    serve({ habits: [saturdays], today: todayOut([]), progress: { sat: PROGRESS }, logs: [] });
    mount('sat');
    await screen.findByRole('heading', { level: 1, name: 'يوم السبت' });
    expect(((await screen.findByRole('button', { name: 'تخطي اليوم' })) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'يوم راحة' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('an archived habit cannot be logged', async () => {
    await open({ habits: [{ ...ENGLISH, active: false }] });
    expect((screen.getByRole('button', { name: 'تخطي اليوم' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'يوم راحة' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('habit detail: the four states come from the route', () => {
  it('loading: skeletons, busy, and a heading already', async () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    mount();
    expect(document.querySelector('.state-frame')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(2);
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('empty: a code that is not a habit says so and leads back to the list', async () => {
    serve();
    mount('nothing');
    await screen.findByText('لا توجد عادة بهذا الرمز.');
    expect(screen.getByRole('link', { name: 'العادات' }).getAttribute('href')).toBe('/habits');
  });

  it('error: «تعذّر التحميل» with a retry that reloads', async () => {
    serve({}, { fail: 500 });
    mount();
    await screen.findByText('تعذّر التحميل');
    serve();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByRole('img', { name: /درجة القوة/ })).toBeTruthy();
  });

  it('offline with a saved copy: the copy and «نسخة محفوظة · بلا اتصال»', async () => {
    const first = await open();
    await waitFor(async () => expect(await readCache(todayQueryKey(DAY))).toBeDefined());
    await waitFor(async () => expect(await readCache(`habit-progress:english:${DAY}`)).toBeDefined());
    first.unmount();
    serve({}, { fail: 'network' });
    mount();
    await screen.findByText('نسخة محفوظة · بلا اتصال');
    expect(screen.getByRole('img', { name: /درجة القوة/ })).toBeTruthy();
  });

  it('offline without a copy: «لا نسخة محفوظة بعد»', async () => {
    serve({}, { fail: 'network' });
    mount();
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
  });
});

// R-handover B-1: archive and unarchive had an API (`PATCH /v1/habits/{code}` with `active`) and no
// control. Archiving is reversible, so it asks no confirmation: it is done, and «تراجع» undoes it.
describe('habit detail: archive and unarchive', () => {
  let patches: unknown[];
  let held: HabitOut[];
  let refuse: 'network' | 500 | null;

  /** The routes of `serve`, a PATCH that changes the stored habit, and the habits list that says so. */
  function serveArchive(habits: HabitOut[]): void {
    held = habits.map((h) => ({ ...h }));
    patches = [];
    refuse = null;
    serve({ habits: held });
    const routes = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const url = new URL(request.url);
      if (request.method === 'PATCH' && url.pathname === '/v1/habits/english') {
        if (refuse === 'network') throw new TypeError('Failed to fetch');
        if (refuse === 500) return new Response(JSON.stringify({ detail: 'x' }), { status: 500 });
        const body = (await request.clone().json()) as { active: boolean };
        patches.push(body);
        held[0] = { ...(held[0] as HabitOut), active: body.active };
        return new Response(JSON.stringify(held[0]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === '/v1/habits') return new Response(JSON.stringify(held), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return routes(input);
    });
  }

  async function openArchive(habits: HabitOut[] = [ENGLISH]) {
    serveArchive(habits);
    mount();
    await screen.findByRole('heading', { level: 1, name: 'الإنجليزية' });
    await screen.findByRole('img', { name: /درجة القوة/ });
  }

  it('«أرشفة العادة» sends active: false, the page says «مؤرشفة», and «تراجع» brings it back', async () => {
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: 'أرشفة العادة' }));
    await waitFor(() => expect(patches).toEqual([{ active: false }]));
    expect(await screen.findByText('أُرشفت العادة؛ لا تظهر في قائمة اليوم.')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('مؤرشفة').length).toBeGreaterThan(0));
    expect(await screen.findByRole('button', { name: 'إعادة العادة' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(patches).toEqual([{ active: false }, { active: true }]));
    expect(await screen.findByRole('button', { name: 'أرشفة العادة' })).toBeTruthy();
  });

  it('an archived habit offers «إعادة العادة», which sends active: true', async () => {
    await openArchive([{ ...ENGLISH, active: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة العادة' }));
    await waitFor(() => expect(patches).toEqual([{ active: true }]));
    expect(await screen.findByText('أُعيدت العادة.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'أرشفة العادة' })).toBeTruthy();
  });

  it('a system habit offers no archive: the server takes only its anchor and reminders', async () => {
    await openArchive([{ ...ENGLISH, system: true }]);
    expect(screen.queryByRole('button', { name: 'أرشفة العادة' })).toBeNull();
  });

  it('a refused archive says so beside the button and keeps the habit as it was', async () => {
    await openArchive();
    refuse = 500;
    fireEvent.click(screen.getByRole('button', { name: 'أرشفة العادة' }));
    expect((await screen.findByRole('alert')).textContent).toContain('تعذّر الحفظ؛ يمكن المحاولة ثانية');
    expect(screen.getByRole('button', { name: 'أرشفة العادة' })).toBeTruthy();
  });

  it('offline: the button is off and says it needs a connection', async () => {
    const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      await openArchive();
      expect((screen.getByRole('button', { name: 'أرشفة العادة' }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getAllByText('يحتاج اتصالاً').length).toBeGreaterThan(0);
    } finally {
      delete (navigator as { onLine?: boolean }).onLine;
      if (real) Object.defineProperty(Navigator.prototype, 'onLine', real);
    }
  });
});

describe('habit detail: chains and the rest day (W10)', () => {
  it('one number for the strength: the ring shows the server strength, as the board row does', async () => {
    await open({ progress: { english: { ...PROGRESS, strength: 0.72 } } });
    const ring = screen.getByRole('img', { name: /درجة القوة/ });
    expect(ring.getAttribute('aria-label')).toBe('درجة القوة: 72%');
  });

  it('«السلسلة الحالية» shows the streak the server counts', async () => {
    // V2-P9: the row of `/progress` (the kept streak too since V2-F9) stands in only when «إنجازاتي» cannot be read
    await open({ progress: { english: { ...PROGRESS, streak: 5 } }, achievements: 'fail' });
    const term = await screen.findByText('السلسلة الحالية');
    expect(term.nextElementSibling?.textContent).toBe('5 أسابيع');
  });

  it('a habit with a kept streak shows that streak alone: no second «السلسلة الحالية» in «التقدّم» (V2-P9)', async () => {
    const walk = habit('walk', 'المشي', { start_day: '2026-11-01' });
    const kept = {
      today: DAY,
      grace_per_month: 2,
      rest_weekday: 5,
      celebrate: null,
      habits: [
        { code: 'walk', title_ar: 'المشي', unit: 'day', active: true, streak: 9, best: 9, grace_used: [], grace_left: 2, earned: [], upcoming: null },
      ],
    };
    serve({ habits: [walk], logs: [], progress: { walk: { ...PROGRESS, streak: 1 } }, achievements: kept });
    mount('walk');
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    await waitFor(() => expect(card.textContent).toContain('9 أيام متصلة'));
    expect(screen.getAllByText('السلسلة الحالية')).toHaveLength(1);
    expect(within(screen.getByRole('region', { name: 'التقدّم' })).queryByText('السلسلة الحالية')).toBeNull();
    // the page and its card share one read of «إنجازاتي»
    const keeps = fetchMock.mock.calls.filter(([input]) => new URL((input as Request).url).pathname === '/v1/achievements/keep');
    expect(keeps).toHaveLength(1);
  });

  it('while «إنجازاتي» is read, the strict row is not shown (no number that flashes and goes)', async () => {
    await open({ progress: { english: { ...PROGRESS, streak: 5 } } });
    expect(within(screen.getByRole('region', { name: 'التقدّم' })).queryByText('السلسلة الحالية')).toBeNull();
  });

  it('a rest day today reads as neutral and keeps the chain: «يوم راحة اليوم: لا تُحسب، والسلسلة باقية.»', async () => {
    const logs: HabitLogOut[] = [...LOGS, { habit_code: 'english', day: DAY, status: 'vacation', value: null }];
    await open({ logs });
    expect(screen.getByText('يوم راحة اليوم: لا تُحسب، والسلسلة باقية.')).toBeTruthy();
  });

  it('a skipped day today says the same of the chain', async () => {
    const logs: HabitLogOut[] = [...LOGS, { habit_code: 'english', day: DAY, status: 'skip', value: null }];
    await open({ logs });
    expect(screen.getByText('متخطّاة اليوم: لا تُحسب، والسلسلة باقية.')).toBeTruthy();
  });

  it('says nothing about the chain on a day with no rest or skip', async () => {
    await open();
    expect(screen.queryByText(/والسلسلة باقية/)).toBeNull();
  });

  it('the day button reads «يوم راحة» and no visible word on the page says «إجازة» but the toast of home', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'يوم راحة' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'إجازة' })).toBeNull();
  });
});

describe('habit detail: م6 the year grid', () => {
  const FROM = '2025-11-12'; // DAY − 363
  const grid = () => screen.findByRole('grid', { name: /الإنجليزية/ });
  const cells = (): HTMLElement[] => screen.getAllByRole('gridcell');
  const stops = (): HTMLElement[] => cells().filter((c) => c.tabIndex === 0);
  const yearRequests = (): URL[] =>
    fetchMock.mock.calls
      .map(([request]) => new URL((request as Request).url))
      .filter((url) => url.pathname === '/v1/habit-logs' && url.searchParams.has('code'));
  const press = (key: string): void => {
    const active = document.activeElement ?? stops()[0]!;
    fireEvent.keyDown(active, { key });
  };
  const focusedDay = (): string => {
    const name = (document.activeElement as HTMLElement).getAttribute('aria-label') ?? '';
    return name;
  };

  it('asks GET /v1/habit-logs for this habit alone, from today − 363 to today (364 days)', async () => {
    await open();
    await grid();
    const [request] = yearRequests();
    expect(request?.searchParams.get('code')).toBe('english');
    expect(request?.searchParams.get('from')).toBe(FROM);
    expect(request?.searchParams.get('to')).toBe(DAY);
  });

  it('the legend names every mark the grid draws, the days off included', async () => {
    await open();
    await grid();
    const legend = screen.getByRole('list', { name: 'دليل الشبكة' });
    expect(legend.textContent).toContain('غير مجدولة');
    const drawn = new Set(Array.from(document.querySelectorAll('.yg-rows .yg-cell')).map((cell) => cell.getAttribute('data-state')));
    expect(drawn.has('off')).toBe(true);
    for (const state of drawn) expect(legend.querySelector(`[data-state="${state}"]`), `legend has «${state}»`).not.toBeNull();
  });

  it('is a WAI-ARIA grid of 52 weeks by 7 days with one tab stop, on today', async () => {
    await open();
    await grid();
    expect(cells()).toHaveLength(364);
    expect(screen.getAllByRole('row')).toHaveLength(7);
    expect(stops()).toHaveLength(1);
    expect(stops()[0]?.getAttribute('aria-label')).toContain(fmt.day(DAY));
    expect(stops()[0]?.getAttribute('aria-current')).toBe('date');
  });

  it("every cell's name holds the Gregorian date, no Hijri date, and a state word", async () => {
    await open();
    await grid();
    for (const cell of [cells()[0]!, cells()[200]!, cells()[363]!]) {
      const name = cell.getAttribute('aria-label') ?? '';
      expect(name).toMatch(/نوفمبر|ديسمبر|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر/);
      expect(name).not.toContain('هـ');
      expect(name).toMatch(/منجزة|لم يكتمل|يوم راحة أو تخطٍّ|غير مجدولة|لا تسجيل|لم يأتِ بعد/);
    }
    // 2026-11-09 was done (45 minutes), 2026-11-07 was skipped, 2026-11-06 was a vacation
    const named = (day: string): string => cells().find((c) => c.getAttribute('aria-label')?.startsWith(fmt.day(day)))?.getAttribute('aria-label') ?? '';
    expect(named('2026-11-09')).toContain('منجزة');
    expect(named('2026-11-07')).toContain('يوم راحة أو تخطٍّ');
    expect(named('2026-11-06')).toContain('يوم راحة أو تخطٍّ');
  });

  it('in RTL ArrowRight goes one week older on the same weekday and ArrowLeft one week newer', async () => {
    await open();
    await grid();
    stops()[0]!.focus();
    press('ArrowRight');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day('2026-11-03')));
    press('ArrowRight');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day('2026-10-27')));
    press('ArrowLeft');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day('2026-11-03')));
    expect(stops()).toHaveLength(1);
  });

  it('ArrowUp goes one day back and ArrowDown one day forward, and stops at today', async () => {
    await open();
    await grid();
    stops()[0]!.focus();
    press('ArrowUp');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day('2026-11-09')));
    press('ArrowDown');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day(DAY)));
    press('ArrowDown'); // past today: the edge holds
    press('ArrowLeft');
    expect(focusedDay()).toContain(fmt.day(DAY));
  });

  it('PageUp and PageDown move four weeks; Home is the first day, End is today', async () => {
    await open();
    await grid();
    stops()[0]!.focus();
    press('PageUp');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day('2026-10-13')));
    press('PageDown');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day(DAY)));
    press('Home');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day(FROM)));
    press('PageDown');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day('2025-12-10')));
    press('End');
    await waitFor(() => expect(focusedDay()).toContain(fmt.day(DAY)));
  });

  it('shows a rest as a rest and a missed day as a neutral ring: no red mark in the grid', async () => {
    await open();
    await grid();
    expect(document.querySelector('.yg-cell[data-state="skipped"]')).not.toBeNull();
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/habits/habits.css'), 'utf8');
    const rules = css.slice(css.indexOf('/* ---------- Board'));
    expect(rules).not.toMatch(/--c-signal/);
  });

  it('a failed year request shows its own error with a retry, and the ring is still there', async () => {
    serve();
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
    let failing = true;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL((input as Request).url);
      if (failing && url.pathname === '/v1/habit-logs' && url.searchParams.has('code')) {
        return new Response(JSON.stringify({ detail: 'خطأ' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
      return base(input);
    });
    mount();
    await screen.findByRole('heading', { level: 1, name: 'الإنجليزية' });
    expect(await screen.findByRole('img', { name: /درجة القوة/ })).toBeTruthy();
    await screen.findByText('تعذّر تحميل أيام السنة');
    expect(screen.queryByRole('grid')).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await grid();
    expect(cells()).toHaveLength(364);
  });

  it('lays the logs the outbox holds over the year, so a rest just logged shows at once', async () => {
    await open();
    await grid();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    await waitFor(() =>
      expect(cells().find((c) => c.getAttribute('aria-label')?.startsWith(fmt.day(DAY)))?.getAttribute('data-state')).toBe('skipped'),
    );
  });

  it('keeps one tab stop and a hint for the keyboard, and the line for touch, each drawn only where it helps', async () => {
    await open();
    await grid();
    expect(document.querySelector('.yg-keys')?.textContent).toContain('PageUp');
    expect(document.querySelector('.yg-touch')?.textContent).toContain('أقرب يوم');
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/habits/habits.css'), 'utf8');
    expect(css).toMatch(/@media \(pointer: fine\)[^{]*\{[^}]*\.yg-keys/);
  });
});
