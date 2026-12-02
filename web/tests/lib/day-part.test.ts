import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { currentGroup } from '../../src/habits/groups';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { defaultPart, userHour } from '../../src/lib/day-part';
import { defaultPart as reExported } from '../../src/pages/day/part';

const src = resolve(import.meta.dirname, '..', '..', 'src');
// Riyadh is UTC+3 all year: 11:59 UTC is 14:59 there, 12:00 UTC is 15:00.
const AT_1459 = new Date('2026-11-10T11:59:00Z');
const AT_1500 = new Date('2026-11-10T12:00:00Z');

afterEach(() => resetCalendar());

describe('day part: the hour on the person clock', () => {
  it('is the hour in Riyadh by default, never the browser zone', () => {
    expect(userHour(AT_1459)).toBe(14);
    expect(userHour(AT_1500)).toBe(15);
    expect(userHour(new Date('2026-11-10T21:00:00Z'))).toBe(0);
  });

  it('follows the zone the person chose: the same instant is morning for one and evening for another', () => {
    setCalendar({ timeZone: 'America/Los_Angeles' }); // UTC-8 in November
    expect(userHour(AT_1500)).toBe(4);
    expect(defaultPart(AT_1500)).toBe('morning');
    setCalendar({ timeZone: 'Pacific/Kiritimati' }); // UTC+14
    expect(userHour(AT_1500)).toBe(2);
    setCalendar({ timeZone: 'Asia/Tokyo' }); // UTC+9
    expect(userHour(AT_1500)).toBe(21);
    expect(defaultPart(AT_1500)).toBe('evening');
  });

  it('defaultPart gives the same result as before the move: morning at 14:59, evening at 15:00', () => {
    expect(defaultPart(AT_1459)).toBe('morning');
    expect(defaultPart(AT_1500)).toBe('evening');
  });

  it('is still exported from pages/day/part.ts, as the same function', () => {
    expect(reExported).toBe(defaultPart);
  });

  it('holds no fixed offset: the hour comes from the calendar of the person', () => {
    expect(readFileSync(join(src, 'lib/day-part.ts'), 'utf8')).not.toMatch(/RIYADH|OFFSET_MS/);
    expect(readFileSync(join(src, 'pages/day/part.ts'), 'utf8')).not.toMatch(/RIYADH|OFFSET_MS/);
  });
});

describe('day part: the current group (the one shown first, with «الآن»)', () => {
  const at = (hourRiyadh: number): Date => new Date(Date.UTC(2026, 10, 10, hourRiyadh - 3, 30));

  it.each([
    [8, false, 'after_wake'],
    [11, false, 'after_wake'],
    [12, false, 'free'],
    [14, false, 'free'],
    [15, false, 'before_sleep'],
    [21, false, 'before_sleep'],
    // the morning saved ends «بعد الاستيقاظ» before noon
    [8, true, 'free'],
    [14, true, 'free'],
    [16, true, 'before_sleep'],
  ] as const)('at %i:30 Riyadh with the morning saved=%s the group is %s', (hour, saved, group) => {
    expect(currentGroup(at(hour), saved)).toBe(group);
  });

  it('flips with defaultPart at 15:00: the same hour function', () => {
    expect(currentGroup(AT_1459, false)).toBe('free');
    expect(currentGroup(AT_1500, false)).toBe('before_sleep');
    expect(readFileSync(join(src, 'habits/groups.ts'), 'utf8')).toMatch(/import \{[^}]*userHour[^}]*\} from '..\/lib\/day-part'/);
  });
});
