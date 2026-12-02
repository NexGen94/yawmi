// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvSet } from '../src/data/cache';
import { QuickAccess } from '../src/pages/home/QuickAccess';
import { SessionBar } from '../src/shell/SessionBar';
import { closeDb } from '../src/sync/outbox';

// The running-session bar (D-106 should-have): shown only while a focus session runs on this device, linking to
// /focus; the same fact no longer sits in the quick access (the unsaved one does).

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T09:10:00.000Z'));
});

afterEach(() => {
  cleanup();
  closeDb();
  vi.useRealTimers();
});

const RUNNING = { startedAt: '2026-11-10T08:50:00.000Z', plannedMinutes: 25 };

describe('the running session bar', () => {
  it('is drawn when a session runs, as a link to /focus, with the time left from the stored record', async () => {
    await kvSet('focus_session', RUNNING);
    render(<SessionBar path="/" place="header" />);
    const bar = await screen.findByRole('link', { name: /جلسة تركيز جارية/ });
    expect(bar.getAttribute('href')).toBe('/focus');
    // started 20 minutes ago, 25 planned: 5 left
    await waitFor(() => expect(bar.textContent).toContain('باقي 5 دقائق'));
  });

  it('says no time once the planned minutes have passed (never a negative or a blame)', async () => {
    await kvSet('focus_session', { startedAt: '2026-11-10T08:30:00.000Z', plannedMinutes: 25 });
    render(<SessionBar path="/" place="bar" />);
    const bar = await screen.findByRole('link', { name: /جلسة تركيز جارية/ });
    expect(bar.textContent).not.toContain('باقي');
  });

  it('is not drawn with no session, with a frozen end (unsaved), or on the focus page itself', async () => {
    const { container, rerender } = render(<SessionBar path="/" place="header" />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(container.querySelector('.session-bar')).toBeNull();
    await kvSet('focus_session', RUNNING);
    await kvSet('focus_ending', '2026-11-10T09:00:00.000Z');
    cleanup();
    const second = render(<SessionBar path="/" place="header" />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(second.container.querySelector('.session-bar')).toBeNull();
    rerender(<SessionBar path="/focus" place="header" />);
    expect(container.querySelector('.session-bar')).toBeNull();
  });

  it('is not drawn on /focus even while a session runs', async () => {
    await kvSet('focus_session', RUNNING);
    const { container } = render(<SessionBar path="/focus" place="header" />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(container.querySelector('.session-bar')).toBeNull();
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
