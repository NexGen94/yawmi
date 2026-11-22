// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { sourcesText } from '../../src/pages/home/DaySummary';

describe('sourcesText: the number of sources the day summary rests on (R-handover m-5)', () => {
  it.each([
    [1, 'استناداً إلى مصدر واحد'],
    [2, 'استناداً إلى مصدرين'],
    [3, 'استناداً إلى 3 مصادر'],
    [10, 'استناداً إلى 10 مصادر'],
    [11, 'استناداً إلى 11 مصدراً'],
    [100, 'استناداً إلى 100 مصدر'],
  ])('%d is «%s»', (n, expected) => {
    expect(sourcesText(n)).toBe(expected);
  });
});
