// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearFollowUp, peekFollowUp } from '../../src/focus/start';
import { loadSession } from '../../src/focus/timer';
import FocusPage from '../../src/pages/focus/index';
import { resetSession } from '../../src/shell/session';
import { SessionBar } from '../../src/shell/SessionBar';
import { closeDb } from '../../src/sync/outbox';
import { routeFocus } from '../helpers/focus-fixtures';
import { NOON_RIYADH } from '../helpers/today-fixtures';

// The focus session as the shell shows it (D-171 #13): the page of the session and the bar over every other page,
// one clock between them, the pause from either, and «تنفّس أولاً» as a real hand-over to the breath.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

let fetchMock: ReturnType<typeof vi.fn>;
const start0 = Date.parse(NOON_RIYADH);

beforeEach(() => {
  resetSession();
  clearFollowUp();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  history.replaceState(null, '', '/focus');
});

afterEach(async () => {
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  resetSession();
  clearFollowUp();
  history.replaceState(null, '', '/');
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Shell({ open }: { open: boolean }) {
  return (
    <LocationProvider>
      <SessionBar path={open ? '/focus' : '/tasks'} />
      {open && <FocusPage />}
    </LocationProvider>
  );
}

const at = async (minutes: number): Promise<void> => {
  vi.setSystemTime(new Date(start0 + minutes * 60_000));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};
const press = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }));
const barOf = (): HTMLElement | null => screen.queryByRole('region', { name: 'جلسة جارية' });

async function startSession(): Promise<ReturnType<typeof render>> {
  routeFocus(fetchMock);
  const view = render(<Shell open />);
  await screen.findByRole('button', { name: 'بدء' });
  press('بدء');
  await screen.findByRole('timer');
  return view;
}

describe('the focus session and the bar', () => {
  it('leaving the page leaves the session running: the bar shows it with the time left, and back on the page the bar steps aside', async () => {
    const view = await startSession();
    expect(barOf()).toBeNull();
    await at(10);
    view.rerender(<Shell open={false} />);
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
    await waitFor(() => expect(barOf()?.querySelector('.sess-left')?.textContent).toBe('متبقٍ 15:00'));
    expect(barOf()?.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus');
    view.rerender(<Shell open />);
    await screen.findByRole('timer');
    expect(screen.getByRole('timer').textContent).toBe('15:00');
    await waitFor(() => expect(barOf()).toBeNull());
  });

  it('pauses from the bar: the page opened again shows the clock where it stood and «استئناف»; resuming moves the start forward', async () => {
    const view = await startSession();
    await at(10);
    view.rerender(<Shell open={false} />);
    await waitFor(() => expect(barOf()).not.toBeNull());
    press('إيقاف الجلسة مؤقتاً');
    await waitFor(async () => expect((await loadSession())?.pausedAt).toBe(new Date(start0 + 10 * 60_000).toISOString()));
    await at(30);
    view.rerender(<Shell open />);
    await screen.findByRole('timer');
    expect(screen.getByRole('timer').textContent).toBe('15:00');
    expect(screen.getByText('الجلسة متوقفة مؤقتاً')).toBeTruthy();
    press('استئناف');
    await waitFor(async () => expect((await loadSession())?.pausedAt).toBeUndefined());
    // twenty minutes stood still: the start moves from 12:00 to 12:20
    expect((await loadSession())?.startedAt).toBe(new Date(start0 + 20 * 60_000).toISOString());
    await waitFor(() => expect(screen.getByRole('timer').textContent).toBe('15:00'));
    expect(screen.queryByText('الجلسة متوقفة مؤقتاً')).toBeNull();
  });
});

describe('«تنفّس أولاً»', () => {
  it('hands the choice over: the link goes to /breath and keeps the minutes of the choice for after the breath', async () => {
    routeFocus(fetchMock);
    render(<Shell open />);
    const link = await screen.findByRole('link', { name: 'تنفّس أولاً' });
    expect(link.getAttribute('href')).toBe('/breath');
    fireEvent.click(link, { preventDefault: () => undefined });
    expect(peekFollowUp()).toMatchObject({ minutes: 25 });
    expect(await loadSession()).toBeNull();
  });
});
