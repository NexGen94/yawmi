// @vitest-environment happy-dom
// V3-08 on /habits/:code (plan §3.6): logging, «+n», undo, a missed day and a change of goal work from the
// page itself, and the goal the habit serves is said by its title, never by a raw `G-…` code.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import { setDigits } from '../../src/lib/format';
import HabitDetailPage from '../../src/pages/habits/detail';
import { closeDb, listPending } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { USER_A, USER_B } from '../helpers/tokens';
import { goals } from '../helpers/goals-fixtures';
import { DAY, habit, type HabitLogOut, type HabitOut, NOON_RIYADH, type ProgressOut, routeFetch, todayOut } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

type Overview = components['schemas']['OverviewOut'];

const ENGLISH = habit('english', 'الإنجليزية', {
  kind: 'duration',
  unit: 'min',
  target_per_period: 45,
  start_day: '2026-11-01',
  outcome: 'G-00000007',
  goal_ref: 'G-00000007',
});
const WALK = habit('walk', 'المشي', { start_day: '2026-11-01' });

const PROGRESS: ProgressOut = {
  adherence: 0.8,
  challenge: null,
  last_8_periods: [0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.5],
  period_progress: { completion: 0.5, done: 1, expected: 2, need_per_day: 1, on_track: true, reached: false, target: 1 },
  streak: 3,
  strength: 0.6,
  total_done: 9,
};

const OVERVIEW: Overview = {
  outcomes: [
    {
      code: 'G-00000007',
      title: 'إتقان الإنجليزية',
      track: 'مهني',
      target_date: '2027-12-31',
      status: 'جارٍ',
      milestones_total: 4,
      milestones_done: 1,
      completion: 0.25,
      habits: [],
      next_milestone: { page_id: 'ms-7', title: 'اختبار المستوى', due_date: '2026-12-20', cycle_no: 2 },
    },
  ],
  cards: [{ page_id: 'card-1', title: 'قراءة كتاب', status: null, outcome_codes: [], habits: [], habits_adherence_avg: null }],
};

let fetchMock: ReturnType<typeof vi.fn>;
let patches: { path: string; body: Record<string, unknown> }[];
/** What `POST /v1/goals/{ref}/to-habit` answers for a ref (the editor's draft); none: 503. */
let drafts: Record<string, { goal_ref: string; outcome: string | null; ac_ref: string | null }>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  patches = [];
  drafts = {};
});

afterEach(() => {
  setDigits('latn');
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function serve(habits: HabitOut[], logs: HabitLogOut[] = [], withGoals = true): void {
  routeFetch(fetchMock, {
    habits,
    today: todayOut(habits),
    logs,
    progress: Object.fromEntries(habits.map((h) => [h.code, PROGRESS])),
    ...(withGoals ? { goals: goals() } : {}),
  });
  const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const request = input as Request;
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/v1/overview') return Response.json(OVERVIEW);
    const toHabit = /^\/v1\/goals\/([^/]+)\/to-habit$/.exec(url.pathname);
    if (request.method === 'POST' && toHabit) {
      const found = drafts[decodeURIComponent(toHabit[1] ?? '')];
      return found ? Response.json({ ...habit('x', 'x'), ...found }) : new Response(null, { status: 503 });
    }
    if (request.method === 'PATCH') {
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ path: url.pathname, body });
      const code = decodeURIComponent(url.pathname.split('/').pop() ?? '');
      const index = habits.findIndex((h) => h.code === code);
      const saved = { ...(habits[index] as HabitOut), ...body } as HabitOut;
      // the server keeps it: the page's next read of the habits sees the change (the test's own array, not the fixture)
      habits[index] = saved;
      return Response.json(saved);
    }
    return base(input);
  });
}

async function open(habits: HabitOut[], code: string, logs: HabitLogOut[] = [], withGoals = true): Promise<void> {
  serve(habits, logs, withGoals);
  history.replaceState(null, '', `/habits/${code}`);
  render(
    <LocationProvider>
      <Router>
        <Route path="/habits/:code" component={HabitDetailPage} />
        <Route default component={() => <p>غير موجود</p>} />
      </Router>
    </LocationProvider>,
  );
  const title = habits.find((h) => h.code === code)?.title_ar ?? '';
  await screen.findByRole('heading', { level: 1, name: title });
  await screen.findByRole('img', { name: /درجة القوة/ });
}

describe('habit detail v3: the goal is said by its title', () => {
  it('shows the outcome by its title and never its raw code', async () => {
    await open([ENGLISH], 'english');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    await waitFor(() => expect(plan.textContent).toContain('تعلّم لغة'));
    // and in the badges at the head of the page
    expect(document.querySelector('.detail-badges')?.textContent).toContain('تعلّم لغة');
    expect(document.body.textContent).not.toMatch(/G-[0-9a-f]{8}/);
  });

  it('with the plan not readable, shows no code in its place', async () => {
    await open([ENGLISH], 'english', [], false);
    expect(document.body.textContent).not.toMatch(/G-[0-9a-f]{8}/);
  });
});

describe('habit detail v3: logging from the page', () => {
  it('«تسجيل اليوم» logs a yes/no habit done, and «إلغاء تسجيل اليوم» takes it back before the send', async () => {
    await open([WALK], 'walk');
    const today = screen.getByRole('region', { name: 'اليوم' });
    fireEvent.click(within(today).getByRole('button', { name: 'تسجيل اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'walk', status: 'done' });
    fireEvent.click(await within(today).findByRole('button', { name: 'إلغاء تسجيل اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  it('«اليوم» shows a progress ring of the day (prototype V3-00): 10 of 45 minutes is 22%', async () => {
    await open([ENGLISH], 'english', [{ habit_code: 'english', day: DAY, status: 'done', value: 10 }]);
    const today = screen.getByRole('region', { name: 'اليوم' });
    const ring = within(today).getByRole('img', { name: 'تقدّم اليوم: 22%' });
    // the middle says the amount in its unit, not a percentage (the page's one ring; «المؤشر» is a number by default)
    expect(ring.textContent).not.toContain('%');
    expect(today.querySelector('.today-ring-amount')?.textContent).toBe('10 من 45 دقيقة');
  });

  it('an abstain habit has no ring in «اليوم»: a clean day is not a share done (countsInRing)', async () => {
    const sugar = habit('sugar', 'ترك السكر', { polarity: 'abstain', start_day: '2026-11-01' });
    await open([sugar], 'sugar');
    const today = screen.getByRole('region', { name: 'اليوم' });
    expect(within(today).queryByRole('img', { name: /^تقدّم/ })).toBeNull();
  });

  it('«+5 دقائق» adds to the day’s value of a duration habit', async () => {
    await open([ENGLISH], 'english', [{ habit_code: 'english', day: DAY, status: 'done', value: 10 }]);
    const today = screen.getByRole('region', { name: 'اليوم' });
    fireEvent.click(within(today).getByRole('button', { name: '+5 دقائق' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'done', value: 15 });
  });

  it('logs a missed day of the last week from «السجل», with that day on the event; no separate card', async () => {
    await open([WALK], 'walk');
    // V3-08 review: «تسجيل يوم فائت» is folded into «السجل»: a past day with nothing has «تسجيل» (round 2: not «تعديل»)
    expect(screen.queryByRole('region', { name: 'تسجيل يوم فائت' })).toBeNull();
    const log = screen.getByRole('region', { name: 'السجل' });
    // yesterday back to seven days ago; today and the future are not offered
    const edits = within(log).getAllByRole('button', { name: /^تسجيل / });
    expect(edits).toHaveLength(7);
    expect(within(log).queryAllByRole('button', { name: /^تعديل / })).toHaveLength(0);
    expect(edits[0]?.getAttribute('aria-label')).toContain('9 نوفمبر');
    expect(edits[6]?.getAttribute('aria-label')).toContain('3 نوفمبر');
    fireEvent.click(within(log).getByRole('button', { name: /^تسجيل .*7 نوفمبر/ }));
    fireEvent.click(within(log).getByRole('button', { name: 'حفظ اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'walk', status: 'done', day: '2026-11-07' });
    // the day shows done in the grid at once (the outbox is laid over the logs)
    await waitFor(() => expect(screen.getByRole('img', { name: /أيام الدورة/ }).getAttribute('aria-label')).toContain('منجز 1'));
    // and the page's toast offers «تراجع», which takes it back before the send
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  // SEC-7 (round 2): a day logged from «السجل» is the person's who saved it. A change of person while it is queued
  // leaves no «تراجع» on the page and nothing in the next person's outbox.
  it('a change of person right after «حفظ اليوم» leaves no «تراجع» and nothing in the next outbox', async () => {
    setCurrentUser(USER_A);
    try {
      await open([WALK], 'walk');
      const log = screen.getByRole('region', { name: 'السجل' });
      fireEvent.click(within(log).getByRole('button', { name: /^تسجيل .*7 نوفمبر/ }));
      fireEvent.click(within(log).getByRole('button', { name: 'حفظ اليوم' }));
      await act(async () => {
        setCurrentUser(USER_B);
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
      expect(await listPending()).toEqual([]);
    } finally {
      setCurrentUser(null);
      // the change of person leaves its flag on the device: the next tests start from none
      localStorage.clear();
      loadScope();
    }
  });

  it('offers only the days the habit was scheduled on', async () => {
    // Saturdays only: in the week before Tuesday 10 November the one Saturday is the 7th
    const saturdays = habit('sat', 'يوم السبت', { schedule_kind: 'weekdays', weekday_mask: 64, start_day: '2026-10-01' });
    await open([saturdays], 'sat');
    const log = screen.getByRole('region', { name: 'السجل' });
    const edits = within(log).getAllByRole('button', { name: /^تسجيل / });
    expect(edits).toHaveLength(1);
    expect(edits[0]?.getAttribute('aria-label')).toContain('7 نوفمبر');
  });

  it('the celebration card on the habit page offers writing the reason of a habit that has none', async () => {
    const achievements = {
      today: DAY,
      grace_per_month: 2,
      rest_weekday: 5,
      habits: [
        {
          code: 'walk',
          title_ar: 'المشي',
          unit: 'day' as const,
          active: true,
          streak: 7,
          best: 7,
          grace_used: [],
          grace_left: 2,
          earned: [{ kind: 'week' as const, earned_on: '2026-11-09' }],
          upcoming: { kind: 'month' as const, have: 7, need: 30 },
        },
      ],
      celebrate: { code: 'walk', title_ar: 'المشي', kind: 'week' as const, earned_on: '2026-11-09' },
    };
    serve([WALK], []);
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL) => Promise<Response>;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const request = input as Request;
      if (request.method === 'POST' && new URL(request.url).pathname === '/v1/achievements/keep') return Response.json(achievements);
      return base(input);
    });
    history.replaceState(null, '', '/habits/walk');
    render(
      <LocationProvider>
        <Router>
          <Route path="/habits/:code" component={HabitDetailPage} />
          <Route default component={() => <p>غير موجود</p>} />
        </Router>
      </LocationProvider>,
    );
    const card = await screen.findByRole('region', { name: '7 أيام متصلة' });
    expect(within(card).getByRole('link', { name: 'كتابة السبب' }).getAttribute('href')).toBe('/habits/walk/edit');
  });

  it('a missed day of a duration habit asks for its amount', async () => {
    await open([ENGLISH], 'english');
    const log = screen.getByRole('region', { name: 'السجل' });
    fireEvent.click(within(log).getByRole('button', { name: /^تسجيل .*9 نوفمبر/ }));
    const amount = within(log).getByRole('spinbutton', { name: 'المقدار (دقيقة)' });
    fireEvent.input(amount, { target: { value: '30' } });
    fireEvent.click(within(log).getByRole('button', { name: 'حفظ اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'done', value: 30, day: '2026-11-09' });
  });
});

describe('habit detail v3: changing the goal', () => {
  it('«تغيير الهدف» picks another goal and saves it on the habit', async () => {
    await open([WALK], 'walk');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    expect(plan.textContent).toContain('لا هدف مرتبط');
    fireEvent.click(within(plan).getByRole('button', { name: 'ربط بهدف' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط العادة بهدف' });
    // the outcomes are listed by their titles, without codes
    expect(dialog.textContent).not.toMatch(/G-[0-9a-f]{8}/);
    // round 3: the goal's outcome and criterion come from the editor's own draft (`to-habit`); a card of no outcome has none
    drafts['card-1'] = { goal_ref: 'card-1', outcome: null, ac_ref: null };
    fireEvent.click(await within(dialog).findByRole('button', { name: /قراءة كتاب/ }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ path: '/v1/habits/walk', body: { goal_ref: 'card-1', outcome: null, ac_ref: null } });
  });

  it('linking to a milestone keeps the habit under its outcome: the PATCH carries the outcome of the draft', async () => {
    drafts['ms-7'] = { goal_ref: 'ms-7', outcome: 'G-00000007', ac_ref: 'AC-2' };
    await open([WALK], 'walk');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    fireEvent.click(within(plan).getByRole('button', { name: 'ربط بهدف' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط العادة بهدف' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /اختبار المستوى/ }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ path: '/v1/habits/walk', body: { goal_ref: 'ms-7', outcome: 'G-00000007', ac_ref: 'AC-2' } });
    // the page read the habit again: it is linked, and named by a goal, not «لا هدف مرتبط»
    await waitFor(() => expect(screen.getByRole('region', { name: 'الخطة' }).querySelector('.detail-anchor')?.textContent).not.toBe('لا هدف مرتبط'));
  });

  it('no draft, no link: the habit is left as it was and the page says so', async () => {
    await open([WALK], 'walk');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    fireEvent.click(within(plan).getByRole('button', { name: 'ربط بهدف' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط العادة بهدف' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /اختبار المستوى/ }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(patches).toHaveLength(0);
  });

  it('«فك الربط» clears the goal and the outcome, and the page no longer names a goal', async () => {
    await open([ENGLISH], 'english');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    const goalTitle = plan.querySelector('.detail-anchor')?.textContent ?? '';
    expect(goalTitle).not.toBe('لا هدف مرتبط');
    fireEvent.click(within(plan).getByRole('button', { name: 'فك الربط' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]?.body).toEqual({ goal_ref: null, outcome: null, ac_ref: null });
    // the page read the habit again: no goal on the plan, and no badge of the old outcome under the title
    await waitFor(() => expect(screen.getByRole('region', { name: 'الخطة' }).querySelector('.detail-anchor')?.textContent).toBe('لا هدف مرتبط'));
    expect(screen.queryByText(goalTitle, { selector: '.badge' })).toBeNull();
  });

  it('a habit linked by its outcome alone can be unlinked too', async () => {
    const byOutcome = { ...ENGLISH, goal_ref: null };
    await open([byOutcome], 'english');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    expect(plan.querySelector('.detail-anchor')?.textContent).not.toBe('لا هدف مرتبط');
    fireEvent.click(within(plan).getByRole('button', { name: 'فك الربط' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]?.body).toEqual({ goal_ref: null, outcome: null, ac_ref: null });
  });

  it('a system habit offers no goal change: the server refuses it (409)', async () => {
    const system = { ...ENGLISH, system: true };
    await open([system], 'english');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    expect(within(plan).queryByRole('button', { name: /الهدف|الربط|ربط بهدف/ })).toBeNull();
    expect(plan.textContent).not.toBe('');
  });

  it('offline the goal cannot be changed, and the card says why', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await open([ENGLISH], 'english');
    const plan = screen.getByRole('region', { name: 'الخطة' });
    expect((within(plan).getByRole('button', { name: 'تغيير الهدف' }) as HTMLButtonElement).disabled).toBe(true);
    expect(plan.textContent).toContain('يحتاج تغيير الهدف إلى اتصال');
    online.mockRestore();
  });
});

describe('habit detail v3: three parts on a phone (A5-82)', () => {
  it('sorts the cards into «نظرة», «السجل والملاحظات» and «الخطة», and the switch says which part shows', async () => {
    await open([ENGLISH], 'english');
    const page = document.querySelector('.detail-page') as HTMLElement;
    const parts = screen.getByRole('radiogroup', { name: 'القسم' });
    expect(within(parts).getAllByRole('radio').map((r) => r.textContent)).toEqual(['نظرة', 'السجل والملاحظات', 'الخطة']);
    expect(page.dataset.show).toBe('overview');
    const partOf = (name: string): string | undefined =>
      (screen.getByRole('region', { name }).closest('[data-part]') as HTMLElement | null)?.dataset.part;
    expect(partOf('اليوم')).toBe('overview');
    expect(partOf('درجة القوة')).toBe('overview');
    expect(partOf('السجل')).toBe('log');
    expect(partOf('الخطة')).toBe('plan');
    fireEvent.click(within(parts).getByRole('radio', { name: 'الخطة' }));
    expect(page.dataset.show).toBe('plan');
  });

  it('on the wide page «السنة» opens the second column, so the year shows in the first screen (prototype V3-00)', async () => {
    await open([ENGLISH], 'english');
    const second = document.querySelectorAll('.detail-page .page-cols > .detail-col')[1];
    const cards = second ? Array.from(second.querySelectorAll('section.card')) : [];
    const year = await screen.findByRole('region', { name: 'السنة' });
    expect(cards[0]?.getAttribute('aria-labelledby')).toBe(year.getAttribute('aria-labelledby'));
    expect((year.closest('[data-part]') as HTMLElement | null)?.dataset.part).toBe('overview');
  });

  it('on the wide page «اليوم» opens the first column (§3.6)', async () => {
    await open([ENGLISH], 'english');
    const first = document.querySelector('.detail-page .page-cols > .detail-col');
    const cards = first ? Array.from(first.querySelectorAll('section.card')) : [];
    expect(cards[0]?.getAttribute('aria-labelledby')).toBe(screen.getByRole('region', { name: 'اليوم' }).getAttribute('aria-labelledby'));
  });
});

describe('habit detail v3: «السجل» of the last seven days', () => {
  const LOGS: HabitLogOut[] = [
    { habit_code: 'english', day: DAY, status: 'done', value: 20 },
    { habit_code: 'english', day: '2026-11-09', status: 'done', value: 45, note: 'درس الأفعال' },
    { habit_code: 'english', day: '2026-11-08', status: 'vacation', value: null, note: 'يوم راحة: سفر' },
    { habit_code: 'english', day: '2026-11-07', status: 'skip', value: null },
  ] as HabitLogOut[];

  it('lists the last seven days, today first, each with what it holds; a rest says its reason', async () => {
    await open([ENGLISH], 'english', LOGS);
    const log = screen.getByRole('region', { name: 'السجل' });
    // today and the seven days a past log can reach (MISSED_DAYS): «تسجيل يوم فائت» is folded in here
    const items = within(log).getAllByRole('listitem');
    expect(items).toHaveLength(8);
    expect(items[0]?.textContent).toContain('اليوم');
    expect(items[0]?.textContent).toContain('20 من 45');
    expect(items[0]?.textContent).toContain('جارية');
    expect(items[1]?.textContent).toContain('45 من 45');
    expect(items[2]?.textContent).toContain('راحة · سفر');
    expect(items[3]?.textContent).toContain('تخطٍّ');
    expect(items[4]?.textContent).toContain('لا تسجيل');
    // the rest's reason is not a completion note; the note written with a done day is
    const pinned = await screen.findByRole('list', { name: 'ملاحظات الإكمال' });
    expect(pinned.textContent).toContain('درس الأفعال');
    expect(pinned.textContent).not.toContain('سفر');
  });

  it('«تعديل» on a past day replaces what it holds: the new amount is queued for that day, with «تراجع»', async () => {
    await open([ENGLISH], 'english', LOGS);
    const log = screen.getByRole('region', { name: 'السجل' });
    fireEvent.click(within(log).getByRole('button', { name: /^تعديل .*7 نوفمبر/ }));
    const amount = within(log).getByRole('spinbutton', { name: 'المقدار (دقيقة)' });
    fireEvent.input(amount, { target: { value: '30' } });
    fireEvent.click(within(log).getByRole('button', { name: 'حفظ اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'done', value: 30, day: '2026-11-07' });
    await waitFor(() => expect(within(log).getAllByRole('listitem')[3]?.textContent).toContain('30 من 45'));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  it('the focus goes into the opened row and back to its «تعديل» when it closes or saves', async () => {
    await open([ENGLISH], 'english', LOGS);
    const log = screen.getByRole('region', { name: 'السجل' });
    const name = /^تعديل .*7 نوفمبر/;
    within(log).getByRole('button', { name }).focus();
    fireEvent.click(within(log).getByRole('button', { name }));
    await waitFor(() => expect(document.activeElement).toBe(within(log).getByRole('spinbutton', { name: 'المقدار (دقيقة)' })));
    fireEvent.click(within(log).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(document.activeElement).toBe(within(log).getByRole('button', { name })));
    // and after a save
    fireEvent.click(within(log).getByRole('button', { name }));
    fireEvent.input(within(log).getByRole('spinbutton', { name: 'المقدار (دقيقة)' }), { target: { value: '30' } });
    fireEvent.click(within(log).getByRole('button', { name: 'حفظ اليوم' }));
    await waitFor(() => expect(document.activeElement).toBe(within(log).getByRole('button', { name })));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('a past day can be turned into a skip; today and the days off have no «تعديل»', async () => {
    await open([ENGLISH], 'english', LOGS);
    const log = screen.getByRole('region', { name: 'السجل' });
    const buttons = within(log).getAllByRole('button', { name: /^(تعديل|تسجيل) / });
    // today is logged from «اليوم»; the seven past days a log can reach (the habit started on 1 November) each have one
    expect(buttons).toHaveLength(7);
    // round 2: a day that holds a log says «تعديل» (9, 8 and 7 November), a day with nothing says «تسجيل»
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['تعديل', 'تعديل', 'تعديل', 'تسجيل', 'تسجيل', 'تسجيل', 'تسجيل']);
    fireEvent.click(buttons[0] as HTMLElement);
    fireEvent.click(within(log).getByRole('button', { name: 'تخطّي هذا اليوم' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'english', status: 'skip', day: '2026-11-09' });
  });
});

describe('habit detail v3: «الأنماط»', () => {
  it('the share done by weekday over 7 days, 30 days or the cycle, with the strongest and weakest day', async () => {
    const logs = ['2026-11-01', '2026-11-02', '2026-11-08', '2026-11-09'].map(
      (day) => ({ habit_code: 'walk', day, status: 'done', value: null }) as HabitLogOut,
    );
    await open([WALK], 'walk', logs);
    const card = screen.getByRole('region', { name: 'الأنماط' });
    expect(card.closest('[data-part]')?.getAttribute('data-part')).toBe('overview');
    const span = within(card).getByRole('radiogroup', { name: 'المدة' });
    expect(within(span).getAllByRole('radio').map((r) => r.textContent)).toEqual(['7 أيام', '30 يوماً', 'الدورة']);
    const chart = within(card).getByRole('img', { name: /نسبة الإنجاز حسب اليوم/ });
    // the last 7 days: 3 to 9 November; Sunday the 8th and Monday the 9th done, the rest missed
    expect(chart.getAttribute('aria-label')).toContain('الأحد 100%');
    expect(card.textContent).toContain('أقوى يوم');
    fireEvent.click(within(span).getByRole('radio', { name: '30 يوماً' }));
    // from 1 November (the habit's start): both Sundays and both Mondays done
    expect(within(card).getByRole('img', { name: /نسبة الإنجاز حسب اليوم/ }).getAttribute('aria-label')).toContain('الاثنين 100%');
  });
});
