import { afterEach, describe, expect, it } from 'vitest';

import { timesPerWeek, timesWord } from '../../src/habits/rhythm';
import { setDigits } from '../../src/lib/format';

afterEach(() => setDigits('latn'));

describe('how often, in Arabic plurals (Intl.PluralRules)', () => {
  it.each([
    [1, 'مرة واحدة'],
    [2, 'مرتان'],
    [3, '3 مرات'],
    [6, '6 مرات'],
    [10, '10 مرات'],
    [11, '11 مرة'],
    [25, '25 مرة'],
  ])('%i is «%s»', (n, words) => {
    expect(timesWord(n)).toBe(words);
  });

  it('adds «في الأسبوع»', () => {
    expect(timesPerWeek(1)).toBe('مرة واحدة في الأسبوع');
    expect(timesPerWeek(3)).toBe('3 مرات في الأسبوع');
    expect(timesPerWeek(11)).toBe('11 مرة في الأسبوع');
  });

  it('follows the digits setting', () => {
    setDigits('arab');
    expect(timesPerWeek(3)).toBe('٣ مرات في الأسبوع');
  });
});
