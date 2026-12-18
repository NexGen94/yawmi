import { describe, expect, it } from 'vitest';

import { amount } from '../../src/habits/amount';
import { challengeText, periodsText } from '../../src/habits/periods-text';

describe('amount: a quantity in the unit of the habit (R-handover m-5)', () => {
  it('writes one with its numeral and two as the dual alone: never «2 جلستان»', () => {
    expect(amount(1, 'session')).toBe('1 جلسة');
    expect(amount(2, 'session')).toBe('جلستان');
    expect(amount(2, 'min')).toBe('دقيقتان');
    expect(amount(2, '')).toBe('مرتان');
    expect(amount(3, 'session')).toBe('3 جلسات');
    expect(amount(25, 'min')).toBe('25 دقيقة');
  });

  it('after «من» the dual takes its oblique form: «0 من جلستين»', () => {
    expect(amount(2, 'session', 'after')).toBe('جلستين');
    expect(amount(1, 'session', 'after')).toBe('1 جلسة');
    expect(amount(3, 'session', 'after')).toBe('3 جلسات');
  });
});

describe('periodsText: a count of days, weeks or months', () => {
  it.each([
    [0, 'week', '0 أسابيع'],
    [1, 'week', '1 أسبوع'],
    [2, 'week', 'أسبوعان'],
    [5, 'week', '5 أسابيع'],
    [11, 'week', '11 أسبوعاً'],
    [0, 'month', '0 أشهر'],
    [1, 'month', '1 شهر'],
    [2, 'month', 'شهران'],
    [5, 'month', '5 أشهر'],
    [12, 'month', '12 شهراً'],
    [0, 'day', '0 أيام'],
    [1, 'day', '1 يوم'],
    [2, 'day', 'يومان'],
    [3, 'day', '3 أيام'],
  ] as const)('%d %s is «%s»', (n, period, expected) => {
    expect(periodsText(n, period)).toBe(expected);
  });
});

describe('challengeText: the periods of a challenge follow the period of the habit', () => {
  it('a weekly one counts weeks and says the days left in days', () => {
    expect(challengeText({ achieved: 1, total: 8, remaining_days: 40 }, 'week')).toBe('1 من 8 أسابيع · بقي 40 يوماً');
  });
  it('a monthly one counts months', () => {
    expect(challengeText({ achieved: 0, total: 3, remaining_days: 70 }, 'month')).toBe('0 من 3 أشهر · بقي 70 يوماً');
  });
  it('a daily one counts days, and two of them after «من» is «يومين»', () => {
    expect(challengeText({ achieved: 1, total: 2, remaining_days: 1 }, 'day')).toBe('1 من يومين · بقي 1 يوم');
  });
});
