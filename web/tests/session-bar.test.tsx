// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvSet } from '../src/data/cache';
import { QuickAccess } from '../src/pages/home/QuickAccess';
import { minimiseSession, publishSession, resetSession, resumeSession } from '../src/shell/session';
import { SessionBar } from '../src/shell/SessionBar';
import { closeDb } from '../src/sync/outbox';

// The running-session bar (D-106, D-171 #13): ONE floating bar for focus, breath and meditation, which stays in view
// when the session is put aside, across navigation and across the breath to focus hand-over.

beforeEach(() => {
  resetSession();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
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
  it('is drawn when a focus session runs, as a floating bar linking back to /focus, with the time left from the stored record', async () => {
    await kvSet('focus_session', RUNNING);
    render(<SessionBar path="/" />);
    const bar = await screen.findByRole('region', { name: 'جلسة جارية' });
    expect(bar.getAttribute('data-kind')).toBe('focus');
    expect(bar.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus');
    // started 20 minutes ago, 25 planned: 5 left
    await waitFor(() => expect(bar.textContent).toContain('متبقٍ'));
    await waitFor(() => expect(document.documentElement.classList.contains('has-sess')).toBe(true));
    cleanup();
    await waitFor(() => expect(document.documentElement.classList.contains('has-sess')).toBe(false));
  });

  it('says no time once the planned minutes have passed (never a negative or a blame)', async () => {
    await kvSet('focus_session', { startedAt: '2026-11-10T08:30:00.000Z', plannedMinutes: 25 });
    render(<SessionBar path="/" />);
    const bar = await screen.findByRole('region', { name: 'جلسة جارية' });
    expect(bar.textContent).toContain('0:00');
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

describe('a session in the shell: one bar for focus, breath and meditation (D-171 #13)', () => {
  const BREATH = { kind: 'breath', startedAt: '2026-11-10T09:05:00.000Z', plannedMinutes: 10 } as const;

  it('draws a published breath or meditation session, with its own title and link', () => {
    act(() => publishSession(BREATH));
    const { container, rerender } = render(<SessionBar path="/" />);
    expect(container.querySelector('.sess-title')?.textContent).toBe('التنفّس');
    expect(container.querySelector('a.sess-back')?.getAttribute('href')).toBe('/breath');
    act(() => publishSession({ kind: 'meditate', startedAt: BREATH.startedAt, plannedMinutes: 10 }));
    rerender(<SessionBar path="/" />);
    expect(container.querySelector('.sess-title')?.textContent).toBe('التأمل');
    expect(container.querySelector('a.sess-back')?.getAttribute('href')).toBe('/meditate');
  });

  it('keeps a minimised session on every page the person opens, and steps aside when they return to it', () => {
    act(() => publishSession(BREATH));
    act(() => minimiseSession());
    const { container, rerender } = render(<SessionBar path="/breath" />);
    // minimised: it stays even on its own page
    expect(container.querySelector('.sess-bar')).not.toBeNull();
    for (const path of ['/tasks', '/habits', '/calendar', '/settings', '/']) {
      rerender(<SessionBar path={path} />);
      expect(container.querySelector('.sess-bar'), path).not.toBeNull();
    }
    act(() => resumeSession());
    rerender(<SessionBar path="/breath" />);
    expect(container.querySelector('.sess-bar')).toBeNull();
    rerender(<SessionBar path="/tasks" />);
    expect(container.querySelector('.sess-bar'), 'the page is not its own').not.toBeNull();
  });

  it('survives the breath to focus hand-over: the bar follows the new kind and stays minimised', () => {
    act(() => publishSession(BREATH));
    act(() => minimiseSession());
    const { container } = render(<SessionBar path="/tasks" />);
    expect(container.querySelector('.sess-title')?.textContent).toBe('التنفّس');
    // the breath page ends into a focus session: it publishes the focus one, never a null in between
    act(() => publishSession({ kind: 'focus', startedAt: '2026-11-10T09:10:00.000Z', plannedMinutes: 25 }));
    expect(container.querySelector('.sess-title')?.textContent).toBe('التركيز');
    expect(container.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus');
    // still aside on the focus page itself, since the person never returned to it
    cleanup();
    const onFocus = render(<SessionBar path="/focus" />);
    expect(onFocus.container.querySelector('.sess-bar')).not.toBeNull();
  });

  it('ends with the session: nothing published, nothing minimised afterwards', () => {
    act(() => publishSession(BREATH));
    act(() => minimiseSession());
    act(() => publishSession(null));
    const { container } = render(<SessionBar path="/tasks" />);
    expect(container.querySelector('.sess-bar')).toBeNull();
    act(() => publishSession(BREATH));
    // a new session is not born minimised
    cleanup();
    const again = render(<SessionBar path="/breath" />);
    expect(again.container.querySelector('.sess-bar')).toBeNull();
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
