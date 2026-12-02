import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  eventDay,
  getCalendar,
  hourAtMs,
  msToLocalMidnight,
  offsetMsAt,
  resetCalendar,
  setCalendar,
  subscribeCalendar,
  userToday,
} from '../../src/lib/calendar';
import { dayAtMs } from '../../src/domain/days';
import { onDayChange } from '../../src/lib/today';

const LA = 'America/Los_Angeles';
const HOUR = 3_600_000;

afterEach(() => {
  resetCalendar();
  vi.useRealTimers();
});

describe('the calendar of the person (W4)', () => {
  it('starts as Asia/Riyadh and Sunday', () => {
    expect(getCalendar()).toEqual({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });
  });

  it('two zones see a different today at the same instant', () => {
    const now = new Date('2026-11-10T22:00:00Z');
    expect(userToday(now)).toBe('2026-11-11');
    setCalendar({ timeZone: LA });
    expect(userToday(now)).toBe('2026-11-10');
    setCalendar({ timeZone: 'Pacific/Kiritimati' });
    expect(userToday(now)).toBe('2026-11-11');
  });

  it('ignores an unknown zone or week start, and tells listeners only about a real change', () => {
    const seen: string[] = [];
    const stop = subscribeCalendar(() => seen.push(`${getCalendar().timeZone}/${getCalendar().weekStart}`));
    expect(setCalendar({ timeZone: 'Mars/Base', weekStart: 'fri' })).toBe(false);
    expect(setCalendar({ timeZone: 'asia/riyadh', weekStart: 5 })).toBe(false);
    expect(setCalendar({ timeZone: LA, weekStart: 'mon' })).toBe(true);
    expect(setCalendar({ timeZone: LA, weekStart: 'mon' })).toBe(false);
    stop();
    expect(seen).toEqual([`${LA}/mon`]);
    expect(getCalendar()).toEqual({ timeZone: LA, weekStart: 'mon' });
  });

  it('reads the hour on the clock of the zone, daylight saving included', () => {
    expect(hourAtMs(Date.parse('2026-11-10T18:30:00Z'))).toBe(21);
    setCalendar({ timeZone: LA });
    expect(hourAtMs(Date.parse('2026-03-08T09:59:59Z'))).toBe(1); // 01:59:59 PST
    expect(hourAtMs(Date.parse('2026-03-08T10:00:00Z'))).toBe(3); // 03:00:00 PDT
    expect(offsetMsAt(Date.parse('2026-01-15T12:00:00Z'))).toBe(-8 * HOUR);
    expect(offsetMsAt(Date.parse('2026-07-15T12:00:00Z'))).toBe(-7 * HOUR);
    setCalendar({ timeZone: 'Asia/Kolkata' });
    expect(offsetMsAt(Date.parse('2026-07-15T12:00:00Z'))).toBe(5.5 * HOUR);
  });

  it('waits for the next local midnight, corrected for a clock change before it', () => {
    expect(msToLocalMidnight(Date.parse('2026-11-09T20:00:00Z'))).toBe(HOUR); // 23:00 in Riyadh
    // 2026-03-08 00:30 PST: the day has 23 hours, so midnight is 22.5 hours away, not 23.5
    expect(msToLocalMidnight(Date.parse('2026-03-08T08:30:00Z'), LA)).toBe(22.5 * HOUR);
    // 2026-11-01 00:30 PDT: the day has 25 hours
    expect(msToLocalMidnight(Date.parse('2026-11-01T07:30:00Z'), LA)).toBe(24.5 * HOUR);
  });

  it('never waits a negative time where the clock changes at midnight itself', () => {
    // Santiago 2026-09-05 23:30 (UTC-4): at midnight the clock jumps to 01:00 (UTC-3), so the next
    // day begins at 01:00 and is half an hour away, not minus half an hour
    expect(msToLocalMidnight(Date.parse('2026-09-06T03:30:00Z'), 'America/Santiago')).toBe(0.5 * HOUR);
    // Havana 2026-03-07 23:30 (UTC-5): the same jump on 2026-03-08
    expect(msToLocalMidnight(Date.parse('2026-03-08T04:30:00Z'), 'America/Havana')).toBe(0.5 * HOUR);
    // and the clock going back at midnight: Santiago 2026-04-04 23:30 (UTC-3), the day lasts until
    // 00:00 of the 5th (UTC-4), which is 04:00Z
    expect(msToLocalMidnight(Date.parse('2026-04-05T02:30:00Z'), 'America/Santiago')).toBe(1.5 * HOUR);
  });

  it('lands on the first instant of the next day, to the millisecond', () => {
    for (const [zone, at] of [
      ['America/Santiago', '2026-09-06T03:59:59.999Z'],
      ['America/Havana', '2026-03-08T04:59:59.999Z'],
      [LA, '2026-03-08T09:59:59.999Z'],
      ['Asia/Riyadh', '2026-11-09T20:59:59.999Z'],
    ] as const) {
      const now = Date.parse(at);
      const wait = msToLocalMidnight(now, zone);
      expect(wait).toBeGreaterThan(0);
      expect(dayAtMs(now + wait - 1, zone)).toBe(dayAtMs(now, zone));
      expect(dayAtMs(now + wait, zone)).not.toBe(dayAtMs(now, zone));
    }
  });

  it("gives a queued event the day of the zone it was stamped with, else the person's own", () => {
    const at = '2026-11-10T22:00:00Z';
    expect(eventDay({ occurred_at: at, tz: LA })).toBe('2026-11-10');
    expect(eventDay({ occurred_at: at, tz: 'Asia/Riyadh' })).toBe('2026-11-11');
    expect(eventDay({ occurred_at: at })).toBe('2026-11-11');
    setCalendar({ timeZone: LA });
    expect(eventDay({ occurred_at: at })).toBe('2026-11-10');
    expect(eventDay({ occurred_at: at, tz: 'Mars/Base' })).toBe('2026-11-10');
  });
});

describe("onDayChange follows the person's zone", () => {
  it('fires at the midnight of the zone, and when the zone changes the day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-10T22:00:00Z')); // 2026-11-11 01:00 Riyadh, 14:00 Los Angeles
    const seen: string[] = [];
    const stop = onDayChange((day) => seen.push(day));
    setCalendar({ timeZone: LA }); // the person's day goes back to the 10th
    expect(seen).toEqual(['2026-11-10']);
    vi.advanceTimersByTime(10 * HOUR - 1000); // 23:59:59 in Los Angeles
    expect(seen).toEqual(['2026-11-10']);
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual(['2026-11-10', '2026-11-11']);
    stop();
  });
});
