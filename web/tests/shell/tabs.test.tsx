// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import { beginFocus } from '../../src/focus/start';
import { loadSession, saveSession } from '../../src/focus/timer';
import { scopeTicket } from '../../src/data/cache';
import { endRun, liveRun, resetSession, startRun, useOtherRunning } from '../../src/shell/session';
import { RUN_KEY, remoteRun } from '../../src/shell/tabs';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

// One session at a time across the tabs of one browser (V3-02 review): a run in one tab is seen by the others at once,
// through `localStorage` and its `storage` event. The marker carries the person, the kind and a heartbeat.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const hooks = { finish: () => undefined, drop: () => undefined };
const begin = (kind: 'breath' | 'meditate' = 'breath'): boolean =>
  startRun({ kind, startedAt: new Date().toISOString(), plannedMinutes: 5 }, hooks);

/** What another tab of the same person leaves behind. */
function otherTab(kind: 'breath' | 'meditate' | 'focus', over: Partial<{ user: string; at: number; tab: string }> = {}): void {
  localStorage.setItem(RUN_KEY, JSON.stringify({ tab: 'another-tab', user: USER_A, kind, at: Date.now(), ...over }));
}

beforeEach(() => {
  resetSession();
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});
afterEach(() => {
  cleanup();
  resetSession();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useRealTimers();
});

describe('a run of another tab', () => {
  it.each(['breath', 'meditate'] as const)('keeps this tab from starting a breath or a meditation while a %s runs there', (kind) => {
    otherTab(kind);
    expect(begin('breath')).toBe(false);
    expect(begin('meditate')).toBe(false);
    expect(liveRun()).toBeNull();
  });

  it('keeps this tab from starting a focus session, and nothing is stored', async () => {
    otherTab('breath');
    expect(await beginFocus({ minutes: 25 })).toBeNull();
    expect(await loadSession()).toBeNull();
  });

  it('is ignored once its heartbeat is old (a tab that died), when it is another person\'s, and when it is this tab\'s own', () => {
    otherTab('breath', { at: Date.now() - 5 * 60_000 });
    expect(remoteRun()).toBeNull();
    otherTab('breath', { user: USER_B });
    expect(remoteRun()).toBeNull();
    expect(begin()).toBe(true);
  });

  it('a start here is written for the others, and the end takes it away', () => {
    expect(begin()).toBe(true);
    const written = JSON.parse(localStorage.getItem(RUN_KEY) ?? 'null') as { kind: string; user: string };
    expect(written).toMatchObject({ kind: 'breath', user: USER_A });
    endRun({ kind: 'breath' });
    expect(localStorage.getItem(RUN_KEY)).toBeNull();
  });

  it('draws the start pages again the moment it starts or ends, from the storage event alone', async () => {
    function Probe() {
      return <p>{useOtherRunning('meditate', '/meditate') ? 'busy' : 'free'}</p>;
    }
    render(<Probe />);
    expect(screen.getByText('free')).toBeTruthy();
    otherTab('breath');
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: RUN_KEY }));
    });
    expect(screen.getByText('busy')).toBeTruthy();
    localStorage.removeItem(RUN_KEY);
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: RUN_KEY }));
    });
    expect(screen.getByText('free')).toBeTruthy();
  });
});

describe('a focus session stored by another tab', () => {
  it('is read again at the moment of a start: the second tab starts no second session, with no refresh in between', async () => {
    // this tab did not know of it (its poll is 30 s away); the other tab saved it a moment ago
    await saveSession({ startedAt: new Date().toISOString(), plannedMinutes: 25 }, scopeTicket());
    expect(await beginFocus({ minutes: 10 })).toBeNull();
    expect((await loadSession())?.plannedMinutes).toBe(25);
  });

  it('keeps this tab from starting a breath or a meditation while one is marked, whichever tab began it', () => {
    otherTab('focus', { tab: 'this-very-tab-id' });
    expect(begin()).toBe(false);
  });
});
