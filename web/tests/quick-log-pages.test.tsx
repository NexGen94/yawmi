// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HabitsPage from '../src/pages/habits/index';
import { openQuickLog } from '../src/shell/overlays';
import { QuickLogHost } from '../src/shell/QuickLog';
import { clearOutbox, closeDb, listPending } from '../src/sync/outbox';
import { habit, NOON_RIYADH, routeFetch } from './helpers/today-fixtures';

// The quick log opens over any page («+», N). A page that is not home keeps its own habits state, so the
// quick log and the page are two readers of one outbox: each must learn what the other logged, or the
// page row stays undone and its next «+1» overwrites the day's value (a log is the day's total).

// A real tick starts a 5 s flush timer that would outlive the test.
vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const CUPS = habit('cups', 'الأكواب', { kind: 'count', unit: '', target_per_period: 8, anchor: 'free' });
const READ = habit('read', 'القراءة', { anchor: 'free' });

let fetchMock: ReturnType<typeof vi.fn>;
const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  history.replaceState(null, '', '/habits?status=all');
});

afterEach(async () => {
  cleanup();
  await clearOutbox();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

async function habitsPageWithQuickLog(habits = [CUPS, READ]): Promise<void> {
  setWidth(1440);
  routeFetch(fetchMock, { habits, logs: [] });
  render(
    <LocationProvider>
      <HabitsPage />
      <QuickLogHost />
    </LocationProvider>,
  );
  // the list row's label: «نظرة على العادات» names each habit again as the heading of its grid row (V3-08)
  await screen.findByText('الأكواب', { selector: '.check-label' });
}

const pageRow = (title: string): HTMLElement => screen.getByText(title, { selector: '.check-label' }).closest('li') as HTMLElement;
const values = async (): Promise<number[]> =>
  (await listPending()).map((e) => (e.payload as { value?: number }).value ?? NaN);

describe('the quick log over the habits page: one outbox, two readers', () => {
  it('a count habit logged in the quick log shows done on the page row, and +1 adds to it instead of replacing it', async () => {
    await habitsPageWithQuickLog();
    expect(pageRow('الأكواب').querySelector('button[aria-pressed="true"]')).toBeNull();

    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(await within(panel).findByRole('button', { name: /^تسجيل الأكواب/ }));
    await waitFor(async () => expect(await values()).toEqual([8]));
    fireEvent.click(panel.querySelector('.layer-head button') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull());

    // The page learned of the log without a remount: the row is done.
    await waitFor(() => expect(pageRow('الأكواب').querySelector('button[aria-pressed="true"]')).not.toBeNull());

    // «+1» on the page row adds to the 8 the quick log logged: 9, never 1.
    fireEvent.click(within(pageRow('الأكواب')).getByRole('button', { name: /^\+1 .*الأكواب/ }));
    await waitFor(async () => expect((await values()).length).toBe(2));
    expect(await values()).toEqual([8, 9]);
  });

  it('a boolean habit ticked in the quick log is done on the page row, and the row takes the log back instead of queuing a second one', async () => {
    await habitsPageWithQuickLog();
    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(await within(panel).findByRole('button', { name: /^تسجيل القراءة/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));

    await waitFor(() => expect(pageRow('القراءة').querySelector('button[aria-pressed="true"]')).not.toBeNull());
    fireEvent.click(pageRow('القراءة').querySelector('button[aria-pressed="true"]') as HTMLElement);
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  it('«تراجع» in the quick log puts the page row back to undone', async () => {
    await habitsPageWithQuickLog();
    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(await within(panel).findByRole('button', { name: /^تسجيل القراءة/ }));
    await waitFor(() => expect(pageRow('القراءة').querySelector('button[aria-pressed="true"]')).not.toBeNull());

    fireEvent.click(await within(panel).findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
    await waitFor(() => expect(pageRow('القراءة').querySelector('button[aria-pressed="true"]')).toBeNull());
    expect(pageRow('القراءة').querySelector('button[aria-pressed="false"]')).not.toBeNull();
  });

  it('a tick on the page row while the desk panel is open removes the row from the panel', async () => {
    await habitsPageWithQuickLog();
    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    await within(panel).findByRole('button', { name: /^تسجيل القراءة/ });

    fireEvent.click(pageRow('القراءة').querySelector('button[aria-pressed="false"]') as HTMLElement);
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    await waitFor(() => expect(within(panel).queryByRole('button', { name: /^تسجيل القراءة/ })).toBeNull());
    expect(within(panel).getByRole('button', { name: /^تسجيل الأكواب/ })).toBeTruthy();
  });
});
