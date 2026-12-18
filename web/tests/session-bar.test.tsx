// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvSet } from '../src/data/cache';
import { QuickAccess } from '../src/pages/home/QuickAccess';
import { endRun, holdRun, liveRun, refreshFocus, minimiseSession, pauseSession, resetSession, resumeRun, type RunHooks, startRun } from '../src/shell/session';
import { SessionBar } from '../src/shell/SessionBar';
import { closeDb } from '../src/sync/outbox';

// The running-session bar (D-106, D-171 #13): ONE floating bar for focus, breath and meditation, which stays in view
// when the session is put aside, across navigation and across the breath to focus hand-over.

beforeEach(() => {
  resetSession();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  // a new device each time: the markers the tabs leave for one another (shell/tabs.ts) are in localStorage
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T09:10:00.000Z'));
});

afterEach(() => {
  cleanup();
  resetSession();
  closeDb();
  vi.useRealTimers();
});

const RUNNING = { startedAt: '2026-11-10T08:50:00.000Z', plannedMinutes: 25 };

describe('the running session bar', () => {
  it('is drawn when a focus session runs, as a floating bar linking back to /focus/session, with the time left from the stored record', async () => {
    await kvSet('focus_session', RUNNING);
    render(<SessionBar path="/" />);
    const bar = await screen.findByRole('region', { name: 'جلسة جارية' });
    expect(bar.getAttribute('data-kind')).toBe('focus');
    expect(bar.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus/session');
    // started 20 minutes ago, 25 planned: exactly 5 minutes left
    await waitFor(() => expect(bar.querySelector('.sess-left')?.textContent).toBe('متبقٍ 05:00'));
    await waitFor(() => expect(document.documentElement.classList.contains('has-sess')).toBe(true));
    cleanup();
    await waitFor(() => expect(document.documentElement.classList.contains('has-sess')).toBe(false));
  });

  it('says no time once the planned minutes have passed, as before (never a negative or a blame)', async () => {
    await kvSet('focus_session', { startedAt: '2026-11-10T08:30:00.000Z', plannedMinutes: 25 });
    render(<SessionBar path="/" />);
    const bar = await screen.findByRole('region', { name: 'جلسة جارية' });
    // no time to say: neither «متبقٍ», nor a zero clock, nor a negative
    expect(bar.querySelector('.sess-left')).toBeNull();
    expect(bar.textContent).not.toContain('متبقٍ');
    expect(bar.textContent).not.toContain('-');
  });

  it('is not drawn with no session, or with a frozen end (unsaved)', async () => {
    const { container } = render(<SessionBar path="/" />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(container.querySelector('.sess-bar')).toBeNull();
    await kvSet('focus_session', RUNNING);
    await kvSet('focus_ending', '2026-11-10T09:00:00.000Z');
    cleanup();
    const second = render(<SessionBar path="/" />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(second.container.querySelector('.sess-bar')).toBeNull();
    expect(document.documentElement.classList.contains('has-sess')).toBe(false);
  });

  it('is not drawn on /focus itself while a session runs, unless the person put it aside', async () => {
    await kvSet('focus_session', RUNNING);
    const { container, rerender } = render(<SessionBar path="/focus" />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(container.querySelector('.sess-bar')).toBeNull();
    act(() => minimiseSession());
    rerender(<SessionBar path="/focus" />);
    expect(container.querySelector('.sess-bar')).not.toBeNull();
  });
});

const NOOP: RunHooks = { finish: () => undefined, drop: () => undefined };
const BREATH = { kind: 'breath', startedAt: '2026-11-10T09:05:00.000Z', plannedMinutes: 10 } as const;

describe('a session in the shell: one bar for focus, breath and meditation (D-171 #13)', () => {
  it('draws a breath or a meditation run, with its own title and link (the meditation returns to its session page)', () => {
    expect(startRun(BREATH, NOOP)).toBe(true);
    const { container, rerender } = render(<SessionBar path="/" />);
    expect(container.querySelector('.sess-title')?.textContent).toBe('التنفّس');
    expect(container.querySelector('a.sess-back')?.getAttribute('href')).toBe('/breath/session');
    expect(container.querySelector('.sess-left')?.textContent).toBe('متبقٍ 05:00');
    act(() => endRun());
    act(() => {
      startRun({ kind: 'meditate', startedAt: BREATH.startedAt, plannedMinutes: 10 }, NOOP);
    });
    rerender(<SessionBar path="/" />);
    expect(container.querySelector('.sess-title')?.textContent).toBe('التأمل');
    expect(container.querySelector('a.sess-back')?.getAttribute('href')).toBe('/meditate/session');
  });

  it('refuses a second run while one runs: two never run at once', () => {
    expect(startRun(BREATH, NOOP)).toBe(true);
    expect(startRun({ kind: 'meditate', startedAt: BREATH.startedAt, plannedMinutes: 5 }, NOOP)).toBe(false);
    expect(liveRun()?.kind).toBe('breath');
  });

  it('keeps a run on every page when its page is left, and steps aside when the person returns to it', () => {
    startRun(BREATH, NOOP);
    const release = holdRun('breath');
    const { container, rerender } = render(<SessionBar path="/breath" />);
    expect(container.querySelector('.sess-bar'), 'its own page, held: aside').toBeNull();
    act(() => release());
    // the page is gone: the run is minimised, and the bar stays even on /breath until the person returns
    rerender(<SessionBar path="/breath" />);
    expect(container.querySelector('.sess-bar')).not.toBeNull();
    for (const path of ['/tasks', '/habits', '/calendar', '/settings', '/']) {
      rerender(<SessionBar path={path} />);
      expect(container.querySelector('.sess-bar'), path).not.toBeNull();
    }
    act(() => {
      holdRun('breath');
    });
    rerender(<SessionBar path="/breath" />);
    expect(container.querySelector('.sess-bar')).toBeNull();
    rerender(<SessionBar path="/tasks" />);
    expect(container.querySelector('.sess-bar'), 'the page is not its own').not.toBeNull();
  });

  it('survives the breath to focus hand-over: the bar follows the new kind and stays minimised', async () => {
    startRun(BREATH, NOOP);
    const release = holdRun('breath');
    act(() => release());
    const { container } = render(<SessionBar path="/tasks" />);
    expect(container.querySelector('.sess-title')?.textContent).toBe('التنفّس');
    // the breath ends into a focus session saved on the device: the shell keeps «aside» for it, never a gap
    await kvSet('focus_session', { startedAt: '2026-11-10T09:10:00.000Z', plannedMinutes: 25 });
    act(() => endRun({ keepAside: true }));
    act(() => refreshFocus());
    await waitFor(() => expect(container.querySelector('.sess-title')?.textContent).toBe('التركيز'));
    expect(container.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus/session');
    // still aside on the focus page itself, since the person never returned to it
    cleanup();
    const onFocus = render(<SessionBar path="/focus" />);
    await waitFor(() => expect(onFocus.container.querySelector('.sess-bar')).not.toBeNull());
  });

  it('ends with the session: nothing minimised afterwards, and a new one is not born aside', () => {
    startRun(BREATH, NOOP);
    holdRun('breath')();
    act(() => endRun());
    const { container } = render(<SessionBar path="/tasks" />);
    expect(container.querySelector('.sess-bar')).toBeNull();
    startRun(BREATH, NOOP);
    cleanup();
    const again = render(<SessionBar path="/breath" />);
    expect(again.container.querySelector('.sess-bar')).toBeNull();
  });

  it('pauses and resumes from the bar: the clock stands, and the start moves forward by the time it stood', async () => {
    startRun(BREATH, NOOP);
    const { container } = render(<SessionBar path="/" />);
    expect(container.querySelector('.sess-left')?.textContent).toBe('متبقٍ 05:00');
    const pause = screen.getByRole('button', { name: 'إيقاف الجلسة مؤقتاً' });
    act(() => pause.click());
    await waitFor(() => expect(container.querySelector('.sess-left')?.textContent).toBe('متوقفة مؤقتاً'));
    // two minutes stand still
    vi.setSystemTime(new Date('2026-11-10T09:12:00.000Z'));
    await act(async () => resumeRun());
    expect(liveRun()?.pausedAt).toBeNull();
    expect(liveRun()?.startedAt).toBe('2026-11-10T09:07:00.000Z');
    await waitFor(() => expect(container.querySelector('.sess-left')?.textContent).toBe('متبقٍ 05:00'));
    expect(screen.getByRole('button', { name: 'إيقاف الجلسة مؤقتاً' })).toBeTruthy();
  });

  it('pauses a stored focus session from the bar, and resumes it with the start moved forward', async () => {
    await kvSet('focus_session', RUNNING);
    const { container } = render(<SessionBar path="/" />);
    await screen.findByRole('region', { name: 'جلسة جارية' });
    await act(async () => pauseSession());
    await waitFor(() => expect(container.querySelector('.sess-left')?.textContent).toBe('متوقفة مؤقتاً'));
    vi.setSystemTime(new Date('2026-11-10T09:15:00.000Z'));
    await act(async () => resumeRun());
    // 20 minutes had run, 5 stood still: the start is now 25 minutes back from 09:15
    await waitFor(() => expect(container.querySelector('.sess-left')?.textContent).toBe('متبقٍ 10:00'));
  });
});

describe('the quick access after the bar', () => {
  it('no longer lists «جلسة تركيز جارية», and still lists «جلسة تركيز بلا حفظ»', () => {
    const { rerender } = render(<QuickAccess session="running" />);
    expect(screen.queryByRole('link', { name: 'جلسة تركيز جارية' })).toBeNull();
    rerender(<QuickAccess session="unsaved" />);
    expect(screen.getByRole('link', { name: 'جلسة تركيز بلا حفظ' }).getAttribute('href')).toBe('/focus');
  });
});
