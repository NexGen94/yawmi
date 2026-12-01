// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openQuickLog } from '../src/shell/overlays';
import { QuickLogHost } from '../src/shell/QuickLog';
import { clearOutbox, closeDb, listPending } from '../src/sync/outbox';
import { ENGLISH, FREE_1, habit, NOON_RIYADH, READ, routeFetch, SLEEP_1, STORY_LOGS, WAKE_1 } from './helpers/today-fixtures';

// A real tick starts a 5 s flush timer that would outlive the test.
vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

let fetchMock: ReturnType<typeof vi.fn>;
const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 in Riyadh: «خلال اليوم» is the current group.
  vi.setSystemTime(new Date(NOON_RIYADH));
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

const NO_SUGAR = habit('no_sugar', 'بلا سكر', { polarity: 'abstain', anchor: 'free' });

async function openFrom(width: number, data: Parameters<typeof routeFetch>[1] = {}): Promise<HTMLElement> {
  setWidth(width);
  routeFetch(fetchMock, data);
  render(
    <>
      <button type="button" id="opener" onClick={openQuickLog}>
        فتح
      </button>
      <QuickLogHost />
    </>,
  );
  const opener = document.getElementById('opener') as HTMLElement;
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

const rowNames = (): string[] => screen.getAllByRole('button', { name: /^تسجيل / }).map((b) => b.textContent ?? '');

describe('quick log: what it lists', () => {
  it('lists only the habits still due today, build habits only, the current group first', async () => {
    await openFrom(1440, { habits: [WAKE_1, FREE_1, ENGLISH, READ, SLEEP_1, NO_SUGAR], logs: STORY_LOGS });
    await screen.findByRole('button', { name: /^تسجيل الإنجليزية/ });
    // wake_water and walk are done today; the abstain habit has no log button; «خلال اليوم» (12:00) first.
    expect(rowNames().map((n) => n.replace(/\s+/g, ' ').trim())).toEqual([
      expect.stringContaining('الإنجليزية'),
      expect.stringContaining('القراءة'),
      expect.stringContaining('إطفاء الشاشات'),
    ]);
    expect(screen.queryByText('المشي')).toBeNull();
    expect(screen.queryByText('بلا سكر')).toBeNull();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['خلال اليوم', 'قبل النوم']);
    expect(within(screen.getByRole('region', { name: 'تسجيل عادة' })).getAllByText('الآن')).toHaveLength(1);
  });

  it('puts «بعد الاستيقاظ» first at 08:00 with the morning not saved', async () => {
    vi.setSystemTime(new Date('2026-11-10T05:00:00Z'));
    await openFrom(1440, { habits: [WAKE_1, FREE_1, READ], logs: [] });
    await screen.findByRole('button', { name: /^تسجيل المشي/ });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['بعد الاستيقاظ', 'خلال اليوم']);
  });

  it('says «لا عادات باقية اليوم.» when none is left', async () => {
    await openFrom(1440, { habits: [WAKE_1], logs: STORY_LOGS });
    expect(await screen.findByText('لا عادات باقية اليوم.')).toBeTruthy();
  });

  it('ends with «عادة جديدة» to /habits/new, and no «مهمة جديدة» (tasks come with W11)', async () => {
    await openFrom(1440, { habits: [WAKE_1], logs: STORY_LOGS });
    const add = await screen.findByRole('link', { name: 'عادة جديدة' });
    expect(add.getAttribute('href')).toBe('/habits/new');
    expect(screen.queryByText('مهمة جديدة')).toBeNull();
  });
});

describe('quick log: a tap logs once and can be taken back', () => {
  it('one tap queues one habit_logged event and shows «تراجع», which takes it back', async () => {
    await openFrom(1440, { habits: [READ], logs: [] });
    fireEvent.click(await screen.findByRole('button', { name: /^تسجيل القراءة/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.type).toBe('habit_logged');
    expect((event?.payload as { habit_code: string }).habit_code).toBe('read');
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    fireEvent.click(undo);
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });
});

describe('quick log: the sheet on a phone and the panel elsewhere', () => {
  it('on a phone it is a modal sheet; Escape closes it and the focus returns to the opener', async () => {
    const opener = await openFrom(390, { habits: [READ], logs: [] });
    const sheet = await screen.findByRole('dialog', { name: 'تسجيل عادة' });
    expect(sheet.classList.contains('quick-sheet')).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('elsewhere it is a panel under the button, not a modal; Escape closes it and the focus returns', async () => {
    const opener = await openFrom(1440, { habits: [READ], logs: [] });
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement ?? panel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes with its close button too', async () => {
    const opener = await openFrom(1440, { habits: [READ], logs: [] });
    await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
