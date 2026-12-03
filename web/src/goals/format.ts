// Small text helpers the goals views share. A value that is not there is a dash, never 0 or NaN.

import { dayKey } from '../domain/days';
import type { Day } from '../domain/types';
import { getTimeZone } from '../lib/calendar';
import { dayWithHijri } from '../habits/dates';
import { fmt } from '../lib/format';

export const DASH = '—';

/** A ratio as a percentage, or a dash when there is none. */
export function pctOrDash(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? DASH : fmt.pct(value);
}

/** An edit time (an instant) as a day in the person's own zone, in words. */
export function editedDay(iso: string): string {
  return dayWithHijri(dayKey(iso, getTimeZone()) as Day);
}

/** The fields a change can name, as the server names them (`yawmi/goals/local_store.py`), in the words
 *  the goal pages already use. */
export const FIELD_LABELS: Record<string, string> = {
  done: 'الإنجاز',
  due_date: 'الموعد',
  evidence: 'الدليل',
  status: 'الحالة',
  title: 'العنوان',
  description: 'الوصف',
  track: 'المسار',
  target_date: 'الموعد المستهدف',
  acceptance: 'معيار القبول',
  domain: 'المجال',
  position: 'الترتيب',
  next_step: 'الخطوة التالية',
  why: 'السبب',
  outcome_codes: 'المخرجات',
  criterion: 'المعيار',
  outcome_code: 'المخرج',
  cycle_no: 'الدورة',
  card_page_ids: 'البطاقات',
};

export const fieldLabel = (field: string): string => FIELD_LABELS[field] ?? field;
