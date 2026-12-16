// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../src/pages/home/index';
import { openQuickLog } from '../src/shell/overlays';
import { QuickLogHost } from '../src/shell/QuickLog';
import { clearOutbox, closeDb, listPending } from '../src/sync/outbox';
import { routeFetch, STORY_HABITS } from './helpers/today-fixtures';

// A real tick starts a 5 s flush timer that would outlive the test.
vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;
const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  // 13:00 in Riyadh on 2026-11-10, the day of the fixtures.
  vi.setSystemTime(new Date(Date.UTC(2026, 10, 10, 10, 0)));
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

async function homeWithQuickLog(width: number): Promise<void> {
  setWidth(width);
  routeFetch(fetchMock, { journal: [], logs: [] });
  render(
    <>
      <HomePage />
      <QuickLogHost />
    </>,
  );
  await screen.findByText(/من 6$/);
}

const homeRow = (title: string): HTMLElement =>
  within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText(title).closest('li') as HTMLElement;

describe('the quick log over the home page: one habits state, not two', () => {
  it.each([
    ['a panel at 1440', 1440],
    ['a sheet at 390', 390],
  ])('a tap in the quick log (%s) marks the home row done and moves the ring, with no second event', async (_name, width) => {
    await homeWithQuickLog(width);
    expect(homeRow('القراءة').dataset.done).toBeUndefined();
    const before = screen.getByText(/من 6$/).textContent ?? '';

    openQuickLog();
    const sheet = await screen.findByRole(width === 390 ? 'dialog' : 'region', { name: 'تسجيل عادة' });
    fireEvent.click(await within(sheet).findByRole('button', { name: /^تسجيل القراءة/ }));

    // The row, the ring and the one event: all of them agree at once, with no remount of the page.
    await waitFor(() => expect(homeRow('القراءة').dataset.done).toBe('true'));
    expect(screen.getByText(/من 6$/).textContent).not.toBe(before);
    await waitFor(async () => expect(await listPending()).toHaveLength(1));

    // Tapping the done row on home takes the unsent log back; it never queues a second one.
    const done = homeRow('القراءة').querySelector('button[aria-pressed="true"]') as HTMLElement;
    expect(done).not.toBeNull();
    fireEvent.click(done);
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });

  it('shows one «تراجع» note while the quick log is open, and the page keeps it after it closes', async () => {
    await homeWithQuickLog(1440);
    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(await within(panel).findByRole('button', { name: /^تسجيل القراءة/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    // The event is in the outbox a moment before the note renders: wait for the note, then count it.
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'تراجع' })).toHaveLength(1));
    fireEvent.click(panel.querySelector('.layer-head button') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull());
    expect(screen.getAllByRole('button', { name: 'تراجع' })).toHaveLength(1);
  });

  it('Escape closes the open panel and leaves «تراجع» in the page toast (one key, one thing)', async () => {
    await homeWithQuickLog(1440);
    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(await within(panel).findByRole('button', { name: /^تسجيل القراءة/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'تراجع' })).toHaveLength(1));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull());
    // The log is still in the outbox and the note that takes it back is still offered.
    expect(await listPending()).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'تراجع' })).toHaveLength(1);
    // An Escape from elsewhere leaves the note alone; one pressed on the note dismisses it (D-171: the key belongs to the
    // thing in focus, not to the document).
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getAllByRole('button', { name: 'تراجع' })).toHaveLength(1);
    const undo = screen.getByRole('button', { name: 'تراجع' });
    undo.focus();
    fireEvent.keyDown(undo, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull());
  });

  it('without a page that shares its habits the quick log still reads its own', async () => {
    setWidth(1440);
    routeFetch(fetchMock, { habits: STORY_HABITS, logs: [] });
    render(<QuickLogHost />);
    openQuickLog();
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    expect(await within(panel).findByRole('button', { name: /^تسجيل القراءة/ })).toBeTruthy();
  });
});
