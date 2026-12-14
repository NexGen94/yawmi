// A stored appointment for the calendar's sheet (V2-F10): read it from the day it is drawn on (there is no
// read by id), and put a deleted one back for «تراجع». An appointment is the server's: nothing here goes
// through the outbox, and a failure is said, never retried on its own.

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { uuidv7 } from '../../domain/uuidv7';
import type { CalendarItem } from './data';

type AppointmentOut = components['schemas']['AppointmentOut'];

/** The appointment a calendar row stands for, from `GET /v1/appointments` for its day; `null` when it is
 *  gone, `undefined` when the server could not be asked. */
export async function loadAppointment(item: CalendarItem): Promise<AppointmentOut | null | undefined> {
  if (item.source_ref === null) return null;
  try {
    const { data, response } = await api.GET('/v1/appointments', { params: { query: { from: item.day, to: item.day, limit: 2000 } } });
    if (!response.ok || data === undefined) return undefined;
    return data.items.find((a) => a.id === item.source_ref) ?? null;
  } catch {
    return undefined;
  }
}

/** «تراجع» after a delete: the same appointment again, under a new id (the server keeps a deleted id
 *  deleted). True when it is back. */
export async function restoreAppointment(a: AppointmentOut): Promise<boolean> {
  try {
    const { response } = await api.POST('/v1/appointments', {
      body: { id: uuidv7(), title: a.title, starts_at: a.starts_at, ends_at: a.ends_at, all_day: a.all_day, note: a.note, alert_minutes: a.alert_minutes },
    });
    return response.ok;
  } catch {
    return false;
  }
}
