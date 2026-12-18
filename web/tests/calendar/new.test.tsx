// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { alertMinutes, alertOptions, alertWords, zonedInstant } from '../../src/pages/calendar/alerts';
import { appointmentOf, NEW_WORDS } from '../../src/pages/calendar/NewSheet';
import { flush } from '../../src/sync/outbox';
import { saveTask } from '../../src/tasks/save-task';
import { item, json, useCalendarHarness } from '../helpers/calendar-fixtures';

// «جديد» on the calendar (V2-P10): «+», an hour of the day and `?new=event` open it on the selected day
// (and hour); an appointment is posted with the person's own clock; the calendar draws appointments.

const server = useCalendarHarness();

type Route = (url: URL, method: string, body: unknown) => Response | undefined | Promise<Response | undefined>;

/** The calendar server of the harness, with `route` answering first (a request it leaves to the
 *  calendar returns `undefined`). The outbox calls `fetch(path, init)`, the API client `fetch(Request)`. */
function serve(route: Route): void {
  const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? new URL(input, location.origin) : input instanceof URL ? input : new URL(input.url);
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const text = init?.body !== undefined ? String(init.body) : input instanceof Request ? await input.clone().text() : '';
      const answer = await route(url, method, text === '' ? undefined : JSON.parse(text));
      return answer ?? calendar(input instanceof Request ? input : new Request(url));
    }),
  );
}

/** The calendar server of the harness, plus `POST /v1/appointments` (its bodies are kept). */
function withAppointments(): unknown[] {
  const posted: unknown[] = [];
  const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      if (new URL(request.url).pathname === '/v1/appointments' && request.method === 'POST') {
        const body: unknown = await request.json();
        posted.push(body);
        return json({ ...(body as object), tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' }, 201);
      }
      return calendar(input);
    }),
  );
  return posted;
}

async function open(search: string): Promise<void> {
  history.replaceState(null, '', `/calendar${search}`);
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
}

const dialog = async (): Promise<HTMLElement> => screen.findByRole('dialog', { name: NEW_WORDS.title });
const value = (box: HTMLElement, label: string): string => (within(box).getByLabelText(label) as HTMLInputElement).value;

describe('calendar_new', () => {
  it('?new=event opens «جديد» as an appointment on today', async () => {
    await open('?view=week&new=event');
    const box = await dialog();
    expect(value(box, 'اليوم')).toBe('2026-11-10');
    expect(within(box).getByRole('radio', { name: 'موعد', checked: true })).toBeTruthy();
    expect(value(box, 'يبدأ')).toBe('09:00');
    expect(value(box, 'ينتهي')).toBe('10:00');
  });

  it('«+» opens «جديد» on the selected day', async () => {
    await open('?view=week&day=2026-11-12');
    fireEvent.click(await screen.findByRole('button', { name: 'جديد: موعد أو مهمة' }));
    expect(value(await dialog(), 'اليوم')).toBe('2026-11-12');
  });

  it('a click on an empty hour fills the day and the hour', async () => {
    await open('?view=week&day=2026-11-12');
    fireEvent.click(await screen.findByRole('button', { name: 'إضافة في 14:00' }));
    const box = await dialog();
    expect(value(box, 'اليوم')).toBe('2026-11-12');
    expect(value(box, 'يبدأ')).toBe('14:00');
    expect(value(box, 'ينتهي')).toBe('15:00');
  });

  it('saving posts the appointment on the person’s clock, then the calendar asks again', async () => {
    const posted = withAppointments();
    await open('?view=week&new=event&time=14:00');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: ' طبيب الأسنان ' } });
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: '30' } });
    const asked = server.requests.length;
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      title: 'طبيب الأسنان',
      starts_at: '2026-11-10T14:00:00+03:00',
      ends_at: '2026-11-10T15:00:00+03:00',
      all_day: false,
      alert_minutes: [30],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(server.requests.length).toBeGreaterThan(asked));
    expect(await screen.findByText('أُضيف الموعد: طبيب الأسنان')).toBeTruthy();
  });

  it('a saved task closes the sheet at once; once it is sent the calendar asks again and draws it', async () => {
    const sent: unknown[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    serve(async (url, method, body) => {
      if (url.pathname !== '/v1/events' || method !== 'POST') return undefined;
      sent.push(body);
      await held;
      server.items = [item({ kind: 'task', day: '2026-11-12', title: 'شراء هدية', source: 'gift', start: '18:00' })];
      return json({ accepted: 1, duplicates: 0 });
    });
    await open('?view=week&day=2026-11-12&new=task&time=18:00');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'شراء هدية' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(sent).toHaveLength(1)); // still out: the sheet did not wait for it
    release();
    await waitFor(() => expect((document.querySelector('[data-day="2026-11-12"]') as HTMLElement).textContent).toContain('شراء هدية'));
  });

  it('a task saved while an earlier send is out is still sent and drawn', async () => {
    const batches: unknown[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    serve(async (url, method, body) => {
      if (url.pathname !== '/v1/events' || method !== 'POST') return undefined;
      batches.push(body);
      if (batches.length === 1) await held;
      const events = (body as { events: { payload: { title?: string } }[] }).events;
      if (events.some((e) => e.payload.title === 'شراء هدية')) {
        server.items = [item({ kind: 'task', day: '2026-11-12', title: 'شراء هدية', source: 'gift' })];
      }
      return json({ accepted: events.length, duplicates: 0 });
    });
    await saveTask({ title: 'سابقة', note: null, due_day: '2026-11-11', goal_ref: null });
    const earlier = flush(); // reads the queue (the earlier task alone) and waits on the network
    await waitFor(() => expect(batches).toHaveLength(1));
    await open('?view=week&day=2026-11-12&new=task');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'شراء هدية' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release();
    await earlier;
    await waitFor(() => expect((document.querySelector('[data-day="2026-11-12"]') as HTMLElement).textContent).toContain('شراء هدية'));
  });

  it('a retry that finds the appointment saved as first sent says so, not that the new fields were saved', async () => {
    let stored: Record<string, unknown> | null = null;
    serve((url, method, body) => {
      if (url.pathname !== '/v1/appointments' || method !== 'POST') return undefined;
      const answer = (row: object): Response => json({ ...row, tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' }, 201);
      if (stored === null) {
        stored = body as Record<string, unknown>; // saved, but the reply is lost
        throw new TypeError('Failed to fetch');
      }
      return answer(stored);
    });
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByText(NEW_WORDS.lost)).toBeTruthy();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب الأسنان' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // V2-F10: and it names what was typed since and not saved
    expect(await screen.findByText(`${NEW_WORDS.savedEarlier}: طبيب؛ لم يُحفظ: العنوان`)).toBeTruthy();
    expect(screen.queryByText('أُضيف الموعد: طبيب الأسنان')).toBeNull();
  });

  it('a first save whose reply is written differently (Z instants, alerts reordered) says it was added', async () => {
    serve((url, method, body) => {
      if (url.pathname !== '/v1/appointments' || method !== 'POST') return undefined;
      const sent = body as { starts_at: string; ends_at: string; alert_minutes: number[] };
      const z = (iso: string): string => new Date(iso).toISOString();
      return json(
        { ...sent, starts_at: z(sent.starts_at), ends_at: z(sent.ends_at), alert_minutes: [...sent.alert_minutes].reverse(), tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' },
        201,
      );
    });
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    // V3-06: «قبل 10 دقائق» is no longer a ready choice; 15 stands in for it
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: '15' } });
    fireEvent.change(within(box).getByLabelText('التنبيه الثاني'), { target: { value: '60' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await screen.findByText('أُضيف الموعد: طبيب')).toBeTruthy();
    expect(screen.queryByText(`${NEW_WORDS.savedEarlier}: طبيب`)).toBeNull();
  });

  it('an all-day refusal says what an all-day appointment covers', async () => {
    serve((url, method) => {
      if (url.pathname !== '/v1/appointments' || method !== 'POST') return undefined;
      return json({ detail: 'طلب غير صالح', errors: [{ loc: ['body'], type: 'all_day_bounds' }] }, 422);
    });
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'سفر' } });
    fireEvent.click(within(box).getByRole('switch', { name: 'طوال اليوم' }));
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByText(NEW_WORDS.allDay)).toBeTruthy();
  });

  it('a save whose reply was lost is sent again with the same id', async () => {
    const ids: string[] = [];
    serve((url, method, body) => {
      if (url.pathname !== '/v1/appointments' || method !== 'POST') return undefined;
      ids.push((body as { id: string }).id);
      if (ids.length === 1) throw new TypeError('Failed to fetch');
      return json({ ...(body as object), tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' }, 201);
    });
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByText(NEW_WORDS.lost)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  });

  it.each([
    [409, { 'X-Yawmi-Error': 'appointment_limit' }, NEW_WORDS.full],
    [409, {}, NEW_WORDS.taken],
    [422, {}, NEW_WORDS.invalid],
    [500, {}, NEW_WORDS.lost],
  ])('a %i reply says what happened', async (status, headers, words) => {
    serve((url, method) => {
      if (url.pathname !== '/v1/appointments' || method !== 'POST') return undefined;
      return new Response(JSON.stringify({ detail: 'x' }), { status, headers: { 'Content-Type': 'application/json', ...headers } });
    });
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByText(words)).toBeTruthy();
  });

  it('an id the server holds as deleted is renewed before the next try', async () => {
    const ids: string[] = [];
    serve((url, method, body) => {
      if (url.pathname !== '/v1/appointments' || method !== 'POST') return undefined;
      ids.push((body as { id: string }).id);
      return ids.length === 1
        ? json({ detail: 'محذوف' }, 409)
        : json({ ...(body as object), tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' }, 201);
    });
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByText(NEW_WORDS.taken)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(ids[1]).not.toBe(ids[0]);
  });

  it('«حذف الموعد» asks first: «إلغاء» keeps it, «حذف الموعد» deletes it and the calendar asks again', async () => {
    const id = '0190f0f0-0000-7000-8000-000000000001';
    const deleted: string[] = [];
    server.items = [{ ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: id, status: 'open', start: '09:00' }), end: '10:00' }];
    serve((url, method) => {
      if (method !== 'DELETE') return undefined;
      deleted.push(url.pathname);
      server.items = [];
      return new Response(null, { status: 204 });
    });
    await open('?view=week');
    await screen.findByRole('table');
    const panel = within(document.querySelector('.cal-panel') as HTMLElement);
    fireEvent.click(await panel.findByRole('button', { name: 'حذف الموعد: طبيب' }));
    let ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    fireEvent.click(within(ask).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deleted).toEqual([]);
    fireEvent.click(panel.getByRole('button', { name: 'حذف الموعد: طبيب' }));
    ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    const asked = server.requests.length;
    fireEvent.click(within(ask).getByRole('button', { name: 'حذف الموعد' }));
    await waitFor(() => expect(deleted).toEqual([`/v1/appointments/${id}`]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(server.requests.length).toBeGreaterThan(asked));
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
  });

  it('a delete that fails says so in the question and keeps it open', async () => {
    server.items = [{ ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: 'a1', status: 'open', start: '09:00' }), end: '10:00' }];
    serve((_url, method) => (method === 'DELETE' ? json({ detail: 'خطأ' }, 500) : undefined));
    await open('?view=week');
    await screen.findByRole('table');
    const panel = within(document.querySelector('.cal-panel') as HTMLElement);
    fireEvent.click(await panel.findByRole('button', { name: 'حذف الموعد: طبيب' }));
    const ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    fireEvent.click(within(ask).getByRole('button', { name: 'حذف الموعد' }));
    expect(await within(ask).findByText(NEW_WORDS.deleteLost)).toBeTruthy();
  });

  it('a missing title is said and nothing is posted', async () => {
    const posted = withAppointments();
    await open('?view=week&new=event');
    const box = await dialog();
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByRole('alert')).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it('the week cell and the day panel draw an appointment with its time', async () => {
    server.items = [{ ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', status: 'open', start: '09:00' }), end: '10:00' }];
    await open('?view=week');
    await screen.findByRole('table');
    const cell = document.querySelector('[data-day="2026-11-10"]') as HTMLElement;
    expect(cell.textContent).toContain('09:00 طبيب');
    const panel = within(document.querySelector('.cal-panel') as HTMLElement);
    expect(panel.getByRole('heading', { name: /المواعيد/ })).toBeTruthy();
    expect(panel.getByText('09:00 – 10:00')).toBeTruthy();
  });
});

describe('appointment_of', () => {
  const typed = { title: 'سهرة', dayText: '2026-11-10', allDay: false, start: '23:00', end: '01:00', note: '', alerts: [] };

  it('an end before the start on the clock is on the next day', () => {
    expect(appointmentOf(typed, 'Asia/Riyadh', 'a1')).toMatchObject({ starts_at: '2026-11-10T23:00:00+03:00', ends_at: '2026-11-11T01:00:00+03:00' });
  });

  it('an all-day appointment runs from midnight to the next midnight of the zone', () => {
    expect(appointmentOf({ ...typed, allDay: true }, 'Asia/Riyadh', 'a1')).toMatchObject({ all_day: true, starts_at: '2026-11-10T00:00:00+03:00', ends_at: '2026-11-11T00:00:00+03:00' });
  });

  it('the offset is the zone’s on that day (daylight saving)', () => {
    expect(zonedInstant('2026-07-01', '09:00', 'America/Los_Angeles')).toBe('2026-07-01T09:00:00-07:00');
    expect(zonedInstant('2026-12-01', '09:00', 'America/Los_Angeles')).toBe('2026-12-01T09:00:00-08:00');
  });

  it('on the day the clocks fall back, 03:00 is already standard time', () => {
    expect(zonedInstant('2026-11-01', '03:00', 'America/Los_Angeles')).toBe('2026-11-01T03:00:00-08:00');
  });

  it('on the day the clocks spring forward, 09:00 is daylight time', () => {
    expect(zonedInstant('2026-03-08', '09:00', 'America/Los_Angeles')).toBe('2026-03-08T09:00:00-07:00');
  });

  it('a time the clock jumps over moves forward', () => {
    expect(zonedInstant('2026-03-08', '02:30', 'America/Los_Angeles')).toBe('2026-03-08T03:30:00-07:00');
    expect(zonedInstant('2026-09-06', '00:00', 'America/Santiago')).toBe('2026-09-06T01:00:00-03:00');
  });

  it('an all-day appointment runs from the first instant of its day to that of the next', () => {
    const cairo = { ...typed, dayText: '2026-04-23', allDay: true };
    expect(appointmentOf(cairo, 'Africa/Cairo', 'a1')).toMatchObject({ starts_at: '2026-04-23T00:00:00+02:00', ends_at: '2026-04-24T01:00:00+03:00' });
    expect(appointmentOf({ ...cairo, dayText: '2026-04-24' }, 'Africa/Cairo', 'a1')).toMatchObject({ starts_at: '2026-04-24T01:00:00+03:00', ends_at: '2026-04-25T00:00:00+03:00' });
    expect(appointmentOf({ ...typed, dayText: '2026-09-06', allDay: true }, 'America/Santiago', 'a1')).toMatchObject({ starts_at: '2026-09-06T01:00:00-03:00' });
  });

  it('the alerts reach four weeks, and a stored value off the list reads in Arabic', () => {
    expect(alertOptions(true).map((o) => o.label).slice(-3)).toEqual(['قبل أسبوع', 'قبل أسبوعين', 'قبل 4 أسابيع']);
    expect(alertOptions(true).at(-1)?.value).toBe('40320');
    expect(alertWords(7)).toBe('قبل 7 دقائق');
    expect(alertWords(25)).toBe('قبل 25 دقيقة');
    expect(alertWords(2)).toBe('قبل دقيقتين');
    expect(alertWords(180)).toBe('قبل 3 ساعات');
    expect(alertWords(4320)).toBe('قبل 3 أيام');
    expect(alertWords(30240)).toBe('قبل 3 أسابيع');
  });

  it('two alerts, the same one once, none for «بلا تنبيه»', () => {
    expect(alertMinutes('60', '0')).toEqual([60, 0]);
    expect(alertMinutes('15', '15')).toEqual([15]);
    expect(alertMinutes('', '')).toEqual([]);
  });
});
