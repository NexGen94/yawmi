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
import { closeDb, listPending } from '../../src/sync/outbox';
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

  it('pauses from the bar: the page opened again shows the clock where it stood and «استئناف»; resuming counts the time it stood and leaves the start where it began', async () => {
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
    // twenty minutes stood still: they are counted, and the start the server is told stays at 12:00
    expect((await loadSession())?.startedAt).toBe(new Date(start0).toISOString());
    expect((await loadSession())?.pausedMs).toBe(20 * 60_000);
    await waitFor(() => expect(screen.getByRole('timer').textContent).toBe('15:00'));
    expect(screen.queryByText('الجلسة متوقفة مؤقتاً')).toBeNull();
  });
});

describe('a pause across midnight', () => {
  it('keeps the real start (the day it began on) and records the active minutes only', async () => {
    // Riyadh: it begins 23:58 on the 10th, stands still for three minutes from 00:00, and is saved at 00:10 on the 11th
    const begun = Date.parse('2026-11-10T23:58:00+03:00');
    const clock = async (minutes: number): Promise<void> => {
      vi.setSystemTime(new Date(begun + minutes * 60_000));
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    vi.setSystemTime(new Date(begun));
    const view = await startSession();
    await clock(2);
    view.rerender(<Shell open={false} />);
    await waitFor(() => expect(barOf()).not.toBeNull());
    press('إيقاف الجلسة مؤقتاً');
    await waitFor(async () => expect((await loadSession())?.pausedAt).toBeDefined());
    await clock(5);
    // the store holds the pause before the bar has read it back (the bar reads it again once told): wait for the
    // bar to say it, as a person waits for the button to turn into «استئناف»
    fireEvent.click(await screen.findByRole('button', { name: 'استئناف الجلسة' }));
    await waitFor(async () => expect((await loadSession())?.pausedAt).toBeUndefined());
    // the start the session began at has not moved
    expect((await loadSession())?.startedAt).toBe(new Date(begun).toISOString());
    await clock(12);
    view.rerender(<Shell open />);
    await screen.findByRole('timer');
    press('إنهاء');
    fireEvent.click(await screen.findByRole('button', { name: 'حفظ الجلسة' }));
    const ended = async () => (await listPending()).filter((e) => e.type === 'focus_ended').map((e) => e.payload as Record<string, unknown>);
    await waitFor(async () => expect(await ended()).toHaveLength(1));
    const [event] = await ended();
    // three minutes stood still (00:00 to 00:03): twelve minutes on the clock, nine of them active
    expect(event).toMatchObject({ started_at: new Date(begun).toISOString(), actual_minutes: 9, planned_minutes: 25 });
    expect(String(event?.started_at)).toBe('2026-11-10T20:58:00.000Z');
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
