import { describe, expect, it } from 'vitest';

import { timedSpan } from '../../src/pages/calendar/alerts';
import { appointmentOf } from '../../src/pages/calendar/NewSheet';

// V2-F10: a start the clock jumps over (00:00 to 01:00 in Cairo on 2026-04-24 and in Santiago on
// 2026-09-06) moves forward; the end keeps the duration typed, so it is never at or before the start.

const typed = (dayText: string, start: string, end: string) => ({ title: 'طبيب', dayText, allDay: false, start, end, note: '', alerts: [] });
const minutes = (a: { starts_at: string; ends_at: string }): number => (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000;

describe('a start inside the jump of the clock', () => {
  it.each([
    ['Africa/Cairo', '2026-04-24', '00:30', '01:15', '2026-04-24T01:30:00+03:00', '2026-04-24T02:15:00+03:00', 45],
    ['Africa/Cairo', '2026-04-24', '00:00', '01:00', '2026-04-24T01:00:00+03:00', '2026-04-24T02:00:00+03:00', 60],
    ['America/Santiago', '2026-09-06', '00:30', '01:15', '2026-09-06T01:30:00-03:00', '2026-09-06T02:15:00-03:00', 45],
    ['America/Santiago', '2026-09-06', '00:00', '01:00', '2026-09-06T01:00:00-03:00', '2026-09-06T02:00:00-03:00', 60],
  ])('%s %s %s–%s keeps its duration after the jump', (tz, day, start, end, starts, ends, length) => {
    const out = appointmentOf(typed(day, start, end), tz, 'a1');
    expect(out).toMatchObject({ starts_at: starts, ends_at: ends });
    expect(minutes(out as { starts_at: string; ends_at: string })).toBe(length);
  });

  it('an end that falls in the jump moves forward too, and the span stays positive', () => {
    const out = appointmentOf(typed('2026-04-23', '23:30', '00:30'), 'Africa/Cairo', 'a1') as { starts_at: string; ends_at: string };
    expect(out).toMatchObject({ starts_at: '2026-04-23T23:30:00+02:00', ends_at: '2026-04-24T01:30:00+03:00' });
    expect(minutes(out)).toBe(60);
  });

  it('the span says where the times land and whether the end is on the next day', () => {
    expect(timedSpan('2026-04-24', '00:30', '01:15', 'Africa/Cairo')).toMatchObject({ shownStart: '01:30', shownEnd: '02:15', moved: true, nextDay: false });
    expect(timedSpan('2026-11-10', '23:00', '01:00', 'Asia/Riyadh')).toMatchObject({ shownStart: '23:00', shownEnd: '01:00', moved: false, nextDay: true });
    expect(timedSpan('2026-11-10', '09:00', '10:00', 'Asia/Riyadh')).toMatchObject({ moved: false, nextDay: false });
  });
});
