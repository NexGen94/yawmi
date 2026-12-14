// @vitest-environment happy-dom
// «الخارطة» in the goals page (V2-P6): a tab of the view switch, written as ?view=timeline, that draws the roadmap.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import GoalsPage from '../../src/pages/goals/index';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { goals, NOON_RIYADH } from '../helpers/goals-fixtures';
import { routeFetch, STORY_HABITS, STORY_LOGS, todayOut } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  const rest = vi.fn();
  routeFetch(rest, { habits: STORY_HABITS, today: todayOut(), logs: STORY_LOGS, journal: [] }, {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL((input as Request).url);
      if (url.pathname === '/v1/goals') return json(goals());
      if (url.pathname === '/v1/settings') return json({ digits: 'latn', goal_columns: {} });
      return rest(input, init);
    }),
  );
});

afterEach(async () => {
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

async function open(url: string) {
  history.replaceState(null, '', url);
  render(
    <LocationProvider>
      <GoalsPage />
    </LocationProvider>,
  );
  await screen.findByRole('radiogroup', { name: 'العرض' });
}

describe('the roadmap tab', () => {
  it('is named «الخارطة» and writes ?view=timeline', async () => {
    await open('/goals?view=tree');
    fireEvent.click(screen.getByRole('radio', { name: 'الخارطة' }));
    await waitFor(() => expect(location.search).toContain('view=timeline'));
    expect(screen.getByRole('radio', { name: 'الخارطة' }).getAttribute('aria-checked')).toBe('true');
  });

  it('draws the roadmap, its scale switch and its table', async () => {
    await open('/goals?view=timeline&scale=quarter');
    expect(await screen.findByRole('region', { name: 'الخارطة، تمرَّر أفقياً' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'ربعي' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('table', { name: 'الخارطة جدولاً' })).toBeTruthy();
    expect(document.querySelectorAll('[data-goal]').length).toBe(13);
  });
});
