// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { alertMinutes, zonedInstant } from '../../src/pages/calendar/alerts';
import { appointmentOf, NEW_WORDS } from '../../src/pages/calendar/NewSheet';
import { item, json, useCalendarHarness } from '../helpers/calendar-fixtures';

// «جديد» on the calendar (V2-P10): «+», an hour of the day and `?new=event` open it on the selected day
// (and hour); an appointment is posted with the person's own clock; the calendar draws appointments.

const server = useCalendarHarness();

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
    await screen.findByRole('grid');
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
    expect(appointmentOf(typed, 'Asia/Riyadh')).toMatchObject({ starts_at: '2026-11-10T23:00:00+03:00', ends_at: '2026-11-11T01:00:00+03:00' });
  });

  it('an all-day appointment runs from midnight to the next midnight of the zone', () => {
    expect(appointmentOf({ ...typed, allDay: true }, 'Asia/Riyadh')).toMatchObject({ all_day: true, starts_at: '2026-11-10T00:00:00+03:00', ends_at: '2026-11-11T00:00:00+03:00' });
  });

  it('the offset is the zone’s on that day (daylight saving)', () => {
    expect(zonedInstant('2026-07-01', '09:00', 'America/Los_Angeles')).toBe('2026-07-01T09:00:00-07:00');
    expect(zonedInstant('2026-12-01', '09:00', 'America/Los_Angeles')).toBe('2026-12-01T09:00:00-08:00');
  });

  it('two alerts, the same one once, none for «بلا تنبيه»', () => {
    expect(alertMinutes('60', '0')).toEqual([60, 0]);
    expect(alertMinutes('15', '15')).toEqual([15]);
    expect(alertMinutes('', '')).toEqual([]);
  });
});
