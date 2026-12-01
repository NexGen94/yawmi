// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../src/pages/home/index';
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

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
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
}

const primaries = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.btn-primary')];

describe('home next step: one primary button by time of day', () => {
  it('09:00 and the morning not saved: «بدء يومية الصباح» to /day/morning', async () => {
    await renderHome(9, { journal: [] });
    const start = screen.getByRole('link', { name: 'بدء يومية الصباح' });
    expect(start.getAttribute('href')).toBe('/day/morning');
    expect(primaries()).toEqual([start]);
  });

  it('09:00 and the morning saved with 25 planned minutes: «بدء تركيز 25 دقيقة» to /focus', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: 25 })] });
    const focus = screen.getByRole('link', { name: 'بدء تركيز 25 دقيقة' });
    expect(focus.getAttribute('href')).toBe('/focus');
    expect(primaries()).toEqual([focus]);
  });

  it('09:00, the morning saved with no plan: the daily focus target of the settings', async () => {
    await renderHome(9, { journal: [morningEntry({ planned_minutes: null })], settings: { focus_daily_target_min: 90 } });
    expect(screen.getByRole('link', { name: 'بدء تركيز 90 دقيقة' }).getAttribute('href')).toBe('/focus');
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
    expect(region.querySelector('[aria-expanded]')).toBeNull();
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

describe('home: the late list «قيد الاستحقاق» before the habits in the morning', () => {
  const css = (): string => readFileSync(join(resolve(import.meta.dirname, '..'), 'src/pages/home/home.css'), 'utf8');

  it('marks the page «morning» before 15:00 and not after, and the CSS puts the late list third then', async () => {
    await renderHome(9, { journal: [] });
    expect(document.querySelector('.home-cols')?.hasAttribute('data-morning')).toBe(true);
    expect(css()).toMatch(/\.home-cols\[data-morning\] \.home-late \{\s*order: 3;/);
    expect(css()).toMatch(/\.home-habits \{\s*order: 5;/);
    cleanup();
    await renderHome(16, { journal: [morningEntry()] });
    expect(document.querySelector('.home-cols')?.hasAttribute('data-morning')).toBe(false);
    expect(css()).toMatch(/\.home-late \{\s*order: 7;/);
  });

  it('keeps the late list in the side column at 1200 and up (the wrappers are the two columns)', async () => {
    await renderHome(9, { journal: [] });
    expect(document.querySelector('.home-side .home-late')).not.toBeNull();
    expect(css()).toMatch(/@media \(width < 1200px\) \{\s*\.home-cols \{\s*display: flex;/);
  });
});
