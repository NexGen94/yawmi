// @vitest-environment happy-dom
// SEC-7 (the calendar's «حذف الموعد» and its «تراجع»): a delete is two requests (the appointment's day, read
// for the copy «تراجع» puts back, then the DELETE), and «تراجع» is a third, later one. A change of person in
// this tab (a pairing, a confirmed switch: no `held`) while they are out must not delete under B, must not
// offer B the last person's appointment back, and «تراجع» must never POST A's appointment into B's account.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import CalendarPage from '../../src/pages/calendar';
import { EDIT_WORDS } from '../../src/pages/calendar/NewSheet';
import { setCurrentUser } from '../../src/sync/scope';
import { item, json, useCalendarHarness } from '../helpers/calendar-fixtures';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

const server = useCalendarHarness();

const ID = '0190f0f0-0000-7000-8000-000000000001';
const STORED = {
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
const A_AUTH = `Bearer ${tokenFor(USER_A)}`;

interface Call {
  method: string;
  path: string;
  auth: string | null;
}
let calls: Call[];
let hold: { release: (res: Response) => void } | null;

/** The calendar of the harness, plus the appointments API around `STORED`. Every appointments call is kept
 *  with its token; the first call to `held` (`METHOD path`) waits until the test releases it. */
function withServer(held?: string): void {
  calls = [];
  hold = null;
  server.items = [{ ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: ID, status: 'open', start: '09:00' }), end: '10:00' }];
  const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
  let waited = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url).pathname;
      if (!path.startsWith('/v1/appointments')) return calendar(request);
      const auth = new Headers(init?.headers).get('Authorization') ?? request.headers.get('Authorization');
      calls.push({ method: request.method, path, auth });
      if (`${request.method} ${path}` === held && !waited) {
        waited = true;
        return new Promise<Response>((resolve) => (hold = { release: resolve }));
      }
      if (request.method === 'GET') return json({ items: [STORED], next_cursor: null });
      // B's account has no such appointment
      if (request.method === 'DELETE') return new Response(null, { status: auth === A_AUTH ? 204 : 404 });
      const body = (await request.clone().json()) as object;
      return json({ ...body, tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' }, 201);
    }),
  );
}
const writes = (): Call[] => calls.filter((c) => c.method !== 'GET');

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});
afterEach(() => {
  clearAccessToken();
});

async function open(): Promise<void> {
  history.replaceState(null, '', '/calendar?view=week');
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  await screen.findByRole('table');
}
const panel = () => within(document.querySelector('.cal-panel') as HTMLElement);
const question = () => screen.queryByRole('dialog', { name: 'حذف الموعد؟' });

/** Presses the row's «حذف» (which reads the appointment first) and the question's «حذف الموعد». */
async function deleteFromRow(): Promise<void> {
  fireEvent.click(await panel().findByRole('button', { name: 'حذف الموعد: طبيب' }));
  const ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
  fireEvent.click(within(ask).getByRole('button', { name: 'حذف الموعد' }));
}
/** Lets the held request be reached, runs `change`, then answers it. */
async function holdThen(change: () => void, answer: Response): Promise<void> {
  await vi.waitFor(() => expect(hold).not.toBeNull());
  change();
  hold?.release(answer);
}
/** Nothing of the last person's appointment is said or offered back. */
function nothingOfA(): void {
  expect(screen.queryByText(/حُذف الموعد: طبيب/)).toBeNull();
  expect(screen.queryByText(`${EDIT_WORDS.restored}: طبيب`)).toBeNull();
  expect(screen.queryByRole('button', { name: EDIT_WORDS.undo })).toBeNull();
}

describe('a delete whose person changes while it is out', () => {
  it('a switch in this tab while the appointment is read sends no DELETE, and offers nothing back', async () => {
    withServer('GET /v1/appointments');
    await open();
    await deleteFromRow();
    await holdThen(becomeB, json({ items: [STORED], next_cursor: null }));

    await waitFor(() => expect(question()).toBeNull());
    expect(writes()).toEqual([]);
    nothingOfA();
  });

  it('a switch in this tab while the DELETE is out says nothing of it, and offers no «تراجع»', async () => {
    withServer(`DELETE /v1/appointments/${ID}`);
    await open();
    await deleteFromRow();
    await holdThen(becomeB, new Response(null, { status: 204 }));

    await waitFor(() => expect(question()).toBeNull());
    expect(writes()).toEqual([{ method: 'DELETE', path: `/v1/appointments/${ID}`, auth: A_AUTH }]);
    nothingOfA();
  });

  it('control: with A in force the read and the DELETE go under A, and «تراجع» is offered', async () => {
    withServer();
    await open();
    await deleteFromRow();

    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    expect(screen.getByRole('button', { name: EDIT_WORDS.undo })).toBeTruthy();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'DELETE']);
    expect(calls.every((c) => c.auth === A_AUTH)).toBe(true);
  });
});

describe('a question left open across a change of person', () => {
  it('the question of the last person’s appointment closes at the switch, so B deletes nothing and is offered nothing', async () => {
    withServer();
    await open();
    fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
    const box = await screen.findByRole('dialog', { name: EDIT_WORDS.title });
    fireEvent.click(within(box).getByRole('button', { name: EDIT_WORDS.delete }));
    const confirm = within(await screen.findByRole('dialog', { name: 'حذف الموعد؟' })).getByRole('button', { name: 'حذف الموعد' });
    becomeB();
    fireEvent.click(confirm);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const undo = screen.queryByRole('button', { name: EDIT_WORDS.undo });
    if (undo) fireEvent.click(undo);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(question()).toBeNull();
    expect(writes()).toEqual([]);
    nothingOfA();
  });
});

describe('opening an appointment across a change of person', () => {
  it('a switch in this tab while the appointment is read opens no sheet with the last person’s appointment', async () => {
    withServer('GET /v1/appointments');
    await open();
    fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
    await holdThen(becomeB, json({ items: [STORED], next_cursor: null }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull();
    expect(screen.queryByDisplayValue('الملف الأزرق')).toBeNull();
  });
});

describe('«تراجع» after a change of person', () => {
  it('a press on the last person’s «تراجع» after a switch in this tab POSTs nothing', async () => {
    withServer();
    await open();
    await deleteFromRow();
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    const undo = screen.getByRole('button', { name: EDIT_WORDS.undo });
    becomeB();
    fireEvent.click(undo);
    // a restore, had one gone out, would have been answered by now
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(writes().filter((c) => c.method === 'POST')).toEqual([]);
    nothingOfA();
  });

  it('a switch in this tab while the restore is out says nothing of it, and does not offer it again', async () => {
    withServer('POST /v1/appointments');
    await open();
    await deleteFromRow();
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EDIT_WORDS.undo }));
    await holdThen(becomeB, json({ ...STORED, id: 'x' }, 201));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(writes().filter((c) => c.method === 'POST').map((c) => c.auth)).toEqual([A_AUTH]);
    nothingOfA();
  });
});
