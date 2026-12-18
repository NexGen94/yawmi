// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearFollowUp, peekFollowUp } from '../../src/focus/start';
import { scopeTicket } from '../../src/data/cache';
import { clearSession, loadEnding, loadSession, saveSession } from '../../src/focus/timer';
import FocusPage from '../../src/pages/focus/index';
import { pauseSession, resetSession } from '../../src/shell/session';
import { FOCUS_KEY } from '../../src/shell/tabs';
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
    expect(barOf()?.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus/session');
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
    // the bar says it stands once it has read the pause: the button it shows is the one pressed next
    await screen.findByRole('button', { name: 'استئناف الجلسة' });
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

// D-175: a pause made in another tab (its own session bar) reaches this tab's page: the clock stands here too, and
// what is saved here is read from the stored session, so the minutes it stood are never counted as active.
describe('a pause from another tab', () => {
  /** What the other tab does: it writes the pause to the shared store (no listener of this tab hears that). */
  async function pauseElsewhere(minutes: number): Promise<void> {
    const stored = await loadSession();
    if (stored === null) throw new Error('no session');
    await saveSession({ ...stored, pausedAt: new Date(start0 + minutes * 60_000).toISOString() }, scopeTicket());
  }
  const ended = async () => (await listPending()).filter((e) => e.type === 'focus_ended').map((e) => e.payload as Record<string, unknown>);

  it('the page follows the signal of the other tab: the clock stands and «استئناف» is offered', async () => {
    await startSession();
    await at(10);
    await pauseElsewhere(10);
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: FOCUS_KEY, newValue: 'other-tab' }));
    });
    await screen.findByRole('button', { name: 'استئناف' });
    await at(30);
    expect(screen.getByRole('timer').textContent).toBe('15:00');
  });

  it('saves from the stored session even when no signal arrived: the minutes it stood are not active minutes', async () => {
    await startSession();
    await at(10);
    await pauseElsewhere(10);
    await at(30);
    press('إنهاء');
    fireEvent.click(await screen.findByRole('button', { name: 'حفظ الجلسة' }));
    await waitFor(async () => expect(await ended()).toHaveLength(1));
    const [event] = await ended();
    // ten minutes ran, twenty stood still in the other tab's pause
    expect(event).toMatchObject({ started_at: new Date(start0).toISOString(), actual_minutes: 10 });
  });

  it('a session another tab already saved is not saved again from the open wrap-up, and its frozen end goes', async () => {
    await startSession();
    await at(10);
    press('إنهاء');
    const saveButton = await screen.findByRole('button', { name: 'حفظ الجلسة' });
    // the other tab saved it: the session and its end are gone from the store, no signal reached this tab
    await clearSession();
    fireEvent.click(saveButton);
    await waitFor(async () => expect(await loadEnding()).toBeNull());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
    expect(await ended()).toHaveLength(0);
  });

  it('«إنهاء» on a session another tab already ended opens no wrap-up and leaves no frozen end', async () => {
    await startSession();
    await at(10);
    await clearSession();
    press('إنهاء');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
    expect(screen.queryByRole('button', { name: 'حفظ الجلسة' })).toBeNull();
    expect(await loadEnding()).toBeNull();
    expect(await ended()).toHaveLength(0);
  });

  it('a pause from this tab\'s bar tells the other tabs (a storage write they hear)', async () => {
    const view = await startSession();
    await at(5);
    view.rerender(<Shell open={false} />);
    await waitFor(() => expect(barOf()).not.toBeNull());
    const before = localStorage.getItem(FOCUS_KEY);
    await act(async () => {
      await pauseSession();
    });
    expect(localStorage.getItem(FOCUS_KEY)).not.toBe(before);
    expect(localStorage.getItem(FOCUS_KEY)).not.toBeNull();
  });
});

// D-171 #15: the running session has its own route, /focus/session, as the meditation has /meditate/session. The
// start page and the session page are one component, so nothing is lost on the way between them.
describe('the route of the session', () => {
  it('«بدء» moves to /focus/session in place (no new history entry), and saving comes back to /focus with the note', async () => {
    const before = history.length;
    await startSession();
    await waitFor(() => expect(location.pathname).toBe('/focus/session'));
    expect(history).toHaveLength(before);
    await at(10);
    press('إنهاء');
    fireEvent.click(await screen.findByRole('button', { name: 'حفظ الجلسة' }));
    await waitFor(() => expect(location.pathname).toBe('/focus'));
    expect(await screen.findByText(/^حُفظت الجلسة/)).toBeTruthy();
  });

  it('a session started from a link with ?goal lands on /focus/session without the query', async () => {
    history.replaceState(null, '', '/focus?goal=G-1');
    await startSession();
    await waitFor(() => expect(location.pathname).toBe('/focus/session'));
    expect(location.search).toBe('');
  });

  it('opened again on /focus/session with a stored session, it stays there and shows the clock (no bounce before the read)', async () => {
    await startSession();
    cleanup();
    resetSession();
    history.replaceState(null, '', '/focus/session');
    routeFocus(fetchMock);
    render(<Shell open />);
    await screen.findByRole('timer');
    expect(location.pathname).toBe('/focus/session');
  });

  it('a link away from a running session is followed: the page, still drawn while the next one loads, does not pull back', async () => {
    await startSession();
    await waitFor(() => expect(location.pathname).toBe('/focus/session'));
    // the router keeps the focus page on the screen until the next page is loaded, with the new path already
    act(() => {
      history.pushState(null, '', '/breath');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
    expect(location.pathname).toBe('/breath');
  });

  it('/focus/session with no session goes to /focus in place', async () => {
    history.replaceState(null, '', '/focus/session');
    routeFocus(fetchMock);
    render(<Shell open />);
    await screen.findByRole('button', { name: 'بدء' });
    await waitFor(() => expect(location.pathname).toBe('/focus'));
  });

  it('the bar leads back to /focus/session', async () => {
    const view = await startSession();
    view.rerender(<Shell open={false} />);
    await waitFor(() => expect(barOf()).not.toBeNull());
    expect(barOf()?.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus/session');
  });
});
