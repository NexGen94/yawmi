import { afterEach, describe, expect, it, vi } from 'vitest';

import { setDigits } from '../../src/lib/format';
import { hijriMonths, hijriMonthsLine, hijriMonthsOf } from '../../src/lib/hijri-months';

// The Umm al-Qura months a run of Gregorian days touches (W13): the indicator names all of them.

const name = (iso: string): string =>
  new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

afterEach(() => setDigits('latn'));

describe('hijriMonths', () => {
  it('names one month once when the days are inside it', () => {
    expect(hijriMonths('2026-11-02', '2026-11-05')).toEqual([name('2026-11-02')]);
  });

  it('names both months, in order, when the run crosses a month boundary', () => {
    const months = hijriMonths('2026-11-01', '2026-11-30');
    expect(months).toEqual([name('2026-11-01'), name('2026-11-30')]);
    expect(months).toHaveLength(2);
  });

  it('names a month of the Gregorian year by its first and last day, never one picked at random', () => {
    for (const month of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']) {
      const months = hijriMonthsOf(month);
      expect(months[0]).toBe(name(`${month}-01`));
      expect(months[months.length - 1]).toBe(name(`${month}-${month === '2026-02' ? 28 : [4, 6, 9, 11].includes(Number(month.slice(5))) ? 30 : 31}`));
      expect(new Set(months).size).toBe(months.length);
    }
  });

  it('joins the months with a dash on one line', () => {
    expect(hijriMonthsLine('2026-11-01', '2026-11-30')).toBe(`${name('2026-11-01')} – ${name('2026-11-30')}`);
  });

  it('writes the year in the digits of the setting', () => {
    setDigits('arab');
    expect(hijriMonths('2026-11-02', '2026-11-05')[0]).toMatch(/[٠-٩]{4}/);
  });
});

describe('hijriMonthsOf is read once for a month and a digits setting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('formats the days of a month the first time only, and again when the digits change', async () => {
    vi.resetModules();
    let formatted = 0;
    const Real = Intl.DateTimeFormat;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      const real = new Real(locales, options);
      return { format: (date?: Date | number) => (formatted += 1, real.format(date)) } as Intl.DateTimeFormat;
    } as never);
    const { hijriMonthsOf: months } = await import('../../src/lib/hijri-months');
    const { setDigits: digits } = await import('../../src/lib/format');
    digits('latn');
    const before = formatted;
    const first = months('2026-11');
    const once = formatted - before;
    expect(once).toBe(30);
    // a card re-rendering on every key of the search asks again: nothing is formatted
    expect(months('2026-11')).toEqual(first);
    expect(months('2026-11')).toEqual(first);
    expect(formatted - before).toBe(once);
    // another month is read, and so are the same days in other digits
    months('2026-12');
    expect(formatted - before).toBe(once + 31);
    digits('arab');
    expect(months('2026-11')[0]).toMatch(/[٠-٩]{4}/);
    expect(formatted - before).toBe(once + 31 + 30);
    digits('latn');
  });
});
