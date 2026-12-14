// The form of an appointment, pure (V2-P10, V2-F10): what the sheet's fields say as the server takes it
// (a new appointment, or the fields of a stored one that changed), and the other way round (a stored
// appointment as the fields that show it). The sheet and its tests read it.

import type { components } from '../../api/schema';
import { isoAt, isTime, timedSpan, zonedInstant } from './alerts';
import { addDays, parseDay } from './model';

type AppointmentIn = components['schemas']['AppointmentIn'];
type AppointmentOut = components['schemas']['AppointmentOut'];
export type AppointmentPatch = components['schemas']['AppointmentPatch'];

export const APPOINTMENT_TITLE_MAX = 120;

/** What the sheet refuses before anything is sent. */
export const FORM_WORDS = {
  noTitle: 'العنوان فارغ: كلمة أو كلمتان تكفيان.',
  longTitle: `العنوان أطول من ${APPOINTMENT_TITLE_MAX} حرفاً.`,
  noDay: 'التاريخ غير مكتمل: الصيغة سنة-شهر-يوم، مثل 2026-12-08.',
  noTime: 'الوقت غير مكتمل: الصيغة ساعة:دقيقة، مثل 09:30.',
  savedEarlier: 'الموعد محفوظ من محاولة سابقة كما أُرسل أول مرة، دون التعديلات الأخيرة',
} as const;

/** The fields of the sheet, as typed. */
export interface Typed {
  title: string;
  dayText: string;
  allDay: boolean;
  start: string;
  end: string;
  note: string;
  alerts: number[];
  /** A stored timed appointment longer than a day: how many local days its end is after its start. The
   *  end stays that many days after the day typed, so editing never shortens it to under a day. */
  endDays?: number;
}

const DAY_MS = 86_400_000;

/** The appointment the form describes, or the sentence that says what is missing. An end at or before the
 *  start on the clock is on the next day (23:00 to 01:00 crosses midnight), and a time the clock jumps
 *  over moves forward with the end keeping its duration (`timedSpan`); an all-day one runs from the
 *  first instant of its day to that of the next in the person's zone. `days`: how many days an all-day
 *  one covers (one from the sheet; a stored one moved keeps its own). */
export function appointmentOf(t: Typed, tz: string, id: string, days = 1): AppointmentIn | string {
  const title = t.title.trim();
  if (title === '') return FORM_WORDS.noTitle;
  if ([...title].length > APPOINTMENT_TITLE_MAX) return FORM_WORDS.longTitle;
  const day = parseDay(t.dayText);
  if (day === undefined) return FORM_WORDS.noDay;
  const note = t.note.trim() === '' ? null : t.note.trim();
  const base = { id, title, note, alert_minutes: t.alerts };
  if (t.allDay) {
    return { ...base, all_day: true, starts_at: zonedInstant(day, '00:00', tz), ends_at: zonedInstant(addDays(day, days), '00:00', tz) };
  }
  if (!isTime(t.start) || !isTime(t.end)) return FORM_WORDS.noTime;
  if (t.endDays !== undefined && t.endDays > 0) {
    return { ...base, all_day: false, starts_at: zonedInstant(day, t.start, tz), ends_at: zonedInstant(addDays(day, t.endDays), t.end, tz) };
  }
  const span = timedSpan(day, t.start, t.end, tz);
  return { ...base, all_day: false, starts_at: span.starts, ends_at: span.ends };
}

/** The local day and clock of an instant in `tz`: `['2026-11-12', '09:00']`. */
function localOf(iso: string, tz: string): [string, string] {
  const shown = isoAt(Date.parse(iso), tz);
  return [shown.slice(0, 10), shown.slice(11, 16)];
}

/** How many local days an all-day appointment covers, in its own zone. */
function allDayCount(a: AppointmentOut): number {
  const [first] = localOf(a.starts_at, a.tz);
  const [after] = localOf(a.ends_at, a.tz);
  return Math.max(1, Math.round((Date.parse(`${after}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS));
}

/** A stored appointment as the sheet's fields: a timed one on the person's clock (as the calendar draws
 *  it), an all-day one from its first day in its own zone (`tz`), as the calendar draws that too. */
export function typedOf(a: AppointmentOut, tz: string): Typed {
  const common = { title: a.title, note: a.note ?? '', alerts: [...a.alert_minutes] };
  if (a.all_day) {
    const [day] = localOf(a.starts_at, a.tz);
    return { ...common, dayText: day, allDay: true, start: '09:00', end: '10:00' };
  }
  const [day, start] = localOf(a.starts_at, tz);
  const [endDay, end] = localOf(a.ends_at, tz);
  const typed = { ...common, dayText: day, allDay: false, start, end };
  if (Date.parse(a.ends_at) - Date.parse(a.starts_at) <= DAY_MS) return typed;
  return { ...typed, endDays: Math.round((Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS) };
}

const sameSet = (a: readonly number[], b: readonly number[]): boolean => {
  const x = [...a].sort((m, n) => m - n);
  const y = [...b].sort((m, n) => m - n);
  return x.length === y.length && x.every((m, i) => m === y[i]);
};

const whenOf = (t: Typed): string => [t.dayText, t.allDay, t.allDay ? '' : t.start, t.allDay ? '' : t.end].join('|');

/** The fields of a stored appointment that the sheet changed, as `PATCH` takes them; `null` when nothing
 *  changed, or the sentence that says what is missing. The span is sent only when a time field changed
 *  (`first` is what the sheet opened with): resending it moves the appointment into the person's current
 *  zone and checks it again, so a new title alone never touches it. An all-day appointment of several
 *  days that moves keeps its number of days. */
export function patchOf(stored: AppointmentOut, first: Typed, now: Typed, tz: string): AppointmentPatch | string | null {
  const days = stored.all_day && now.allDay ? allDayCount(stored) : 1;
  const body = appointmentOf(now, tz, stored.id, days);
  if (typeof body === 'string') return body;
  const patch: AppointmentPatch = {};
  if (body.title !== stored.title) patch.title = body.title;
  if ((body.note ?? null) !== stored.note) patch.note = body.note ?? null;
  if (!sameSet(body.alert_minutes ?? [], stored.alert_minutes)) patch.alert_minutes = body.alert_minutes ?? [];
  if (whenOf(now) !== whenOf(first)) Object.assign(patch, { starts_at: body.starts_at, ends_at: body.ends_at, all_day: body.all_day ?? false });
  return Object.keys(patch).length === 0 ? null : patch;
}

/** A deleted appointment sent again under `id` («تراجع»). A timed one keeps its instants; an all-day one
 *  keeps its days, read in the zone it was saved in, and gets their bounds in the person's zone now (the
 *  server checks an all-day appointment's midnights in the current zone). */
export function restoreBody(a: AppointmentOut, tz: string, id: string): AppointmentIn {
  const body = { id, title: a.title, note: a.note, alert_minutes: a.alert_minutes, all_day: a.all_day };
  if (!a.all_day) return { ...body, starts_at: a.starts_at, ends_at: a.ends_at };
  const [first] = localOf(a.starts_at, a.tz);
  return { ...body, starts_at: zonedInstant(first, '00:00', tz), ends_at: zonedInstant(addDays(first, allDayCount(a)), '00:00', tz) };
}

/** The fields in which a stored appointment differs from the one sent (instants compared as instants,
 *  alerts as a set), by their names in the sheet. Empty when it is the one sent. */
export function differences(stored: AppointmentOut, sent: AppointmentIn): string[] {
  const out: string[] = [];
  if (stored.title !== sent.title) out.push('العنوان');
  const sameTime =
    stored.all_day === (sent.all_day ?? false) && Date.parse(stored.starts_at) === Date.parse(sent.starts_at) && Date.parse(stored.ends_at) === Date.parse(sent.ends_at);
  if (!sameTime) out.push('الوقت');
  if (stored.note !== (sent.note ?? null)) out.push('الملاحظة');
  if (!sameSet(stored.alert_minutes, sent.alert_minutes ?? [])) out.push('التنبيه');
  return out;
}

/** «…: طبيب؛ لم يُحفظ: العنوان والوقت»: a retry found the appointment saved as first sent, and these
 *  fields as typed since were not saved. */
export function savedEarlierWords(title: string, fields: readonly string[]): string {
  const head = `${FORM_WORDS.savedEarlier}: ${title}`;
  return fields.length === 0 ? head : `${head}؛ لم يُحفظ: ${fields.join(' و')}`;
}
