// A stored appointment for the calendar's sheet (V2-F10): read it from the day it is drawn on (there is no
// read by id), and put a deleted one back for «تراجع». An appointment is the server's: nothing here goes
// through the outbox, and a failure is said, never retried on its own.

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { restoreBody } from './appointment-form';
import type { CalendarItem } from './data';

type AppointmentOut = components['schemas']['AppointmentOut'];

/** The `fetch` of a request tied to one person (`scopeFetch`), for a read or a write that is part of a longer action. */
type ScopedFetch = (request: Request) => Promise<Response>;

/** The appointment a calendar row stands for, from `GET /v1/appointments` for its day; `null` when it is
 *  gone, `undefined` when the server could not be asked. A delete reads it with its own `fetch`, the
 *  person's at its start (SEC-7): a token that names someone else reads nothing. */
export async function loadAppointment(item: CalendarItem, fetch?: ScopedFetch): Promise<AppointmentOut | null | undefined> {
  if (item.source_ref === null) return null;
  try {
    const { data, response } = await api.GET('/v1/appointments', {
      params: { query: { from: item.day, to: item.day, limit: 2000 } },
      ...(fetch ? { fetch } : {}),
    });
    if (!response.ok || data === undefined) return undefined;
    return data.items.find((a) => a.id === item.source_ref) ?? null;
  } catch {
    return undefined;
  }
}

/** What a restore came to: back, refused by the server (it said why: a 4xx), or not sent or not answered. */
export type Restored = 'back' | 'refused' | 'lost';

/** «تراجع» after a delete: the same appointment again under `id` (the server keeps a deleted id deleted).
 *  The caller makes `id` once per deleted copy, so a retry after a lost reply returns the row the first
 *  try saved instead of a second copy. A write the page may not send now (held) is `lost`. The caller
 *  passes the `fetch` of the person who deleted it (SEC-7), so the copy never goes into another account. */
export async function restoreAppointment(a: AppointmentOut, tz: string, id: string, fetch?: ScopedFetch): Promise<Restored> {
  try {
    const { response } = await api.POST('/v1/appointments', { body: restoreBody(a, tz, id), ...(fetch ? { fetch } : {}) });
    if (response.ok) return 'back';
    return response.status >= 400 && response.status < 500 ? 'refused' : 'lost';
  } catch {
    return 'lost';
  }
}
