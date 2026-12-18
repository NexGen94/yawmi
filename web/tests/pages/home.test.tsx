// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { readCache } from '../../src/data/cache';
import { todayQueryKey } from '../../src/habits/todayData';
import { fmt, setDigits } from '../../src/lib/format';
import { goals as plan } from '../helpers/goals-fixtures';
import HomePage from '../../src/pages/home/index';
import { clearOutbox, closeDb, enqueue, listPending } from '../../src/sync/outbox';
import {
  DAY,
  ENGLISH,
  eveningEntry,
  FREE_1,
  habit,
  morningEntry,
  morningInsight,
  NOON_RIYADH,
  routeFetch,
  SLEEP_1,
  STORY_HABITS,
  STORY_LOGS,
  todayOut,
  WAKE_1,
} from '../helpers/today-fixtures';
import { homeCardsLoaded, showAllHomeCards } from '../helpers/home-layout';

const mocks = vi.hoisted(() => ({
  setBadge: vi.fn(async (_n: number) => undefined),
  dayChange: null as null | ((day: string) => void),
  subscribers: new Set<(day: string) => void>(),
}));

// A real tick starts a 5 s flush timer that would outlive the test.
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../../src/push/subscribe', () => ({ setBadge: mocks.setBadge }));
vi.mock('../../src/lib/today', async (original) => ({
  ...(await original<typeof import('../../src/lib/today')>()),
  // Every subscriber hears the day change (the page and its cards each follow the day), as at midnight.
  onDayChange: (cb: (day: string) => void) => {
    mocks.subscribers.add(cb);
    mocks.dayChange = (day: string) => mocks.subscribers.forEach((listener) => listener(day));
    return () => {
      mocks.subscribers.delete(cb);
      if (mocks.subscribers.size === 0) mocks.dayChange = null;
    };
  },
}));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  mocks.setBadge.mockClear();
});

afterEach(() => {
  setDigits('latn');
  vi.restoreAllMocks();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// A late habit is also listed in «قيد الاستحقاق»: a row is looked for in the habits due today.
const row = (title: string): HTMLElement =>
  within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText(title).closest('li') as HTMLElement;

/** «تخطي» of a row: behind its «⋯» on the home card of v3 (V3-04). */
function skipOf(rowEl: HTMLElement): HTMLElement {
  fireEvent.click(within(rowEl).getByRole('button', { name: /^خيارات: / }));
  return within(rowEl).getByRole('button', { name: /^تخطي/ });
}

async function renderStory(data: Parameters<typeof routeFetch>[1] = {}): Promise<void> {
  routeFetch(fetchMock, data);
  render(<HomePage />);
  await screen.findByText('3 من 6');
  await homeCardsLoaded();
}

describe('home: the ink card', () => {
  it('shows «3 من 6» and a ring named with 50', async () => {
    await renderStory();
    expect(screen.getByText('3 من 6')).toBeTruthy();
    const ring = screen.getByRole('img', { name: /50/ });
    expect(ring.getAttribute('aria-label')).toContain('50');
  });

  it('shows the date, Gregorian alone, and the day of the cycle', async () => {
    await renderStory();
    expect(screen.getByText(/الثلاثاء/)).toBeTruthy();
    expect(document.querySelector('.home-date')?.textContent).toBe(fmt.day(DAY));
    expect(screen.getByText(/الدورة 1/)).toBeTruthy();
    // the length is the plan's: with no plan in this story, no length (and never the old constant 56)
    expect(screen.getByText(/اليوم 11$/)).toBeTruthy();
  });

  it('calls setBadge with due minus done', async () => {
    await renderStory();
    await waitFor(() => expect(mocks.setBadge).toHaveBeenLastCalledWith(3));
  });
});

describe('home: one-tap habits', () => {
  it('a tick on a yes/no habit queues one habit_logged done and the card says «4 من 6» before any reply', async () => {
    await renderStory();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('4 من 6');
    const events = await listPending();
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('habit_logged');
    expect(events[0]?.payload).toMatchObject({ habit_code: SLEEP_1.code, status: 'done' });
    await waitFor(() => expect(mocks.setBadge).toHaveBeenLastCalledWith(2));
  });

  it('«+5» on a duration habit at 25 queues value 30', async () => {
    await renderStory();
    fireEvent.click(within(row('الإنجليزية')).getByRole('button', { name: /^\+5/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: ENGLISH.code, status: 'done', value: 30 });
    expect(await within(row('الإنجليزية')).findByText(/30 من 45 دقيقة/)).toBeTruthy();
  });

  it('«تراجع» discards the queued event and the card goes back to «3 من 6»', async () => {
    await renderStory();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('4 من 6');
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await screen.findByText('3 من 6');
    expect(await listPending()).toHaveLength(0);
  });

  it('«تراجع» after the event was sent tells the truth and offers the skip correction', async () => {
    await renderStory();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('4 من 6');
    await clearOutbox(); // the flush took it
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    await screen.findByText('أُرسل التسجيل؛ التصحيح بتخطي اليوم');
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
  });

  it('«تخطي» queues a skip', async () => {
    await renderStory();
    fireEvent.click(skipOf(row('إطفاء الشاشات')));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: SLEEP_1.code, status: 'skip' });
  });
});

describe('home: the habit groups', () => {
  it('draws three groups with their headings and the habits in them', async () => {
    await renderStory();
    for (const title of ['بعد الاستيقاظ', 'خلال اليوم', 'قبل النوم']) {
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    }
    const wake = screen.getByRole('heading', { name: 'بعد الاستيقاظ' }).closest('section') as HTMLElement;
    expect(within(wake).getByText('شرب الماء')).toBeTruthy();
    expect(within(wake).queryByText('المشي')).toBeNull();
  });

  it('does not draw an empty group', async () => {
    routeFetch(fetchMock, { habits: [WAKE_1, FREE_1], logs: [] });
    render(<HomePage />);
    await screen.findByText('0 من 2');
    expect(screen.queryByRole('heading', { name: 'قبل النوم' })).toBeNull();
  });

  it('shows the weekly progress and the need per day under a weekly habit', async () => {
    const weekly = habit('week_english', 'إنجليزية أسبوعية', {
      period: 'week',
      kind: 'duration',
      unit: 'min',
      target_per_period: 285,
    });
    routeFetch(fetchMock, {
      habits: [weekly],
      logs: [{ habit_code: 'week_english', day: '2026-11-08', status: 'done', value: 60 }],
    });
    render(<HomePage />);
    const item = within(await screen.findByRole('region', { name: 'العادات المستحقة' })).getByText('إنجليزية أسبوعية').closest('li') as HTMLElement;
    expect(within(item).getByText(/60 من 285 دقيقة هذا الأسبوع/)).toBeTruthy();
    expect(within(item).getByText(/المطلوب يومياً: 45 دقيقة/)).toBeTruthy();
  });

  it('shows no raw outcome code on a habit row (V3-08)', async () => {
    await renderStory();
    expect(within(row('شرب الماء')).queryByText('G-00000001')).toBeNull();
  });
});

describe('home: the morning and evening cards', () => {
  it('without a journal: «لم تُحفظ بعد» and the one prominent button «بدء يومية الصباح»', async () => {
    await renderStory();
    expect(screen.getByText('لم تُحفظ بعد')).toBeTruthy();
    const start = screen.getByRole('link', { name: 'بدء يومية الصباح' });
    expect(start.getAttribute('href')).toBe('/day/morning');
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(start.classList.contains('btn-primary')).toBe(true);
  });

  it('with a morning journal of 90 planned minutes at noon: «حُفظت · 90 دقيقة مقررة» and the prominent button moves to «بدء تركيز 90 دقيقة» (before 15:00; «إغلاق اليوم» comes later)', async () => {
    routeFetch(fetchMock, { journal: [morningEntry({ planned_minutes: 90 })] });
    render(<HomePage />);
    await screen.findByText('حُفظت · 90 دقيقة مقررة');
    const focus = screen.getByRole('link', { name: 'بدء تركيز 90 دقيقة' });
    expect(focus.getAttribute('href')).toBe('/focus?minutes=90');
    expect(focus.classList.contains('btn-primary')).toBe(true);
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('after the evening journal: «أُغلق اليوم» and no prominent button', async () => {
    routeFetch(fetchMock, { journal: [morningEntry(), eveningEntry()] });
    render(<HomePage />);
    await screen.findByRole('region', { name: 'أُغلق اليوم' });
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(0);
  });

  it('shows a journal that is still in the outbox', async () => {
    routeFetch(fetchMock);
    await enqueue('journal_saved', { part: 'morning', answers: { planned_minutes: 60, priorities: [] } });
    render(<HomePage />);
    await screen.findByText('حُفظت · 60 دقيقة مقررة');
  });
});

describe('home: the day summary', () => {
  it('lists the morning priorities and counts the open ones', async () => {
    routeFetch(fetchMock, {
      journal: [
        morningEntry({
          priorities: [
            { title: 'مراجعة العرض', goal_ref: null, source_id: null },
            { title: 'تمرين المشي', goal_ref: null, source_id: null },
          ],
        }),
      ],
    });
    render(<HomePage />);
    expect(await screen.findByText('مراجعة العرض')).toBeTruthy();
    expect(screen.getByText('تمرين المشي')).toBeTruthy();
    expect(screen.getByText('أولويتان مفتوحتان')).toBeTruthy();
  });

  it('draws the morning insight lines with the number of sources, and says it is an estimate', async () => {
    routeFetch(fetchMock, {
      // ai_checkin = 'morning' (design 4.1): the summary shows before the closing
      settings: { ai_checkin: 'morning' },
      today: todayOut(STORY_HABITS, {
        insight: morningInsight({
          lines: ['إنجاز العادات أعلى في أيام المشي.', 'المحطة G-00000001 متأخرة يومين.'],
          priorities: [],
          question: null,
          source_ids: ['a', 'b'],
        }),
      }),
    });
    render(<HomePage />);
    expect(await screen.findByText('إنجاز العادات أعلى في أيام المشي.')).toBeTruthy();
    expect(screen.getByText('المحطة G-00000001 متأخرة يومين.')).toBeTruthy();
    expect(screen.getByText(/تقدير/)).toBeTruthy();
    // How many sources the lines stand on is said once, in «لماذا هذا؟» (not again under the line).
    expect(screen.queryByText(/استناداً إلى مصدرين/)).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'لماذا هذا؟' })[0] as HTMLElement);
    expect(screen.getByText(/استناداً إلى مصدرين/)).toBeTruthy();
  });

  it('insight: null draws no insight section and no error', async () => {
    await renderStory();
    expect(screen.queryByText(/تقدير/)).toBeNull();
    expect(screen.queryByText('تعذّر التحميل')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// The contract of the old test («the later sections have no visible stand-ins») is replaced by this one:
// task 17 draws them (counterparts in pages/home-late.test.tsx).
describe('home: the overdue section, the message and vision, and the domains are drawn', () => {
  it('draws «قيد الاستحقاق» and «رسالتي ورؤيتي», and no domain card for an account with no big goal', async () => {
    await renderStory({ goals: plan({ outcomes: [], milestones: [] }) });
    expect(screen.getByRole('region', { name: 'قيد الاستحقاق' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'رسالتي ورؤيتي' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'المجالات' })).toBeNull();
    expect(document.querySelector('.domain-grid')).toBeNull();
  });
});

describe('home: quick access', () => {
  it('offers links to habits and to a habit from a goal, and the ask button', async () => {
    await renderStory();
    expect(screen.getByRole('link', { name: 'تسجيل عادة' }).getAttribute('href')).toBe('/habits');
    // opens the habit editor on its «من هدف» source (it was /goals, one step further away)
    expect(screen.getByRole('link', { name: 'عادة من هدف' }).getAttribute('href')).toBe('/habits/new?source=goal');
    expect(screen.getByRole('button', { name: 'سؤال' })).toBeTruthy();
  });
});

describe('home: midnight', () => {
  it('fetches the new Riyadh day when the day changes with the page open', async () => {
    await renderStory();
    expect(mocks.dayChange).not.toBeNull();
    fetchMock.mockClear();
    routeFetch(fetchMock, { today: todayOut(STORY_HABITS, { day: '2026-11-11' }) });
    await act(async () => {
      mocks.dayChange?.('2026-11-11');
    });
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => (call[0] as Request).url);
      expect(
        urls.some((u) => u.includes('/v1/habit-logs') && u.includes('to=2026-11-11') && u.includes('from=2026-09-10')),
      ).toBe(true);
    });
  });
});

describe('home: the four states come from the route', () => {
  it('loading: skeletons, busy', async () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    render(<HomePage />);
    expect(document.querySelector('.state-frame')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(3);
    expect(screen.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeTruthy();
    // V3-04: once the board is drawn, the habits card is the one that waits for its read, busy, with its skeletons
    const habits = await screen.findByRole('region', { name: 'العادات المستحقة' });
    await waitFor(() => expect(habits.querySelector('.state-frame')?.getAttribute('aria-busy')).toBe('true'));
    expect(habits.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
  });

  it('empty: «لا عادات مستحقة اليوم» with «عادة جديدة», and the day cards stay', async () => {
    routeFetch(fetchMock, { habits: [], logs: [] });
    render(<HomePage />);
    await screen.findByText('لا عادات مستحقة اليوم');
    expect(screen.getByRole('link', { name: 'عادة جديدة' }).getAttribute('href')).toBe('/habits/new');
    expect(await screen.findByText('لم تُحفظ بعد')).toBeTruthy();
  });

  it('error: «تعذّر التحميل» with a retry that reloads', async () => {
    routeFetch(fetchMock, {}, { fail: 500 });
    render(<HomePage />);
    await screen.findByText('تعذّر التحميل');
    routeFetch(fetchMock);
    // V3-04 (acceptance 2): each card has its own retry; the day's habits are retried from their card
    fireEvent.click(within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByRole('button', { name: 'إعادة المحاولة' }));
    await screen.findByText('3 من 6');
  });

  it('offline with a saved copy: the copy and «نسخة محفوظة · بلا اتصال»', async () => {
    routeFetch(fetchMock);
    const first = render(<HomePage />);
    await screen.findByText('3 من 6');
    await waitFor(async () => expect(await readCache(todayQueryKey(DAY))).toBeDefined());
    first.unmount();
    routeFetch(fetchMock, {}, { fail: 'network' });
    render(<HomePage />);
    await screen.findByText('نسخة محفوظة · بلا اتصال');
    expect(screen.getByText('3 من 6')).toBeTruthy();
  });

  it('offline without a copy: «لا نسخة محفوظة بعد»', async () => {
    routeFetch(fetchMock, {}, { fail: 'network' });
    render(<HomePage />);
    await screen.findByText('لا نسخة محفوظة بعد');
  });
});

describe('home: a tap on a done habit is never a dead control', () => {
  it('while its event is still in the outbox the tap takes it back', async () => {
    await renderStory();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('4 من 6');
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: true }));
    await screen.findByText('3 من 6');
    expect(await listPending()).toHaveLength(0);
    expect(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false })).toBeTruthy();
  });

  it('a done that the server already holds says so, and queues nothing', async () => {
    await renderStory();
    fireEvent.click(within(row('شرب الماء')).getByRole('button', { pressed: true }));
    await screen.findByText('أُرسل التسجيل؛ التصحيح بتخطي اليوم');
    expect(await listPending()).toHaveLength(0);
    expect(screen.getByText('3 من 6')).toBeTruthy();
  });

  it('the button says which of the two will happen', async () => {
    await renderStory();
    const description = (button: HTMLElement) =>
      (button.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
    const sent = within(row('شرب الماء')).getByRole('button', { pressed: true });
    expect(description(sent)).toContain('التصحيح بتخطي اليوم');
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('4 من 6');
    const unsent = within(row('إطفاء الشاشات')).getByRole('button', { pressed: true });
    expect(description(unsent)).toContain('لم يُرسل بعد');
  });
});

describe('home: whole units, and two quick taps', () => {
  it('a weekly duration habit shows and sends whole minutes', async () => {
    const weekly = habit('week_read', 'القراءة الأسبوعية', {
      period: 'week',
      kind: 'duration',
      unit: 'min',
      target_per_period: 93,
    });
    routeFetch(fetchMock, { habits: [weekly], logs: [] });
    render(<HomePage />);
    const item = within(await screen.findByRole('region', { name: 'العادات المستحقة' })).getByText('القراءة الأسبوعية').closest('li') as HTMLElement;
    expect(within(item).getByText(/المطلوب يومياً: 19 دقيقة/)).toBeTruthy();
    fireEvent.click(within(item).getByRole('button', { pressed: false }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.payload).toMatchObject({ habit_code: 'week_read', value: 19 });
  });

  it('two synchronous «+5» taps from 25 end at 35, not 30', async () => {
    await renderStory();
    const plus = within(row('الإنجليزية')).getByRole('button', { name: /^\+5/ });
    fireEvent.click(plus);
    fireEvent.click(plus);
    await waitFor(async () => expect(await listPending()).toHaveLength(2));
    const events = await listPending();
    expect(events.map((e) => (e.payload as { value?: number }).value)).toEqual([30, 35]);
    expect(await within(row('الإنجليزية')).findByText(/35 من 45 دقيقة/)).toBeTruthy();
  });
});

describe('home: the note stays until the next action or a dismissal', () => {
  it('sets no 8-second timer, and the next log replaces the note', async () => {
    const delays: unknown[] = [];
    const original = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
      delays.push(ms);
      return original(fn, ms, ...rest);
    }) as typeof setTimeout);
    await renderStory();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('سُجّل: إطفاء الشاشات');
    expect(delays).not.toContain(8000);
    fireEvent.click(skipOf(row('المشي')));
    await screen.findByText('سُجّل تخطّي اليوم: المشي');
    expect(screen.queryByText('سُجّل: إطفاء الشاشات')).toBeNull();
  });

  it('can be dismissed with its close button', async () => {
    await renderStory();
    fireEvent.click(within(row('إطفاء الشاشات')).getByRole('button', { pressed: false }));
    await screen.findByText('سُجّل: إطفاء الشاشات');
    fireEvent.click(document.querySelector('.toast .icon-btn') as HTMLElement);
    await waitFor(() => expect(screen.queryByText('سُجّل: إطفاء الشاشات')).toBeNull());
  });

  it('after a keyboard tap focus stays on the row (it never jumps to «تراجع»), and the notice is a button in the tab order', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.keyDown(tick, { key: 'Enter' });
    fireEvent.click(tick);
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    await screen.findByText('4 من 6');
    expect(document.activeElement).not.toBe(undo);
    expect(row('إطفاء الشاشات').contains(document.activeElement)).toBe(true);
    expect(undo.tabIndex).toBeGreaterThanOrEqual(0);
  });

  it('Escape on the notice dismisses it and the focus goes back to the habit', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.keyDown(tick, { key: 'Enter' });
    fireEvent.click(tick);
    await screen.findByText('سُجّل: إطفاء الشاشات');
    const undo = screen.getByRole('button', { name: 'تراجع' });
    undo.focus(); // Tab to the note
    fireEvent.keyDown(undo, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('سُجّل: إطفاء الشاشات')).toBeNull());
    await waitFor(() => expect(row('إطفاء الشاشات').contains(document.activeElement)).toBe(true));
    // The tick itself stays: only the note went.
    await screen.findByText('4 من 6');
  });

  it('Escape pressed anywhere else (the page, a field) leaves the notice alone: no key is the page\'s from afar (D-171)', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.click(tick);
    await screen.findByText('سُجّل: إطفاء الشاشات');
    const down = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(down);
    tick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText('سُجّل: إطفاء الشاشات')).not.toBeNull();
    expect(down.defaultPrevented).toBe(false);
  });

  it('after «تراجع» used by the keyboard focus returns to the habit, never to the page body', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.keyDown(tick, { key: 'Enter' });
    fireEvent.click(tick);
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    undo.focus(); // Tab to the note
    fireEvent.keyDown(undo, { key: 'Enter' });
    fireEvent.click(undo);
    await screen.findByText('3 من 6');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull());
    await waitFor(() => expect(row('إطفاء الشاشات').contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('after the close button of the note focus returns to the habit', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.keyDown(tick, { key: 'Enter' });
    fireEvent.click(tick);
    await screen.findByText('سُجّل: إطفاء الشاشات');
    const close = document.querySelector('.toast .icon-btn') as HTMLElement;
    close.focus();
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByText('سُجّل: إطفاء الشاشات')).toBeNull());
    await waitFor(() => expect(row('إطفاء الشاشات').contains(document.activeElement)).toBe(true));
  });

  it('after «تراجع» that finds the log already sent, the note says so and focus is on the habit', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.keyDown(tick, { key: 'Enter' });
    fireEvent.click(tick);
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    await clearOutbox();
    undo.focus();
    fireEvent.click(undo);
    await screen.findByText('أُرسل التسجيل؛ التصحيح بتخطي اليوم');
    await waitFor(() => expect(row('إطفاء الشاشات').contains(document.activeElement)).toBe(true));
  });

  it('Escape pressed on the note itself returns focus to the habit', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    tick.focus();
    fireEvent.keyDown(tick, { key: 'Enter' });
    fireEvent.click(tick);
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    undo.focus();
    fireEvent.keyDown(undo, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull());
    await waitFor(() => expect(row('إطفاء الشاشات').contains(document.activeElement)).toBe(true));
  });

  it('Escape with no notice does nothing', async () => {
    await renderStory();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByText('3 من 6')).toBeTruthy();
  });

  it('after a mouse tap focus stays where it is', async () => {
    await renderStory();
    const tick = within(row('إطفاء الشاشات')).getByRole('button', { pressed: false });
    fireEvent.pointerDown(tick);
    fireEvent.click(tick);
    await screen.findByRole('button', { name: 'تراجع' });
    expect(document.activeElement?.className ?? '').not.toContain('toast-action');
  });
});

describe('home: the ring, the badge and abstain habits', () => {
  const abstain = habit('no_sugar', 'ترك السكر', { polarity: 'abstain' });

  it('an abstain habit is outside the ring («3 من 6», not «4 من 7») and outside the badge', async () => {
    routeFetch(fetchMock, { habits: [...STORY_HABITS, abstain] });
    render(<HomePage />);
    await screen.findByText('3 من 6');
    await waitFor(() => expect(mocks.setBadge).toHaveBeenLastCalledWith(3));
  });

  it('a slip today changes neither the ring nor the badge', async () => {
    routeFetch(fetchMock, {
      habits: [...STORY_HABITS, abstain],
      logs: [...STORY_LOGS, { habit_code: 'no_sugar', day: DAY, status: 'done', value: null }],
    });
    render(<HomePage />);
    await screen.findByText('3 من 6');
    await waitFor(() => expect(mocks.setBadge).toHaveBeenLastCalledWith(3));
  });
});

describe('home: details', () => {
  it('after the day is closed without a morning journal no button is prominent', async () => {
    routeFetch(fetchMock, { journal: [eveningEntry()] });
    render(<HomePage />);
    await screen.findByRole('region', { name: 'أُغلق اليوم' });
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(0);
  });

  it('writes the open-priorities count and the sources in the digits setting', async () => {
    setDigits('arab');
    routeFetch(fetchMock, {
      settings: { ai_checkin: 'morning', digits: 'arab' },
      today: todayOut(STORY_HABITS, {
        insight: morningInsight({ lines: ['سطر'], priorities: [], question: null, source_ids: ['a', 'b', 'c'] }),
      }),
      journal: [
        morningEntry({
          priorities: ['أ', 'ب', 'ج'].map((title) => ({ title, goal_ref: null, source_id: null })),
        }),
      ],
    });
    render(<HomePage />);
    expect(await screen.findByText('٣ أولويات مفتوحة')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'لماذا هذا؟' })[0] as HTMLElement);
    expect(screen.getByText(/استناداً إلى ٣ مصادر/)).toBeTruthy();
  });

  it('does not load the push module in the first load (setBadge is imported on demand)', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../src/pages/home/index.tsx'), 'utf8');
    expect(source).not.toMatch(/from\s+['"][./]*push\/subscribe['"]/);
    expect(source).toMatch(/import\(['"][./]*push\/subscribe['"]\)/);
  });
});

// the board hides some cards until they are asked for (home/layout.ts): these tests read them
beforeEach(async () => {
  await showAllHomeCards();
});
