// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { readCache, scopeTicket, writeCache } from '../../src/data/cache';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';
import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { HABIT_TEMPLATES } from '../../src/habits/templates';
import { progressQueryKey } from '../../src/habits/progress';
import { todayQueryKey } from '../../src/habits/todayData';
import { fmt, setDigits } from '../../src/lib/format';
import HabitsPage from '../../src/pages/habits/index';
import { clearOutbox, closeDb, discard, listPending } from '../../src/sync/outbox';
import { REST_BUSY, REST_PARTIAL } from '../../src/habits/rest-words';
import { EMPTY_GOALS, milestone } from '../helpers/goals-fixtures';
import { DAY, habit, type HabitLogOut, type HabitOut, NOON_RIYADH, type ProgressOut, routeFetch, todayOut } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

// Tuesday 2026-11-10. The habits, and the state each one has on that day:
//   شرب الماء active · مراجعة الخطة late · المشي done · الإنجليزية الأسبوعية late · إطفاء الشاشات active
//   ترك السكر (abstain) active · مشي أسبوعي active · تحدٍّ ended · عادة قادمة upcoming · عادة قديمة archived
//   يوم السبت: live, but not scheduled on a Tuesday.
const WATER = habit('wake_water', 'شرب الماء', { anchor: 'after_wake', outcome: 'G-00000001' });
const PLAN = habit('wake_plan', 'مراجعة الخطة', { anchor: 'after_wake' });
const WALK = habit('walk', 'المشي', { anchor: 'free' });
const ENGLISH_WEEK = habit('english', 'الإنجليزية الأسبوعية', {
  anchor: 'free',
  kind: 'duration',
  unit: 'min',
  period: 'week',
  target_per_period: 285,
});
const SCREENS = habit('sleep_screen', 'إطفاء الشاشات', { anchor: 'before_sleep' });
const SUGAR = habit('no_sugar', 'ترك السكر', { anchor: 'free', polarity: 'abstain', identity_text: 'أنا شخص لا يحتاج السكر' });
const WEEK_WALK = habit('week_walk', 'مشي أسبوعي', { anchor: 'free', period: 'week', target_per_period: 5 });
const CHALLENGE = habit('challenge', 'تحدٍّ', { start_day: '2026-10-01', end_day: '2026-10-30' });
const LATER = habit('later', 'عادة قادمة', { start_day: '2026-11-15' });
const OLD = habit('old', 'عادة قديمة', { active: false });
const SATURDAY = habit('sat', 'يوم السبت', { schedule_kind: 'weekdays', weekday_mask: 64 });

const HABITS: HabitOut[] = [WATER, PLAN, WALK, ENGLISH_WEEK, SCREENS, SUGAR, WEEK_WALK, CHALLENGE, LATER, OLD, SATURDAY];
const DUE: HabitOut[] = [WATER, PLAN, WALK, ENGLISH_WEEK, SCREENS, SUGAR, WEEK_WALK];

const done = (code: string, day: string, value: number | null = null): HabitLogOut => ({ habit_code: code, day, status: 'done', value });
const LOGS: HabitLogOut[] = [
  done('wake_water', '2026-11-09'),
  done('wake_plan', '2026-11-08'),
  done('walk', '2026-11-09'),
  done('walk', DAY),
  done('english', '2026-11-08', 60),
  done('english', DAY, 25),
  done('sleep_screen', '2026-11-09'),
  done('week_walk', '2026-11-08'),
  done('week_walk', '2026-11-09'),
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  history.replaceState(null, '', '/habits');
});

afterEach(() => {
  setDigits('latn');
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function serve(data: Parameters<typeof routeFetch>[1] = {}, options: Parameters<typeof routeFetch>[2] = {}): void {
  routeFetch(fetchMock, { habits: HABITS, today: todayOut(DUE), logs: LOGS, ...data }, options);
}

// V3-08: «نظرة على العادات» repeats each habit's name as the heading of its row in the grid. The text queries of this
// file are about the list, so they skip those headings; the card's own tests reach them by role.
configure({ defaultIgnore: 'script, style, .ov-grid th' });

async function open(url = '/habits', data: Parameters<typeof routeFetch>[1] = {}) {
  history.replaceState(null, '', url);
  serve(data);
  const view = render(
    <LocationProvider>
      <HabitsPage />
    </LocationProvider>,
  );
  await screen.findByRole('radiogroup', { name: 'الحالة' });
  return view;
}

const row = (title: string): HTMLElement => screen.getByText(title).closest('li') as HTMLElement;
const chip = (name: string | RegExp): HTMLElement => within(screen.getByRole('radiogroup', { name: 'الحالة' })).getByRole('radio', { name });
const titles = (): string[] => Array.from(document.querySelectorAll('.habit-row .check-label')).map((el) => el.textContent ?? '');

describe('habits list: the status filter', () => {
  it('opens on «فعّالة» and lists the active habits alone', async () => {
    await open();
    expect(chip(/^فعّالة/).getAttribute('aria-checked')).toBe('true');
    expect(titles().sort()).toEqual(['إطفاء الشاشات', 'ترك السكر', 'شرب الماء', 'مشي أسبوعي'].sort());
  });

  it('every chip carries its count: «قيد الاستحقاق 2»', async () => {
    await open();
    expect(chip('فعّالة 4')).toBeTruthy();
    expect(chip('منجزة 2')).toBeTruthy();
    expect(chip('قيد الاستحقاق 2')).toBeTruthy();
    expect(chip('الكل 10')).toBeTruthy();
  });

  it('a chip writes the choice in ?status= and shows its rows', async () => {
    await open();
    fireEvent.click(chip(/^قيد الاستحقاق/));
    await waitFor(() => expect(location.search).toContain('status=late'));
    expect(titles().sort()).toEqual(['الإنجليزية الأسبوعية', 'مراجعة الخطة'].sort());
    expect(chip(/^قيد الاستحقاق/).getAttribute('aria-checked')).toBe('true');
  });

  it('reads the choice from ?status= when the page opens', async () => {
    await open('/habits?status=done');
    expect(chip(/^منجزة/).getAttribute('aria-checked')).toBe('true');
    expect(titles().sort()).toEqual(['المشي', 'تحدٍّ'].sort());
  });

  it('an unknown value falls back to «فعّالة»', async () => {
    await open('/habits?status=whatever');
    expect(chip(/^فعّالة/).getAttribute('aria-checked')).toBe('true');
  });

  it('writes the counts in the digits setting', async () => {
    setDigits('arab');
    await open();
    expect(chip('قيد الاستحقاق ٢')).toBeTruthy();
  });
});

describe('habits list: what each row says', () => {
  it('«منجزة» holds a habit that reached its period and one whose time ended, with their own words', async () => {
    await open('/habits?status=done');
    expect(within(row('المشي')).getByText(/تحقق هدف الفترة/)).toBeTruthy();
    expect(within(row('تحدٍّ')).getByText('انتهت مدتها')).toBeTruthy();
  });

  it('«الكل» holds all six states: an upcoming habit says when it starts, an archived one says so', async () => {
    await open('/habits?status=all');
    expect(titles()).toHaveLength(10);
    expect(within(row('عادة قادمة')).getByText('تبدأ في الأحد، 15 نوفمبر 2026')).toBeTruthy();
    expect(within(row('عادة قديمة')).getByText('مؤرشفة')).toBeTruthy();
    expect(within(row('مراجعة الخطة')).getByText('قيد الاستحقاق')).toBeTruthy();
    // a weekly habit is behind its pace, not late against a day
    expect(within(row('الإنجليزية الأسبوعية')).getByText('خلف الوتيرة')).toBeTruthy();
    expect(within(row('الإنجليزية الأسبوعية')).queryByText('متأخرة')).toBeNull();
  });

  it('writes the start of an upcoming habit in the digits setting', async () => {
    setDigits('arab');
    await open('/habits?status=all');
    expect(within(row('عادة قادمة')).getByText(/تبدأ في .*٢٠٢٦/)).toBeTruthy();
  });

  it('upcoming and archived habits are in «الكل» only', async () => {
    for (const status of ['active', 'done', 'late']) {
      const view = await open(`/habits?status=${status}`);
      expect(screen.queryByText('عادة قادمة')).toBeNull();
      expect(screen.queryByText('عادة قديمة')).toBeNull();
      view.unmount();
    }
  });

  it('shows the identity sentence under the title when there is one', async () => {
    await open();
    expect(within(row('ترك السكر')).getByText('أنا شخص لا يحتاج السكر')).toBeTruthy();
    expect(within(row('شرب الماء')).queryByText('أنا شخص لا يحتاج السكر')).toBeNull();
  });

  it('shows no raw outcome code (V3-08), and the progress of a weekly habit', async () => {
    await open();
    expect(within(row('شرب الماء')).queryByText('G-00000001')).toBeNull();
    expect(row('شرب الماء').textContent).not.toMatch(/G-[0-9a-f]{8}/);
    expect(within(row('مشي أسبوعي')).getByText(/2 من 5 مرات هذا الأسبوع/)).toBeTruthy();
  });
});

describe('habits list: «ملاحظة الأسبوع»', () => {
  it('a card in the side column says this week in plain sentences', async () => {
    await open('/habits?status=all');
    const card = screen.getByRole('region', { name: 'ملاحظة الأسبوع' });
    expect(card.closest('.habits-side')).toBeTruthy();
    expect(card.textContent).toMatch(/هذا الأسبوع/);
    expect(card.textContent).not.toContain('؟');
  });
});

describe('habits list: the three groups', () => {
  // V3-08 (prototype V3-00): the board's groups are times of the day, «الصباح» «الضحى» «المساء», from the habit's
  // anchor; each says how many of its habits are done, and the one of the hour is marked «الآن».
  it('draws the three times of the day, with each habit under its anchor', async () => {
    await open();
    for (const title of ['الصباح', 'الضحى', 'المساء']) {
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    }
    expect(screen.queryByRole('heading', { name: 'بعد الاستيقاظ' })).toBeNull();
    const wake = screen.getByRole('heading', { name: 'الصباح' }).closest('section') as HTMLElement;
    expect(within(wake).getByText('شرب الماء')).toBeTruthy();
    const night = screen.getByRole('heading', { name: 'المساء' }).closest('section') as HTMLElement;
    expect(within(night).getByText('إطفاء الشاشات')).toBeTruthy();
  });

  it('each group says how many of its habits are done, and 10:40 is «الضحى», marked «الآن» (the prototype)', async () => {
    vi.setSystemTime(new Date('2026-11-10T07:40:00Z'));
    const DONE = habit('done_g', 'منجزة', { anchor: 'free' });
    const OPEN = habit('open_g', 'لم تُنجز', { anchor: 'free' });
    const WAKE = habit('wake_g', 'صباحية', { anchor: 'after_wake' });
    await open('/habits?status=all', {
      habits: [DONE, OPEN, WAKE],
      today: todayOut([DONE, OPEN, WAKE]),
      logs: [{ habit_code: 'done_g', day: DAY, status: 'done', value: null }],
    });
    const day = screen.getByRole('heading', { name: 'الضحى' }).closest('section') as HTMLElement;
    expect(day.querySelector('.group-count')?.textContent).toBe('1 من 2');
    expect(within(day).getByText('الآن')).toBeTruthy();
    const wake = screen.getByRole('heading', { name: 'الصباح' }).closest('section') as HTMLElement;
    expect(within(wake).queryByText('الآن')).toBeNull();
  });

  // Round 2: «الضحى» ends at 12:00; the afternoon is «المساء», as the prototype has three times of the day.
  for (const [at, name] of [['2026-11-10T05:00:00Z', 'الصباح'], ['2026-11-10T09:00:00Z', 'المساء'], ['2026-11-10T13:00:00Z', 'المساء']] as const) {
    it(`at ${at.slice(11, 16)} UTC «الآن» is on «${name}» alone`, async () => {
      vi.setSystemTime(new Date(at));
      const WAKE = habit('wake_g', 'صباحية', { anchor: 'after_wake' });
      const FREE = habit('free_g', 'ضحوية', { anchor: 'free' });
      const NIGHT = habit('night_g', 'مسائية', { anchor: 'before_sleep' });
      await open('/habits?status=all', { habits: [WAKE, FREE, NIGHT], today: todayOut([WAKE, FREE, NIGHT]) });
      for (const title of ['الصباح', 'الضحى', 'المساء']) {
        const group = screen.getByRole('heading', { name: title }).closest('section') as HTMLElement;
        expect(within(group).queryByText('الآن') !== null).toBe(title === name);
      }
    });
  }

  it('the count is of the group in the scope, not of the rows the status filter leaves', async () => {
    const DONE = habit('done_g', 'منجزة', { anchor: 'free' });
    const OPEN = habit('open_g', 'لم تُنجز', { anchor: 'free' });
    await open('/habits?status=done', {
      habits: [DONE, OPEN],
      today: todayOut([DONE, OPEN]),
      logs: [{ habit_code: 'done_g', day: DAY, status: 'done', value: null }],
    });
    const day = screen.getByRole('heading', { name: 'الضحى' }).closest('section') as HTMLElement;
    expect(within(day).queryByText('لم تُنجز')).toBeNull();
    expect(day.querySelector('.group-count')?.textContent).toBe('1 من 2');
  });

  it('does not draw a group with no habit in the filter', async () => {
    await open('/habits?status=late');
    expect(screen.queryByRole('heading', { name: 'المساء' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'الصباح' })).toBeTruthy();
  });
});

describe('habits list: the abstain habit', () => {
  it('says «نظيف اليوم» and offers «تسجيل انزلاق» instead of a check mark', async () => {
    await open();
    const item = row('ترك السكر');
    expect(within(item).getByText('نظيف اليوم')).toBeTruthy();
    expect(within(item).getByRole('button', { name: /^تسجيل انزلاق/ })).toBeTruthy();
    expect(item.querySelector('[aria-pressed]')).toBeNull();
  });

  it('one tap queues one habit_logged done, and the row says «انزلاق مسجَّل اليوم»', async () => {
    await open();
    fireEvent.click(within(row('ترك السكر')).getByRole('button', { name: /^تسجيل انزلاق/ }));
    await within(row('ترك السكر')).findByText('انزلاق مسجَّل اليوم');
    const events = await listPending();
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('habit_logged');
    expect(events[0]?.payload).toMatchObject({ habit_code: 'no_sugar', status: 'done' });
    expect(within(row('ترك السكر')).queryByRole('button', { name: /^تسجيل انزلاق/ })).toBeNull();
  });

  it('«تراجع» before the send discards the slip, and the row is «نظيف اليوم» again', async () => {
    await open();
    fireEvent.click(within(row('ترك السكر')).getByRole('button', { name: /^تسجيل انزلاق/ }));
    await within(row('ترك السكر')).findByText('انزلاق مسجَّل اليوم');
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await within(row('ترك السكر')).findByText('نظيف اليوم');
    expect(await listPending()).toHaveLength(0);
  });

  it('«تراجع» after the send says the log was sent and the skip corrects it', async () => {
    await open();
    fireEvent.click(within(row('ترك السكر')).getByRole('button', { name: /^تسجيل انزلاق/ }));
    await within(row('ترك السكر')).findByText('انزلاق مسجَّل اليوم');
    await clearOutbox(); // the flush took it
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await screen.findByText('أُرسل التسجيل؛ التصحيح بتخطي اليوم');
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
  });
});

describe('habits list: a log never makes the row vanish under the finger', () => {
  it('after a tick the row stays in «فعّالة» while the chips already count it done', async () => {
    await open();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('سُجّل: إطفاء الشاشات');
    await waitFor(() => expect(chip('فعّالة 3')).toBeTruthy());
    expect(chip('منجزة 3')).toBeTruthy();
    expect(titles()).toContain('إطفاء الشاشات');
  });

  it('the row leaves when the filter changes', async () => {
    await open();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('سُجّل: إطفاء الشاشات');
    await waitFor(() => expect(chip('فعّالة 3')).toBeTruthy());
    fireEvent.click(chip(/^قيد الاستحقاق/));
    await waitFor(() => expect(location.search).toContain('status=late'));
    fireEvent.click(chip(/^فعّالة/));
    await waitFor(() => expect(location.search).toContain('status=active'));
    expect(titles()).not.toContain('إطفاء الشاشات');
  });

  it('«تخطي» queues a skip', async () => {
    await open();
    fireEvent.click(within(row('شرب الماء')).getByRole('button', { name: /^تخطي/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    expect((await listPending())[0]?.payload).toMatchObject({ habit_code: 'wake_water', status: 'skip' });
  });
});

describe('habits list: the scope switch', () => {
  it('opens on «اليوم»: a habit not scheduled today is not listed', async () => {
    await open('/habits?status=all');
    expect(screen.getByRole('radio', { name: 'اليوم' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('يوم السبت')).toBeNull();
  });

  it('«الدورة» lists every live habit, and says the one not scheduled today is not scheduled', async () => {
    await open('/habits?status=all');
    fireEvent.click(screen.getByRole('radio', { name: 'الدورة' }));
    await waitFor(() => expect(location.search).toContain('scope=cycle'));
    // Saturday's habit was not logged last Saturday: it is late, though today is not its day.
    expect(chip('قيد الاستحقاق 3')).toBeTruthy();
    expect(chip('الكل 11')).toBeTruthy();
    expect(within(row('يوم السبت')).getByText('غير مجدولة اليوم')).toBeTruthy();
    expect(within(row('يوم السبت')).queryByRole('button')).toBeNull();
  });

  it('«الأسبوع» lists the open weekly habits', async () => {
    await open();
    fireEvent.click(screen.getByRole('radio', { name: 'الأسبوع' }));
    await waitFor(() => expect(location.search).toContain('scope=week'));
    fireEvent.click(chip('الكل 5'));
    expect(titles().sort()).toEqual(['الإنجليزية الأسبوعية', 'تحدٍّ', 'عادة قادمة', 'عادة قديمة', 'مشي أسبوعي'].sort());
  });

  it('keeps the status when the scope changes, and the scope when the status changes', async () => {
    await open('/habits?status=late');
    fireEvent.click(screen.getByRole('radio', { name: 'الدورة' }));
    await waitFor(() => expect(location.search).toContain('scope=cycle'));
    expect(location.search).toContain('status=late');
    fireEvent.click(chip(/^فعّالة/));
    await waitFor(() => expect(location.search).toContain('status=active'));
    expect(location.search).toContain('scope=cycle');
  });
});

describe('habits list: the scope switch says what it shows', () => {
  it('writes one line under the switch for the choice, and says what the switch never hides', async () => {
    await open();
    expect(screen.getByText(/العادات المجدولة اليوم\./)).toBeTruthy();
    expect(screen.getByText(/القادمة والمنتهية والمؤرشفة تتبع الحالة وحدها/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'الدورة' }));
    await screen.findByText(/كل عادة سارية، مجدولة اليوم أو لا\./);
    fireEvent.click(screen.getByRole('radio', { name: 'الأسبوع' }));
    await screen.findByText(/العادات الأسبوعية السارية\./);
  });
});

describe('habits list: the prominent button', () => {
  it('«عادة جديدة» is the one prominent button and leads to the editor', async () => {
    await open();
    const link = screen.getByRole('link', { name: 'عادة جديدة' });
    expect(link.getAttribute('href')).toBe('/habits/new');
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(link.classList.contains('btn-primary')).toBe(true);
  });

  it('the page has the heading «العادات»', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1, name: 'العادات' })).toBeTruthy();
  });
});

describe('habits list: the four states come from the route', () => {
  it('loading: skeletons, busy, and the heading already there', async () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    expect(document.querySelector('.state-frame')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(2);
    expect(screen.getByRole('heading', { level: 1, name: 'العادات' })).toBeTruthy();
  });

  it('empty: no habit at all says what is missing and offers the action that fills it', async () => {
    serve({ habits: [], today: todayOut([]), logs: [] });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await screen.findByText('لا عادات بعد.');
    const links = screen.getAllByRole('link', { name: 'عادة جديدة' });
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('/habits/new');
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('empty: offers the generic templates as links to the editor, and creates nothing by itself', async () => {
    serve({ habits: [], today: todayOut([]), logs: [] });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await screen.findByText('لا عادات بعد.');
    const offered = screen.getByRole('list', { name: 'قوالب عادات' });
    const links = within(offered).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(HABIT_TEMPLATES.map((t) => t.title_ar));
    expect(links.map((l) => l.getAttribute('href'))).toEqual(HABIT_TEMPLATES.map((t) => `/habits/new?template=${t.id}`));
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(0);
    expect(await listPending()).toHaveLength(0);
  });

  it('with habits, no template is offered', async () => {
    await open('/habits', { habits: [WATER], today: todayOut([WATER]), logs: [] });
    expect(screen.queryByRole('list', { name: 'قوالب عادات' })).toBeNull();
  });

  it('a filter with nothing in it says so, and keeps the chips', async () => {
    await open('/habits?status=late', { habits: [WALK], today: todayOut([WALK]), logs: LOGS });
    await screen.findByText('لا عادة قيد الاستحقاق في هذا العرض.');
    expect(chip('قيد الاستحقاق 0')).toBeTruthy();
  });

  it('error: «تعذّر التحميل» with a retry that reloads', async () => {
    serve({}, { fail: 500 });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await screen.findByText('تعذّر التحميل');
    serve();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await screen.findByRole('radiogroup', { name: 'الحالة' });
    expect(titles()).toContain('شرب الماء');
  });

  it('offline with a saved copy: the copy and «نسخة محفوظة · بلا اتصال»', async () => {
    const first = await open();
    await waitFor(async () => expect(await readCache(todayQueryKey(DAY))).toBeDefined());
    first.unmount();
    serve({}, { fail: 'network' });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await screen.findByText('نسخة محفوظة · بلا اتصال');
    expect(titles()).toContain('شرب الماء');
  });

  it('offline across midnight: an account with habits is never told it has none, nor offered a start', async () => {
    await open();
    const claimed: string[] = [];
    const watcher = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          const text = node.textContent ?? '';
          if (text.includes('لا عادات بعد.') || text.includes('قوالب عادات')) claimed.push(text);
        }
      }
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    serve({}, { fail: 'network' });
    vi.setSystemTime(new Date('2026-11-11T09:00:00Z')); // the page stays open across midnight
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await screen.findByText('لا نسخة محفوظة بعد');
    watcher.disconnect();
    expect(claimed).toEqual([]);
    expect(screen.queryByText('لا عادات بعد.')).toBeNull();
    expect(screen.queryByRole('list', { name: 'قوالب عادات' })).toBeNull();
  });

  it('offline without a copy: «لا نسخة محفوظة بعد»', async () => {
    serve({}, { fail: 'network' });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    expect(await screen.findByText('لا نسخة محفوظة بعد')).not.toBeNull();
  });
});

describe('habits list: details', () => {
  it('does not load the push module or the habit detail page in this chunk', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../src/pages/habits/index.tsx'), 'utf8');
    expect(source).not.toMatch(/push\/subscribe/);
  });

  it('moves with the keyboard: the chips are one radio group with one tab stop', async () => {
    await open();
    // V3-08: each group is one tab stop: the scope switch, the status filter, and the span of «نظرة على العادات»
    const groups = screen.getAllByRole('radiogroup');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['العرض', 'الحالة', 'المدى']);
    for (const group of groups) expect(within(group).getAllByRole('radio').filter((r) => r.tabIndex === 0)).toHaveLength(1);
    await act(async () => undefined);
  });
});

const progressOf = (strength: number): ProgressOut => ({
  adherence: 0.8,
  challenge: null,
  last_8_periods: [0.5],
  period_progress: { completion: 0.5, done: 1, expected: 2, need_per_day: 1, on_track: true, reached: false, target: 2 },
  streak: 3,
  strength,
  total_done: 10,
});

const strengthLine = (title: string): string | undefined => row(title).querySelector('.habit-strength')?.textContent ?? undefined;

describe('habits list: م1 the strength of each row, in calm words', () => {
  it('reads GET /habits/{code}/progress and says «قوية بنسبة 72%» under the row', async () => {
    await open('/habits', { progress: { wake_water: progressOf(0.72) } });
    await waitFor(() => expect(strengthLine('شرب الماء')).toBe('قوية بنسبة 72%'));
  });

  it("a failed /progress hides that row's line only: the other rows keep theirs and the page has no error", async () => {
    await open('/habits', { progress: { wake_water: progressOf(0.9), sleep_screen: progressOf(0.3) }, progressFails: ['no_sugar'] });
    await waitFor(() => expect(strengthLine('شرب الماء')).toBe('ثابتة بنسبة 90%'));
    await waitFor(() => expect(strengthLine('إطفاء الشاشات')).toBe('تتشكّل بنسبة 30%'));
    expect(strengthLine('ترك السكر')).toBeUndefined();
    expect(screen.queryByText('تعذّر التحميل')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is the number of the detail page: the same query key, written for the page that opens next', async () => {
    await open('/habits', { progress: { wake_water: progressOf(0.72) } });
    await waitFor(async () => expect(await readCache(`habit-progress:wake_water:${DAY}`)).toBeDefined());
  });

  it('asks for every habit in force on screen at once, and for none that is archived, ended or upcoming', async () => {
    await open('/habits?status=all', { progress: {} });
    const asked = (): string[] =>
      fetchMock.mock.calls
        .map(([request]) => new URL((request as Request).url).pathname)
        .filter((path) => path.endsWith('/progress'))
        .sort();
    await waitFor(() => expect(asked().length).toBeGreaterThan(5));
    const codes = asked().map((path) => path.split('/')[3]);
    expect(codes).toContain('wake_water');
    expect(codes).toContain('english');
    for (const dormant of ['old', 'later', 'challenge']) expect(codes).not.toContain(dormant);
    expect(strengthLine('عادة قديمة')).toBeUndefined();
    expect(strengthLine('عادة قادمة')).toBeUndefined();
  });

  it('writes the percent in the digits setting', async () => {
    setDigits('arab');
    await open('/habits', { progress: { wake_water: progressOf(0.72) } });
    await waitFor(() => expect(strengthLine('شرب الماء')).toBe('قوية بنسبة ٧٢٪'));
  });

  it('never says «ضعيفة», for a habit at 3% or a new one', async () => {
    await open('/habits', { progress: { wake_water: progressOf(0.03), sleep_screen: progressOf(0) } });
    await waitFor(() => expect(strengthLine('إطفاء الشاشات')).toBe('جديدة: تتكوّن مع الأيام'));
    expect(document.body.textContent).not.toContain('ضعيف');
  });

  it('a failed answer is asked again when the connection comes back, and the line appears', async () => {
    const failing: string[] = ['wake_water'];
    await open('/habits', { progress: { wake_water: progressOf(0.72) }, progressFails: failing });
    const asked = (): number => fetchMock.mock.calls.filter(([request]) => new URL((request as Request).url).pathname === '/v1/habits/wake_water/progress').length;
    await waitFor(() => expect(asked()).toBe(1));
    // the failed answer has come back and been given up on
    await act(async () => new Promise<void>((done) => setTimeout(done, 30)));
    expect(strengthLine('شرب الماء')).toBeUndefined();
    failing.length = 0;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(strengthLine('شرب الماء')).toBe('قوية بنسبة 72%'));
    expect(asked()).toBe(2);
  });

  it('a failed answer is not asked again while nothing has changed', async () => {
    await open('/habits', { progress: {}, progressFails: ['wake_water'] });
    const asked = (): number => fetchMock.mock.calls.filter(([request]) => new URL((request as Request).url).pathname === '/v1/habits/wake_water/progress').length;
    await waitFor(() => expect(asked()).toBe(1));
    await act(async () => new Promise<void>((done) => setTimeout(done, 30)));
    expect(asked()).toBe(1);
  });

  it('shows the copy the detail page saved when the request fails (an offline board keeps its lines)', async () => {
    await writeCache(progressQueryKey('wake_water', DAY), progressOf(0.72), scopeTicket());
    await open('/habits', { progress: {}, progressFails: ['wake_water'] });
    await waitFor(() => expect(strengthLine('شرب الماء')).toBe('قوية بنسبة 72%'));
  });

  it('the template library asks for no strength: the board hooks do not run behind it', async () => {
    history.replaceState(null, '', '/habits?library=1');
    serve({ progress: { wake_water: progressOf(0.72) } });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: 'مكتبة القوالب' });
    await act(async () => new Promise<void>((done) => setTimeout(done, 30)));
    const paths = fetchMock.mock.calls.map(([request]) => new URL((request as Request).url).pathname);
    expect(paths.filter((path) => path.endsWith('/progress'))).toEqual([]);
  });
});

describe('habits list: م7 the goal the habit serves', () => {
  const LINKED = habit('linked', 'عادة مرتبطة', { goal_ref: 'ms-english' });
  const LOOSE = habit('loose', 'عادة حرة');
  const LOST = habit('lost', 'عادة بهدف مجهول', { goal_ref: 'ms-unknown' });
  const ALL = [LINKED, LOOSE, LOST];
  const plan = { ...EMPTY_GOALS, milestones: [milestone('ms-english', 'إتقان الإنجليزية')] };

  it('says «لأجل <goal>» under a linked habit, and nothing under an unlinked or unresolved one', async () => {
    await open('/habits?status=all', { habits: ALL, today: todayOut(ALL), logs: [], goals: plan });
    await waitFor(() => expect(row('عادة مرتبطة').querySelector('.habit-why')?.textContent).toBe('لأجل إتقان الإنجليزية'));
    expect(row('عادة مرتبطة').querySelector('.habit-why bdi')?.textContent).toBe('إتقان الإنجليزية');
    expect(row('عادة حرة').querySelector('.habit-why')).toBeNull();
    expect(row('عادة بهدف مجهول').querySelector('.habit-why')).toBeNull();
  });

  it('draws no why-line when the plan cannot be read, and the list still shows', async () => {
    await open('/habits?status=all', { habits: ALL, today: todayOut(ALL), logs: [] });
    expect(titles()).toContain('عادة مرتبطة');
    expect(document.querySelector('.habit-why')).toBeNull();
  });
});

describe('habits list: the head offers the new habit and the library', () => {
  it('has links «عادة جديدة» (the one prominent) and «مكتبة القوالب»', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'عادة جديدة' }).getAttribute('href')).toBe('/habits/new');
    const library = screen.getByRole('link', { name: 'مكتبة القوالب' });
    expect(library.getAttribute('href')).toBe('/habits?library=1');
    expect(library.classList.contains('btn-primary')).toBe(false);
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('the library page lists every template as a link to the filled editor, and saves nothing', async () => {
    history.replaceState(null, '', '/habits?library=1');
    serve();
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'مكتبة القوالب' })).toBeTruthy();
    const list = await screen.findByRole('list', { name: 'قوالب عادات' });
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(HABIT_TEMPLATES.length);
    expect(links.map((l) => l.getAttribute('href'))).toEqual(HABIT_TEMPLATES.map((t) => `/habits/new?template=${t.id}`));
    expect(screen.getByRole('link', { name: 'العادات' }).getAttribute('href')).toBe('/habits');
    expect(await listPending()).toHaveLength(0);
  });
});

describe('habits list: the week strip (the 7 days ending today)', () => {
  const strip = (title: string): HTMLElement[] => Array.from(row(title).querySelectorAll<HTMLElement>('.week-strip > li'));

  it('has 7 cells ending today, each with a state word and its Gregorian date alone, none focusable', async () => {
    await open();
    const cells = strip('شرب الماء');
    expect(cells).toHaveLength(7);
    expect(cells[5]?.textContent).toContain('منجزة'); // the 9th: logged
    expect(cells[6]?.textContent).toContain('لا تسجيل'); // today: nothing yet
    expect(cells[6]?.textContent).toContain(fmt.day(DAY));
    expect(cells[0]?.textContent).toContain(fmt.day('2026-11-04'));
    expect(cells.map((cell) => cell.textContent ?? '').filter((text) => text.includes('هـ'))).toEqual([]);
    for (const cell of cells) {
      expect(cell.textContent ?? '').toMatch(/منجزة|لم يكتمل|يوم راحة أو تخطٍّ|غير مجدولة|لا تسجيل|لم يأتِ بعد/);
      expect(cell.tabIndex).toBeLessThan(0);
      expect(cell.querySelector('a, button, [tabindex]')).toBeNull();
    }
  });

  it('a skipped day reads as a rest, never as a miss', async () => {
    const logs: HabitLogOut[] = [...LOGS, { habit_code: 'wake_water', day: '2026-11-08', status: 'skip', value: null }];
    await open('/habits', { logs });
    expect(strip('شرب الماء')[4]?.textContent).toContain('يوم راحة أو تخطٍّ');
  });

  it('is not drawn for a habit out of force', async () => {
    await open('/habits?status=all');
    expect(strip('عادة قديمة')).toHaveLength(0);
    expect(strip('عادة قادمة')).toHaveLength(0);
  });
});

describe('habits list: م5 a rest day, today only', () => {
  const R1 = habit('rest_1', 'أولى بلا تسجيل');
  const R2 = habit('rest_2', 'ثانية بلا تسجيل');
  const DONE = habit('done_1', 'منجزة اليوم');
  const PART = habit('count_1', 'عدّ جزئي', { kind: 'count', target_per_period: 8 });
  const SAT = habit('sat_1', 'ليست اليوم', { schedule_kind: 'weekdays', weekday_mask: 64 });
  const FIVE = [R1, R2, DONE, PART, SAT];
  const FIVE_LOGS: HabitLogOut[] = [
    { habit_code: 'done_1', day: DAY, status: 'done', value: null },
    { habit_code: 'count_1', day: DAY, status: 'done', value: 3 },
  ];
  const openFive = (url = '/habits?status=all') => open(url, { habits: FIVE, today: todayOut([R1, R2, DONE, PART]), logs: FIVE_LOGS });
  // The outbox holds one `habit_logged` event per log; its payload says the status (`vacation`, `skip`, `done`).
  const types = async (): Promise<string[]> => (await listPending()).map((e) => `${e.type}:${(e.payload as { status: string }).status}`);
  const confirm = async (): Promise<void> => {
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
  };

  it('the button «يوم راحة» always shows (V3-08, A5-03), and with nothing to rest today the dialog says so', async () => {
    await openFive();
    expect(screen.getByRole('button', { name: 'يوم راحة' })).toBeTruthy();
    cleanup();
    await open('/habits', { habits: [DONE], today: todayOut([DONE]), logs: FIVE_LOGS });
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    expect(dialog.textContent).toContain('لا عادة مجدولة اليوم بلا تسجيل.');
    expect((within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('the dialog says what happens and counts 2: the done, the partly logged and the unscheduled are left out', async () => {
    await openFive();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    expect(dialog.textContent).toContain('لا يُحتسب شيء، والسلسلة محفوظة.');
    expect(dialog.textContent).toContain('عادتين');
    expect(dialog.textContent).not.toMatch(/ضدّك|تستطيع|سلاسلك/);
    expect(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' })).toBeTruthy();
    expect(await types()).toEqual([]);
  });

  it('closing the dialog queues nothing', async () => {
    await openFive();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'لاحقاً' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await types()).toEqual([]);
  });

  it('the rest-day note closes with Escape on it, and Escape anywhere else leaves it (D-171)', async () => {
    await openFive();
    await confirm();
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const away = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(away);
    expect(away.defaultPrevented).toBe(false);
    expect(screen.queryByRole('button', { name: 'تراجع' })).not.toBeNull();
    undo.focus();
    fireEvent.keyDown(undo, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull());
  });

  it('confirming queues exactly two vacation logs, and the toast offers «تراجع»', async () => {
    await openFive();
    await confirm();
    await waitFor(async () => expect(await types()).toEqual(['habit_logged:vacation', 'habit_logged:vacation']));
    const codes = (await listPending()).map((e) => (e.payload as { habit_code: string }).habit_code).sort();
    expect(codes).toEqual(['rest_1', 'rest_2']);
    await screen.findByRole('button', { name: 'تراجع' });
    expect(screen.getByRole('status').textContent).toContain('يوم راحة اليوم');
    await waitFor(() => expect(within(row('أولى بلا تسجيل')).getByText(/يوم راحة اليوم/)).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('«تراجع» while the logs are unsent takes both back', async () => {
    await openFive();
    await confirm();
    await waitFor(async () => expect(await types()).toHaveLength(2));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await types()).toEqual([]));
    await waitFor(() => expect(within(row('أولى بلا تسجيل')).queryByText(/يوم راحة اليوم/)).toBeNull());
  });

  it('once sent, the toast says that logging the habit later today replaces the rest', async () => {
    await openFive();
    await confirm();
    await waitFor(async () => expect(await types()).toHaveLength(2));
    // the outbox sent them while the toast was up: nothing is left to take back
    await clearOutbox();
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await screen.findByText(/تسجيل العادة لاحقاً اليوم يستبدل يوم الراحة/);
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
  });

  it('after confirming, the focus is on the page heading (a stable place), and «يوم راحة» stays (V3-08)', async () => {
    await openFive();
    await confirm();
    await screen.findByRole('button', { name: 'تراجع' });
    expect(screen.getByRole('button', { name: 'يوم راحة' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'العادات' })));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('after a change of person the «تراجع» of the rest takes nothing back (SEC-7), and the note goes', async () => {
    setCurrentUser(USER_A);
    try {
      await openFive();
      await confirm();
      await screen.findByRole('button', { name: 'تراجع' });
      await waitFor(async () => expect(await types()).toHaveLength(2));
      // another person, then the first again: a new generation, so the rest's ticket no longer holds
      await act(async () => {
        setCurrentUser(USER_B);
        setCurrentUser(USER_A);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const undo = screen.queryByRole('button', { name: 'تراجع' });
      if (undo) fireEvent.click(undo);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull());
      expect(await types()).toEqual(['habit_logged:vacation', 'habit_logged:vacation']);
    } finally {
      setCurrentUser(null);
      loadScope();
    }
  });

  it('a change of person while the rest is being queued leaves no note and no «تراجع»', async () => {
    setCurrentUser(USER_A);
    try {
      await openFive();
      fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
      const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }));
      // the confirm is still awaiting its first log
      setCurrentUser(USER_B);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
      expect(document.querySelector('.toast-live')?.textContent ?? '').not.toContain('يوم راحة اليوم');
    } finally {
      setCurrentUser(null);
      loadScope();
    }
  });

  it('a habit with something in the outbox today is left out too', async () => {
    await openFive();
    fireEvent.click(within(row('أولى بلا تسجيل')).getByRole('button', { name: /^تخطي/ }));
    await waitFor(async () => expect(await types()).toEqual(['habit_logged:skip']));
    fireEvent.click(await screen.findByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    expect(dialog.textContent).toContain('عادة واحدة');
  });
});

describe('habits list: V3-08 the head counts the habits', () => {
  it('says how many are in force and how many archived, beside the title', async () => {
    await open();
    // HABITS: eleven, one of them archived (OLD)
    expect(document.querySelector('.habits-count')?.textContent).toBe('10 سارية · 1 مؤرشفة');
  });
});

describe('habits list: V3-08 «نظرة على العادات»', () => {
  it('sits in the side column of the board, with the four numbers of the week', async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'نظرة على العادات' });
    expect(card.closest('.habits-side')).not.toBeNull();
    expect(document.querySelector('.habits-board')?.classList.contains('has-side')).toBe(true);
    const terms = Array.from(card.querySelectorAll('dt')).map((dt) => dt.textContent);
    expect(terms).toEqual(['نسبة الإنجاز', 'التسجيلات', 'أطول سلسلة', 'الأيام الكاملة']);
    // a row per habit in force, its name the row's heading, a cell per day of the week
    const grid = within(card).getByRole('table', { name: /العادات والأيام/ });
    expect(within(grid).getAllByRole('columnheader')).toHaveLength(8);
    expect(within(grid).getAllByRole('rowheader').length).toBeGreaterThan(0);
  });

  it('switches to the month, and steps back a period and forward again; nothing after the current one', async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'نظرة على العادات' });
    const range = (): string => card.querySelector('.ov-range')?.textContent ?? '';
    const week = range();
    const next = within(card).getByRole('button', { name: 'الفترة التالية' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(within(card).getByRole('button', { name: 'الفترة السابقة' }));
    expect(range()).not.toBe(week);
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(range()).toBe(week);
    fireEvent.click(within(within(card).getByRole('radiogroup', { name: 'المدى' })).getByRole('radio', { name: 'شهر' }));
    expect(range()).toContain('نوفمبر');
    expect(within(within(card).getByRole('table', { name: /العادات والأيام/ })).getAllByRole('columnheader')).toHaveLength(31);
  });
});

describe('habits list: V3-08 «نظرة على العادات» holds only what the page read', () => {
  it('a month partly before the logs the page holds marks those days unknown, and no month with none is offered', async () => {
    const EARLY = habit('early', 'عادة بدأت في أغسطس', { start_day: '2026-08-01' });
    await open('/habits?status=all', { habits: [EARLY], today: todayOut([EARLY]), logs: [] });
    const card = await screen.findByRole('region', { name: 'نظرة على العادات' });
    fireEvent.click(within(within(card).getByRole('radiogroup', { name: 'المدى' })).getByRole('radio', { name: 'شهر' }));
    const back = within(card).getByRole('button', { name: 'الفترة السابقة' }) as HTMLButtonElement;
    // November, October, then September: the logs start on 9 September (62 days before the 10th of November)
    fireEvent.click(back);
    fireEvent.click(back);
    expect(card.querySelector('.ov-range')?.textContent).toContain('سبتمبر');
    const first = card.querySelector('.ov-grid tbody tr td');
    expect(first?.querySelector('.ov-cell')?.classList.contains('ov-unknown')).toBe(true);
    expect(first?.textContent).toBe('لم يُقرأ');
    // round 2: the figures of a partly read period say they are of the days read, tied to the figures
    const figures = card.querySelector('.ov-numbers') as HTMLElement;
    const note = document.getElementById(figures.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toBe('الأرقام من الأيام المقروءة وحدها.');
    // August holds no day the page read
    expect(back.disabled).toBe(true);
  });

  // round 4 (axe «scrollable-region-focusable»): the grid's scroll box is reached by keyboard in every span
  it('the grid scrolls in a named region that takes the focus, week and month', async () => {
    await open('/habits?status=all');
    const card = await screen.findByRole('region', { name: 'نظرة على العادات' });
    const week = within(card).getByRole('region', { name: 'شبكة الأسبوع' });
    expect(week.classList.contains('ov-scroll')).toBe(true);
    expect(week.getAttribute('tabindex')).toBe('0');
    fireEvent.click(within(within(card).getByRole('radiogroup', { name: 'المدى' })).getByRole('radio', { name: 'شهر' }));
    expect(within(card).getByRole('region', { name: 'شبكة الشهر' }).getAttribute('tabindex')).toBe('0');
  });

  it('a period the page read whole has no such note', async () => {
    await open('/habits?status=all');
    const card = await screen.findByRole('region', { name: 'نظرة على العادات' });
    expect(card.querySelector('.ov-numbers')?.hasAttribute('aria-describedby')).toBe(false);
    expect(card.textContent).not.toContain('الأيام المقروءة');
  });
});

describe('habits list: V3-08 a rest from a past day, with a reason', () => {
  const R1 = habit('rest_1', 'أولى بلا تسجيل');
  const R2 = habit('rest_2', 'ثانية بلا تسجيل');
  const TWO = [R1, R2];
  const openTwo = (logs: HabitLogOut[] = []) => open('/habits?status=all', { habits: TWO, today: todayOut(TWO), logs });
  const pending = async (): Promise<string[]> =>
    (await listPending())
      .map((e) => {
        const p = e.payload as { habit_code: string; status: string; day?: string; note?: string };
        return `${p.habit_code}:${p.status}:${p.day ?? 'today'}:${p.note ?? ''}`;
      })
      .sort();

  it('offers a start day of the last week, a reason and a length; lengths past today are off and the dialog says why', async () => {
    await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    const start = within(dialog).getByRole('combobox', { name: 'من يوم' }) as HTMLSelectElement;
    expect(Array.from(start.options).map((o) => o.value)).toEqual([
      DAY, '2026-11-09', '2026-11-08', '2026-11-07', '2026-11-06', '2026-11-05', '2026-11-04', '2026-11-03',
    ]);
    expect(within(dialog).getByRole('radio', { name: 'سفر' })).toBeTruthy();
    // from today only one day can be kept: the server keeps no day ahead of today
    expect((within(dialog).getByRole('radio', { name: 'يوم واحد' }) as HTMLInputElement).disabled).toBe(false);
    expect((within(dialog).getByRole('radio', { name: '3 أيام' }) as HTMLInputElement).disabled).toBe(true);
    // «أسبوعان» is not offered: no start the server accepts leaves 14 days it keeps
    expect(within(dialog).queryByRole('radio', { name: 'أسبوعان' })).toBeNull();
    expect(dialog.textContent).toContain('الأيام القادمة لا تُحفظ مسبقاً');
    fireEvent.change(start, { target: { value: '2026-11-08' } });
    expect((within(dialog).getByRole('radio', { name: '3 أيام' }) as HTMLInputElement).disabled).toBe(false);
  });

  it('three days from two days ago, for travel: a rest on each day that holds nothing, with the reason as its note', async () => {
    await openTwo([{ habit_code: 'rest_1', day: '2026-11-09', status: 'done', value: null }]);
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'من يوم' }), { target: { value: '2026-11-08' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: '3 أيام' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'سفر' }));
    // five habit-days: the done day of the first habit is left as it is
    expect(dialog.textContent).toContain('5');
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(5));
    expect(await pending()).toEqual([
      'rest_1:vacation:2026-11-08:يوم راحة: سفر',
      `rest_1:vacation:${DAY}:يوم راحة: سفر`,
      'rest_2:vacation:2026-11-08:يوم راحة: سفر',
      'rest_2:vacation:2026-11-09:يوم راحة: سفر',
      `rest_2:vacation:${DAY}:يوم راحة: سفر`,
    ]);
    // «تراجع» takes all five back while they wait
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  // SEC-7: the rest is the person's who confirmed it. A change of person while its days are being queued stops the
  // batch: nothing goes into the next person's outbox, and the first person keeps at most the day already queued.
  it('a change of person in the middle of a multi-day rest puts nothing in the next person\'s outbox', async () => {
    setCurrentUser(USER_A);
    try {
      await openTwo();
      fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
      const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
      fireEvent.change(within(dialog).getByRole('combobox', { name: 'من يوم' }), { target: { value: '2026-11-08' } });
      fireEvent.click(within(dialog).getByRole('radio', { name: '3 أيام' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }));
      await waitFor(async () => expect((await listPending()).length).toBeGreaterThan(0));
      await act(async () => {
        setCurrentUser(USER_B);
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      expect(await listPending()).toEqual([]);
      expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
      setCurrentUser(USER_A);
      expect((await listPending()).length).toBeLessThan(6);
    } finally {
      setCurrentUser(null);
      loadScope();
    }
  });

  it('a change of person in the middle of today\'s rest puts nothing in the next person\'s outbox', async () => {
    setCurrentUser(USER_A);
    try {
      await openTwo();
      fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
      const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }));
      // the confirm is still on its first habit
      await act(async () => {
        setCurrentUser(USER_B);
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      expect(await listPending()).toEqual([]);
    } finally {
      setCurrentUser(null);
      loadScope();
    }
  });

  // V3-08 round 3: «تراجع» takes the rest back through V3-06's takeBack (one lock, a tally) and words it as the calendar
  it('«تراجع» while another tab sends takes nothing, says so, and stays offered', async () => {
    await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(2));
    const busy = { request: (_name: string, _options: unknown, task: (lock: null) => unknown) => Promise.resolve(task(null)) };
    Object.defineProperty(globalThis.navigator, 'locks', { value: busy, configurable: true });
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
      expect(await screen.findByText(REST_BUSY)).toBeTruthy();
      expect(await listPending()).toHaveLength(2);
      expect(screen.getByRole('button', { name: 'تراجع' })).toBeTruthy();
    } finally {
      Reflect.deleteProperty(globalThis.navigator, 'locks');
    }
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  it('«تراجع» that takes back some of today\'s rest and finds the rest sent says it was partial', async () => {
    await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'يوم راحة' })).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(2));
    const [first] = await listPending();
    expect(await discard(first!.id)).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(REST_PARTIAL)).toBeTruthy();
    expect(await listPending()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
  });

  it('«تراجع» of a rest over past days, partly sent, says so without «اليوم»', async () => {
    await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'من يوم' }), { target: { value: '2026-11-08' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: '3 أيام' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect((await listPending()).length).toBeGreaterThan(1));
    const [first] = await listPending();
    expect(await discard(first!.id)).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText('أُلغيت الراحة في بعض الأيام، وربما أُرسلت في غيرها فبقيت. وتسجيل العادة في يوم منها يستبدل راحته.')).toBeTruthy();
    expect(await listPending()).toHaveLength(0);
  });

  it('the board takes the rest words from the habits, not from the calendar page (round 4)', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../src/pages/habits/index.tsx'), 'utf8');
    expect(source).not.toMatch(/from '\.\.\/calendar\//);
    const calendar = readFileSync(resolve(import.meta.dirname, '../../src/pages/calendar/words.ts'), 'utf8');
    expect(calendar).toMatch(/habits\/rest-words/);
  });

  it('«تراجع» takes back exactly the logs the rest queued, not a newer log of the same habit', async () => {
    await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'يوم راحة' }));
    const dialog = await screen.findByRole('dialog', { name: 'يوم راحة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد يوم الراحة' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(2));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    // a log of the same habit and day queued after the rest, by another part of the app (the quick log)
    const { logHabit } = await import('../../src/data/events');
    const { emitHabitsLogged } = await import('../../src/habits/logged');
    const later = await logHabit('rest_1', { status: 'skip' });
    await act(async () => {
      emitHabitsLogged({});
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    fireEvent.click(undo);
    await waitFor(async () => expect((await listPending()).map((e) => e.id)).toEqual([later]));
  });
});

describe('habits list: م11 the calm celebration is on for the board rows', () => {
  it('a tick the person makes puts the soft ring on that row, and a row that merely loads has none', async () => {
    await open();
    expect(document.querySelector('.habit-cele')).toBeNull();
    fireEvent.click(within(row('شرب الماء')).getByRole('button', { pressed: false }));
    await waitFor(() => expect(row('شرب الماء').classList.contains('habit-cele')).toBe(true));
  });

  it('the stylesheet stills the ring and the pulse under reduced motion', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/habits/habit-row.css'), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*habit-cele/);
  });
});

describe('habits list: V3-08 the grace day said once', () => {
  const kept = (graceUsed: string[]) => ({
    today: DAY,
    grace_per_month: 2,
    rest_weekday: 5,
    habits: [
      {
        code: 'walk',
        title_ar: 'المشي',
        unit: 'day',
        active: true,
        streak: 12,
        best: 12,
        grace_used: graceUsed,
        grace_left: 1,
        earned: [],
        upcoming: null,
      },
    ],
    celebrate: null,
  });
  const SAID = 'استُعمل يوم سماح لـ«المشي»، والسلسلة محفوظة';
  // «إنجازاتي» is read with a write (it keeps the milestones due), so a person is signed in, and which uses
  // were said is kept in that person's own store
  beforeEach(() => {
    loadScope();
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A));
  });
  afterEach(() => {
    clearAccessToken();
    setCurrentUser(null);
    loadScope();
  });

  it('the board says a grace day used yesterday once, and not on the next visit', async () => {
    await open('/habits', { achievements: kept(['2026-11-09']) });
    expect(await screen.findByText(SAID)).toBeTruthy();
    cleanup();
    await open('/habits', { achievements: kept(['2026-11-09']) });
    await act(() => new Promise<void>((done) => setTimeout(done, 150)));
    expect(screen.queryByText(SAID)).toBeNull();
  });

  it('a log note that takes the toast puts the grace note away for good: closing the log note does not bring it back', async () => {
    await open('/habits', { achievements: kept(['2026-11-09']) });
    await screen.findByText(SAID);
    fireEvent.click(within(row('ترك السكر')).getByRole('button', { name: /^تسجيل انزلاق/ }));
    await within(row('ترك السكر')).findByText('انزلاق مسجَّل اليوم');
    expect(screen.queryByText(SAID)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await within(row('ترك السكر')).findByText('نظيف اليوم');
    await act(() => new Promise<void>((done) => setTimeout(done, 150)));
    expect(screen.queryByText(SAID)).toBeNull();
  });

  it('says nothing when no grace day was used', async () => {
    await open('/habits', { achievements: kept([]) });
    await act(() => new Promise<void>((done) => setTimeout(done, 150)));
    expect(screen.queryByText(/يوم سماح/)).toBeNull();
  });
});
