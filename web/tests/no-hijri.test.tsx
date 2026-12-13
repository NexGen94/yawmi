// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import { kvSet } from '../src/data/cache';
import CalendarPage from '../src/pages/calendar';
import { closeDb } from '../src/sync/outbox';
import { card } from './helpers/ai-fixtures';
import { habit as calendarHabit, useCalendarHarness } from './helpers/calendar-fixtures';
import { goals as plan, milestone, outcome } from './helpers/goals-fixtures';
import { homeCardsLoaded, showAllHomeCards } from './helpers/home-layout';
import { habit, morningInsight, NOON_RIYADH, routeFetch, STORY_HABITS, STORY_LOGS, todayOut } from './helpers/today-fixtures';
import { NOW as DAY_NOW, openDay, stubApi } from './pages/day-helpers';

// D-159: the app shows the Gregorian date alone. No «هـ», no Umm al-Qura month name, in the visible text
// or in what a screen reader is told (aria-label, title), on home, the day page and the calendar. A device
// that saved the old Hijri switch (kv «hijri») shows none either: the key is read by nothing.

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

/** The Hijri marker and the Umm al-Qura month names, each as a whole word (not inside another word). */
const HIJRI = /هـ|(?<!\p{L})(?:محرم|صفر|ربيع الأول|ربيع الآخر|جمادى الأولى|جمادى الآخرة|رجب|شعبان|رمضان|شوال|ذو القعدة|ذو الحجة)(?!\p{L})/u;

/** Everything a person can see or hear on the page: its text, and the names given in attributes. */
function everythingSaid(): string {
  const names = Array.from(document.body.querySelectorAll('[aria-label], [title], [aria-description]')).flatMap((el) => [
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('title') ?? '',
    el.getAttribute('aria-description') ?? '',
  ]);
  return [document.body.textContent ?? '', ...names].join('\n');
}

function expectNoHijri(): void {
  const said = everythingSaid();
  // a date is on the page: the check is not passing on an empty screen
  expect(said).toMatch(/نوفمبر/);
  expect(said.match(HIJRI)?.[0] ?? null).toBeNull();
}

describe('no hijri date anywhere', () => {
  describe('home and the shell', () => {
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      closeDb();
      Object.assign(globalThis, { indexedDB: new IDBFactory() });
      localStorage.clear();
      history.replaceState(null, '', '/');
      window.innerWidth = 1440;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOON_RIYADH));
      fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
      closeDb();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('no hijri date anywhere: home with every card, its late list and the shell', async () => {
      await kvSet('hijri', true);
      await showAllHomeCards();
      const late = habit('late', 'تمرين', { start_day: '2026-10-31', kind: 'boolean' });
      const insight = morningInsight({
        lines: ['سطر الصباح.'],
        source_ids: ['habit:walk'],
        cards: [card('habit:walk')],
        days: ['2026-11-08', '2026-11-09'],
      });
      routeFetch(fetchMock, {
        habits: [...STORY_HABITS, late],
        today: todayOut([...STORY_HABITS, late], { insight }),
        logs: STORY_LOGS,
        settings: { ai_checkin: 'morning' },
        goals: plan({
          outcomes: [outcome('O1', { milestones_total: 3, milestones_done: 0, milestones_due: 2 })],
          milestones: [
            milestone('m1', 'أولى متأخرة', { outcome_code: 'O1', due_date: '2026-11-02' }),
            milestone('m2', 'ثانية متأخرة', { outcome_code: 'O1', due_date: '2026-11-05' }),
          ],
        }),
      });
      render(<App />);
      await screen.findByRole('region', { name: 'قيد الاستحقاق' });
      await screen.findByText('سطر الصباح.');
      await homeCardsLoaded();
      expectNoHijri();
    });
  });

  describe('the day page', () => {
    beforeEach(() => {
      closeDb();
      Object.assign(globalThis, { indexedDB: new IDBFactory() });
      localStorage.clear();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(DAY_NOW));
    });

    afterEach(() => {
      cleanup();
      closeDb();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('no hijri date anywhere: the morning and the evening head', async () => {
      await kvSet('hijri', true);
      stubApi();
      const morning = await openDay('/day/morning');
      await screen.findByRole('button', { name: 'حفظ الصباح' });
      expectNoHijri();
      morning.unmount();
      await openDay('/day/evening');
      await screen.findByRole('button', { name: 'إغلاق اليوم' });
      expectNoHijri();
    });
  });

  describe('the calendar', () => {
    const server = useCalendarHarness();

    async function open(search: string): Promise<ReturnType<typeof render>> {
      history.replaceState(null, '', `/calendar${search}`);
      const view = render(
        <LocationProvider>
          <CalendarPage />
        </LocationProvider>,
      );
      await screen.findByRole('heading', { level: 1, name: 'التقويم' });
      await screen.findAllByRole('heading', { level: 2 });
      return view;
    }

    it('no hijri date anywhere: the week, the month and the agenda, with an old device that saved the switch on', async () => {
      // the old switch: a device that kept it, on or off, shows the Gregorian date alone and nothing breaks
      await kvSet('hijri', true);
      server.items = [calendarHabit('2026-11-10', 'done')];
      for (const view of ['week', 'month', 'agenda']) {
        const page = await open(`?view=${view}&day=2026-11-10`);
        expectNoHijri();
        expect(screen.queryByRole('switch', { name: /الهجري/ })).toBeNull();
        page.unmount();
      }
    });
  });
});
