// @vitest-environment happy-dom
// V2-P1 review fix: the goals page and the habits page tell the favorites what is still there. A goal
// that is not in the plan, or a habit that is not there or is archived, leaves the favorites; a title that
// changed is stored anew; nothing is pruned from a saved copy. (The tasks page: tasks-quick-entry.test.tsx.)
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getFavorites, restoreFavorites, toggleFavorite } from '../../src/data/favorites';
import { setDigits } from '../../src/lib/format';
import GoalsPage from '../../src/pages/goals/index';
import HabitsPage from '../../src/pages/habits/index';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { goals as plan, NOON_RIYADH } from '../helpers/goals-fixtures';
import { habit, routeFetch, todayOut } from '../helpers/today-fixtures';
import { USER_A } from '../helpers/tokens';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  loadScope();
  setDigits('latn');
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const line = (f: { kind: string; ref: string; title: string }): string => `${f.kind}:${f.ref}:${f.title}`;

describe('the goals page and the favorites', () => {
  it('drops a goal that is not in the plan, keeps one that is, renames it, and leaves tasks and habits alone', async () => {
    await restoreFavorites();
    await toggleFavorite({ kind: 'goal', ref: 'G-99999999', title: 'هدف حُذف' });
    await toggleFavorite({ kind: 'goal', ref: 'G-00000001', title: 'اسم قديم' });
    await toggleFavorite({ kind: 'task', ref: 'task-1', title: 'مهمة' });
    await toggleFavorite({ kind: 'habit', ref: 'H-1', title: 'عادة' });

    history.replaceState(null, '', '/goals');
    routeFetch(fetchMock, { goals: plan() });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1 });
    await vi.waitFor(() =>
      expect(getFavorites().map(line)).toEqual(['habit:H-1:عادة', 'task:task-1:مهمة', 'goal:G-00000001:الصحة الجسدية']),
    );
  });

  it('prunes nothing when the plan could not be read', async () => {
    await restoreFavorites();
    await toggleFavorite({ kind: 'goal', ref: 'G-99999999', title: 'هدف' });
    history.replaceState(null, '', '/goals');
    routeFetch(fetchMock, { goals: plan() }, { fail: 'network' });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(getFavorites().map((f) => f.ref)).toEqual(['G-99999999']);
  });
});

describe('the habits page and the favorites', () => {
  const WATER = habit('wake_water', 'شرب الماء');
  const OLD = habit('old', 'عادة قديمة', { active: false });

  it('drops a habit that is gone or archived, renames one that changed, leaves goals and tasks alone', async () => {
    await restoreFavorites();
    await toggleFavorite({ kind: 'habit', ref: 'gone', title: 'عادة حُذفت' });
    await toggleFavorite({ kind: 'habit', ref: 'old', title: 'عادة قديمة' });
    await toggleFavorite({ kind: 'habit', ref: 'wake_water', title: 'اسم قديم' });
    await toggleFavorite({ kind: 'goal', ref: 'G-00000001', title: 'هدف' });
    await toggleFavorite({ kind: 'task', ref: 'task-1', title: 'مهمة' });

    history.replaceState(null, '', '/habits');
    routeFetch(fetchMock, { habits: [WATER, OLD], today: todayOut([WATER]), logs: [], goals: plan() });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await screen.findByRole('radiogroup', { name: 'الحالة' });
    await vi.waitFor(() =>
      expect(getFavorites().map(line)).toEqual(['task:task-1:مهمة', 'goal:G-00000001:هدف', 'habit:wake_water:شرب الماء']),
    );
  });

  it('prunes nothing when the habits could not be read', async () => {
    await restoreFavorites();
    await toggleFavorite({ kind: 'habit', ref: 'gone', title: 'عادة' });
    history.replaceState(null, '', '/habits');
    routeFetch(fetchMock, { habits: [WATER], today: todayOut([WATER]), logs: [] }, { fail: 'network' });
    render(
      <LocationProvider>
        <HabitsPage />
      </LocationProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(getFavorites().map((f) => f.ref)).toEqual(['gone']);
  });
});
