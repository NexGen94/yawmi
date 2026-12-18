// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../src/pages/home/index';
import { homeCardsLoaded, showAllHomeCards } from './helpers/home-layout';
import { resetInstallForTests } from '../src/pages/home/install';
import { clearOutbox, closeDb, listPending } from '../src/sync/outbox';
import {
  eveningEntry,
  morningEntry,
  routeFetch,
  STORY_HABITS,
  STORY_LOGS,
} from './helpers/today-fixtures';

// A real tick starts a 5 s flush timer that would outlive the test.
vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;
/** The clock is frozen at a Riyadh hour (UTC+3) of Tuesday 2026-11-10, the day of the fixtures. */
const freezeAt = (hourRiyadh: number, minute = 0): void => {
  vi.setSystemTime(new Date(Date.UTC(2026, 10, 10, hourRiyadh - 3, minute)));
};

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  // the board hides some cards until they are asked for (home/layout.ts): this file reads them
  await showAllHomeCards();
});

afterEach(async () => {
  cleanup();
  await clearOutbox();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderHome(hour: number, data: Parameters<typeof routeFetch>[1] = {}): Promise<void> {
  freezeAt(hour);
  routeFetch(fetchMock, data);
  render(<HomePage />);
  await screen.findByText(/من 6$/);
  await homeCardsLoaded();
}

const primaries = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.btn-primary')];

describe('home next step: one primary button by time of day', () => {
  it('09:00 and the morning not saved: «بدء يومية الصباح» to /day/morning', async () => {
    await renderHome(9, { journal: [] });
    const start = screen.getByRole('link', { name: 'بدء يومية الصباح' });
    expect(start.getAttribute('href')).toBe('/day/morning');
    expect(primaries()).toEqual([start]);
  });

  it('09:00 and the morning saved with 25 planned minutes: «بدء تركيز 25 دقيقة» to /focus?minutes=25', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: 25 })] });
    const focus = screen.getByRole('link', { name: 'بدء تركيز 25 دقيقة' });
    expect(focus.getAttribute('href')).toBe('/focus?minutes=25');
    expect(primaries()).toEqual([focus]);
  });

  it('09:00, the morning saved with no plan: the daily focus target of the settings', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: null })], settings: { focus_daily_target_min: 90 } });
    expect(screen.getByRole('link', { name: 'بدء تركيز 90 دقيقة' }).getAttribute('href')).toBe('/focus?minutes=90');
  });

  // V3-04 round 3: the focus page holds a link's minutes to its custom range (5 to 180, steps of 5): the button says
  // what the session will be, not the raw figure (a daily target of 240 opened a session of 180)
  it('a daily target of 240 says and opens 180 minutes, the most one session takes', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: null })], settings: { focus_daily_target_min: 240 } });
    expect(screen.getByRole('link', { name: 'بدء تركيز 180 دقيقة' }).getAttribute('href')).toBe('/focus?minutes=180');
  });

  it('a planned 52 minutes says and opens 50, the step the focus page takes', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: 52 })] });
    expect(screen.getByRole('link', { name: 'بدء تركيز 50 دقيقة' }).getAttribute('href')).toBe('/focus?minutes=50');
  });

  it('09:00, saved, and no minutes known anywhere: «بدء تركيز» without a number', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: null })] });
    expect(screen.getByRole('link', { name: 'بدء تركيز' }).getAttribute('href')).toBe('/focus');
  });

  it('16:00 and the day not closed: «إغلاق اليوم» to /day/evening', async () => {
    await renderHome(16, { journal: [morningEntry()] });
    const close = screen.getByRole('link', { name: 'إغلاق اليوم' });
    expect(close.getAttribute('href')).toBe('/day/evening');
    expect(primaries()).toEqual([close]);
  });

  it('16:00 with the morning never saved: the primary is «إغلاق اليوم», and the morning stays reachable as a quiet link', async () => {
    await renderHome(16, { journal: [] });
    const close = screen.getByRole('link', { name: 'إغلاق اليوم' });
    expect(primaries()).toEqual([close]);
    const morning = screen.getByRole('link', { name: 'بدء يومية الصباح' });
    expect(morning.getAttribute('href')).toBe('/day/morning');
    expect(morning.classList.contains('btn-primary')).toBe(false);
  });

  it('09:00 with the morning saved: the primary is the focus, and «إغلاق اليوم» stays reachable as a quiet link', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: 25 })] });
    const close = screen.getByRole('link', { name: 'إغلاق اليوم' });
    expect(close.getAttribute('href')).toBe('/day/evening');
    expect(close.classList.contains('btn-primary')).toBe(false);
    expect(primaries()).toHaveLength(1);
  });

  it('09:00 with the morning not saved shows ONE «بدء يومية الصباح» (no twin in the card)', async () => {
    await renderHome(9, { journal: [] });
    expect(screen.getAllByRole('link', { name: 'بدء يومية الصباح' })).toHaveLength(1);
  });

  it('the day closed: no primary button, and a card «أُغلق اليوم» with «تعديل الإغلاق»', async () => {
    await renderHome(16, { journal: [morningEntry(), eveningEntry()] });
    expect(primaries()).toHaveLength(0);
    const card = screen.getByRole('region', { name: 'أُغلق اليوم' });
    expect(within(card).getByRole('link', { name: 'تعديل الإغلاق' }).getAttribute('href')).toBe('/day/evening');
    expect(screen.queryByRole('link', { name: 'إغلاق اليوم' })).toBeNull();
  });

  it('the day closed in the morning hours: still no primary (a closed day is a closed day)', async () => {
    await renderHome(9, { journal: [morningEntry(), eveningEntry()] });
    expect(primaries()).toHaveLength(0);
    expect(screen.getByRole('region', { name: 'أُغلق اليوم' })).toBeTruthy();
  });

  it.each([
    [9, [] as ReturnType<typeof morningEntry>[]],
    [9, [morningEntry()]],
    [16, [morningEntry()]],
    [16, [morningEntry(), eveningEntry()]],
  ])('at %i:00 there is never more than one primary button on the page', async (hour, journal) => {
    await renderHome(hour, { journal });
    expect(primaries().length).toBeLessThanOrEqual(1);
  });
});

describe('home groups: the current one first with «الآن», none collapsed', () => {
  const heads = (): string[] =>
    screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent ?? '')
      .filter((text) => ['بعد الاستيقاظ', 'خلال اليوم', 'قبل النوم'].includes(text));

  it.each([
    [8, ['بعد الاستيقاظ', 'خلال اليوم', 'قبل النوم']],
    [13, ['خلال اليوم', 'بعد الاستيقاظ', 'قبل النوم']],
    [21, ['قبل النوم', 'بعد الاستيقاظ', 'خلال اليوم']],
  ])('at %i:00 the order of the groups is %j', async (hour, order) => {
    await renderHome(hour, { journal: [] });
    expect(heads()).toEqual(order);
    const region = screen.getByRole('region', { name: 'العادات المستحقة' });
    // exactly one «الآن», in the first group
    const tags = within(region).getAllByText('الآن');
    expect(tags).toHaveLength(1);
    expect(tags[0]?.closest('.habit-group')?.querySelector('h3')?.textContent).toBe(order[0]);
  });

  it('with the morning saved at 08:00 «خلال اليوم» is the current group', async () => {
    await renderHome(8, { journal: [morningEntry()] });
    expect(heads()[0]).toBe('خلال اليوم');
  });

  it('draws all three groups expanded: no disclosure button, every row reachable', async () => {
    await renderHome(8, { journal: [] });
    const region = screen.getByRole('region', { name: 'العادات المستحقة' });
    // the «⋯» of a row (V3-04) is a disclosure of that row's actions, not a fold of a group
    expect(region.querySelector('[aria-expanded]:not(.more-btn)')).toBeNull();
    for (const row of STORY_HABITS) expect(within(region).getByText(row.title_ar)).toBeTruthy();
  });

  it('keeps a done row in place, dimmed, and a tap on it takes an unsent log back', async () => {
    await renderHome(13, { journal: [], logs: STORY_LOGS });
    const region = screen.getByRole('region', { name: 'العادات المستحقة' });
    const read = within(region).getByText('القراءة').closest('li') as HTMLElement;
    fireEvent.click(within(read).getByRole('button', { pressed: false }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const rowOf = (): HTMLElement => within(region).getByText('القراءة').closest('li') as HTMLElement;
    await waitFor(() => expect(rowOf().dataset.done).toBe('true'));
    const done = rowOf().querySelector('button[aria-pressed="true"]');
    expect(done).not.toBeNull();
    fireEvent.click(done as HTMLElement);
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });
});

describe('home: the order of the sections is the order of the DOM (no CSS reordering)', () => {
  const css = (): string =>
    ['home.css', 'board.css']
      .map((file) => readFileSync(join(resolve(import.meta.dirname, '..'), 'src/pages/home', file), 'utf8'))
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '');
  const setWidth = (width: number): void => {
    window.innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  };
  beforeEach(() => {
    localStorage.clear();
    resetInstallForTests();
  });
  afterEach(() => setWidth(1024));
  /** The cards of the board, in DOM order, by their name in the layout. */
  const sections = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('.home-grid > [data-card]')].filter((el) => el.childElementCount > 0).map((el) => el.dataset.card ?? '');
  const ALL = ['indicators', 'tasks', 'habits', 'review', 'closed', 'plan', 'goals', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'];

  // V3-04 (HOME.md §5): under the three core cards come the plan of the day and the goals; the late list follows them
  // (its milestones are in the tasks card, its habits in the habits card).
  it('puts the indicators, the tasks and the habits first, then the plan and the goals, on a phone in the morning', async () => {
    setWidth(390);
    await renderHome(9, { journal: [] });
    expect(sections().slice(0, 5)).toEqual(['indicators', 'tasks', 'habits', 'plan', 'goals']);
    expect(sections().indexOf('late')).toBeGreaterThan(sections().indexOf('goals'));
  });

  it('keeps that order on a phone after 15:00 too, and the summary before the domains', async () => {
    setWidth(390);
    await renderHome(16, { journal: [morningEntry()] });
    const order = sections();
    expect(order.slice(0, 5)).toEqual(['indicators', 'tasks', 'habits', 'plan', 'goals']);
    expect(order.indexOf('summary')).toBeLessThan(order.indexOf('domains'));
    expect(order.indexOf('quick')).toBeLessThan(order.indexOf('domains'));
  });

  it('is the same DOM at 1199 and at 1200: the grid adapts, never the order of the page', async () => {
    setWidth(1199);
    await renderHome(9, { journal: [] });
    const narrow = sections();
    cleanup();
    setWidth(1200);
    await renderHome(9, { journal: [] });
    expect(sections()).toEqual(narrow);
    expect(narrow.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    expect(document.querySelector('.home-main, .home-side, .home-cols')).toBeNull();
  });

  it('lists the cards in the default order, with «وصول سريع» and «ملخص اليوم» above the domain cards (twelve cards must not bury them)', async () => {
    setWidth(1200);
    await renderHome(9, { journal: [] });
    const side = sections().filter((id) => ALL.includes(id));
    expect(side).toContain('domains');
    expect(side.indexOf('quick')).toBeLessThan(side.indexOf('domains'));
    expect(side.indexOf('summary')).toBeLessThan(side.indexOf('domains'));
    expect(side.indexOf('mission')).toBeLessThan(side.indexOf('quick'));
  });

  it('on a closed day there is one link to the evening entry, not two side by side', async () => {
    setWidth(390);
    await renderHome(16, { journal: [morningEntry(), eveningEntry()] });
    const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href="/day/evening"]')];
    expect(links.map((a) => a.textContent?.trim())).toEqual(['تعديل الإغلاق']);
  });

  it('never reorders with CSS: no `order:` and no `display: contents` in the page stylesheets', () => {
    expect(css()).not.toMatch(/(?<![-\w])order:\s*-?\d/);
    expect(css()).not.toMatch(/display:\s*contents/);
  });
});
