// The calendar's SEC-7 tests share one appointment of A's and the appointments API around it: every call is kept with
// the token it carried, B's account holds no such appointment, and one call may be held until the test answers it.
import { render, screen, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { expect, vi } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { type Harness, item, json } from './calendar-fixtures';
import { A_AUTH, holdOnce, type Hold, type Sent, sentOf } from './scope-switch';

export { A_AUTH };

export const ID = '0190f0f0-0000-7000-8000-000000000001';
export const STORED = {
  id: ID,
  title: 'طبيب',
  starts_at: '2026-11-10T09:00:00+03:00',
  ends_at: '2026-11-10T10:00:00+03:00',
  all_day: false,
  tz: 'Asia/Riyadh',
  note: 'الملف الأزرق',
  alert_minutes: [30],
  created_at: '2026-11-01T06:00:00Z',
  updated_at: '2026-11-01T06:00:00Z',
};

const state: { calls: Sent[]; hold: Hold<Response> } = { calls: [], hold: holdOnce() };
/** The appointments calls the page made, in order. */
export const calls = (): Sent[] => state.calls;
/** The calls that write. */
export const writes = (): Sent[] => state.calls.filter((c) => c.method !== 'GET');

/** The harness's calendar with `STORED` on its day, and the appointments API. The first call whose `METHOD path`
 *  starts with `held` waits until `holdThen` answers it. */
export function withServer(server: Harness, held?: string): void {
  state.calls = [];
  state.hold = holdOnce();
  server.items = [{ ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: ID, status: 'open', start: '09:00' }), end: '10:00' }];
  const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
  let waited = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const { request, sent } = sentOf(input, init);
      if (!sent.path.startsWith('/v1/appointments')) return calendar(request);
      state.calls.push(sent);
      if (held !== undefined && !waited && `${sent.method} ${sent.path}`.startsWith(held)) {
        waited = true;
        return state.hold.wait();
      }
      if (sent.method === 'GET') return json({ items: [STORED], next_cursor: null });
      // B's account has no such appointment
      if (sent.method === 'DELETE') return new Response(null, { status: sent.auth === A_AUTH ? 204 : 404 });
      const body = (await request.clone().json()) as object;
      return json({ ...STORED, ...body, updated_at: '2026-11-10T06:00:00Z' }, sent.method === 'POST' ? 201 : 200);
    }),
  );
}

/** Lets the held call be reached, runs `change`, then answers it with `answer`. */
export async function holdThen(change: () => void, answer: Response): Promise<void> {
  await vi.waitFor(() => expect(state.hold.reached()).toBe(true));
  change();
  state.hold.release(answer);
}

/** The calendar at `query`, once its grid is drawn. */
export async function openCalendar(query = '?view=week'): Promise<void> {
  history.replaceState(null, '', `/calendar${query}`);
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  await screen.findByRole('table');
}

/** The day panel beside the grid. */
export const panel = () => within(document.querySelector('.cal-panel') as HTMLElement);
