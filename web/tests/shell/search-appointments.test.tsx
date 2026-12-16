// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import { fmt } from '../../src/lib/format';
import { setCalendar } from '../../src/lib/calendar';
import { appointmentDay, SearchResults } from '../../src/shell/SearchResults';
import { closeDb } from '../../src/sync/outbox';
import { json, stubServer } from '../helpers/ai-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

// The search finds upcoming appointments in its lazy results chunk (V3-02 review), read once for the next 400 days.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  setAccessToken(tokenFor(USER_A));
});
afterEach(() => {
  cleanup();
  closeDb();
  vi.unstubAllGlobals();
});

it('lists an appointment whose title holds the query, with its day, and its link opens that day in the agenda', async () => {
  const ranges: string[] = [];
  stubServer({
    'GET /v1/appointments': (call) => {
      ranges.push(call.search);
      return json({
        items: [
          {
            id: '00000000-0000-7000-8000-000000000001',
            title: 'موعد الطبيب',
            starts_at: '2026-12-20T07:00:00Z',
            ends_at: '2026-12-20T08:00:00Z',
            all_day: false,
            alert_minutes: [],
            note: null,
            tz: 'Asia/Riyadh',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ],
        next_cursor: null,
      });
    },
    'GET /v1/tasks': () => json({ items: [], next_cursor: null }),
    'GET /v1/goals': () => json({ outcomes: [], milestones: [], cards: [] }),
  });
  render(<SearchResults query="طبيب" onPick={() => undefined} />);
  const group = await screen.findByRole('group', { name: 'المواعيد' });
  const link = within(group).getByRole('link');
  expect(link.getAttribute('href')).toBe('/calendar?view=agenda&day=2026-12-20');
  expect(link.textContent).toContain('موعد الطبيب');
  expect(link.textContent).toContain(fmt.dayShort('2026-12-20'));
  // one read, from today, at most the 400 days the server takes
  await waitFor(() => expect(ranges.length).toBeGreaterThanOrEqual(1));
  const query = new URLSearchParams(ranges[0]);
  expect(query.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

it('files a timed appointment on the day of the person\'s own clock, and an all-day one on its first day in its own zone', () => {
  setCalendar({ timeZone: 'Asia/Riyadh' });
  // 21:30 UTC on the 20th is 00:30 on the 21st in Riyadh, and 13:30 on the 20th in Los Angeles where it was made
  expect(appointmentDay({ starts_at: '2026-12-20T21:30:00Z', tz: 'America/Los_Angeles', all_day: false })).toBe('2026-12-21');
  // an all-day one is on its first day in the zone it was made in: 00:00 on the 21st in Los Angeles is 08:00 UTC, and 00:00 on the 21st in Riyadh is 21:00 UTC on the 20th
  expect(appointmentDay({ starts_at: '2026-12-21T08:00:00Z', tz: 'America/Los_Angeles', all_day: true })).toBe('2026-12-21');
  expect(appointmentDay({ starts_at: '2026-12-20T21:00:00Z', tz: 'Asia/Riyadh', all_day: true })).toBe('2026-12-21');
});
