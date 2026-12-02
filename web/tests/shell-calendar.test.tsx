// @vitest-environment happy-dom
// W4 fix round 1: the calendar of the person is put in force when the app starts, not only when a page
// that happens to read the settings is open. A cold start on a page that never reads them (the habits,
// the goals, the journal timeline) must still compute the day, and stamp a queued event, in the zone
// of the person, and not in the default one.
import 'fake-indexeddb/auto';

import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import { getCalendar, resetCalendar } from '../src/lib/calendar';
import { clearOutbox, closeDb, enqueue, listPending } from '../src/sync/outbox';
import { routeFetch } from './helpers/today-fixtures';

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  resetCalendar();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  cleanup();
  resetCalendar();
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe('the calendar at the start of the app (W4)', () => {
  it('is in force on /habits with nothing saved, and a queued event carries the zone of the person', async () => {
    routeFetch(fetchMock, { settings: { time_zone: 'America/Los_Angeles', week_start: 'mon' } });
    history.replaceState(null, '', '/habits');
    expect(getCalendar()).toEqual({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });

    render(<App />);
    await waitFor(() => expect(getCalendar()).toEqual({ timeZone: 'America/Los_Angeles', weekStart: 'mon' }));

    await enqueue('app_opened', {}, new Date('2026-11-10T22:00:00Z'));
    const [event] = await listPending();
    expect(event?.tz).toBe('America/Los_Angeles');
  });

  it('shares one reading with a page that reads the settings itself: the start makes one request', async () => {
    routeFetch(fetchMock, { settings: { time_zone: 'America/Los_Angeles', week_start: 'mon' } });
    history.replaceState(null, '', '/breath');
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(getCalendar().timeZone).toBe('America/Los_Angeles'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const asked = fetchMock.mock.calls.map(([request]) => new URL((request as Request).url).pathname);
    expect(asked.filter((path) => path === '/v1/settings')).toHaveLength(1);
  });

  it('does not read the settings on the sign-in pages, where there is no session', async () => {
    routeFetch(fetchMock, { settings: { time_zone: 'America/Los_Angeles', week_start: 'mon' } });
    history.replaceState(null, '', '/login');
    render(<App />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const asked = fetchMock.mock.calls.map(([request]) => new URL((request as Request).url).pathname);
    expect(asked).not.toContain('/v1/settings');
    expect(getCalendar().timeZone).toBe('Asia/Riyadh');
  });
});
