import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { currentGroup } from '../../src/habits/groups';
import { defaultPart, riyadhHour } from '../../src/lib/day-part';
import { defaultPart as reExported } from '../../src/pages/day/part';

const src = resolve(import.meta.dirname, '..', '..', 'src');
// Riyadh is UTC+3 all year: 11:59 UTC is 14:59 there, 12:00 UTC is 15:00.
const AT_1459 = new Date('2026-11-10T11:59:00Z');
const AT_1500 = new Date('2026-11-10T12:00:00Z');

describe('day part: the Riyadh hour', () => {
  it('is the hour in Riyadh, never the browser zone', () => {
    expect(riyadhHour(AT_1459)).toBe(14);
    expect(riyadhHour(AT_1500)).toBe(15);
    expect(riyadhHour(new Date('2026-11-10T21:00:00Z'))).toBe(0);
  });

  it('defaultPart gives the same result as before the move: morning at 14:59, evening at 15:00', () => {
    expect(defaultPart(AT_1459)).toBe('morning');
    expect(defaultPart(AT_1500)).toBe('evening');
  });

  it('is still exported from pages/day/part.ts, as the same function', () => {
    expect(reExported).toBe(defaultPart);
  });

  it('keeps the one offset constant in the new module and not in part.ts', () => {
    expect(readFileSync(join(src, 'lib/day-part.ts'), 'utf8')).toMatch(/RIYADH_OFFSET_MS\s*=\s*180 \* 60_000/);
    expect(readFileSync(join(src, 'pages/day/part.ts'), 'utf8')).not.toMatch(/RIYADH_OFFSET_MS/);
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
    expect(readFileSync(join(src, 'habits/groups.ts'), 'utf8')).toMatch(/import \{[^}]*riyadhHour[^}]*\} from '..\/lib\/day-part'/);
  });
});
