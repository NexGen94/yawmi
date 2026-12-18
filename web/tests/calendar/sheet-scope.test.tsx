// @vitest-environment happy-dom
// SEC-7 (the calendar's «جديد» and «تعديل الموعد» sheets): what is typed in a sheet is the person's it was opened
// for. After a change of person in this tab (a pairing, a confirmed switch: no `held`) nothing of it is POSTed or
// PATCHed under B, the `?new=event` sheet (opened by the address) closes as the others do, and a reply that comes
// back after the switch never tells B's page about A's appointment.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import CalendarPage from '../../src/pages/calendar';
import { EDIT_WORDS, NEW_WORDS } from '../../src/pages/calendar/NewSheet';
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
  note: '',
  alert_minutes: [],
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

/** The calendar of the harness and the appointments API around `STORED`; every appointments call is kept with its
 *  token, and the first call to `held` (`METHOD /v1/appointments…`, matched by prefix) waits for the test. */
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
      if (held !== undefined && `${request.method} ${path}`.startsWith(held) && !waited) {
        waited = true;
        return new Promise<Response>((resolve) => (hold = { release: resolve }));
      }
      if (request.method === 'GET') return json({ items: [STORED], next_cursor: null });
      const body = (await request.clone().json()) as object;
      return json({ ...STORED, ...body, updated_at: '2026-11-10T06:00:00Z' }, request.method === 'POST' ? 201 : 200);
    }),
  );
}
const writes = (): Call[] => calls.filter((c) => c.method !== 'GET');
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});
afterEach(() => {
  clearAccessToken();
});

async function open(query: string): Promise<void> {
  history.replaceState(null, '', `/calendar${query}`);
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  await screen.findByRole('table');
}
const panel = () => within(document.querySelector('.cal-panel') as HTMLElement);

/** `?new=event` with a title typed: the sheet and its «حفظ الموعد». */
async function newTyped(): Promise<{ box: HTMLElement; save: HTMLElement }> {
  await open('?view=week&new=event');
  const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
  fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'موعد أ' } });
  return { box, save: within(box).getByRole('button', { name: 'حفظ الموعد' }) };
}
/** A's appointment open in «تعديل الموعد» with a new title typed: the sheet and its «حفظ التعديل». */
async function editTyped(): Promise<{ box: HTMLElement; save: HTMLElement }> {
  await open('?view=week');
  fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
  const box = await screen.findByRole('dialog', { name: EDIT_WORDS.title });
  fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب الأسنان' } });
  return { box, save: within(box).getByRole('button', { name: EDIT_WORDS.save }) };
}

describe('«جديد» across a change of person', () => {
  it('the `?new=event` sheet closes on a switch in this tab, and nothing is POSTed', async () => {
    withServer();
    await newTyped();
    becomeB();
    await settle();
    expect(screen.queryByRole('dialog', { name: NEW_WORDS.title })).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('«حفظ الموعد» pressed in the same tick as the switch POSTs nothing under B', async () => {
    withServer();
    const { save } = await newTyped();
    becomeB();
    fireEvent.click(save);
    await settle();
    expect(writes()).toEqual([]);
    expect(screen.queryByText(/أُضيف الموعد: موعد أ/)).toBeNull();
  });

  it('a switch while the POST is out: it went under A, and B\'s page is told nothing of it', async () => {
    withServer('POST');
    const { save } = await newTyped();
    fireEvent.click(save);
    await vi.waitFor(() => expect(hold).not.toBeNull());
    becomeB();
    hold?.release(json({ ...STORED, id: '0190f0f0-0000-7000-8000-0000000000aa', title: 'موعد أ' }, 201));
    await settle();
    expect(writes()).toEqual([{ method: 'POST', path: '/v1/appointments', auth: A_AUTH }]);
    expect(screen.queryByText(/أُضيف الموعد: موعد أ/)).toBeNull();
  });

  it('control: with A in force the appointment is POSTed under A and said', async () => {
    withServer();
    const { save } = await newTyped();
    fireEvent.click(save);
    expect(await screen.findByText(/أُضيف الموعد: موعد أ/)).toBeTruthy();
    expect(writes()).toEqual([{ method: 'POST', path: '/v1/appointments', auth: A_AUTH }]);
  });
});

describe('«تعديل الموعد» across a change of person', () => {
  it('«حفظ التعديل» pressed in the same tick as the switch PATCHes nothing under B', async () => {
    withServer();
    const { save } = await editTyped();
    becomeB();
    fireEvent.click(save);
    await settle();
    expect(writes()).toEqual([]);
    expect(screen.queryByText(/حُفظ تعديل الموعد/)).toBeNull();
  });

  it('a switch while the PATCH is out: it went under A, and B\'s page is told nothing of it', async () => {
    withServer('PATCH');
    const { save } = await editTyped();
    fireEvent.click(save);
    await vi.waitFor(() => expect(hold).not.toBeNull());
    becomeB();
    hold?.release(json({ ...STORED, title: 'طبيب الأسنان' }));
    await settle();
    expect(writes()).toEqual([{ method: 'PATCH', path: `/v1/appointments/${ID}`, auth: A_AUTH }]);
    expect(screen.queryByText(/حُفظ تعديل الموعد/)).toBeNull();
  });

  it('a press on an appointment reads it with the person in force at the press, and a switch opens no sheet', async () => {
    withServer();
    await open('?view=week');
    fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
    // the switch comes in the same tick as the press, before the read is sent
    becomeB();
    await settle();
    expect(calls.filter((c) => c.method === 'GET')).toEqual([{ method: 'GET', path: '/v1/appointments', auth: A_AUTH }]);
    expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull();
  });
});
