// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fmt } from '../src/lib/format';
import { App } from '../src/app';
import { card } from './helpers/ai-fixtures';
import { goals as plan, milestone, outcome } from './helpers/goals-fixtures';
import { closeDb } from '../src/sync/outbox';
import { habit, morningInsight, NOON_RIYADH, routeFetch, STORY_HABITS, STORY_LOGS, todayOut } from './helpers/today-fixtures';
import { showAllHomeCards } from './helpers/home-layout';

// m15 (D-106): every visible date in the shell and on home has its Hijri (Umm al-Qura) date beside it,
// from the one function `fmt.hijri`.

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

const GREGORIAN = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const HIJRI = ['محرم', 'صفر', 'ربيع', 'جمادى', 'رجب', 'شعبان', 'رمضان', 'شوال', 'القعدة', 'الحجة'];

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

const hasWord = (text: string, words: readonly string[]): boolean => words.some((w) => text.includes(w));

/** The elements of `root` whose OWN text holds a Gregorian month name. */
function gregorianTexts(root: Element): Element[] {
  const found: Element[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (hasWord(node.textContent ?? '', GREGORIAN) && node.parentElement) found.push(node.parentElement);
  }
  return found;
}

describe('hijri on home and in the shell', () => {
  it('the one function gives the Umm al-Qura date of a day', () => {
    expect(fmt.hijri('2026-11-10')).toMatch(/جمادى/);
  });

  it('every Gregorian date text in #main and the shell has a Hijri month in its element or its parent', async () => {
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
    const root = document.querySelector('.shell') as Element;
    const dates = gregorianTexts(root);
    expect(dates.length).toBeGreaterThan(2);
    const bare = dates.filter((el) => {
      const scope = (el.parentElement ?? el).textContent ?? '';
      return !hasWord(el.textContent ?? '', HIJRI) && !hasWord(scope, HIJRI);
    });
    expect(bare.map((el) => (el.textContent ?? '').slice(0, 80))).toEqual([]);
  });

  it('the late list sentences name the day with its Hijri date', async () => {
    routeFetch(fetchMock, {
      goals: plan({
        outcomes: [outcome('O1', { milestones_total: 1, milestones_done: 0, milestones_due: 1 })],
        milestones: [milestone('m1', 'أولى متأخرة', { outcome_code: 'O1', due_date: '2026-11-02' })],
      }),
    });
    render(<App />);
    const region = await screen.findByRole('region', { name: 'قيد الاستحقاق' });
    expect(region.textContent).toContain(fmt.hijri('2026-11-02'));
  });
});

// the board hides some cards until they are asked for (home/layout.ts): these tests read them
beforeEach(async () => {
  await showAllHomeCards();
});
