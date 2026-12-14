import { afterEach, describe, expect, it } from 'vitest';

import { fmt, setDigits, type Noun } from '../../src/lib/format';

afterEach(() => setDigits('latn'));

describe('fmt.count: number and counted noun in Arabic grammar', () => {
  it.each<[number, Noun, string]>([
    [1, 'day', 'يوم'],
    [2, 'day', 'يومان'],
    [3, 'day', '3 أيام'],
    [10, 'day', '10 أيام'],
    [11, 'day', '11 يوماً'],
    [12, 'day', '12 يوماً'],
    [99, 'day', '99 يوماً'],
    [100, 'day', '100 يوم'],
    [101, 'day', '101 يوم'],
    [102, 'day', '102 يوم'],
    [103, 'day', '103 أيام'],
    [110, 'day', '110 أيام'],
    [111, 'day', '111 يوماً'],
    [200, 'day', '200 يوم'],
    [0, 'day', '0 أيام'],
    [1000, 'item', '1,000 بند'],
    [1001, 'item', '1,001 بند'],
    [1002, 'item', '1,002 بند'],
    [1003, 'item', '1,003 بنود'],
    [10, 'item', '10 بنود'],
    [11, 'item', '11 بنداً'],
    [99, 'item', '99 بنداً'],
    [100, 'item', '100 بند'],
    [1000, 'day', '1,000 يوم'],
    [1000, 'session', '1,000 جلسة'],
    [3, 'session', '3 جلسات'],
    [2, 'time', 'مرتان'],
    [2, 'hour', 'ساعتان'],
    [3, 'item', '3 بنود'],
    [1, 'item', 'بند واحد'],
    [2, 'item', 'بندان'],
    [11, 'item', '11 بنداً'],
    [42, 'second', '42 ث'],
    [200, 'minute', '200 دقيقة'],
    [5, 'minute', '5 دقائق'],
    [2, 'minute', 'دقيقتان'],
    [3, 'milestone', '3 محطات'],
    [2, 'milestone', 'محطتان'],
    [12, 'milestone', '12 محطة'],
    [3, 'habit', '3 عادات'],
    [2, 'habit', 'عادتان'],
    [11, 'habit', '11 عادة'],
    [103, 'habit', '103 عادات'],
    [21, 'cycle', '21 دورة'],
    [2, 'cycle', 'دورتان'],
    [5, 'cycle', '5 دورات'],
    [3, 'priority', '3 أولويات'],
    [2, 'priority', 'أولويتان'],
    [11, 'priority', '11 أولوية'],
    [103, 'milestone', '103 محطات'],
    // weeks, months and sources (R-handover m-5)
    [1, 'week', 'أسبوع'],
    [2, 'week', 'أسبوعان'],
    [0, 'week', '0 أسابيع'],
    [5, 'week', '5 أسابيع'],
    [11, 'week', '11 أسبوعاً'],
    [2, 'month', 'شهران'],
    [0, 'month', '0 أشهر'],
    [5, 'month', '5 أشهر'],
    [12, 'month', '12 شهراً'],
    [2, 'source', 'مصدران'],
    [5, 'source', '5 مصادر'],
    [11, 'source', '11 مصدراً'],
    // tasks (W11)
    [1, 'task', 'مهمة'],
    [2, 'task', 'مهمتان'],
    [0, 'task', '0 مهام'],
    [5, 'task', '5 مهام'],
    [11, 'task', '11 مهمة'],
  ])('count(%d, %s) is %s', (n, noun, expected) => {
    expect(fmt.count(n, noun)).toBe(expected);
  });

  it('takes the digits setting for the number part', () => {
    setDigits('arab');
    expect(fmt.count(3, 'day')).toBe('٣ أيام');
    expect(fmt.count(42, 'second')).toBe('٤٢ ث');
  });
});

describe('fmt.num and fmt.pct', () => {
  it('uses Latin digits by default and groups thousands', () => {
    expect(fmt.num(12)).toBe('12');
    expect(fmt.num(1234567)).toBe('1,234,567');
  });

  it('passes Intl options through', () => {
    expect(fmt.num(1.5, { minimumFractionDigits: 2 })).toBe('1.50');
  });

  it('switches to Arabic-Indic digits with setDigits("arab")', () => {
    setDigits('arab');
    expect(fmt.num(12)).toBe('١٢');
    setDigits('latn');
    expect(fmt.num(12)).toBe('12');
  });

  it('formats a ratio as a whole percentage', () => {
    expect(fmt.pct(0.5)).toContain('50');
    expect(fmt.pct(0.256)).toContain('26');
    expect(fmt.pct(1)).toContain('100');
    expect(fmt.pct(0)).toContain('0');
  });

  it('shows a dash instead of NaN for a missing ratio', () => {
    expect(fmt.pct(Number.NaN)).toBe('—');
    expect(fmt.pct(Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('follows the digits setting for the percentage', () => {
    setDigits('arab');
    expect(fmt.pct(0.5)).toContain('٥٠');
  });
});

describe('fmt.day', () => {
  it('writes the Gregorian day with its weekday in Arabic, from the ISO date alone', () => {
    // 2026-11-10 is a Tuesday (the date the mock-up uses); the zone of the machine must not matter.
    const text = fmt.day('2026-11-10');
    expect(text).toContain('الثلاثاء');
    expect(text).toContain('10');
    expect(text).toContain('نوفمبر');
    expect(text).toContain('2026');
  });

  it('keeps the Gregorian calendar even though the locale defaults to Umm al-Qura', () => {
    expect(fmt.day('2035-12-31')).toContain('ديسمبر');
    expect(fmt.day('2035-12-31')).toContain('2035');
  });

  it('has no Hijri date any more (D-159): the Gregorian date alone, with no «هـ»', () => {
    expect('hijri' in fmt).toBe(false);
    expect('hijriRange' in fmt).toBe(false);
    expect(fmt.day('2035-12-31')).not.toContain('هـ');
    expect(fmt.dayShort('2035-12-31')).toBe('31 ديسمبر');
  });

  it('takes the digits setting', () => {
    setDigits('arab');
    expect(fmt.day('2026-11-10')).toContain('١٠');
    expect(fmt.day('2035-12-31')).toContain('٢٠٣٥');
  });

  it.each(['2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31', '2026-11-00', '2027-02-29', 'not a date', ''])(
    'gives a dash for the impossible or malformed day %j',
    (text) => {
      expect(fmt.day(text)).toBe('—');
      expect(fmt.dayShort(text)).toBe('—');
    },
  );

  it('accepts the last day of a leap February', () => {
    expect(fmt.day('2028-02-29')).toContain('29');
    expect(fmt.day('2028-02-29')).toContain('فبراير');
  });
});

describe('fmt.dayShort', () => {
  it('writes the day and the month without the weekday or the year', () => {
    setDigits('latn');
    expect(fmt.dayShort('2026-11-09')).toBe('9 نوفمبر');
  });

  it('follows the digits setting, and gives a dash for a bad day', () => {
    setDigits('arab');
    expect(fmt.dayShort('2026-11-09')).toBe('٩ نوفمبر');
    setDigits('latn');
    expect(fmt.dayShort('not a day')).toBe('—');
  });
});

describe('fmt.ltr (Task 24)', () => {
  it('isolates a text as left-to-right, so a percentage after Arabic words reads «50%» and not «%50»', () => {
    const isolated = fmt.ltr('50%');
    expect(isolated.startsWith('\u2066')).toBe(true);
    expect(isolated.endsWith('\u2069')).toBe(true);
    expect(isolated.slice(1, -1)).toBe('50%');
  });
});

describe('fmt.stat: a figure always has its numeral (Task 24)', () => {
  it('writes 1 and 2 with their numeral, so a card never shows only «يوم» where a number belongs', () => {
    expect(fmt.stat(1, 'day')).toBe('1 يوم');
    expect(fmt.stat(2, 'day')).toBe('2 أيام');
    expect(fmt.stat(1, 'minute')).toBe('1 دقيقة');
  });

  it('writes one of a noun that carries «واحد» (a one-item list) as «1 بند», not «1 بند واحد» (R-handover m-5)', () => {
    expect(fmt.stat(1, 'item')).toBe('1 بند');
    expect(fmt.stat(2, 'item')).toBe('2 بنود');
  });

  it('is the count for the rest', () => {
    for (const n of [0, 3, 10, 11, 100]) expect(fmt.stat(n, 'day')).toBe(fmt.count(n, 'day'));
  });
});

describe('fmt.countAfter: a count after من، في، إلى (R-handover m-5)', () => {
  it.each([
    [2, 'session', 'جلستين'],
    [2, 'time', 'مرتين'],
    [2, 'minute', 'دقيقتين'],
    [2, 'week', 'أسبوعين'],
    [1, 'session', 'جلسة'],
    [3, 'session', '3 جلسات'],
    [11, 'minute', '11 دقيقة'],
  ] as const)('countAfter(%d, %s) is %s', (n, noun, expected) => {
    expect(fmt.countAfter(n, noun)).toBe(expected);
  });
});

describe('fmt.latin: Arabic-Indic digits typed on an Arabic keyboard (R-handover m-5)', () => {
  it('turns ٠-٩ and the Persian ۰-۹ into 0-9 and leaves the rest', () => {
    expect(fmt.latin('٤٥')).toBe('45');
    expect(fmt.latin('٠٥')).toBe('05');
    expect(fmt.latin('۱۲۳')).toBe('123');
    expect(fmt.latin('25 دقيقة')).toBe('25 دقيقة');
    expect(fmt.latin('')).toBe('');
  });
});
