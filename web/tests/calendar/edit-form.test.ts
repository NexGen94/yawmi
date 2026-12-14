import { describe, expect, it } from 'vitest';

import { customMinutes, ALERT_INVALID } from '../../src/pages/calendar/alerts';
import { differences, patchOf, savedEarlierWords, typedOf } from '../../src/pages/calendar/appointment-form';
import type { components } from '../../src/api/schema';
import { NEW_WORDS } from '../../src/pages/calendar/NewSheet';

type AppointmentOut = components['schemas']['AppointmentOut'];

const stored = (extra: Partial<AppointmentOut> = {}): AppointmentOut => ({
  id: 'a1',
  title: 'طبيب',
  starts_at: '2026-11-12T06:00:00Z',
  ends_at: '2026-11-12T07:00:00Z',
  all_day: false,
  tz: 'Asia/Riyadh',
  note: null,
  alert_minutes: [30],
  created_at: '2026-11-10T06:00:00Z',
  updated_at: '2026-11-10T06:00:00Z',
  ...extra,
});

describe('typed_of', () => {
  it('a timed appointment reads in the person’s zone', () => {
    expect(typedOf(stored(), 'Asia/Riyadh')).toMatchObject({ title: 'طبيب', dayText: '2026-11-12', allDay: false, start: '09:00', end: '10:00', note: '', alerts: [30] });
  });

  it('an all-day appointment reads its first day in its own zone', () => {
    const trip = stored({ all_day: true, starts_at: '2026-11-11T21:00:00Z', ends_at: '2026-11-13T21:00:00Z', note: 'جواز السفر' });
    expect(typedOf(trip, 'UTC')).toMatchObject({ dayText: '2026-11-12', allDay: true, note: 'جواز السفر' });
  });
});

describe('patch_of', () => {
  const tz = 'Asia/Riyadh';
  it('nothing changed is nothing to send', () => {
    const t = typedOf(stored(), tz);
    expect(patchOf(stored(), t, t, tz)).toBeNull();
  });

  it('a new title alone sends the title alone: the span (and so its zone) is never resent', () => {
    const t = typedOf(stored(), tz);
    expect(patchOf(stored(), t, { ...t, title: ' طبيب الأسنان ' }, tz)).toEqual({ title: 'طبيب الأسنان' });
  });

  it('a cleared note is null, and the alerts are compared as a set', () => {
    const s = stored({ note: 'ملف', alert_minutes: [30, 0] });
    const t = typedOf(s, tz);
    expect(patchOf(s, t, { ...t, note: '  ', alerts: [0, 30] }, tz)).toEqual({ note: null });
    expect(patchOf(s, t, { ...t, alerts: [60] }, tz)).toEqual({ alert_minutes: [60] });
  });

  it('a new time sends the span, read on the person’s clock', () => {
    const t = typedOf(stored(), tz);
    expect(patchOf(stored(), t, { ...t, start: '14:00', end: '15:30' }, tz)).toEqual({
      starts_at: '2026-11-12T14:00:00+03:00',
      ends_at: '2026-11-12T15:30:00+03:00',
      all_day: false,
    });
  });

  it('an all-day appointment of three days moved to another day keeps its three days', () => {
    const trip = stored({ all_day: true, starts_at: '2026-11-11T21:00:00Z', ends_at: '2026-11-14T21:00:00Z' });
    const t = typedOf(trip, tz);
    expect(patchOf(trip, t, { ...t, dayText: '2026-11-20' }, tz)).toEqual({
      starts_at: '2026-11-20T00:00:00+03:00',
      ends_at: '2026-11-23T00:00:00+03:00',
      all_day: true,
    });
  });

  it('what the sheet refuses is said, not sent', () => {
    const t = typedOf(stored(), tz);
    expect(patchOf(stored(), t, { ...t, title: '' }, tz)).toBe(NEW_WORDS.noTitle);
  });
});

describe('a resent create that found an older copy', () => {
  it('names the fields that were not saved', () => {
    const sent = { id: 'a1', title: 'طبيب الأسنان', starts_at: '2026-11-12T10:00:00+03:00', ends_at: '2026-11-12T11:00:00+03:00', all_day: false, note: 'ملف', alert_minutes: [30] };
    expect(differences(stored(), sent)).toEqual(['العنوان', 'الوقت', 'الملاحظة']);
    expect(savedEarlierWords('طبيب', ['العنوان', 'الوقت'])).toBe(`${NEW_WORDS.savedEarlier}: طبيب؛ لم يُحفظ: العنوان والوقت`);
    expect(savedEarlierWords('طبيب', ['العنوان', 'الوقت', 'التنبيه'])).toBe(`${NEW_WORDS.savedEarlier}: طبيب؛ لم يُحفظ: العنوان والوقت والتنبيه`);
  });
});

describe('a custom alert', () => {
  it('is a whole number of a unit, up to four weeks', () => {
    expect(customMinutes('3', 'hour')).toBe('180');
    expect(customMinutes('45', 'minute')).toBe('45');
    expect(customMinutes('4', 'week')).toBe('40320');
    expect(customMinutes('28', 'day')).toBe('40320');
    for (const bad of ['', '0', '-1', '1.5', 'abc', '29']) expect(customMinutes(bad, 'day')).toBe(ALERT_INVALID);
    expect(customMinutes('40321', 'minute')).toBe(ALERT_INVALID);
  });
});

describe('the words of the limit', () => {
  it('do not send the person to a panel the agenda does not show', () => {
    expect(NEW_WORDS.full).not.toContain('لوحة اليوم');
    expect(NEW_WORDS.full).toContain('50');
  });
});
