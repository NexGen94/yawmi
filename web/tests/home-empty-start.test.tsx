// @vitest-environment happy-dom
// W15, S6: the empty start on the home page is for a brand-new account only. It shows once the day's data
// has been read and holds no habit; it never shows because a list is empty for want of data (offline,
// the copy held is another day's), and no seeded or owner content ever reaches it.
import 'fake-indexeddb/auto';

import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HABIT_TEMPLATES } from '../src/habits/templates';
import HomePage from '../src/pages/home/index';
import { clearOutbox, closeDb } from '../src/sync/outbox';
import { NOON_RIYADH, READ, routeFetch, todayOut } from './helpers/today-fixtures';

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  cleanup();
  await clearOutbox();
  closeDb();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the empty start on home', () => {
  it('a brand-new account sees what the page is for, «بداية صغيرة» and the generic templates, and nothing of anyone', async () => {
    routeFetch(fetchMock, { habits: [], logs: [], today: todayOut([]) });
    render(<HomePage />);
    expect(await screen.findByRole('heading', { name: 'البداية' })).toBeTruthy();
    // the list of templates is a chunk of its own: the card keeps its heading until it arrives
    expect(await screen.findByRole('link', { name: 'بداية صغيرة' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /.+/ }).filter((l) => l.getAttribute('href')?.startsWith('/habits/new?template='))).toHaveLength(
      Math.min(4, HABIT_TEMPLATES.length), // the first templates («بداية صغيرة» opens /habits/first since V3-08)
    );
    expect(document.body.textContent).not.toMatch(/G-[0-9a-f]{8}|O\d{1,2}\b/); // no owner goal, no seeded outcome
  });

  it('an account with a habit does not see it', async () => {
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    render(<HomePage />);
    await screen.findByText('0 من 1');
    expect(screen.queryByRole('heading', { name: 'البداية' })).toBeNull();
  });

  it('an existing account is never invited to begin, not even for a render, when the day turns over', async () => {
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    render(<HomePage />);
    await screen.findByText('0 من 1');
    const begun: string[] = [];
    const watcher = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node.textContent?.includes('البداية')) begun.push(node.textContent);
      }
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    vi.setSystemTime(new Date('2026-11-11T09:00:00Z')); // the page stays open across midnight
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    watcher.disconnect();
    expect(begun).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'البداية' })).toBeNull();
  });
});
